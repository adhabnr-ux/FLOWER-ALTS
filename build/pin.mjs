#!/usr/bin/env node
// Writes the release's version, commit and SHA-256 checksums into install.sh and install.ps1.
//
// The installers download Petal from an exact commit and refuse any file whose checksum differs,
// so a release is two commits:
//
//   1. commit the sources and dist/                       (the "payload" commit)
//   2. node build/pin.mjs && commit the two installers    (they now point at commit 1)
//
//   node build/pin.mjs                pin to the current commit (HEAD)
//   node build/pin.mjs --ref <sha>    pin to a given commit
//   node build/pin.mjs --check        fail unless the installers match dist/ and the pinned commit
//                                     holds exactly these dist/ files

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const CHECK = args.includes('--check');
const refArg = args.includes('--ref') ? args[args.indexOf('--ref') + 1] : null;

const fail = (message) => {
	console.error('pin: ' + message);
	process.exit(1);
};
const git = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const sha = (name) => createHash('sha256').update(readFileSync(join(ROOT, 'dist', name))).digest('hex');

const version = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;
const want = { html: sha('petal.html'), icns: sha('petal.icns'), ico: sha('petal.ico'), png: sha('petal.png') };

const FILES = {
	'install.sh': {
		begin: '# ---- pinned by build/pin.mjs',
		end: '# ---- end pinned ----',
		lines: (ref) => [`PETAL_VERSION="${version}"`, `PETAL_REF="${ref}"`, `SHA_HTML="${want.html}"`, `SHA_ICNS="${want.icns}"`, `SHA_PNG="${want.png}"`],
		ref: /^PETAL_REF="([^"]*)"$/m
	},
	'install.ps1': {
		begin: '# ---- pinned by build/pin.mjs',
		end: '# ---- end pinned ----',
		lines: (ref) => [`$PetalVersion = '${version}'`, `$PetalRef = '${ref}'`, `$ShaHtml = '${want.html}'`, `$ShaIco = '${want.ico}'`],
		ref: /^\s*\$PetalRef = '([^']*)'$/m
	}
};

function block(text, spec, file) {
	const lines = text.split('\n');
	const start = lines.findIndex((l) => l.trim().startsWith(spec.begin));
	const end = lines.findIndex((l, i) => i > start && l.trim() === spec.end);
	if (start < 0 || end < 0) fail(`${file}: pinned block not found`);
	return { lines, start, end, indent: lines[start].match(/^\s*/)[0] };
}

if (CHECK) {
	let ref = null;
	for (const [file, spec] of Object.entries(FILES)) {
		const text = readFileSync(join(ROOT, file), 'utf8');
		const b = block(text, spec, file);
		const have = b.lines.slice(b.start + 1, b.end).map((l) => l.trim());
		const m = spec.ref.exec(text);
		if (!m) fail(`${file}: no pinned commit`);
		if (ref !== null && ref !== m[1]) fail('install.sh and install.ps1 are pinned to different commits');
		ref = m[1];
		const expected = spec.lines(ref);
		if (have.join('\n') !== expected.join('\n')) fail(`${file} is not pinned to the current dist/ (run "node build/pin.mjs" after committing dist/)`);
	}
	if (!/^[0-9a-f]{40}$/.test(ref)) fail(`the installers are pinned to "${ref}", not to a commit`);
	// The pinned commit must hold exactly the dist/ files the checksums describe.
	for (const [name, hash] of [['petal.html', want.html], ['petal.icns', want.icns], ['petal.ico', want.ico], ['petal.png', want.png]]) {
		let blob;
		try {
			blob = execFileSync('git', ['show', `${ref}:dist/${name}`], { cwd: ROOT, maxBuffer: 64 * 1024 * 1024 });
		} catch {
			fail(`commit ${ref} is not in this repository or has no dist/${name}`);
		}
		if (createHash('sha256').update(blob).digest('hex') !== hash) fail(`dist/${name} changed after commit ${ref.slice(0, 12)}: pin again`);
	}
	console.log(`The installers are pinned to ${ref.slice(0, 12)} and match dist/ (Petal ${version}).`);
} else {
	let ref = refArg;
	if (!ref) {
		try {
			ref = git('rev-parse', 'HEAD');
		} catch {
			fail('there is no commit yet: commit the sources and dist/ first, or pass --ref');
		}
		if (git('status', '--porcelain', '--', 'dist', 'src', 'build/build.mjs', 'package.json')) fail('dist/ or the sources have uncommitted changes: commit them first, so the pinned commit holds exactly these files');
	}
	if (!/^[0-9a-f]{40}$/.test(ref)) fail('--ref must be a full 40-character commit id');
	for (const [file, spec] of Object.entries(FILES)) {
		const path = join(ROOT, file);
		const text = readFileSync(path, 'utf8');
		const b = block(text, spec, file);
		const next = [...b.lines.slice(0, b.start + 1), ...spec.lines(ref).map((l) => b.indent + l), ...b.lines.slice(b.end)];
		writeFileSync(path, next.join('\n'));
	}
	console.log(`Pinned install.sh and install.ps1 to ${ref.slice(0, 12)} (Petal ${version}).`);
	console.log('  petal.html  ' + want.html);
}
