// Flowing with the keyboard, in a real browser, against the real built file.

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { session, open, newRound, picture, focusedText, modKey, saved, closeBrowser, FILE_URL } from './helpers.mjs';

after(closeBrowser);

test('the app starts from a file with nothing in the console and its self-test passes', async () => {
	const s = await session();
	try {
		await s.page.goto(FILE_URL + '#selftest');
		await s.page.waitForFunction(() => ['pass', 'fail'].includes(document.documentElement.dataset.selftestAsync), null, { timeout: 15000 });
		const result = await s.page.evaluate(() => ({ sync: document.documentElement.dataset.selftest, async: document.documentElement.dataset.selftestAsync, text: document.querySelector('.selftest-list').textContent }));
		assert.equal(result.sync, 'pass', result.text);
		assert.equal(result.async, 'pass', result.text);
		await s.page.goto('about:blank');
		await open(s.page);
		await assert.doesNotReject(s.page.getByRole('heading', { name: 'Welcome to Petal' }).waitFor());
		assert.deepEqual(s.problems, []);
	} finally {
		await s.close();
	}
});

test('Flower keyboard model: enter, respond, above, next-parent, tab, arrows', async () => {
	const s = await session();
	const { page } = s;
	try {
		await open(page);
		await newRound(page);
		const kb = page.keyboard;
		await kb.type('a1');
		await kb.press('Enter');
		await kb.type('a2');
		await kb.press('Enter');
		await kb.type('a3');
		assert.equal(await picture(page), 'a1\na2\na3');

		// Enter on a cell that has a next sibling moves to it instead of making a new one
		await kb.press('ArrowUp');
		await kb.press('ArrowUp');
		assert.equal(await focusedText(page), 'a1');
		await kb.press('Enter');
		assert.equal(await focusedText(page), 'a2');
		assert.equal(await picture(page), 'a1\na2\na3');

		// Shift+Enter responds in the next speech; a second response goes below the first
		await kb.press('ArrowUp');
		await kb.press('Shift+Enter');
		await kb.type('b1');
		await kb.press('Enter');
		await kb.type('b2');
		assert.equal(await picture(page), 'a1\n  b1\n  b2\na2\na3');

		// Alt+Enter adds above
		await kb.press('Alt+Enter');
		await kb.type('b1.5');
		assert.equal(await picture(page), 'a1\n  b1\n  b1.5\n  b2\na2\na3');

		// Alt+Shift+Enter answers the next argument of the previous speech
		await kb.press('Alt+Shift+Enter');
		await kb.type('answers a2');
		assert.equal(await picture(page), 'a1\n  b1\n  b1.5\n  b2\na2\n  answers a2\na3');

		// Left goes to the argument being answered (caret must be at the start), right comes back
		await kb.press('Home');
		await kb.press('ArrowLeft');
		assert.equal(await focusedText(page), 'a2');
		await kb.press('End');
		await kb.press('ArrowRight');
		assert.equal(await focusedText(page), 'answers a2');

		// Up/down walk the column across parents
		await kb.press('ArrowUp');
		assert.equal(await focusedText(page), 'b2');
		await kb.press('ArrowDown');
		assert.equal(await focusedText(page), 'answers a2');

		// Tab and Shift+Tab walk the group
		await kb.press('ArrowUp');
		await kb.press('Shift+Tab');
		assert.equal(await focusedText(page), 'b1.5');
		await kb.press('Tab');
		assert.equal(await focusedText(page), 'b2');

		// arrow keys inside text move the caret, not the cell
		await kb.press('ArrowLeft');
		assert.equal(await focusedText(page), 'b2');
		await kb.type('!');
		assert.equal(await focusedText(page), 'b!2');
		assert.deepEqual(s.problems, []);
	} finally {
		await s.close();
	}
});

test('Home and End move within the cell, on a Mac keyboard too', async () => {
	// A Mac's own behaviour for these keys is to scroll the page; Petal handles them itself there.
	// Run as the browser is, and again with the browser saying it is on a Mac.
	for (const asMac of [false, true]) {
		const s = await session();
		const { page } = s;
		try {
			if (asMac) await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'platform', { get: () => 'MacIntel' }));
			await open(page);
			await newRound(page);
			if (asMac) assert.equal(await modKey(page), 'Meta', 'the app sees a Mac');
			const kb = page.keyboard;
			await kb.type('middle');
			await kb.press('Home');
			await kb.type('start ');
			assert.equal(await focusedText(page), 'start middle');
			await kb.press('End');
			await kb.type(' end');
			assert.equal(await focusedText(page), 'start middle end');
			// Shift selects to the end of the line; typing replaces the selection
			await kb.press('Home');
			for (let i = 0; i < 6; i++) await kb.press('ArrowRight');
			await kb.press('Shift+End');
			await kb.type('over');
			assert.equal(await focusedText(page), 'start over');
			await kb.press('Shift+Home');
			await kb.type('all new');
			assert.equal(await focusedText(page), 'all new');
			// and at the start of the text, Left still goes to the argument being answered
			await kb.press('Shift+Enter');
			await kb.type('reply');
			await kb.press('Home');
			await kb.press('ArrowLeft');
			assert.equal(await focusedText(page), 'all new');
			assert.deepEqual(s.problems, []);
		} finally {
			await s.close();
		}
	}
});

test('formatting, extend, move, duplicate, delete, and exact undo/redo', async () => {
	const s = await session();
	const { page } = s;
	try {
		await open(page);
		await newRound(page);
		const mod = await modKey(page);
		const kb = page.keyboard;
		await kb.type('claim');
		await kb.press(`${mod}+b`);
		await kb.press('Shift+Enter');
		await kb.type('answer');
		await kb.press(`${mod}+Shift+x`);
		await kb.press('Alt+2');
		assert.equal(await picture(page), 'claim *b\n  answer *x *h2');
		await kb.press('Alt+0');
		assert.equal(await picture(page), 'claim *b\n  answer *x');

		// extend: an arrow in the next speech and a cell after it
		await kb.press('ArrowLeft');
		await kb.press('Home');
		await kb.press('ArrowLeft');
		assert.equal(await focusedText(page), 'claim');
		await kb.press(`${mod}+e`);
		await kb.type('extended');
		assert.equal(await picture(page), 'claim *b\n  (ext)\n    extended\n  answer *x');

		// duplicate the whole argument, then move the copy up
		await kb.press('ArrowLeft');
		await kb.press('Home');
		await kb.press('ArrowLeft');
		assert.equal(await focusedText(page), 'claim');
		await kb.press(`${mod}+d`);
		const doubled = 'claim *b\n  (ext)\n    extended\n  answer *x';
		assert.equal(await picture(page), doubled + '\n' + doubled);
		await kb.type(' two');
		await kb.press('Alt+ArrowUp');
		assert.equal((await picture(page)).split('\n')[0], 'claim two *b');

		// fold hides the responses and shows how many
		await kb.press('Control+l');
		assert.equal((await picture(page)).split('\n')[0], 'claim two *b *f');
		assert.equal(await page.locator('.node.folded > .cell .fold-btn').first().textContent(), '+3');
		await kb.press('Control+l');

		// delete with its responses, then undo everything back to an empty flow and redo it all
		await kb.press(`${mod}+Backspace`);
		assert.equal(await picture(page), doubled);
		const final = await picture(page);
		for (let i = 0; i < 40; i++) await kb.press(`${mod}+z`);
		assert.equal(await picture(page), '');
		for (let i = 0; i < 40; i++) await kb.press(`${mod}+Shift+z`);
		assert.equal(await picture(page), final);
		assert.deepEqual(s.problems, []);
	} finally {
		await s.close();
	}
});

test('backspace removes an empty cell; typing is one undo step per cell', async () => {
	const s = await session();
	const { page } = s;
	try {
		await open(page);
		await newRound(page);
		const mod = await modKey(page);
		const kb = page.keyboard;
		await kb.type('first words here');
		await kb.press('Enter');
		await kb.type('x');
		await kb.press('Backspace');
		assert.equal(await picture(page), 'first words here\n');
		await kb.press('Backspace');
		assert.equal(await picture(page), 'first words here');
		assert.equal(await focusedText(page), 'first words here');
		// the last cell of a flow is never removed
		await kb.press(`${mod}+a`);
		await kb.press('Backspace');
		await kb.press('Backspace');
		await kb.press('Backspace');
		assert.equal(await picture(page), '');
		assert.equal(await page.locator('.cell-text').count(), 1);
		await kb.press(`${mod}+z`);
		assert.equal(await picture(page), 'first words here', 'the whole phrase comes back in one step');
		assert.deepEqual(s.problems, []);
	} finally {
		await s.close();
	}
});

test('shorthand, pasting lists, and pasted markup stays text', async () => {
	const s = await session({ context: { permissions: BROWSER_CLIPBOARD } });
	const { page } = s;
	try {
		await open(page);
		await newRound(page);
		const kb = page.keyboard;
		await kb.type('econ -> war');
		assert.equal(await focusedText(page), 'econ → war');
		await kb.type(' savvy vv');
		assert.equal(await focusedText(page), 'econ → war savvy ↓');

		// paste several lines into an empty cell: one cell per line
		await kb.press('Enter');
		await paste(page, 'one\ntwo\r\n\n  three  ');
		assert.equal(await picture(page), 'econ → war savvy ↓\none\ntwo\nthree');
		assert.equal(await focusedText(page), 'three');

		// paste into a cell that has text: joined on one line, and HTML is never interpreted
		await paste(page, ' <img src=x onerror="window.__xss=1">\n<b>bold</b>', '<img src=x onerror="window.__xss=1"><b>bold</b>');
		assert.equal(await focusedText(page), 'three <img src=x onerror="window.__xss=1"> <b>bold</b>');
		assert.equal(await page.locator('.cell-text img, .cell-text b').count(), 0);
		assert.equal(await page.evaluate(() => window.__xss), undefined);
		assert.deepEqual(s.problems, []);
	} finally {
		await s.close();
	}
});

test('work is saved without asking and survives a reload, even an abrupt one', async () => {
	const s = await session();
	const { page } = s;
	try {
		await open(page);
		await newRound(page);
		await page.keyboard.type('kept after reload');
		await page.keyboard.press('Shift+Enter');
		await page.keyboard.type('and its answer');
		await saved(page);
		const url = page.url();
		assert.match(url, /#\/r\//);
		await page.reload();
		await page.waitForSelector('.cell-text');
		assert.equal(await picture(page), 'kept after reload\n  and its answer');

		// type and leave immediately, before the autosave timer fires
		await page.locator('.cell-text').first().click();
		await page.keyboard.press('End');
		await page.keyboard.type(' plus a last-second edit');
		await page.goto('about:blank');
		await page.goto(url);
		await page.waitForSelector('.cell-text');
		assert.equal((await picture(page)).split('\n')[0], 'kept after reload plus a last-second edit');
		assert.deepEqual(s.problems, []);
	} finally {
		await s.close();
	}
});

// Chromium needs explicit permission for the test to put text on the clipboard.
const BROWSER_CLIPBOARD = process.env.PETAL_BROWSER && process.env.PETAL_BROWSER !== 'chromium' ? [] : ['clipboard-read', 'clipboard-write'];

/** Dispatch a real paste event carrying the given text (and optionally an HTML flavour). */
async function paste(page, text, html) {
	const carried = await page.evaluate(
		([plain, rich]) => {
			const data = new DataTransfer();
			data.setData('text/plain', plain);
			if (rich) data.setData('text/html', rich);
			let event = new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true });
			if (!event.clipboardData || event.clipboardData.getData('text/plain') !== plain) {
				// Firefox builds the clipboard itself, from the text handed to the constructor.
				event = new ClipboardEvent('paste', { dataType: 'text/plain', data: plain, bubbles: true, cancelable: true });
				if (rich && event.clipboardData) event.clipboardData.setData('text/html', rich);
			}
			const carried = event.clipboardData ? event.clipboardData.getData('text/plain') : null;
			document.activeElement.dispatchEvent(event);
			return carried;
		},
		[text, html || '']
	);
	assert.equal(carried, text, 'the test could put text on a paste event in this browser');
}
