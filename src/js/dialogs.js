// Every dialog in the app. Each function builds its content with DOM calls and returns when the
// dialog closes; none of them keep state between openings.

import { h, clear, icon, download, copyText, pickFile, readFileText } from './dom.js';
import { clone, safeFileName, dateStamp, relativeTime, formatClock } from './util.js';
import { subtreeIds, exportRound, LIMITS } from './model.js';
import { FORMATS, FORMAT_KEYS, getFormat } from './formats.js';
import { toCsv, toTsv, toMarkdown, toText, buildXlsx, zipStore, flowToGrid, isSideA, cellLabel } from './exporters.js';
import { toFlower } from './flower.js';
import { encodeShare, shareLink } from './codec.js';
import { cellsBeyond, setColumns } from './commands.js';
import { settingRange, settingsFile, defaultSettings } from './settings.js';
import { MAX_IMPORT_BYTES } from './importer.js';
import { openDialog, confirmDialog, toast, field, checkbox, select, keyLabel } from './ui.js';

export const APP_VERSION = '__PETAL_VERSION__';
export const APP_BUILD = '__PETAL_BUILD__';
export const REPO_URL = 'https://github.com/adhabnr-ux/FLOWER-ALTS';

/** A copy of the round holding only the given flows. */
export function pickFlows(round, flowIds) {
	const out = clone(round);
	out.flows = flowIds.filter((id) => round.nodes[id]);
	out.nodes = {};
	for (const flowId of out.flows) for (const id of subtreeIds(round, flowId)) out.nodes[id] = clone(round.nodes[id]);
	return out;
}

// ---- round details -------------------------------------------------------------------------

/** Edit title and tournament details. Resolves { title, meta } or null. */
export function detailsDialog(round) {
	const m = round.meta;
	const text = (value, placeholder, max = LIMITS.metaField) => h('input', { class: 'input', type: 'text', value, placeholder, maxlength: max, autocomplete: 'off' });
	const title = text(round.title, 'e.g. Glenbrooks R3 vs Northview', LIMITS.title);
	const format = select(FORMAT_KEYS.map((k) => ({ value: k, label: FORMATS[k].name })), m.format, () => syncSides());
	const tournament = text(m.tournament, 'Tournament');
	const roundName = text(m.round, 'R1, Octos, Finals…');
	const opponent = text(m.opponent, 'School or team code');
	const judge = text(m.judge, 'Judge');
	const side = select([], m.side, () => {});
	const result = select(
		[
			{ value: '', label: '—' },
			{ value: 'W', label: 'Win' },
			{ value: 'L', label: 'Loss' }
		],
		['W', 'L'].includes(m.result) ? m.result : '',
		() => {}
	);
	const tags = text(m.tags.join(', '), 'comma separated: districts, practice, k-aff');
	function syncSides() {
		const sides = getFormat(format.value).sides;
		const current = side.value || m.side;
		clear(side);
		for (const value of ['', ...sides]) side.appendChild(h('option', { value, text: value || '—' }));
		side.value = sides.includes(current) ? current : '';
	}
	syncSides();
	const d = openDialog({
		title: 'Round details',
		body: [
			field('Title', title),
			h('div', { class: 'field-grid' }, field('Format', format, 'Changes the speech timers and the new-flow buttons. Existing flows keep their speeches.'), field('Tournament', tournament)),
			h('div', { class: 'field-grid' }, field('Round', roundName), field('Opponent', opponent)),
			h('div', { class: 'field-grid' }, field('Judge', judge), field('Your side', side)),
			h('div', { class: 'field-grid' }, field('Result', result), field('Tags', tags))
		],
		buttons: [
			{ label: 'Cancel', value: null },
			{
				label: 'Save',
				kind: 'primary',
				run: (api) => {
					api.close({
						title: title.value.trim(),
						meta: {
							format: format.value,
							tournament: tournament.value.trim(),
							round: roundName.value.trim(),
							opponent: opponent.value.trim(),
							judge: judge.value.trim(),
							side: side.value,
							result: result.value,
							tags: [...new Set(tags.value.split(',').map((t) => t.trim().replace(/^#/, '').slice(0, 40)).filter(Boolean))].slice(0, LIMITS.tags)
						}
					});
					return false;
				}
			}
		]
	});
	title.focus();
	d.el.addEventListener('keydown', (e) => {
		if (e.key === 'Enter' && e.target.tagName === 'INPUT' && !e.isComposing) {
			e.preventDefault();
			d.el.querySelector('.btn-primary').click();
		}
	});
	return d.closed.then((v) => v || null);
}

// ---- export --------------------------------------------------------------------------------

/**
 * Build the printable version of the flows (plain tables) and switch the page into print layout.
 * Returns a function that removes it again.
 */
export function preparePrint(round, flowIds) {
	const old = document.getElementById('print-root');
	if (old) old.remove();
	const root = h('div', { id: 'print-root' });
	const m = round.meta;
	root.appendChild(h('h1', { class: 'print-title', text: round.title || 'Untitled round' }));
	const sub = [getFormat(m.format).name, m.tournament, m.round, m.opponent ? 'vs ' + m.opponent : '', m.judge ? 'judge ' + m.judge : '', m.side, m.result].filter(Boolean).join(' · ');
	if (sub) root.appendChild(h('p', { class: 'print-sub', text: sub }));
	for (const flowId of flowIds) {
		const flow = round.nodes[flowId];
		if (!flow) continue;
		const grid = flowToGrid(round, flowId);
		const table = h('table', { class: 'print-flow' });
		table.appendChild(h('caption', { text: flow.name || 'Untitled flow' }));
		table.appendChild(h('thead', null, h('tr', null, grid.columns.map((name, i) => h('th', { class: isSideA(flow, i) ? 'side-a' : 'side-b', text: name })))));
		const body = h('tbody');
		for (const row of grid.rows) {
			body.appendChild(
				h(
					'tr',
					null,
					row.map((node, i) =>
						h('td', {
							class: [isSideA(flow, i) ? 'side-a' : 'side-b', node && node.bold ? 'bold' : '', node && node.crossed ? 'crossed' : '', node && node.hl ? 'hl-' + node.hl : ''].filter(Boolean).join(' '),
							text: cellLabel(node)
						})
					)
				)
			);
		}
		table.appendChild(body);
		root.appendChild(table);
	}
	if (round.notes.trim()) {
		root.appendChild(h('h2', { class: 'print-notes-title', text: 'Notes' }));
		root.appendChild(h('p', { class: 'print-notes', text: round.notes }));
	}
	document.body.appendChild(root);
	document.documentElement.classList.add('print-flows');
	return () => {
		root.remove();
		if (!document.getElementById('print-root')) document.documentElement.classList.remove('print-flows');
	};
}

/** Lay the flows out as tables and open the browser's print dialog. */
export function printFlows(round, flowIds) {
	const cleanup = preparePrint(round, flowIds);
	const done = () => {
		window.removeEventListener('afterprint', done);
		cleanup();
	};
	window.addEventListener('afterprint', done);
	window.print();
}

/** Save or copy a round in another format. activeFlowId may be null. */
export function exportDialog(round, activeFlowId) {
	const active = activeFlowId && round.nodes[activeFlowId] ? round.nodes[activeFlowId] : null;
	let onlyActive = false;
	const base = () => safeFileName(round.title || 'round') + (onlyActive && active ? ' - ' + safeFileName(active.name || 'flow', 'flow') : '');
	const scope = () => (onlyActive && active ? [activeFlowId] : round.flows.slice());
	const subset = () => (onlyActive && active ? pickFlows(round, [activeFlowId]) : round);
	const noFlows = () => {
		if (round.flows.length) return false;
		toast('This round has no flows to export yet.');
		return true;
	};
	const json = (value) => JSON.stringify(value, null, '\t');
	const options = [
		{
			icon: 'file',
			title: 'Petal file',
			text: 'Everything about the round, for opening in Petal on any computer.',
			run: () => download(base() + '.petal.json', json(exportRound(subset())), 'application/json')
		},
		{
			icon: 'file',
			title: 'Flower file',
			text: 'Opens in Flower (its “upload” button). Highlights and tournament details are Petal-only and are left out.',
			run: () => download(base() + '.flower.json', JSON.stringify(toFlower(subset())), 'application/json')
		},
		{
			icon: 'columns',
			title: 'Excel workbook',
			text: 'One sheet per flow with the side colours, bold, cross-outs and highlights, plus notes.',
			run: () => {
				if (noFlows()) return;
				download(base() + '.xlsx', buildXlsx(round, { flowIds: scope() }), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
			}
		},
		{
			icon: 'columns',
			title: 'CSV',
			text: 'Plain spreadsheet text. Several flows are saved together as a .zip of CSV files.',
			run: () => {
				if (noFlows()) return;
				const ids = scope();
				if (ids.length === 1) {
					download(base() + '.csv', toCsv(round, ids[0]), 'text/csv');
					return;
				}
				const used = new Set();
				const files = ids.map((id, i) => {
					let name = safeFileName(round.nodes[id].name || 'flow ' + (i + 1), 'flow');
					while (used.has(name.toLowerCase())) name += ' (' + (i + 1) + ')';
					used.add(name.toLowerCase());
					return { name: name + '.csv', data: new TextEncoder().encode(toCsv(round, id)) };
				});
				download(base() + ' csv.zip', zipStore(files), 'application/zip');
			}
		},
		{ icon: 'notes', title: 'Markdown', text: 'An outline of every argument and its responses.', run: () => download(base() + '.md', toMarkdown(round, scope()), 'text/markdown') },
		{ icon: 'notes', title: 'Plain text', text: 'The same outline as a .txt file.', run: () => download(base() + '.txt', toText(round, scope()), 'text/plain') },
		{
			icon: 'copy',
			title: 'Copy for a spreadsheet',
			text: active ? 'Copies “' + (active.name || 'this flow') + '” so it pastes into Sheets or Excel as cells.' : 'Open a flow first.',
			disabled: !active,
			run: async () => {
				const ok = await copyText(toTsv(round, activeFlowId));
				toast(ok ? 'Copied. Paste into a spreadsheet.' : 'The browser blocked copying.', { kind: ok ? 'ok' : 'error' });
			}
		},
		{
			icon: 'print',
			title: 'Print or save as PDF',
			text: 'Opens the print dialog with every flow laid out as a table.',
			run: (api) => {
				if (noFlows()) return;
				const ids = scope();
				api.close();
				setTimeout(() => printFlows(round, ids), 50);
			}
		}
	];
	const list = h('div', { class: 'option-list' });
	const d = openDialog({ title: 'Export', wide: true, body: [], buttons: [{ label: 'Done', value: null }] });
	for (const option of options) {
		list.appendChild(
			h(
				'button',
				{
					class: 'option',
					type: 'button',
					disabled: !!option.disabled,
					on: {
						click: async () => {
							try {
								await option.run(d);
							} catch (err) {
								toast('Export failed: ' + (err && err.message ? err.message : err), { kind: 'error' });
							}
						}
					}
				},
				h('span', { class: 'option-icon' }, icon(option.icon, 20)),
				h('span', { class: 'option-text' }, h('span', { class: 'option-title', text: option.title }), h('span', { class: 'option-desc', text: option.text }))
			)
		);
	}
	if (active && round.flows.length > 1) {
		d.body.appendChild(checkbox('Only the flow that is open (“' + (active.name || 'untitled') + '”)', false, (value) => (onlyActive = value)));
	}
	d.body.appendChild(list);
	return d.closed;
}

// ---- share ---------------------------------------------------------------------------------

export async function shareDialog(round) {
	const area = h('textarea', { class: 'input code-area', readonly: true, rows: 5, 'aria-label': 'Share code', spellcheck: 'false' });
	const size = h('p', { class: 'field-hint' });
	const body = [
		h('p', {
			class: 'dialog-text',
			text: 'A share code is the whole round packed into text. Send it any way you like (chat, email, a document); whoever has it opens Petal, chooses Import, and pastes it. Nothing is uploaded anywhere.'
		}),
		area,
		size
	];
	const onWeb = /^https?:$/.test(location.protocol);
	const buttons = [{ label: 'Close', value: null }];
	let code = '';
	const copy = async (text, what) => {
		const ok = await copyText(text);
		toast(ok ? what + ' copied' : 'The browser blocked copying. Select the text and copy it by hand.', { kind: ok ? 'ok' : 'error' });
		return false;
	};
	if (onWeb) buttons.push({ label: 'Copy link', run: () => copy(shareLink(location.href, code), 'Link') });
	buttons.push({ label: 'Copy code', kind: 'primary', run: () => copy(code, 'Share code') });
	const d = openDialog({ title: 'Share this round', wide: true, body, buttons });
	area.value = 'Packing…';
	try {
		code = await encodeShare(exportRound(round));
		area.value = code;
		const kb = Math.max(1, Math.round(code.length / 1024));
		size.textContent =
			kb + ' KB of text.' +
			(code.length > 60_000 ? ' That is long for a chat message; exporting a Petal file and sending the file may be easier.' : '') +
			(onWeb ? ' “Copy link” makes a link that opens this round directly.' : ' Links that open a round directly are available in the web edition.');
		area.focus();
		area.select();
	} catch (err) {
		area.value = '';
		size.textContent = 'Could not make a share code: ' + (err && err.message ? err.message : err);
	}
	return d.closed;
}

// ---- import --------------------------------------------------------------------------------

/** Ask for a file or pasted text. Resolves { text, filename } or null. */
export function importDialog() {
	const area = h('textarea', {
		class: 'input code-area',
		rows: 5,
		placeholder: 'Or paste here: a share code, a share link, or the contents of a Petal or Flower .json file',
		'aria-label': 'Paste a share code or file contents',
		spellcheck: 'false'
	});
	const drop = h(
		'button',
		{ class: 'drop-zone', type: 'button' },
		icon('upload', 22),
		h('span', { class: 'option-title', text: 'Choose a file' }),
		h('span', { class: 'option-desc', text: 'or drop one anywhere on this window' })
	);
	const d = openDialog({
		title: 'Import',
		wide: true,
		body: [
			h('p', { class: 'dialog-text', text: 'Petal opens its own rounds and backups, Flower flows (both the current and the old file format), Flower settings, and share codes.' }),
			drop,
			area,
			h('p', {
				class: 'field-hint',
				text: 'From Flower: open the flow there, press its download button to save a .json file, and choose that file here. Importing only reads the file; Flower and its saved flows are not changed.'
			})
		],
		buttons: [
			{ label: 'Cancel', value: null },
			{
				label: 'Import',
				kind: 'primary',
				run: (api) => {
					if (!area.value.trim()) {
						toast('Choose a file or paste something first.');
						return false;
					}
					api.close({ text: area.value, filename: '' });
					return false;
				}
			}
		]
	});
	drop.addEventListener('click', async () => {
		const file = await pickFile('.json,.petal,.txt,application/json,text/plain');
		if (!file) return;
		try {
			const text = await readFileText(file, MAX_IMPORT_BYTES);
			d.close({ text, filename: file.name });
		} catch (err) {
			toast(err.message, { kind: 'error' });
		}
	});
	return d.closed.then((v) => v || null);
}

// ---- settings ------------------------------------------------------------------------------

function range(key, value, onInput, unit = '') {
	const r = settingRange(key);
	const out = h('output', { class: 'range-value', text: value + unit });
	const input = h('input', {
		type: 'range',
		class: 'range',
		min: r.min,
		max: r.max,
		step: 1,
		value: String(value),
		on: {
			input: () => {
				out.textContent = input.value + unit;
				onInput(Number(input.value));
			}
		}
	});
	const wrap = h('div', { class: 'range-row' }, input, out);
	wrap.input = input;
	return wrap;
}

export function settingsDialog(app) {
	const s = () => app.settings;
	const set = (patch) => app.setSettings(patch);
	const section = (title, ...children) => h('section', { class: 'settings-section' }, h('h3', { text: title }), children);
	const rangeField = (label, key, unit, hint) => {
		const row = range(key, s()[key], (value) => set({ [key]: value }), unit);
		row.input.id = 'set-' + key;
		return h('div', { class: 'field' }, h('label', { class: 'field-label', for: row.input.id, text: label }), h('div', { class: 'field-control' }, row, hint ? h('div', { class: 'field-hint', text: hint }) : null));
	};
	const rules = h('textarea', { class: 'input code-area', rows: 6, spellcheck: 'false', 'aria-label': 'Shorthand rules' });
	rules.value = s().shorthandRules.map((r) => r.from + ' ' + r.to).join('\n');
	rules.addEventListener('change', () => {
		const parsed = rules.value
			.split('\n')
			.map((line) => line.trim())
			.filter(Boolean)
			.map((line) => {
				const at = line.search(/\s/);
				return at === -1 ? null : { from: line.slice(0, at), to: line.slice(at).trim() };
			})
			.filter(Boolean);
		set({ shorthandRules: parsed });
		rules.value = s().shorthandRules.map((r) => r.from + ' ' + r.to).join('\n');
	});
	const storage = h('p', { class: 'field-hint', text: 'Checking storage…' });
	const kind = { indexeddb: 'this browser’s database (IndexedDB)', localstorage: 'limited browser storage (localStorage)', memory: 'memory only — nothing is being saved' }[app.store.kind];
	app.store.estimate().then((e) => {
		const used = e && e.usage ? ' About ' + (e.usage / 1e6).toFixed(1) + ' MB used' + (e.quota ? ' of ' + (e.quota / 1e9).toFixed(1) + ' GB available.' : '.') : '';
		storage.textContent = 'Rounds are kept in ' + kind + ', on this device only.' + used;
	});

	const body = [
		section(
			'Flowing',
			field(
				'Default format',
				select(FORMAT_KEYS.map((k) => ({ value: k, label: FORMATS[k].name })), s().format, (v) => set({ format: v })),
				'Used for new rounds. Each round remembers its own format.'
			),
			checkbox('Enter always makes a new cell', s().enterAlwaysCreates, (v) => set({ enterAlwaysCreates: v }), 'Off (like Flower): Enter moves to the next cell and only makes a new one at the end of a group.'),
			checkbox('Tab goes back to the parent at the end of a group', s().tabReturnsToParent, (v) => set({ tabReturnsToParent: v })),
			field(
				'Up and down arrows',
				select(
					[
						{ value: 'cells', label: 'Always move between cells (like Flower)' },
						{ value: 'caret', label: 'Move through wrapped lines first' }
					],
					s().arrowMode,
					(v) => set({ arrowMode: v })
				)
			),
			checkbox('Backspace in an empty cell deletes it', s().backspaceDeletesEmpty, (v) => set({ backspaceDeletesEmpty: v })),
			checkbox('Highlight the chain of arguments leading to the cell being edited', s().lineage, (v) => set({ lineage: v })),
			checkbox('Check spelling in cells', s().spellcheck, (v) => set({ spellcheck: v }))
		),
		section(
			'Shorthand',
			checkbox('Replace shorthand while typing', s().shorthand, (v) => set({ shorthand: v }), 'For example -> becomes →.'),
			field('Rules', rules, 'One per line: what you type, a space, what it becomes. Add your own, such as “;t turn” or “w/ with”.')
		),
		section(
			'Appearance',
			field(
				'Theme',
				select(
					[
						{ value: 'system', label: 'Match the system' },
						{ value: 'light', label: 'Light' },
						{ value: 'dark', label: 'Dark' }
					],
					s().theme,
					(v) => set({ theme: v })
				)
			),
			rangeField('Text size', 'fontSize', ' px'),
			rangeField('Column width', 'columnWidth', ' px'),
			checkbox('Fit all speeches across the window', s().fitColumns, (v) => set({ fitColumns: v }), 'Columns shrink or grow so the whole flow is visible without sideways scrolling.'),
			checkbox('Compact rows', s().compact, (v) => set({ compact: v })),
			rangeField('First side colour', 'hueA', '°', 'The affirmative / proposition colour.'),
			rangeField('Second side colour', 'hueB', '°', 'The negative / opposition colour.'),
			checkbox('Show the toolbar', s().showToolbar, (v) => set({ showToolbar: v })),
			checkbox('Show the sidebar', s().showSidebar, (v) => set({ showSidebar: v }))
		),
		section(
			'Timers',
			checkbox('Show timers in the sidebar', s().showTimers, (v) => set({ showTimers: v })),
			checkbox('Beep when time runs out', s().timerSound, (v) => set({ timerSound: v })),
			rangeField('Warn when this many seconds are left', 'timerWarn', ' s', '0 turns the warning off.')
		),
		section(
			'Your data',
			storage,
			h(
				'div',
				{ class: 'button-row' },
				h('button', { class: 'btn', type: 'button', on: { click: () => app.run('app.backup') } }, icon('download', 15), h('span', { text: 'Back up everything' })),
				h('button', { class: 'btn', type: 'button', on: { click: () => (d.close(), app.run('app.import')) } }, icon('upload', 15), h('span', { text: 'Restore or import' })),
				h(
					'button',
					{ class: 'btn', type: 'button', on: { click: () => download('petal-settings.json', JSON.stringify(settingsFile(s()), null, '\t'), 'application/json') } },
					h('span', { text: 'Export settings' })
				),
				h(
					'button',
					{
						class: 'btn',
						type: 'button',
						on: {
							click: async () => {
								if (await confirmDialog({ title: 'Reset settings?', message: 'All settings go back to their defaults. Your rounds are not affected.', confirm: 'Reset' })) {
									app.setSettings(defaultSettings());
									d.close();
									app.run('app.settings');
								}
							}
						}
					},
					h('span', { text: 'Reset settings' })
				)
			)
		)
	];
	const d = openDialog({ title: 'Settings', wide: true, class: 'settings', body, buttons: [{ label: 'Done', kind: 'primary', value: null }] });
	return d.closed;
}

// ---- keyboard shortcuts --------------------------------------------------------------------

export const CELL_KEYS = [
	['Enter', 'Next cell; a new one at the end of a group'],
	['Mod+Enter', 'New cell below, always'],
	['Shift+Enter', 'Respond: new cell in the next speech'],
	['Alt+Enter', 'New cell above'],
	['Alt+Shift+Enter', 'Answer the next argument of the previous speech'],
	['Tab / Shift+Tab', 'Next / previous cell in the group'],
	['Up / Down', 'Move along the speech (column)'],
	['Left / Right', 'To the argument being answered / to its first response'],
	['Home / End', 'Start / end of the line (on a Mac too)'],
	['Mod+E', 'Extend the argument through the next speech'],
	['Mod+B', 'Bold'],
	['Mod+Shift+X', 'Cross out'],
	['Alt+1 / Alt+2 / Alt+3', 'Highlight yellow / green / pink (Alt+0 clears)'],
	['Ctrl+L', 'Fold or unfold the responses'],
	['Alt+Up / Alt+Down', 'Move the argument up or down'],
	['Mod+D', 'Duplicate the argument with its responses'],
	['Alt+C / Alt+X / Alt+V', 'Copy / cut / paste an argument with its responses'],
	['Mod+Backspace', 'Delete the cell and its responses'],
	['Backspace', 'In an empty cell: delete it'],
	['Esc', 'Leave the cell']
];

export function shortcutsDialog(app) {
	const groups = new Map();
	for (const command of app.commands) {
		if (!command.keys) continue;
		if (!groups.has(command.group)) groups.set(command.group, []);
		groups.get(command.group).push([command.keys, command.title]);
	}
	const table = (rows) =>
		h(
			'div',
			{ class: 'keys-table' },
			rows.map(([keys, text]) => h('div', { class: 'keys-row' }, h('span', { class: 'keys-combo' }, keys.split(' / ').map((k) => h('kbd', { text: keyLabel(k) }))), h('span', { class: 'keys-text', text })))
		);
	const body = [h('section', { class: 'settings-section' }, h('h3', { text: 'In a cell' }), table(CELL_KEYS))];
	for (const [group, rows] of groups) {
		if (group === 'Cell') continue;
		body.push(h('section', { class: 'settings-section' }, h('h3', { text: group }), table(rows)));
	}
	body.push(h('p', { class: 'field-hint', text: 'Every command is also in the command palette (' + keyLabel('Mod+K') + '): type a few letters of what you want.' }));
	return openDialog({ title: 'Keyboard shortcuts', wide: true, class: 'settings', body, buttons: [{ label: 'Done', kind: 'primary', value: null }] }).closed;
}

// ---- history -------------------------------------------------------------------------------

/** Lists saved versions. Resolves { restore: key } | { copy: key } | null. */
export async function historyDialog(app, roundId) {
	const list = h('div', { class: 'history-list' });
	const d = openDialog({
		title: 'Round history',
		wide: true,
		body: [
			h('p', {
				class: 'dialog-text',
				text: 'Petal keeps up to 40 earlier versions of each round: when you open it, every few minutes while you work, and before anything that replaces it. Restoring one keeps the current version here too.'
			}),
			list
		],
		buttons: [
			{
				label: 'Save a version now',
				run: async () => {
					await app.snapshotNow('Saved by you');
					await fill();
					return false;
				}
			},
			{ label: 'Close', kind: 'primary', value: null }
		]
	});
	async function fill() {
		const metas = await app.store.listSnapshots(roundId);
		clear(list);
		if (!metas.length) {
			list.appendChild(h('p', { class: 'field-hint', text: 'No earlier versions yet.' }));
			return;
		}
		const now = Date.now();
		for (const meta of metas) {
			list.appendChild(
				h(
					'div',
					{ class: 'history-row' },
					h(
						'div',
						{ class: 'history-info' },
						h('span', { class: 'history-time', text: new Date(meta.ts).toLocaleString() + ' · ' + relativeTime(new Date(meta.ts).toISOString(), now) }),
						h('span', { class: 'history-sub', text: [meta.reason, meta.flows + (meta.flows === 1 ? ' flow' : ' flows'), meta.cells + ' cells'].filter(Boolean).join(' · ') })
					),
					h('button', { class: 'btn', type: 'button', text: 'Open as a copy', on: { click: () => d.close({ copy: meta.key }) } }),
					h('button', { class: 'btn', type: 'button', text: 'Restore', on: { click: () => d.close({ restore: meta.key }) } })
				)
			);
		}
	}
	await fill();
	return d.closed.then((v) => v || null);
}

// ---- speeches (columns) --------------------------------------------------------------------

export function columnsDialog(app, doc, flowId) {
	const flow = doc.node(flowId);
	if (!flow) return Promise.resolve(null);
	const format = getFormat(doc.round.meta.format);
	const area = h('textarea', { class: 'input code-area', rows: Math.min(14, Math.max(6, flow.columns.length + 1)), spellcheck: 'false', 'aria-label': 'Speeches, one per line' });
	area.value = flow.columns.join('\n');
	let invert = flow.invert;
	const templates = format.templates.flatMap((t) => [
		{ label: t.name + ' flow', columns: t.columns, invert: t.invert },
		...(t.columnsSwitch ? [{ label: t.name + ' flow, ' + format.sides[1] + ' speaks first', columns: t.columnsSwitch, invert: t.invert }] : [])
	]);
	const invertBox = checkbox('The first speech belongs to the ' + format.sides[1], invert, (v) => (invert = v), 'Controls which columns get which side’s colour.');
	const d = openDialog({
		title: 'Speeches on “' + (flow.name || 'untitled') + '”',
		body: [
			h('p', { class: 'dialog-text', text: 'One speech per line, in speaking order. Each line is a column of the flow.' }),
			area,
			invertBox,
			h(
				'div',
				{ class: 'button-row' },
				templates.map((t) =>
					h('button', {
						class: 'chip',
						type: 'button',
						text: 'Use ' + format.name + ' ' + t.label,
						on: {
							click: () => {
								area.value = t.columns.join('\n');
								invert = t.invert;
								invertBox.querySelector('input').checked = invert;
							}
						}
					})
				)
			)
		],
		buttons: [
			{ label: 'Cancel', value: null },
			{
				label: 'Save',
				kind: 'primary',
				run: async (api) => {
					const columns = area.value.split('\n').map((c) => c.trim()).filter(Boolean).slice(0, LIMITS.cols);
					if (!columns.length) {
						toast('A flow needs at least one speech.');
						return false;
					}
					const lost = cellsBeyond(doc, flowId, columns.length);
					if (lost > 0) {
						const ok = await confirmDialog({
							title: 'Remove speeches that have writing in them?',
							message: lost + (lost === 1 ? ' cell sits' : ' cells sit') + ' in the speeches being removed and will be deleted. You can undo this afterwards.',
							confirm: 'Remove them',
							danger: true
						});
						if (!ok) return false;
					}
					setColumns(doc, flowId, columns, invert);
					api.close(true);
					return false;
				}
			}
		]
	});
	area.focus();
	return d.closed;
}

// ---- trash ---------------------------------------------------------------------------------

export async function trashDialog(app) {
	const list = h('div', { class: 'history-list' });
	let changed = false;
	const d = openDialog({
		title: 'Trash',
		wide: true,
		body: [h('p', { class: 'dialog-text', text: 'Deleted rounds stay here for 30 days, then are removed for good.' }), list],
		buttons: [
			{
				label: 'Empty trash',
				kind: 'danger',
				run: async () => {
					const items = await app.store.listTrash();
					if (!items.length) return false;
					if (await confirmDialog({ title: 'Empty the trash?', message: items.length + (items.length === 1 ? ' round' : ' rounds') + ' will be deleted for good. This cannot be undone.', confirm: 'Delete for good', danger: true })) {
						await app.store.emptyTrash();
						changed = true;
						await fill();
					}
					return false;
				}
			},
			{ label: 'Close', kind: 'primary', value: null }
		]
	});
	async function fill() {
		const items = await app.store.listTrash();
		clear(list);
		if (!items.length) {
			list.appendChild(h('p', { class: 'field-hint', text: 'The trash is empty.' }));
			return;
		}
		const now = Date.now();
		for (const item of items) {
			list.appendChild(
				h(
					'div',
					{ class: 'history-row' },
					h(
						'div',
						{ class: 'history-info' },
						h('span', { class: 'history-time', text: item.summary.title || 'Untitled round' }),
						h('span', { class: 'history-sub', text: 'deleted ' + relativeTime(new Date(item.deletedAt).toISOString(), now) + ' · ' + (item.summary.cells || 0) + ' cells' })
					),
					h('button', {
						class: 'btn',
						type: 'button',
						text: 'Restore',
						on: {
							click: async () => {
								await app.store.restoreRound(item.id);
								changed = true;
								toast('Restored “' + (item.summary.title || 'Untitled round') + '”', { kind: 'ok' });
								await fill();
							}
						}
					}),
					h('button', {
						class: 'btn btn-danger',
						type: 'button',
						text: 'Delete for good',
						on: {
							click: async () => {
								if (await confirmDialog({ title: 'Delete for good?', message: '“' + (item.summary.title || 'Untitled round') + '” and its history will be gone permanently.', confirm: 'Delete for good', danger: true })) {
									await app.store.purgeRound(item.id);
									changed = true;
									await fill();
								}
							}
						}
					})
				)
			);
		}
	}
	await fill();
	await d.closed;
	return changed;
}

// ---- about ---------------------------------------------------------------------------------

export function aboutDialog(app) {
	const onWeb = /^https?:$/.test(location.protocol);
	const edition = onWeb ? 'Web edition' : 'Desktop / portable edition (running from a file on this computer)';
	const kind = { indexeddb: 'IndexedDB', localstorage: 'localStorage (limited)', memory: 'none (memory only)' }[app.store.kind];
	const line = (label, value) => h('div', { class: 'about-row' }, h('span', { class: 'about-label', text: label }), h('span', { text: value }));
	return openDialog({
		title: 'About Petal',
		body: [
			h('p', { class: 'dialog-text', text: 'Petal is a debate flowing app: one file, no installation of anything else, no account, no network.' }),
			line('Version', APP_VERSION + (APP_BUILD.startsWith('__') ? '' : ' (' + APP_BUILD + ')')),
			line('Edition', edition),
			line('Storage', kind),
			line('Speech timers', Object.values(FORMATS).map((f) => f.name).length + ' formats, e.g. Policy 1AC ' + formatClock(FORMATS.policy.speeches[0].time)),
			h('p', {
				class: 'dialog-text',
				text: 'Privacy: everything you write stays in this browser’s storage on this device. The page is built so that it cannot make network requests, even by accident: its content security policy forbids every connection.'
			}),
			h('p', { class: 'dialog-text' }, 'Petal is free software under the GNU General Public License v3. It is an independent app inspired by, and file-compatible with, ', h('strong', { text: 'Flower' }), ' by Ashwagandhae (also GPL-3.0). It is not affiliated with Flower.'),
			h('p', { class: 'dialog-text' }, 'Source, updates and uninstall instructions: ', h('a', { href: REPO_URL, target: '_blank', rel: 'noopener noreferrer', text: REPO_URL.replace('https://', '') })),
			// The web edition is the whole app in one page, so it can hand itself over as a file.
			onWeb
				? h(
						'p',
						{ class: 'dialog-text' },
						'Take it with you: ',
						h('a', { href: location.href.split('#')[0].split('?')[0], download: 'petal.html', text: 'download Petal as a single file' }),
						'. It opens in any browser with no internet and nothing to install, from a Downloads folder or a USB stick. (Rounds are kept by the place Petal is opened from, so use Back up everything to move them.)'
					)
				: null
		],
		buttons: [{ label: 'Close', kind: 'primary', value: null }]
	}).closed;
}

/** File name for a full backup made today. */
export function backupFileName() {
	return 'petal-backup-' + dateStamp() + '.json';
}
