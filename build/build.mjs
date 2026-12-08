#!/usr/bin/env node
// Builds Petal into one self-contained HTML file. No dependencies: this script is the whole
// toolchain, so anyone can read exactly how the file they run was produced.
//
//   node build/build.mjs           write dist/
//   node build/build.mjs --check   fail if dist/ is not exactly what the sources produce
//
// What it does:
//   1. Follows the imports from src/js/main.js and puts the modules in dependency order.
//   2. Wraps each module in a function and wires imports/exports through a small registry.
//   3. Inlines the script, the stylesheet and the icon into src/index.html.
//   4. Writes a Content-Security-Policy that allows exactly that script and that stylesheet
//      (by SHA-256) and nothing else: no network, no plugins, no frames, no inline handlers.
// The output is deterministic: the same sources always give the same bytes.

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'src');
const DIST = join(ROOT, 'dist');
const CHECK = process.argv.includes('--check');

const read = (...parts) => readFileSync(join(...parts), 'utf8').replace(/\r\n/g, '\n');
const sha256 = (data, encoding = 'hex') => createHash('sha256').update(data).digest(encoding);

function fail(message) {
	console.error('build: ' + message);
	process.exit(1);
}

// ---- JavaScript ----------------------------------------------------------------------------

const IMPORT_RE = /^import\s*\{([^}]*)\}\s*from\s*'(\.\/[^']+)';?[ \t]*$/gm;
const EXPORT_RE = /^export\s+(async\s+function\*?|function\*?|const|let|class)\s+([A-Za-z_$][\w$]*)/gm;

function loadModule(name) {
	const source = read(SRC, 'js', name.slice(2));
	const imports = [];
	let body = source.replace(IMPORT_RE, (_, names, from) => {
		const list = names.split(',').map((n) => n.trim()).filter(Boolean);
		for (const n of list) if (/\s/.test(n)) fail(`${name}: "import { ${n} }" - renamed imports are not supported`);
		imports.push({ from, names: list });
		return `const { ${list.join(', ')} } = __m['${from}'];`;
	});
	if (/^\s*import\s/m.test(body)) fail(`${name}: only "import { a, b } from './file.js';" is supported`);
	const exports = [];
	body = body.replace(EXPORT_RE, (_, kind, id) => {
		exports.push(id);
		return `${kind} ${id}`;
	});
	if (/^export\s/m.test(body)) fail(`${name}: only "export function|const|let|class" is supported`);
	return { name, body, imports, exports };
}

function orderModules(entry) {
	const modules = new Map();
	const order = [];
	const visiting = new Set();
	const visit = (name, trail) => {
		if (modules.has(name) && !visiting.has(name)) return;
		if (visiting.has(name)) fail('circular import: ' + [...trail, name].join(' -> '));
		visiting.add(name);
		const mod = loadModule(name);
		modules.set(name, mod);
		for (const imp of mod.imports) visit(imp.from, [...trail, name]);
		visiting.delete(name);
		order.push(mod);
	};
	visit(entry, []);
	// Every imported name must really be exported by the module it comes from.
	for (const mod of order) {
		for (const imp of mod.imports) {
			const target = modules.get(imp.from);
			for (const n of imp.names) if (!target.exports.includes(n)) fail(`${mod.name}: "${n}" is not exported by ${imp.from}`);
		}
	}
	return order;
}

/**
 * Drop comments and indentation. Line structure is kept, so the result is still readable.
 * A module with an unpaired backtick on some line (a multi-line template literal, or a backtick
 * inside a regular expression) is left exactly as written, because trimming could change it.
 */
function strip(code) {
	const lines = code.split('\n');
	if (lines.some((line) => (line.match(/`/g) || []).length % 2 === 1)) return code.trim();
	const out = [];
	let inBlock = false;
	for (const raw of lines) {
		const line = raw.trim();
		if (inBlock) {
			if (line.includes('*/')) inBlock = false;
			continue;
		}
		if (!line || line.startsWith('//')) continue;
		if (line.startsWith('/*')) {
			if (!line.includes('*/')) inBlock = true;
			continue;
		}
		out.push(line);
	}
	return out.join('\n');
}

function bundle(version, buildId) {
	const order = orderModules('./main.js');
	const parts = [];
	for (const mod of order) {
		parts.push(`// ---- ${mod.name.slice(2)}\n(function () {\n${strip(mod.body)}\n__m['${mod.name}'] = { ${mod.exports.join(', ')} };\n})();`);
	}
	let js = `/*! Petal ${version} (${buildId}) | GPL-3.0-only | github.com/adhabnr-ux/FLOWER-ALTS */\n(function () {\n'use strict';\nconst __m = Object.create(null);\n${parts.join('\n')}\n})();`;
	js = js.replaceAll('__PETAL_VERSION__', version).replaceAll('__PETAL_BUILD__', buildId);
	if (/<\/script/i.test(js) || js.includes('<!--')) fail('the script contains text that would end the inline <script> block');
	return { js, files: order.map((m) => m.name.slice(2)) };
}

// ---- CSS -------------------------------------------------------------------------------------

function buildCss() {
	const css = read(SRC, 'css', 'app.css')
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.split('\n')
		.map((line) => line.trim())
		.filter(Boolean)
		.join('\n');
	if (/<\/style/i.test(css)) fail('the stylesheet contains text that would end the inline <style> block');
	if (/url\(|@import/i.test(css)) fail('the stylesheet must not load anything (url() / @import found)');
	return css;
}

// ---- assemble --------------------------------------------------------------------------------

function buildAll() {
	const pkg = JSON.parse(read(ROOT, 'package.json'));
	const version = pkg.version;
	const css = buildCss();

	// The build id identifies the sources, not the moment of building.
	const jsDir = join(SRC, 'js');
	const hash = createHash('sha256');
	for (const file of readdirSync(jsDir).sort()) hash.update(file + '\0' + read(jsDir, file) + '\0');
	hash.update(css + '\0' + read(SRC, 'index.html') + '\0' + read(SRC, 'sw.js') + '\0' + version);
	const buildId = hash.digest('hex').slice(0, 10);

	const { js, files } = bundle(version, buildId);
	const iconSvg = read(SRC, 'assets', 'icon.svg').trim();
	const icon = 'data:image/svg+xml;base64,' + Buffer.from(iconSvg).toString('base64');

	const csp = [
		"default-src 'none'",
		`script-src 'sha256-${sha256(js, 'base64')}'`,
		`style-src 'sha256-${sha256(css, 'base64')}'`,
		'img-src data: blob:',
		"connect-src 'none'",
		"worker-src 'self'",
		"manifest-src 'self'",
		"object-src 'none'",
		"frame-src 'none'",
		"base-uri 'none'",
		"form-action 'none'",
		"require-trusted-types-for 'script'",
		'trusted-types petal'
	].join('; ');

	const template = read(SRC, 'index.html');
	for (const slot of ['__CSP__', '__ICON__', '__CSS__', '__JS__']) {
		if (template.split(slot).length !== 2) fail(`src/index.html must contain ${slot} exactly once`);
	}
	// Function replacers: the inserted text is used as-is ("$&" and friends are not special).
	const html = template
		.replace('__CSP__', () => csp)
		.replace('__ICON__', () => icon)
		.replace('__CSS__', () => css)
		.replace('__JS__', () => js);

	const out = new Map();
	out.set('petal.html', Buffer.from(html, 'utf8'));
	out.set('site/index.html', Buffer.from(html, 'utf8'));
	out.set('site/sw.js', Buffer.from(read(SRC, 'sw.js').replaceAll('__PETAL_BUILD__', buildId), 'utf8'));
	out.set('site/manifest.webmanifest', Buffer.from(read(SRC, 'manifest.webmanifest'), 'utf8'));
	out.set('site/.nojekyll', Buffer.alloc(0));
	// Icons are made once by build/icons.mjs (it needs a browser to draw them) and committed.
	const assets = join(SRC, 'assets');
	const copy = (from, to) => {
		const path = join(assets, from);
		if (existsSync(path)) out.set(to, readFileSync(path));
		else console.warn('build: missing ' + from + ' (run "node build/icons.mjs")');
	};
	copy('petal.ico', 'petal.ico');
	copy('petal.icns', 'petal.icns');
	copy('icon-256.png', 'petal.png');
	copy('icon-192.png', 'site/icon-192.png');
	copy('icon-512.png', 'site/icon-512.png');
	copy('icon-maskable-512.png', 'site/icon-maskable-512.png');

	const sums = [...out.keys()]
		.sort()
		.map((name) => sha256(out.get(name)) + '  ' + name)
		.join('\n');
	out.set('SHA256SUMS', Buffer.from(sums + '\n', 'utf8'));
	return { out, version, buildId, files, htmlBytes: out.get('petal.html').length };
}

const result = buildAll();

if (CHECK) {
	const stale = [];
	for (const [name, data] of result.out) {
		const path = join(DIST, name);
		if (!existsSync(path) || !readFileSync(path).equals(data)) stale.push(name);
	}
	if (stale.length) fail('dist/ is out of date (run "npm run build" and commit): ' + stale.join(', '));
	console.log(`dist/ matches the sources (Petal ${result.version}, build ${result.buildId}).`);
} else {
	for (const [name, data] of result.out) {
		const path = join(DIST, name);
		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, data);
	}
	console.log(`Petal ${result.version} (build ${result.buildId}): ${result.files.length} modules -> dist/petal.html, ${(result.htmlBytes / 1024).toFixed(0)} KB`);
}
