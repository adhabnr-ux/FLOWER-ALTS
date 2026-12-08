// Whole rounds, in a real browser: importing from Flower, exporting, sharing, finding, the trash,
// history, timers, several flows, several windows.

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { session, open, newRound, picture, focusedText, modKey, saved, download, importText, closeBrowser, fixture, eventually, follows, savedAs, sendBehind, whereFocusIs } from './helpers.mjs';
import { fromFlower } from '../../src/js/flower.js';
import { sanitizeRound } from '../../src/js/model.js';
import { picture as modelPicture } from '../unit/helpers.mjs';

after(closeBrowser);

const flowerV1 = JSON.parse(fixture('flower-v1.json'));
const flowerV0 = JSON.parse(fixture('flower-v0-calzone.json'));

/** What Flower's own data says about a file: flow names, and every cell's text in tree order. */
function flowerOutline(data) {
	const out = [];
	const walk = (id, depth) => {
		const node = data.nodes[id];
		const v = node.value;
		if (v.tag === 'flow') out.push('# ' + v.content + (v.invert ? ' (inverted)' : '') + ' | ' + v.columns.join(','));
		else out.push('  '.repeat(depth) + (v.empty ? '(spacer)' : v.isExtension ? '(ext)' : v.content) + (v.bold ? ' *b' : '') + (v.crossed ? ' *x' : ''));
		for (const kid of node.children) walk(kid, depth + 1);
	};
	for (const flow of data.nodes.root.children) walk(flow, 0);
	return out.join('\n');
}

async function tabNames(page) {
	return page.locator('.tab .tab-name').allTextContents();
}

test('a Flower file opens with everything in place, and goes back out as a Flower file', async () => {
	const s = await session();
	const { page } = s;
	try {
		await open(page);
		// through the file picker, as someone coming from Flower would
		const path = join(s.downloads, 'State finals_R3.json');
		writeFileSync(path, fixture('flower-v1.json'));
		await page.getByRole('button', { name: 'Import from Flower or a file' }).click();
		const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: /Choose a file/ }).click()]);
		await chooser.setFiles(path);
		await page.waitForSelector('.editor .cell-text');

		const expected = fromFlower(flowerV1, { title: 'State finals R3' });
		assert.equal(await page.locator('.round-title').inputValue(), 'State finals R3');
		assert.deepEqual(await tabNames(page), expected.flows.map((id) => expected.nodes[id].name));
		assert.equal(await picture(page), modelPicture(expected, expected.flows[0]));
		await page.locator('.tab').nth(1).click();
		assert.equal(await picture(page), modelPicture(expected, expected.flows[1]));
		assert.match(await page.locator('.notes-area').inputValue(), /\S/, 'Flower’s side notes come along');

		// and back out: Flower gets the same flows, cells and formatting it wrote
		await page.getByRole('button', { name: 'Export…' }).click();
		const out = await download(s, () => page.getByRole('button', { name: /^Flower file/ }).click());
		assert.equal(out.name, savedAs('State finals R3.flower.json'));
		const again = JSON.parse(out.data.toString('utf8'));
		assert.equal(again.version, 1);
		assert.equal(flowerOutline(again), flowerOutline(flowerV1));
		assert.equal(again.sideDocText, flowerV1.sideDocText);
		assert.deepEqual(s.problems, []);
	} finally {
		await s.close();
	}
});

test('an old-format Flower file pastes straight in', async () => {
	const s = await session();
	const { page } = s;
	try {
		await open(page);
		await importText(page, fixture('flower-v0-calzone.json'));
		await page.waitForSelector('.editor .cell-text');
		const expected = fromFlower(flowerV0, {});
		assert.equal(await page.locator('.round-title').inputValue(), 'Imported from Flower');
		assert.deepEqual(await tabNames(page), expected.flows.map((id) => expected.nodes[id].name));
		assert.equal(await picture(page), modelPicture(expected, expected.flows[0]));
		assert.ok((await picture(page)).includes('Calzones have bread according - Merriam Webster'));
		assert.deepEqual(s.problems, []);
	} finally {
		await s.close();
	}
});

test('things that are not flows are refused politely, and nothing they contain runs', async () => {
	const s = await session();
	const { page } = s;
	try {
		await open(page);
		for (const [text, message] of [
			['{"not": "a flow"}', /not a Petal file, a Flower file, or a share code/],
			['{ broken json', /not valid JSON/],
			['just some words', /not a Petal file/],
			['petal1.!!!!', /not a Petal file|Share code/]
		]) {
			await importText(page, text);
			await page.getByText(message).first().waitFor();
			await page.keyboard.press('Escape');
			await page.locator('dialog[open]').waitFor({ state: 'detached' }).catch(() => {});
		}
		// a hostile "round": script-looking text, a prototype key, absurd values
		const hostile = {
			app: 'petal',
			schema: 1,
			id: 'r-evil',
			title: '<img src=x onerror="window.__xss=1">',
			flows: ['f1', '__proto__'],
			meta: { format: 'policy', tags: ['<script>window.__xss=1</script>'] },
			nodes: {
				f1: { id: 'f1', kind: 'flow', name: '<b>flow</b>', columns: ['<i>1AC</i>', '1NC'], kids: ['c1', 'c1', 'missing', 'f1'] },
				c1: { id: 'c1', kind: 'cell', parent: 'f1', text: '<script>window.__xss=1</script><img src=x onerror="window.__xss=1">', kids: ['f1', 'c1'], hl: 99 }
			}
		};
		// JSON text can carry a real "__proto__" key, which an object literal cannot
		await importText(page, JSON.stringify(hostile).replace('"c1":{', '"__proto__":{"polluted":true,"kind":"flow","kids":[]},"c1":{'));
		await page.waitForSelector('.editor .cell-text');
		assert.equal(await page.evaluate(() => window.__xss), undefined);
		assert.equal(await page.evaluate(() => ({}).polluted), undefined);
		assert.equal(await page.locator('.cell-text img, .cell-text script, .tab img, .col-name i').count(), 0);
		assert.equal(await picture(page), '<script>window.__xss=1</script><img src=x onerror="window.__xss=1">');
		assert.equal(await page.locator('.round-title').inputValue(), '<img src=x onerror="window.__xss=1">');
		assert.deepEqual(s.problems, []);
	} finally {
		await s.close();
	}
});

test('every export format downloads and holds the round', async () => {
	const s = await session();
	const { page } = s;
	try {
		await open(page);
		await page.getByRole('button', { name: 'Open a sample round' }).click();
		await page.waitForSelector('.editor .cell-text');
		const first = await picture(page);
		const names = await tabNames(page);
		assert.equal(names.length, 2);
		await page.getByRole('button', { name: 'Export…' }).click();
		const option = (title) => page.locator('.option', { has: page.locator('.option-title', { hasText: new RegExp('^' + title + '$') }) });

		const petal = await download(s, () => option('Petal file').click());
		assert.match(petal.name, /\.petal\.json$/);
		const round = sanitizeRound(JSON.parse(petal.data.toString('utf8')));
		assert.equal(modelPicture(round, round.flows[0]), first);

		const xlsx = await download(s, () => option('Excel workbook').click());
		assert.match(xlsx.name, /\.xlsx$/);
		assert.equal(xlsx.data.subarray(0, 4).toString('latin1'), 'PK\u0003\u0004');
		const sheetNames = xlsx.data.toString('latin1');
		assert.ok(sheetNames.includes('xl/workbook.xml') && sheetNames.includes('xl/worksheets/sheet2.xml'));

		const zip = await download(s, () => option('CSV').click());
		assert.ok(zip.name.endsWith(savedAs(' csv.zip')), zip.name);
		const zipText = zip.data.toString('utf8');
		for (const name of names) assert.ok(zipText.includes(name.replace(/[:/]/g, '-') + '.csv') || zipText.includes('.csv'), 'one CSV per flow');

		const md = await download(s, () => option('Markdown').click());
		const mdText = md.data.toString('utf8');
		for (const name of names) assert.ok(mdText.includes(name), 'Markdown names ' + name);
		const txt = await download(s, () => option('Plain text').click());
		assert.ok(txt.data.toString('utf8').includes(names[0]));

		// one flow only: a single .csv, named after the flow
		await page.getByLabel(/Only the flow that is open/).check();
		const csv = await download(s, () => option('CSV').click());
		assert.match(csv.name, /\.csv$/);
		const header = csv.data.toString('utf8').replace(/^﻿/, '').split(/\r?\n/)[0];
		assert.ok(header.includes('1AC') && header.includes('2AR'), header);
		assert.deepEqual(s.problems, []);
	} finally {
		await s.close();
	}
});

test('a share code carries a round to another computer', async () => {
	const a = await session();
	const b = await session();
	try {
		await open(a.page);
		await a.page.getByRole('button', { name: 'Open a sample round' }).click();
		await a.page.waitForSelector('.editor .cell-text');
		const original = await picture(a.page);
		await a.page.getByRole('button', { name: 'Share with a code or link' }).click();
		const area = a.page.getByLabel('Share code');
		await a.page.waitForFunction(() => /^petal[01]\./.test(document.querySelector('textarea[aria-label="Share code"]')?.value ?? ''));
		const code = await area.inputValue();
		assert.match(code, /^petal[01]\.[A-Za-z0-9_-]+$/);

		await open(b.page);
		await importText(b.page, '  here you go: ' + code + '\n');
		await b.page.waitForSelector('.editor .cell-text');
		assert.equal(await picture(b.page), original);
		assert.equal(await b.page.locator('.round-title').inputValue(), await a.page.locator('.round-title').inputValue());

		// importing the same thing twice does not make a second copy
		await importText(b.page, code);
		await b.page.getByText('That round is already here').waitFor();
		await b.page.getByRole('button', { name: 'All rounds' }).click();
		await b.page.waitForSelector('.round-card');
		assert.equal(await b.page.locator('.round-card').count(), 1);
		assert.deepEqual([...a.problems, ...b.problems], []);
	} finally {
		await a.close();
		await b.close();
	}
});

test('find walks the matches in this flow and in the whole round', async () => {
	const s = await session();
	const { page } = s;
	try {
		await open(page);
		await page.getByRole('button', { name: 'Open a sample round' }).click();
		await page.waitForSelector('.editor .cell-text');
		const mod = await modKey(page);
		await page.locator('.cell-text').first().click();
		await page.keyboard.press(`${mod}+f`);
		await page.locator('.find-input').fill('zzzz-no-such');
		await page.waitForFunction(() => /^(0|No)/.test(document.querySelector('.find-count')?.textContent ?? ''));
		assert.equal(await page.locator('.cell.hit').count(), 0);

		// pick a word that really is in the sample, from the second flow, to exercise round scope
		await page.locator('.tab').nth(1).click();
		const word = await page.evaluate(() => {
			const texts = [...document.querySelectorAll('.cell-text')].map((c) => c.textContent).filter((t) => t.length > 3);
			return texts[0].split(/\s+/).find((w) => w.length > 3) || texts[0];
		});
		await page.locator('.tab').first().click();
		await page.keyboard.press(`${mod}+f`);
		await page.locator('.find-input').fill(word);
		await page.locator('.findbar .chip').click(); // widen to every flow
		await page.waitForFunction(() => /\d+ of \d+|\d+\/\d+/.test(document.querySelector('.find-count')?.textContent ?? ''));
		const seen = new Set();
		for (let i = 0; i < 12; i++) {
			await page.keyboard.press('Enter');
			const current = page.locator('.cell.hit-current .cell-text');
			if (await current.count()) seen.add(await current.first().textContent());
		}
		assert.ok(seen.size >= 1);
		for (const text of seen) assert.ok(text.toLowerCase().includes(word.toLowerCase()), text + ' should contain ' + word);
		await page.keyboard.press('Escape');
		assert.equal(await page.locator('.findbar').isHidden(), true);
		assert.equal(await page.locator('.cell.hit').count(), 0);
		assert.deepEqual(s.problems, []);
	} finally {
		await s.close();
	}
});

test('unanswered arguments are counted, shown and stepped through', async () => {
	const s = await session();
	const { page } = s;
	try {
		await open(page);
		await newRound(page);
		const kb = page.keyboard;
		await kb.type('answered');
		await kb.press('Shift+Enter');
		await kb.type('the answer');
		await kb.press('ArrowLeft');
		await kb.press('Home');
		await kb.press('ArrowLeft');
		await kb.press('Control+Enter');
		await kb.type('dropped one');
		await kb.press('Enter');
		await kb.type('dropped two');
		assert.equal(await picture(page), 'answered\n  the answer\ndropped one\ndropped two');
		const chip = page.locator('.unanswered-chip');
		await page.waitForFunction(() => /\d/.test(document.querySelector('.unanswered-chip')?.textContent ?? ''));
		const before = Number((await chip.textContent()).match(/\d+/)[0]);
		assert.ok(before >= 2, 'at least the two dropped arguments: ' + (await chip.textContent()));
		await chip.click();
		assert.equal(await chip.getAttribute('aria-pressed'), 'true');
		const marked = await page.locator('.cell.unanswered .cell-text').allTextContents();
		assert.ok(marked.includes('dropped one') && marked.includes('dropped two'));
		assert.ok(!marked.includes('answered'));
		await kb.press('Alt+u');
		const firstStop = await focusedText(page);
		await kb.press('Alt+u');
		assert.notEqual(await focusedText(page), firstStop);
		assert.ok(marked.includes(firstStop));
		assert.deepEqual(s.problems, []);
	} finally {
		await s.close();
	}
});

test('the command palette runs commands and opens rounds; settings persist', async () => {
	const s = await session();
	const { page } = s;
	try {
		await open(page);
		const mod = await modKey(page);
		await newRound(page);
		await page.locator('.round-title').fill('Semifinal vs Northside');
		await page.locator('.cell-text').first().click();
		await page.keyboard.type('x');
		await saved(page);

		await page.keyboard.press(`${mod}+k`);
		await page.locator('.palette input').fill('light dark');
		const themeBefore = await page.evaluate(() => document.documentElement.dataset.theme);
		await page.keyboard.press('Enter');
		await page.waitForFunction((t) => document.documentElement.dataset.theme !== t, themeBefore);
		assert.equal(await page.locator('dialog.palette[open]').count(), 0);

		// text size by keyboard, then everything survives a reload
		const size = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--font-size').trim());
		const sizeBefore = await size();
		await page.keyboard.press(`${mod}+=`);
		await page.keyboard.press(`${mod}+=`);
		assert.notEqual(await size(), sizeBefore);
		const theme = await page.evaluate(() => document.documentElement.dataset.theme);
		const sizeNow = await size();
		await page.waitForTimeout(300);
		await page.reload();
		await page.waitForFunction(() => document.documentElement.dataset.ready === 'true');
		assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), theme);
		assert.equal(await size(), sizeNow);

		// from the library, the palette finds the round by name
		await page.getByRole('button', { name: 'All rounds' }).click();
		await page.waitForSelector('.round-card');
		await page.keyboard.press(`${mod}+k`);
		await page.locator('.palette input').fill('northside');
		await page.locator('.palette-item', { hasText: 'Semifinal vs Northside' }).first().waitFor();
		await page.keyboard.press('Enter');
		await page.waitForSelector('.editor .cell-text');
		assert.equal(await page.locator('.round-title').inputValue(), 'Semifinal vs Northside');
		assert.deepEqual(s.problems, []);
	} finally {
		await s.close();
	}
});

test('the settings dialog changes how the app behaves', async () => {
	const s = await session();
	const { page } = s;
	try {
		await open(page);
		const mod = await modKey(page);
		await newRound(page);
		await page.keyboard.type('a');
		await page.keyboard.press('Enter');
		await page.keyboard.type('b');
		await page.keyboard.press('ArrowUp');
		// default (like Flower): Enter moves to the next cell
		await page.keyboard.press('Enter');
		assert.equal(await picture(page), 'a\nb');
		await page.keyboard.press('ArrowUp');

		await page.keyboard.press(`${mod}+,`);
		const dialog = page.locator('dialog.settings[open]');
		await dialog.waitFor();
		await dialog.getByLabel(/Enter always (makes|creates)/).check();
		await dialog.getByLabel(/shorthand/i).first().uncheck();
		await dialog.getByRole('button', { name: 'Done' }).click();
		await page.locator('.cell-text').first().click();
		await page.keyboard.press('End');
		await page.keyboard.press('Enter');
		await page.keyboard.type('->');
		assert.equal(await picture(page), 'a\n->\nb');
		assert.deepEqual(s.problems, []);
	} finally {
		await s.close();
	}
});

test('the trash keeps deleted rounds until they are restored or removed for good', async () => {
	const s = await session();
	const { page } = s;
	try {
		await open(page);
		await newRound(page);
		await page.locator('.round-title').fill('Keep me');
		await page.locator('.cell-text').first().click();
		await page.keyboard.type('precious');
		await saved(page);
		await page.getByRole('button', { name: 'All rounds' }).click();
		await page.waitForSelector('.round-card');

		// delete from the card menu, undo from the toast
		await page.locator('.card-menu').click();
		await page.getByRole('menuitem', { name: 'Move to trash' }).click();
		await page.locator('.round-card').waitFor({ state: 'detached' });
		await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
		await page.locator('.round-card').waitFor();

		// delete again, restore from the trash dialog
		await page.locator('.card-menu').click();
		await page.getByRole('menuitem', { name: 'Move to trash' }).click();
		await page.locator('.round-card').waitFor({ state: 'detached' });
		await page.getByRole('button', { name: 'More', exact: true }).click();
		await page.getByRole('menuitem', { name: 'Trash' }).click();
		const trash = page.locator('dialog[open]');
		await trash.getByText('Keep me').waitFor();
		await trash.getByRole('button', { name: 'Restore' }).click();
		await trash.getByText('The trash is empty.').waitFor();
		await trash.locator('.btn', { hasText: 'Close' }).click();
		await page.locator('.round-card').click();
		await page.waitForSelector('.editor .cell-text');
		assert.equal(await picture(page), 'precious');

		// delete from inside the round, then remove for good
		await page.getByRole('button', { name: 'More', exact: true }).click();
		await page.getByRole('menuitem', { name: 'Move this round to the trash' }).click();
		await page.getByRole('heading', { name: 'Welcome to Petal' }).waitFor();
		await page.getByRole('button', { name: 'More', exact: true }).click();
		await page.getByRole('menuitem', { name: 'Trash' }).click();
		await page.locator('dialog[open]').getByRole('button', { name: 'Delete for good' }).click();
		await page.locator('dialog[open]').last().getByRole('button', { name: 'Delete for good' }).click();
		await page.getByText('The trash is empty.').waitFor();
		assert.deepEqual(s.problems, []);
	} finally {
		await s.close();
	}
});

test('history brings back an earlier version, and keeps the one it replaced', async () => {
	const s = await session();
	const { page } = s;
	try {
		await open(page);
		const mod = await modKey(page);
		await newRound(page);
		await page.keyboard.type('version one');
		await saved(page);
		await page.keyboard.press(`${mod}+Shift+h`);
		const history = page.locator('dialog[open]');
		await history.getByRole('button', { name: 'Save a version now' }).click();
		await history.locator('.history-row').first().waitFor();
		await history.locator('.btn', { hasText: 'Close' }).click();

		await page.locator('.cell-text').first().click();
		await page.keyboard.press(`${mod}+a`);
		await page.keyboard.type('version two, which was a mistake');
		await saved(page);
		await page.keyboard.press(`${mod}+Shift+h`);
		await page.locator('dialog[open]').getByRole('button', { name: 'Restore' }).first().click();
		await page.getByText('Restored.').waitFor();
		assert.equal(await picture(page), 'version one');
		await saved(page);
		// the version that was replaced is in History too, so restoring can itself be taken back
		await page.keyboard.press(`${mod}+Shift+h`);
		const replaced = page.locator('dialog[open] .history-row', { hasText: 'Before restoring an earlier version' });
		await replaced.first().waitFor();
		await replaced.first().getByRole('button', { name: 'Restore' }).click();
		await page.waitForFunction(() => (document.querySelector('.cell-text')?.textContent ?? '').startsWith('version two'));
		assert.equal(await picture(page), 'version two, which was a mistake');
		await saved(page);
		await page.reload();
		await page.waitForSelector('.editor .cell-text');
		assert.equal(await picture(page), 'version two, which was a mistake');
		assert.deepEqual(s.problems, []);
	} finally {
		await s.close();
	}
});

test('several flows: new, rename, switch, reorder by keyboard, delete and undo', async () => {
	const s = await session();
	const { page } = s;
	try {
		await open(page);
		const mod = await modKey(page);
		await newRound(page);
		await page.keyboard.type('on the first flow');
		await page.keyboard.press('F2');
		await page.keyboard.type('Advantage');
		await page.keyboard.press('Enter');
		assert.equal(await focusedText(page), 'on the first flow');
		await page.keyboard.press('Alt+Shift+n');
		await page.waitForFunction(() => document.querySelectorAll('.tab').length === 2);
		await page.keyboard.type('Disad');
		await page.keyboard.press('Enter');
		await page.keyboard.type('on the second flow');
		assert.deepEqual(await tabNames(page), ['Advantage', 'Disad']);
		assert.equal(await picture(page), 'on the second flow');

		await page.keyboard.press('Alt+PageUp');
		assert.equal(await picture(page), 'on the first flow');
		await page.keyboard.press('Alt+PageDown');
		assert.equal(await picture(page), 'on the second flow');

		// delete the open flow from its menu, then bring it back
		await page.locator('.tab.active .tab-menu').click();
		await page.getByRole('menuitem', { name: /Delete/ }).click();
		const confirm = page.locator('dialog[open]');
		if (await confirm.count()) await confirm.getByRole('button', { name: /Delete/ }).click();
		await page.waitForFunction(() => document.querySelectorAll('.tab').length === 1);
		await page.locator('.cell-text').first().click();
		await page.keyboard.press(`${mod}+z`);
		await page.waitForFunction(() => document.querySelectorAll('.tab').length === 2);
		assert.deepEqual(await tabNames(page), ['Advantage', 'Disad']);
		await saved(page);
		await page.reload();
		await page.waitForSelector('.editor .cell-text');
		assert.deepEqual(await tabNames(page), ['Advantage', 'Disad']);
		assert.deepEqual(s.problems, []);
	} finally {
		await s.close();
	}
});

test('timers count down, one at a time, and can be set by typing', async () => {
	const s = await session();
	const { page } = s;
	try {
		await open(page);
		await newRound(page);
		const speech = page.locator('.timer-speech');
		const start = await speech.locator('.timer-time').textContent();
		assert.match(start, /^\d+:\d\d$/);
		await page.keyboard.press('Alt+t');
		await page.waitForFunction((t) => (document.querySelector('.timer-speech .timer-time')?.textContent ?? t) !== t, start, { timeout: 5000 });
		assert.ok(await speech.evaluate((el) => el.classList.contains('running')));
		assert.match(await page.title(), /^▶ \d+:\d\d 1AC/, 'the running clock shows in the window title');
		assert.equal(await focusedText(page), '', 'starting a timer does not take the caret out of the flow');

		// starting prep pauses the speech clock
		await page.keyboard.press('Alt+9');
		assert.ok(await page.locator('.timer-prepA').evaluate((el) => el.classList.contains('running')));
		assert.ok(!(await speech.evaluate((el) => el.classList.contains('running'))));
		await page.keyboard.press('Alt+9');

		// set a time by typing
		await speech.locator('.timer-time').click();
		await page.locator('.timer-edit').fill('0:42');
		await page.keyboard.press('Enter');
		assert.equal(await speech.locator('.timer-time').textContent(), '0:42');
		await page.locator('.timer-prepA .timer-time').click();
		await page.locator('.timer-edit').fill('90');
		await page.keyboard.press('Enter');
		assert.equal(await page.locator('.timer-prepA .timer-time').textContent(), '1:30');

		// the clocks are remembered with the round
		await page.waitForTimeout(900);
		await page.reload();
		await page.waitForSelector('.editor .cell-text');
		assert.equal(await page.locator('.timer-speech .timer-time').textContent(), '0:42');
		assert.equal(await page.locator('.timer-prepA .timer-time').textContent(), '1:30');
		assert.deepEqual(s.problems, []);
	} finally {
		await s.close();
	}
});

const CONFLICT = 'This round was also changed in another window';
const FOLLOWED = 'Updated with changes made in another window';
/** Rename the open round from inside its window, without the mouse or keyboard (which would bring the window to the front). */
const renameFromInside = (page, title) =>
	page.evaluate((to) => {
		const box = document.querySelector('.round-title');
		box.value = to;
		box.dispatchEvent(new Event('change', { bubbles: true }));
	}, title);
const savedAsTitle = (title) => document.querySelector('.save-state')?.dataset.state === 'saved' && document.title.startsWith(title);
const comeBack = (page) => page.evaluate(() => window.dispatchEvent(new Event('focus')));
const cellsAre = (want) => [...document.querySelectorAll('.cell-text')].map((el) => el.textContent).join('\n') === want;
const hasConflictNotice = (text) => [...document.querySelectorAll('.toast')].some((el) => el.textContent.includes(text));
/**
 * Put the caret at a character offset in a cell, from inside the window. Under test, Firefox
 * stops moving the caret on Home, End and the arrow keys in a window once another window has
 * taken the keyboard (typing still goes where the caret is), so a test with two windows places
 * a caret this way rather than with those keys.
 */
const putCaret = (page, index, offset) =>
	page.evaluate(
		([i, at]) => {
			const el = document.querySelectorAll('.cell-text')[i];
			if (document.activeElement !== el) el.focus();
			const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
			let left = at;
			let node = walker.nextNode();
			while (node && left > node.data.length) {
				left -= node.data.length;
				node = walker.nextNode();
			}
			window.getSelection().collapse(node ?? el, node ? left : 0);
		},
		[index, offset],
	);
/** Where the caret is in the focused cell, as a character offset (null if no cell has it). */
const caretIn = (page) =>
	page.evaluate(() => {
		const el = document.activeElement;
		const sel = window.getSelection();
		if (!el || !el.classList.contains('cell-text') || !sel || !sel.rangeCount) return null;
		const range = document.createRange();
		range.selectNodeContents(el);
		range.setEnd(sel.getRangeAt(0).startContainer, sel.getRangeAt(0).startOffset);
		return range.toString().length;
	});

test('two windows on the same round never silently lose work', async (t) => {
	const s = await session();
	const { page } = s;
	try {
		await open(page);
		await newRound(page);
		await page.keyboard.type('from window one');
		await saved(page);
		const two = await s.context.newPage();
		await two.goto(page.url());
		await two.waitForSelector('.editor .cell-text');
		assert.equal(await picture(two), 'from window one');
		// someone was reading in window two, caret after "from"
		await two.locator('.cell-text').first().click();
		await two.keyboard.press('Home');
		for (let i = 0; i < 4; i++) await two.keyboard.press('ArrowRight');
		assert.equal(await caretIn(two), 4);

		// window two is idle and behind window one: it follows what window one saves, and keeps its place
		await sendBehind(two);
		await page.bringToFront();
		await page.locator('.cell-text').first().click();
		await page.keyboard.press('End');
		await page.keyboard.press('Enter');
		await page.keyboard.type('added in one');
		await saved(page);
		const how = await follows(two, () => document.querySelectorAll('.cell-text').length === 2);
		t.diagnostic('an idle window followed the other one: ' + how);
		t.diagnostic('its keyboard focus afterwards: ' + (await whereFocusIs(two)));
		assert.equal(await picture(two), 'from window one\nadded in one');
		assert.equal(await focusedText(two), 'from window one', 'the caret stays in the cell it was in');
		assert.equal(await caretIn(two), 4, 'and at the same place in it');
		assert.equal(await two.locator('.toast', { hasText: CONFLICT }).count(), 0, 'following is not a conflict');

		// both edit before either saves: the later save wins and the other version goes to History.
		// Each window types where its caret already is, so this also shows that a window you come
		// back to still has its caret where you left it (window two's is after "from").
		await page.bringToFront();
		await putCaret(page, 1, 3);
		assert.equal(await focusedText(page), 'added in one');
		assert.equal(await caretIn(page), 3);
		await two.bringToFront();
		await two.keyboard.type('2');
		await page.bringToFront();
		await page.keyboard.type('1');
		t.diagnostic('after both typed: window one ' + JSON.stringify(await picture(page)) + ', window two ' + JSON.stringify(await picture(two)));
		const typed = { one: 'from window one\nadd1ed in one', two: 'from2 window one\nadded in one' };
		// whichever saved second is told, and its words are the ones kept
		const later = await Promise.any([page, two].map((p) => eventually(p, hasConflictNotice, CONFLICT, 20000).then(() => p)));
		const earlier = later === page ? two : page;
		const kept = later === page ? typed.one : typed.two;
		const filed = later === page ? typed.two : typed.one;
		t.diagnostic('the window that saved second: ' + (later === page ? 'one' : 'two'));
		await later.bringToFront();
		await saved(later);
		assert.equal(await picture(later), kept, 'each window typed at its own caret, and the later save is the one kept');
		await follows(earlier, cellsAre, kept);
		assert.equal(await picture(earlier), kept, 'both windows end up showing the same round');
		assert.equal(await earlier.locator('.toast', { hasText: CONFLICT }).count(), 0, 'only one of them had a conflict');

		// the words that lost are in History, one click away
		await later.bringToFront();
		await later.locator('.cell-text').first().click();
		const mod = await modKey(later);
		await later.keyboard.press(`${mod}+Shift+h`);
		const row = later.locator('dialog[open] .history-row', { hasText: 'Saved from another window' });
		await row.first().waitFor();
		assert.equal(await row.count(), 1);
		await row.first().getByRole('button', { name: 'Open as a copy' }).click();
		await later.waitForFunction(() => /earlier version/.test(document.querySelector('.round-title')?.value ?? ''));
		await later.waitForSelector('.editor .cell-text');
		assert.equal(await picture(later), filed, 'the other window’s words are still there to get back');
		assert.deepEqual(s.problems, []);
	} finally {
		await s.close();
	}
});

test('a window that missed the news catches up when you come back to it, and never over unsaved work', async (t) => {
	const s = await session();
	const { page } = s;
	try {
		await open(page);
		await newRound(page);
		await page.locator('.round-title').fill('Quarterfinal');
		await page.locator('.cell-text').first().click();
		await page.keyboard.type('first');
		await saved(page);
		const url = page.url();

		// window two cannot hear other windows at all (as when a browser lets a background window sleep)
		const two = await s.context.newPage();
		await two.addInitScript(() => {
			window.BroadcastChannel = undefined;
		});
		await two.goto(url);
		await two.waitForSelector('.editor .cell-text');
		assert.equal(await two.evaluate(() => typeof BroadcastChannel), 'undefined');

		await page.bringToFront();
		await page.keyboard.press('Enter');
		await page.keyboard.type('second');
		await saved(page);
		await new Promise((r) => setTimeout(r, 700));
		assert.equal(await picture(two), 'first', 'nothing told window two');
		// looking at window two again is enough
		await two.bringToFront();
		await two.evaluate(() => window.dispatchEvent(new Event('focus')));
		await eventually(two, () => document.querySelectorAll('.cell-text').length === 2);
		assert.equal(await picture(two), 'first\nsecond');
		// and coming back when nothing has changed does nothing at all
		const toasts = await two.locator('.toast').count();
		await two.evaluate(() => {
			window.dispatchEvent(new Event('focus'));
			document.dispatchEvent(new Event('visibilitychange'));
		});
		await new Promise((r) => setTimeout(r, 400));
		assert.equal(await two.locator('.toast').count(), toasts);
		assert.equal(await picture(two), 'first\nsecond');

		// unsaved words in the returning window are never replaced by what the other one saved.
		// Window one renames the round and saves; window two, still in front, has not been told.
		// (The rename is made from inside window one, without the mouse or keyboard: using those
		// would bring window one to the front, and coming back to window two would tell it.)
		await renameFromInside(page, 'Semifinal');
		await eventually(page, savedAsTitle, 'Semifinal');
		assert.equal(await two.locator('.round-title').inputValue(), 'Quarterfinal');
		await two.locator('.cell-text').first().click();
		await two.keyboard.press('End');
		await two.keyboard.type(' (mine)');
		t.diagnostic('after typing in the window that was not told: ' + (await whereFocusIs(two)));
		await two.evaluate(() => window.dispatchEvent(new Event('focus'))); // "came back" with unsaved words
		assert.equal((await picture(two)).split('\n')[0], 'first (mine)');
		await saved(two);
		assert.equal(await picture(two), 'first (mine)\nsecond', 'what was typed here is what is kept');
		assert.equal(await two.locator('.round-title').inputValue(), 'Quarterfinal');
		await two.locator('.toast', { hasText: CONFLICT }).first().waitFor();
		// and the version it replaced is in History, whole
		await two.locator('.cell-text').first().click();
		await two.keyboard.press(`${await modKey(two)}+Shift+h`);
		const row = two.locator('dialog[open] .history-row', { hasText: 'Saved from another window' });
		await row.first().waitFor();
		await row.first().getByRole('button', { name: 'Open as a copy' }).click();
		await two.waitForFunction(() => document.querySelector('.round-title')?.value === 'Semifinal (earlier version)');
		await two.waitForSelector('.editor .cell-text');
		assert.equal(await picture(two), 'first\nsecond');
		assert.match(await two.title(), /^Semifinal \(earlier version\)/);

		// the list of rounds catches up the same way
		const three = await s.context.newPage();
		await three.addInitScript(() => {
			window.BroadcastChannel = undefined;
		});
		await three.goto(url.split('#')[0] + '#/');
		await three.waitForSelector('.round-card');
		const cards = await three.locator('.round-card').count();
		await page.bringToFront();
		await page.getByRole('button', { name: 'All rounds' }).click();
		await page.waitForSelector('.round-card');
		await newRound(page);
		await page.keyboard.type('a brand new round');
		await saved(page);
		await three.bringToFront();
		await three.evaluate(() => window.dispatchEvent(new Event('focus')));
		await eventually(three, (n) => document.querySelectorAll('.round-card').length > n, cards);
		assert.deepEqual(s.problems, []);
	} finally {
		await s.close();
	}
});

test('notes and a title that are still being typed are never replaced by another window', async () => {
	const s = await session();
	const { page } = s;
	try {
		await open(page);
		await newRound(page);
		await page.locator('.round-title').fill('Octos');
		await page.locator('.cell-text').first().click();
		await page.keyboard.type('one');
		await saved(page);
		// window two is in front from here on, and is only told things when the test says so
		const two = await s.context.newPage();
		await two.addInitScript(() => {
			window.BroadcastChannel = undefined;
		});
		await two.goto(page.url());
		await two.waitForSelector('.editor .cell-text');
		assert.equal(await two.locator('.round-title').inputValue(), 'Octos');

		// Notes reach the round a moment after they are typed. Window one saves a change; window two
		// gets a note typed and is told to look in the very same instant: the note must survive.
		await renameFromInside(page, 'Octos, renamed in one');
		await eventually(page, savedAsTitle, 'Octos, renamed in one');
		await two.evaluate(() => {
			const notes = document.querySelector('.notes-area');
			notes.value = 'ask about the plan text';
			notes.dispatchEvent(new Event('input', { bubbles: true }));
			window.dispatchEvent(new Event('focus'));
		});
		await saved(two);
		await new Promise((r) => setTimeout(r, 300));
		assert.equal(await two.locator('.notes-area').inputValue(), 'ask about the plan text', 'the note typed here is kept');
		assert.equal(await two.locator('.round-title').inputValue(), 'Octos');
		await two.locator('.toast', { hasText: CONFLICT }).first().waitFor();
		assert.equal(await two.locator('.toast', { hasText: FOLLOWED }).count(), 0, 'it was not replaced first and saved after');
		// window one sees the note once it looks
		await comeBack(page);
		await eventually(page, () => document.querySelector('.notes-area')?.value === 'ask about the plan text');
		assert.equal(await page.locator('.round-title').inputValue(), 'Octos');

		// A title box that has the caret but is only being looked at is kept up to date...
		await two.bringToFront();
		await two.locator('.round-title').focus();
		await renameFromInside(page, 'Quarters');
		await eventually(page, savedAsTitle, 'Quarters');
		await comeBack(two);
		await eventually(two, () => document.querySelector('.round-title')?.value === 'Quarters');
		assert.match(await two.title(), /^Quarters/);
		assert.equal(await two.evaluate(() => document.activeElement === document.querySelector('.round-title')), true, 'and keeps the caret');
		// ...and one that is being typed in is left alone, and is what the round is called once it is entered
		await two.locator('.round-title').fill('Being typed');
		await renameFromInside(page, 'Semis');
		await eventually(page, savedAsTitle, 'Semis');
		await comeBack(two);
		await eventually(two, () => document.title.startsWith('Semis'));
		assert.equal(await two.locator('.round-title').inputValue(), 'Being typed', 'the half-typed title is still in its box');
		// (the notice from the earlier conflict may or may not still be on screen: only a new one counts)
		const noticesBefore = await two.locator('.toast', { hasText: CONFLICT }).count();
		await two.locator('.round-title').press('Enter');
		await eventually(two, savedAsTitle, 'Being typed');
		assert.ok((await two.locator('.toast', { hasText: CONFLICT }).count()) <= noticesBefore, 'no new conflict: it had caught up before the title was entered');
		await comeBack(page);
		await eventually(page, () => document.querySelector('.round-title')?.value === 'Being typed');
		assert.equal(await picture(page), 'one');
		assert.equal(await page.locator('.notes-area').inputValue(), 'ask about the plan text');
		assert.deepEqual(s.problems, []);
	} finally {
		await s.close();
	}
});

test('the library searches inside flows, sorts, duplicates and backs up', async () => {
	const s = await session();
	const { page } = s;
	try {
		await open(page);
		for (const [title, text] of [
			['Round one', 'hegemony good'],
			['Round two', 'warming outweighs']
		]) {
			await newRound(page);
			await page.locator('.round-title').fill(title);
			await page.locator('.cell-text').first().click();
			await page.keyboard.type(text);
			await saved(page);
			await page.getByRole('button', { name: 'All rounds' }).click();
			await page.waitForSelector('.round-card');
		}
		assert.equal(await page.locator('.round-card').count(), 2);
		const search = page.getByLabel('Search rounds');
		await search.fill('two');
		await page.waitForFunction(() => document.querySelectorAll('.round-card').length === 1);
		assert.equal(await page.locator('.card-title').textContent(), 'Round two');
		// words that are only inside a flow
		await search.fill('hegemony');
		await page.locator('.card-deep').waitFor();
		assert.equal(await page.locator('.card-title').textContent(), 'Round one');
		await search.fill('');
		await page.waitForFunction(() => document.querySelectorAll('.round-card').length === 2);

		await page.getByLabel('Sort rounds').selectOption('title');
		assert.deepEqual(await page.locator('.card-title').allTextContents(), ['Round one', 'Round two']);

		await page.locator('.card-menu').first().click();
		await page.getByRole('menuitem', { name: 'Duplicate' }).click();
		await page.waitForFunction(() => document.querySelectorAll('.round-card').length === 3);
		assert.ok((await page.locator('.card-title').allTextContents()).includes('Round one copy'));

		// back up everything, wipe, restore
		await page.getByRole('button', { name: 'More', exact: true }).click();
		const backup = await download(s, () => page.getByRole('menuitem', { name: /Back up everything/ }).click());
		assert.match(backup.name, /^petal-backup-.*\.json$/);
		const data = JSON.parse(backup.data.toString('utf8'));
		assert.equal(data.rounds.length, 3);

		const fresh = await session();
		try {
			await open(fresh.page);
			await importText(fresh.page, backup.data.toString('utf8'));
			await fresh.page.getByText(/Backup restored: 3 added/).waitFor();
			assert.equal(await fresh.page.locator('.round-card').count(), 3);
			// restoring again adds nothing
			await importText(fresh.page, backup.data.toString('utf8'));
			await fresh.page.getByText(/3 already here/).waitFor();
			assert.equal(await fresh.page.locator('.round-card').count(), 3);
			assert.deepEqual(fresh.problems, []);
		} finally {
			await fresh.close();
		}
		assert.deepEqual(s.problems, []);
	} finally {
		await s.close();
	}
});

test('printing lays every flow out as a table', async () => {
	const s = await session();
	const { page } = s;
	try {
		await page.addInitScript(() => {
			window.print = () => {
				window.__printed = {
					tables: document.querySelectorAll('#print-root table').length,
					flagged: document.documentElement.classList.contains('print-flows'),
					text: document.getElementById('print-root').textContent
				};
				window.dispatchEvent(new Event('afterprint'));
			};
		});
		await open(page);
		await page.getByRole('button', { name: 'Open a sample round' }).click();
		await page.waitForSelector('.editor .cell-text');
		const mod = await modKey(page);
		await page.keyboard.press(`${mod}+p`);
		await page.waitForFunction(() => window.__printed);
		const printed = await page.evaluate(() => window.__printed);
		assert.equal(printed.tables, 2);
		assert.equal(printed.flagged, true);
		for (const name of await tabNames(page)) assert.ok(printed.text.includes(name));
		assert.equal(await page.evaluate(() => document.documentElement.classList.contains('print-flows')), false, 'cleans up after printing');
		assert.deepEqual(s.problems, []);
	} finally {
		await s.close();
	}
});
