// Shared set-up for the browser tests. They drive the real built file (dist/petal.html) in a real
// browser engine, over file:// (how the desktop and portable editions run) or http:// (the web edition).
//
//   PETAL_BROWSER=chromium|firefox|webkit   engine to use (default chromium)
//   PETAL_HEADED=1                          show the browser window

import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, extname, normalize, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const playwright = require('playwright');

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const DIST = join(ROOT, 'dist');
export const FILE_URL = pathToFileURL(join(DIST, 'petal.html')).href;
export const BROWSER = process.env.PETAL_BROWSER || 'chromium';
export const fixture = (name) => readFileSync(join(ROOT, 'tests', 'fixtures', name), 'utf8');

if (!existsSync(join(DIST, 'petal.html'))) throw new Error('dist/petal.html is missing: run "npm run build" first');

let browserPromise = null;

export function launch() {
	// A UTF-8 locale, so downloads keep non-ASCII file names on bare CI machines.
	const env = { ...process.env };
	if (process.platform === 'linux' && !env.LC_ALL && !env.LANG) env.LC_ALL = 'C.UTF-8';
	if (!browserPromise) browserPromise = playwright[BROWSER].launch({ headless: !process.env.PETAL_HEADED, env });
	return browserPromise;
}

export async function closeBrowser() {
	if (browserPromise) await (await browserPromise).close();
	browserPromise = null;
}

/**
 * A fresh browser profile with one page. Collects everything that should never happen:
 * console errors, uncaught exceptions (`problems`), and requests that leave the machine (`leaks`).
 */
export async function session(opts = {}) {
	const browser = await launch();
	const downloads = mkdtempSync(join(tmpdir(), 'petal-dl-'));
	const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, acceptDownloads: true, ...(opts.context || {}) });
	const problems = [];
	const requests = [];
	// Anything that gets as far as the network on its way off this machine. (A request the
	// page's security policy blocks never gets here; it only shows up in `requests` as an attempt.)
	const leaks = [];
	await context.route(
		(url) => /^(https?|wss?):$/.test(url.protocol) && url.hostname !== '127.0.0.1',
		(route) => {
			leaks.push(route.request().url());
			return route.abort();
		}
	);
	const watch = (page) => {
		page.on('console', (m) => {
			if (m.type() === 'error') problems.push('console error: ' + m.text());
		});
		page.on('pageerror', (e) => problems.push('uncaught: ' + e.message));
		page.on('request', (r) => requests.push(r.url()));
	};
	context.on('page', watch);
	const page = await context.newPage();
	return {
		context,
		page,
		problems,
		requests,
		leaks,
		downloads,
		async close() {
			await context.close();
			rmSync(downloads, { recursive: true, force: true });
		}
	};
}

/** Open the app and wait until it has started. */
export async function open(page, url = FILE_URL) {
	await page.goto(url);
	await page.waitForFunction(() => document.documentElement.dataset.ready === 'true', null, { timeout: 15000 });
}

/** "Meta" on a Mac-like browser, "Control" elsewhere: the same test the app itself makes. */
export async function modKey(page) {
	return (await page.evaluate(() => /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || ''))) ? 'Meta' : 'Control';
}

/** Start a new round from the library and wait for the first cell to have the caret. */
export async function newRound(page) {
	await page.getByRole('button', { name: 'New round' }).first().click();
	await page.waitForSelector('.cell-text:focus', { timeout: 10000 });
}

/** The open flow as indented text; the same notation as the unit tests' picture(). */
export function picture(page) {
	return page.evaluate(() => {
		const lines = [];
		const walk = (kids, depth) => {
			for (const node of kids.children) {
				const cell = node.querySelector(':scope > .cell');
				const text = cell.querySelector('.cell-text');
				let label = cell.classList.contains('spacer') ? '(spacer)' : cell.classList.contains('ext') ? '(ext)' : text.textContent;
				if (cell.classList.contains('bold')) label += ' *b';
				if (cell.classList.contains('crossed')) label += ' *x';
				for (const n of [1, 2, 3]) if (cell.classList.contains('hl-' + n)) label += ' *h' + n;
				if (node.classList.contains('folded')) label += ' *f';
				lines.push('  '.repeat(depth) + label);
				walk(node.querySelector(':scope > .kids'), depth + 1);
			}
		};
		walk(document.querySelector('.root-kids'), 0);
		return lines.join('\n');
	});
}

export function focusedText(page) {
	return page.evaluate(() => (document.activeElement && document.activeElement.classList.contains('cell-text') ? document.activeElement.textContent : null));
}

/**
 * Wait for something in a window that may be behind another one. Browsers pause animation
 * frames there (Playwright's usual way of polling), so this polls on a timer instead.
 */
export function eventually(page, fn, arg = null, timeout = 10000) {
	return page.waitForFunction(fn, arg, { polling: 100, timeout });
}

/**
 * Wait for a window to show what another window saved. Returns 'live' if it followed by itself,
 * or 'on return' if it caught up when it was looked at again (which is all a browser allows
 * when it keeps windows of a local file apart from each other).
 */
export async function follows(page, fn, arg = null) {
	try {
		await eventually(page, fn, arg, 4000);
		return 'live';
	} catch {
		await page.bringToFront();
		await page.evaluate(() => window.dispatchEvent(new Event('focus')));
		await eventually(page, fn, arg, 8000);
		return 'on return';
	}
}

/**
 * Tell a window what a real browser tells it when another window comes in front of it: the box
 * being typed in gets a blur, although the window still remembers where its caret is. (Under
 * test most browsers let every window believe it has the keyboard, so this has to be said.)
 */
export function sendBehind(page) {
	return page.evaluate(() => {
		const el = document.activeElement;
		if (el && el !== document.body) {
			el.dispatchEvent(new FocusEvent('blur'));
			el.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
		}
		window.dispatchEvent(new Event('blur'));
	});
}

/** A short description of where a window's keyboard focus is, for a test's notes when it fails. */
export function whereFocusIs(page) {
	return page.evaluate(() => {
		const el = document.activeElement;
		const what = !el ? 'nothing' : el.classList && el.classList.contains('cell-text') ? 'cell "' + el.textContent + '"' : el.tagName.toLowerCase() + (el.className ? '.' + String(el.className).split(' ')[0] : '');
		return what + (document.hasFocus() ? ' (window has the keyboard)' : ' (window is behind)') + ', title "' + (document.querySelector('.round-title')?.value ?? '') + '"';
	});
}

/** The name a download ends up with. WebKit on Linux swaps the spaces in it for underscores. */
export function savedAs(name) {
	return BROWSER === 'webkit' && process.platform === 'linux' ? name.replace(/ /g, '_') : name;
}

/** Wait for the autosave to finish. */
export async function saved(page) {
	await page.waitForFunction(() => {
		const el = document.querySelector('.save-state');
		return el && el.dataset.state === 'saved';
	}, null, { timeout: 10000 });
}

/** Click something that starts a download and return the downloaded bytes and suggested name. */
export async function download(s, action) {
	const [dl] = await Promise.all([s.page.waitForEvent('download'), action()]);
	const path = join(s.downloads, String(Date.now()) + '-' + dl.suggestedFilename());
	await dl.saveAs(path);
	return { name: dl.suggestedFilename(), data: readFileSync(path), path };
}

/** Import text through the Import dialog's paste box. */
export async function importText(page, text) {
	const onRound = await page.locator('.editor').count();
	if (onRound) {
		await page.getByRole('button', { name: 'More', exact: true }).click();
		await page.getByRole('menuitem', { name: /Import a file or share code/ }).click();
	} else {
		await page.getByRole('button', { name: 'Import', exact: true }).click();
	}
	await page.getByLabel('Paste a share code or file contents').fill(text);
	await page.getByRole('button', { name: 'Import', exact: true }).last().click();
}

// ---- a tiny static server for the web edition -------------------------------------------------

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.json': 'application/json' };

export function serveSite() {
	const base = join(DIST, 'site');
	const server = createServer((req, res) => {
		let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
		if (path.endsWith('/')) path += 'index.html';
		const file = normalize(join(base, path));
		if (!file.startsWith(base + sep) || !existsSync(file) || !statSync(file).isFile()) {
			res.writeHead(404).end('not found');
			return;
		}
		res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
		res.end(readFileSync(file));
	});
	return new Promise((done) => {
		server.listen(0, '127.0.0.1', () => {
			const url = 'http://127.0.0.1:' + server.address().port + '/';
			// Closing also drops connections a browser is keeping open, so "the site is gone" is immediate.
			const close = () =>
				new Promise((r) => {
					server.close(() => r());
					server.closeAllConnections();
				});
			done({ url, close });
		});
	});
}
