// The documentation is part of the product: the commands people are told to paste must be the
// commands that are tested, links must lead somewhere, and versions must agree.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (...parts) => readFileSync(join(ROOT, ...parts), 'utf8');
const RAW = 'https://raw.githubusercontent.com/adhabnr-ux/FLOWER-ALTS/HEAD';
const ONE_LINER = read('tests', 'installer', 'one-liner.txt').trim();
const SH = `curl -fsSL ${RAW}/install.sh | sh`;
const PS = `irm ${RAW}/install.ps1 | iex`;
// Markdown tables need "|" written as "\|"; compare what a reader actually sees.
const shown = (markdown) => markdown.replace(/\\\|/g, '|');

test('the README gives exactly the commands the installer tests run', () => {
	const readme = shown(read('README.md'));
	assert.ok(readme.includes('\n```\n' + ONE_LINER + '\n```\n'), 'the one-line command is in the README, alone in a code block, exactly as tested');
	assert.ok(readme.includes('`' + SH + '`'), 'the Mac / Linux command');
	assert.ok(readme.includes('`' + PS + '`'), 'the Windows command');
	assert.ok(readme.includes('`powershell -NoProfile -Command "' + PS + '"`'), 'the Command Prompt command');
	assert.ok(readme.includes('`' + SH + ' -s -- --uninstall`'), 'the Mac / Linux uninstall command');
	assert.ok(readme.includes("`$env:PETAL_ACTION='uninstall'; " + PS + '`'), 'the Windows uninstall command');
});

test('the one-line command is built from the two plain commands', () => {
	assert.equal(ONE_LINER, `echo "\\" >$null; ${PS} #" >/dev/null; ${SH}`);
	// It must not contain anything a shell would treat specially inside the quoted part.
	assert.doesNotMatch(PS, /["`$\\!]/);
});

test('the installers and the test scripts name the same addresses', () => {
	assert.ok(read('install.sh').includes(SH), 'install.sh shows its own command');
	assert.ok(read('install.ps1').includes(PS), 'install.ps1 shows its own command');
	assert.ok(read('tests', 'installer', 'test-install.ps1').includes("'" + PS + "'"), 'the Windows tests type the documented command');
	const smokeSh = read('tests', 'installer', 'smoke.sh');
	assert.ok(smokeSh.includes('RAW="https://raw.githubusercontent.com/adhabnr-ux/FLOWER-ALTS"') && smokeSh.includes('PLAIN="curl -fsSL $RAW/$REF/install.sh | sh"'));
	const smokePs = read('tests', 'installer', 'smoke.ps1');
	assert.ok(smokePs.includes("$Raw = 'https://raw.githubusercontent.com/adhabnr-ux/FLOWER-ALTS'") && smokePs.includes('$Plain = "irm $Raw/$Ref/install.ps1 | iex"'));
});

test('versions agree everywhere', () => {
	const version = JSON.parse(read('package.json')).version;
	assert.match(version, /^\d+\.\d+\.\d+$/);
	assert.equal(/^PETAL_VERSION="([^"]*)"$/m.exec(read('install.sh'))[1], version);
	assert.equal(/^\s*\$PetalVersion = '([^']*)'$/m.exec(read('install.ps1'))[1], version);
	assert.equal(/^## (\d+\.\d+\.\d+) /m.exec(read('CHANGELOG.md'))[1], version, 'the newest CHANGELOG entry');
	assert.equal(JSON.parse(read('package-lock.json')).version, version);
});

test('every link between the documents leads to a file that exists', () => {
	const docs = ['README.md', 'SECURITY.md', 'CHANGELOG.md', ...readdirSync(join(ROOT, 'docs')).filter((f) => f.endsWith('.md')).map((f) => 'docs/' + f), 'tests/fixtures/README.md'];
	const headings = (path) =>
		read(path)
			.split('\n')
			.filter((l) => /^#{1,6} /.test(l))
			.map((l) => l.replace(/^#+ /, '').trim().toLowerCase().replace(/[^\w\- ]/g, '').replace(/ /g, '-'));
	let checked = 0;
	for (const doc of docs) {
		for (const m of read(doc).matchAll(/\]\(([^)\s]+)\)/g)) {
			const target = m[1];
			if (/^(https?:|mailto:)/.test(target)) continue;
			const [path, anchor] = target.split('#');
			const file = path ? join(dirname(join(ROOT, doc)), path) : join(ROOT, doc);
			assert.ok(existsSync(file), `${doc} links to ${target}, which does not exist`);
			if (anchor && file.endsWith('.md')) assert.ok(headings(file.slice(ROOT.length + 1)).includes(anchor), `${doc} links to ${target}, but there is no such heading`);
			checked++;
		}
	}
	assert.ok(checked > 10, 'links were found and checked');
});

test('the documents only link out to this project, Flower, and its licence', () => {
	const allowed = [/^https:\/\/github\.com\/adhabnr-ux\/FLOWER-ALTS(\/|$)/, /^https:\/\/adhabnr-ux\.github\.io\/FLOWER-ALTS\/$/, /^https:\/\/github\.com\/Ashwagandhae\/debate-flow$/];
	for (const doc of ['README.md', 'SECURITY.md', 'docs/guide.md', 'docs/architecture.md', 'docs/releasing.md']) {
		for (const m of read(doc).matchAll(/\]\((https?:[^)\s]+)\)|<(https?:[^>\s]+)>/g)) {
			const url = m[1] || m[2];
			assert.ok(allowed.some((re) => re.test(url)), `${doc}: unexpected outside link ${url}`);
		}
	}
});

test('docs/reference.md is generated from the current code', () => {
	execFileSync(process.execPath, [join(ROOT, 'build', 'docs.mjs'), '--check'], { stdio: 'pipe' });
});

test('the shortcuts in the guide are real shortcuts', () => {
	const reference = read('docs', 'reference.md');
	const guide = read('docs', 'guide.md');
	const combos = new Set([...guide.matchAll(/`((?:Ctrl|Alt|Shift)\+[^`]+)`/g)].map((m) => m[1]));
	assert.ok(combos.size > 15);
	for (const combo of combos) assert.ok(reference.includes(combo), `the guide mentions ${combo}, which is not in the reference`);
});
