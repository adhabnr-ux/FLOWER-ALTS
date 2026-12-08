#!/usr/bin/env node
// Draws Petal's icons from src/assets/icon.svg and writes them next to it:
//
//   icon-192.png, icon-512.png, icon-maskable-512.png   web edition (installable app)
//   icon-256.png                                        Linux launcher
//   petal.ico                                           Windows shortcut (16 to 256 px)
//   petal.icns                                          macOS app (128 to 1024 px)
//
// It needs a browser to draw SVG, so unlike build.mjs it uses Playwright. The results are
// committed; run this again only when the artwork changes:   node build/icons.mjs

import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const ASSETS = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'assets');
const svg = readFileSync(join(ASSETS, 'icon.svg'), 'utf8').trim();
const maskable = readFileSync(join(ASSETS, 'icon-maskable.svg'), 'utf8').trim();

// macOS icons sit inside the canvas with a margin (Apple's grid: an 824 px shape on 1024).
const macSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><g transform="translate(100 100) scale(1.609375)">${svg.replace(/^<svg[^>]*>|<\/svg>$/g, '')}</g></svg>`;

const browser = await chromium.launch();
const page = await browser.newPage({ deviceScaleFactor: 1 });

async function png(source, size) {
	await page.setViewportSize({ width: size, height: size });
	const sized = source.replace('<svg ', `<svg width="${size}" height="${size}" `);
	await page.setContent(`<!doctype html><html><body style="margin:0;background:transparent">${sized}</body></html>`);
	return page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size }, type: 'png' });
}

function ico(images) {
	const header = Buffer.alloc(6 + 16 * images.length);
	header.writeUInt16LE(0, 0); // reserved
	header.writeUInt16LE(1, 2); // 1 = icon
	header.writeUInt16LE(images.length, 4);
	let offset = header.length;
	images.forEach(({ size, data }, i) => {
		const at = 6 + 16 * i;
		header.writeUInt8(size >= 256 ? 0 : size, at); // 0 means 256
		header.writeUInt8(size >= 256 ? 0 : size, at + 1);
		header.writeUInt8(0, at + 2); // no palette
		header.writeUInt8(0, at + 3);
		header.writeUInt16LE(1, at + 4); // colour planes
		header.writeUInt16LE(32, at + 6); // bits per pixel
		header.writeUInt32LE(data.length, at + 8);
		header.writeUInt32LE(offset, at + 12);
		offset += data.length;
	});
	return Buffer.concat([header, ...images.map((i) => i.data)]);
}

function icns(entries) {
	const parts = entries.map(({ type, data }) => {
		const head = Buffer.alloc(8);
		head.write(type, 0, 4, 'latin1');
		head.writeUInt32BE(data.length + 8, 4);
		return Buffer.concat([head, data]);
	});
	const body = Buffer.concat(parts);
	const head = Buffer.alloc(8);
	head.write('icns', 0, 4, 'latin1');
	head.writeUInt32BE(body.length + 8, 4);
	return Buffer.concat([head, body]);
}

const out = new Map();
out.set('icon-192.png', await png(svg, 192));
out.set('icon-256.png', await png(svg, 256));
out.set('icon-512.png', await png(svg, 512));
out.set('icon-maskable-512.png', await png(maskable, 512));

const icoImages = [];
for (const size of [16, 24, 32, 48, 64, 128, 256]) icoImages.push({ size, data: await png(svg, size) });
out.set('petal.ico', ico(icoImages));

// PNG-based icon types: ic11 = 16pt@2x (32 px), ic12 = 32pt@2x (64), ic07 = 128, ic13 = 128pt@2x (256),
// ic08 = 256, ic14 = 256pt@2x (512), ic09 = 512, ic10 = 512pt@2x (1024).
const mac = {};
for (const size of [32, 64, 128, 256, 512, 1024]) mac[size] = await png(macSvg, size);
out.set(
	'petal.icns',
	icns([
		{ type: 'ic11', data: mac[32] },
		{ type: 'ic12', data: mac[64] },
		{ type: 'ic07', data: mac[128] },
		{ type: 'ic13', data: mac[256] },
		{ type: 'ic08', data: mac[256] },
		{ type: 'ic14', data: mac[512] },
		{ type: 'ic09', data: mac[512] },
		{ type: 'ic10', data: mac[1024] }
	])
);

await browser.close();

for (const [name, data] of out) {
	writeFileSync(join(ASSETS, name), data);
	console.log(String(data.length).padStart(8) + '  src/assets/' + name);
}
