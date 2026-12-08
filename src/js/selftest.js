// Built-in self-test, reached by opening petal.html#selftest.
//
// The installers use it to prove that the copy they just installed really starts in the browser
// they picked, and anyone can open it by hand. It runs against a separate, temporary database:
// it never reads or writes real rounds.
//
// Result:  <html data-selftest="pass|fail">  for the checks that finish immediately, and
//          <html data-selftest-async="pending|pass|fail">  for storage and compression.

import { h, clear } from './dom.js';
import { Doc, checkIntegrity, sanitizeRound, exportRound } from './model.js';
import { addChild, addSibling, deleteCell, extend, firstCell, navTarget } from './commands.js';
import { toFlower, fromFlower } from './flower.js';
import { buildXlsx, toCsv, toMarkdown } from './exporters.js';
import { findUnanswered } from './analysis.js';
import { encodeShare, decodeShare, canCompress } from './codec.js';
import { openStore } from './storage.js';
import { sanitizeSettings } from './settings.js';
import { RoundTimers } from './timers.js';
import { FlowGrid } from './grid.js';
import { sampleRound } from './sample.js';

function expect(condition, message) {
	if (!condition) throw new Error(message);
}

const SYNC_CHECKS = [
	[
		'Round model: edit, undo, redo',
		() => {
			const doc = new Doc(sampleRound());
			const flow = doc.round.flows[0];
			const first = firstCell(doc, flow);
			const before = JSON.stringify(doc.round.nodes);
			const child = addChild(doc, first);
			expect(child, 'could not add a response');
			doc.editText(child, 'self-test');
			addSibling(doc, child, 'below');
			extend(doc, first);
			deleteCell(doc, child);
			checkIntegrity(doc.round);
			while (doc.canUndo()) doc.undo();
			expect(JSON.stringify(doc.round.nodes) === before, 'undo did not restore the round');
			while (doc.canRedo()) doc.redo();
			checkIntegrity(doc.round);
			expect(navTarget(doc, first, 'down'), 'navigation failed');
		}
	],
	[
		'Flower files: write and read back',
		() => {
			const round = sampleRound();
			const back = fromFlower(JSON.parse(JSON.stringify(toFlower(round))));
			expect(back.flows.length === round.flows.length, 'flow count changed');
			expect(Object.keys(back.nodes).length === Object.keys(round.nodes).length, 'cell count changed');
		}
	],
	[
		'Petal files: write and read back',
		() => {
			const round = sampleRound();
			const back = sanitizeRound(JSON.parse(JSON.stringify(exportRound(round))));
			expect(JSON.stringify(back.nodes) === JSON.stringify(round.nodes), 'round changed in a save/load cycle');
		}
	],
	[
		'Exports: Excel, CSV, Markdown',
		() => {
			const round = sampleRound();
			const xlsx = buildXlsx(round);
			expect(xlsx[0] === 0x50 && xlsx[1] === 0x4b && xlsx.length > 2000, 'workbook is not a zip');
			expect(toCsv(round, round.flows[0]).includes('1AC'), 'CSV is missing its header');
			expect(toMarkdown(round).includes('## '), 'Markdown is missing headings');
			expect(findUnanswered(round, round.flows[0]).length > 0, 'unanswered detection found nothing');
		}
	],
	[
		'Settings and timers',
		() => {
			expect(sanitizeSettings({ theme: 'dark', fontSize: 500 }).fontSize === 24, 'settings were not validated');
			const timers = new RoundTimers('policy');
			timers.toggle('speech', 0);
			expect(timers.speech.remaining(60_000) === 7 * 60_000, 'timer arithmetic is wrong');
		}
	],
	[
		'Flow grid renders and accepts typing',
		() => {
			const doc = new Doc(sampleRound());
			const host = h('div', { class: 'selftest-stage' });
			document.body.appendChild(host);
			try {
				const grid = new FlowGrid({
					doc,
					settings: () => sanitizeSettings(null),
					focusCell: (id, caret) => grid.focusCell(id, caret),
					run: () => {},
					toast: () => {},
					clip: { get: () => null, set: () => {} },
					onFocus: () => {}
				});
				doc.on((change) => grid.applyChange(change));
				host.appendChild(grid.el);
				grid.show(doc.round.flows[0]);
				const cells = host.querySelectorAll('.cell-text');
				expect(cells.length >= 6, 'expected the sample flow to render, got ' + cells.length + ' cells');
				expect(cells[0].isContentEditable, 'cells are not editable in this browser');
				const first = firstCell(doc, doc.round.flows[0]);
				const added = addChild(doc, first);
				expect(host.querySelector('[data-id="' + added + '"] .cell-text'), 'a new cell did not appear');
				doc.undo();
				expect(!host.querySelector('[data-id="' + added + '"]'), 'undo did not remove the cell');
				grid.destroy();
			} finally {
				host.remove();
			}
		}
	]
];

const ASYNC_CHECKS = [
	[
		'Storage: save, load, delete (temporary database)',
		async (note) => {
			const store = await openStore({ name: 'petal-selftest' });
			try {
				note('using ' + store.kind);
				const round = sampleRound();
				await store.putRound(round);
				const back = await store.getRound(round.id);
				expect(back && back.title === round.title, 'the saved round did not come back');
				await store.addSnapshot(round, 'self-test');
				expect((await store.listSnapshots(round.id)).length === 1, 'history snapshot missing');
				await store.deleteRound(round.id);
				await store.purgeRound(round.id);
				expect((await store.listRounds()).length === 0, 'the round was not removed');
			} finally {
				store.close();
				try {
					if (store.kind === 'indexeddb') indexedDB.deleteDatabase('petal-selftest');
					if (store.kind === 'localstorage') {
						for (const key of Object.keys(localStorage)) if (key.startsWith('petal-selftest:')) localStorage.removeItem(key);
					}
				} catch {
					// leftovers are harmless
				}
			}
		}
	],
	[
		'Share codes: pack and unpack',
		async (note) => {
			note(canCompress() ? 'compressed' : 'uncompressed (this browser has no CompressionStream)');
			const round = exportRound(sampleRound());
			const back = await decodeShare(await encodeShare(round));
			expect(JSON.stringify(back) === JSON.stringify(round), 'share code did not round-trip');
		}
	]
];

export function runSelfTest(root) {
	const html = document.documentElement;
	clear(root);
	document.title = 'Petal self-test';
	const list = h('ul', { class: 'selftest-list' });
	const verdict = h('p', { class: 'selftest-verdict', text: 'Running…' });
	root.appendChild(
		h(
			'div',
			{ class: 'selftest' },
			h('h1', { text: 'Petal self-test' }),
			h('p', { text: 'Checks that this copy of Petal works in this browser. It uses a temporary database and never touches your rounds.' }),
			list,
			verdict,
			h('p', null, h('a', { href: '#/', text: 'Open Petal', on: { click: () => setTimeout(() => location.reload(), 0) } }))
		)
	);
	const row = (name, ok, note) => {
		const el = h('li', { class: ok ? 'ok' : 'bad', dataset: { ok: String(ok) } }, h('strong', { text: ok ? 'PASS  ' : 'FAIL  ' }), name, note ? h('span', { class: 'selftest-note', text: '  — ' + note }) : null);
		list.appendChild(el);
	};

	let syncOk = true;
	for (const [name, fn] of SYNC_CHECKS) {
		try {
			fn();
			row(name, true, '');
		} catch (err) {
			syncOk = false;
			row(name, false, err && err.message ? err.message : String(err));
		}
	}
	html.dataset.selftest = syncOk ? 'pass' : 'fail';
	html.dataset.selftestAsync = 'pending';

	(async () => {
		let asyncOk = true;
		for (const [name, fn] of ASYNC_CHECKS) {
			let detail = '';
			try {
				await fn((text) => (detail = text));
				row(name, true, detail);
			} catch (err) {
				asyncOk = false;
				row(name, false, err && err.message ? err.message : String(err));
			}
		}
		html.dataset.selftestAsync = asyncOk ? 'pass' : 'fail';
		verdict.textContent = syncOk && asyncOk ? 'All checks passed.' : 'Some checks failed. Petal may not work properly in this browser.';
		verdict.classList.add(syncOk && asyncOk ? 'ok' : 'bad');
	})();
}
