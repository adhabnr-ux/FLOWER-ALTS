import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
	flowToGrid, toCsv, toTsv, toMarkdown, toText, buildXlsx, zipStore, crc32, xmlEscape, columnLetter, sheetNames,
	neutralizeFormula, cellStyleIndex, isSideA
} from '../../src/js/exporters.js';
import { build } from './helpers.mjs';

const sample = () =>
	build({
		title: 'Finals',
		flows: [
			{
				name: 'Adv 1',
				columns: ['1AC', '1NC', '2AC', '2NC'],
				cells: [
					[{ text: 'growth', bold: true }, [['no link', ['newer ev']], { text: 'turn', crossed: true }]],
					['war', [{ ext: true, kids: [{ text: 'extend war', hl: 1 }] }]],
					{ empty: true, kids: ['late arg'] }
				]
			},
			{ name: 'T', invert: true, columns: ['1NC', '2AC'], cells: ['=SUM(A1)', '- no violation'] }
		]
	});

const texts = (grid) => grid.rows.map((r) => r.map((c) => (c ? (c.empty ? '' : c.ext ? '>' : c.text) : '')));

test('grid layout matches the on-screen flow', () => {
	const { round, ids } = sample();
	const grid = flowToGrid(round, ids['Adv 1']);
	assert.deepEqual(grid.columns, ['1AC', '1NC', '2AC', '2NC']);
	assert.deepEqual(texts(grid), [
		['growth', 'no link', 'newer ev', ''],
		['', 'turn', '', ''],
		['war', '>', 'extend war', ''],
		['', 'late arg', '', '']
	]);
});

test('grid widens when cells sit past the last named speech', () => {
	const { round, ids } = build({ flows: [{ name: 'f', columns: ['a'], cells: [['x', [['y', ['z']]]]] }] });
	const grid = flowToGrid(round, ids.f);
	assert.deepEqual(grid.columns, ['a', '', '']);
	assert.deepEqual(texts(grid), [['x', 'y', 'z']]);
});

test('CSV quotes correctly and disarms formulas', () => {
	const { round, ids } = build({
		flows: [{ name: 'f', columns: ['A,1', 'B'], cells: [['say "hi"', ['line\nbreak']], '=1+1', '-turn', '@cmd', '+1', 'plain'] }]
	});
	const csv = toCsv(round, ids.f);
	assert.ok(csv.startsWith('﻿"A,1",B\r\n'));
	const lines = csv.slice(1).split('\r\n');
	assert.equal(lines[1], '"say ""hi""","line\nbreak"', 'a line break inside a cell stays inside its quotes');
	assert.deepEqual(lines.slice(2, 7), ["'=1+1,", "'-turn,", "'@cmd,", "'+1,", 'plain,']);
	assert.equal(neutralizeFormula('safe'), 'safe');
});

test('TSV is one line per row with no stray tabs', () => {
	const { round, ids } = build({ flows: [{ name: 'f', columns: ['A', 'B'], cells: [['a\tb', ['c\nd']]] }] });
	assert.equal(toTsv(round, ids.f), 'A\tB\na b\tc d\n');
});

test('Markdown and text outlines', () => {
	const { round } = sample();
	round.meta.tournament = 'State';
	round.meta.opponent = 'Mesa AB';
	round.notes = 'remember prep';
	const md = toMarkdown(round);
	assert.match(md, /^# Finals\n\nState · vs Mesa AB\n/);
	assert.match(md, /## Adv 1\n\nSpeeches: 1AC → 1NC → 2AC → 2NC\n\n- `1AC` \*\*growth\*\*\n  - `1NC` no link\n    - `2AC` newer ev\n  - `1NC` ~~turn~~\n- `1AC` war\n  - `1NC` → \*extended\*\n    - `2AC` extend war\n- `1NC` late arg\n/);
	assert.match(md, /## Notes\n\nremember prep\n$/);
	assert.match(md, /- `1NC` =SUM\\\(A1\\\)|- `1NC` =SUM\(A1\)/);
	const txt = toText(round);
	assert.match(txt, /^Finals\nState \| vs Mesa AB\n\nAdv 1\n=====\n\[1AC\] growth\n    \[1NC\] no link\n        \[2AC\] newer ev\n    \[1NC\] \[x\] turn\n/);
	assert.match(txt, /\[1NC\] -> \(extended\)/);
});

test('Markdown escapes markup in cell text', () => {
	const { round } = build({ title: '<b>x</b>', flows: [{ name: '# f', columns: ['a'], cells: ['*star* [link](x) `code`'] }] });
	const md = toMarkdown(round);
	assert.match(md, /^# \\<b\\>x\\<\/b\\>/);
	assert.match(md, /\\\*star\\\* \\\[link\\\]\(x\) \\`code\\`/);
});

test('crc32 and zip container', () => {
	assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
	assert.equal(crc32(new Uint8Array(0)), 0);
	const zip = zipStore([
		{ name: 'a.txt', data: new TextEncoder().encode('hello') },
		{ name: 'dir/b.txt', data: new Uint8Array(0) }
	], new Date(2026, 0, 2, 3, 4, 6));
	const view = new DataView(zip.buffer);
	assert.equal(view.getUint32(0, true), 0x04034b50);
	const eocd = zip.length - 22;
	assert.equal(view.getUint32(eocd, true), 0x06054b50);
	assert.equal(view.getUint16(eocd + 10, true), 2);
	const cd = view.getUint32(eocd + 16, true);
	assert.equal(view.getUint32(cd, true), 0x02014b50);
	assert.equal(view.getUint32(cd + 16, true), crc32(new TextEncoder().encode('hello')));
});

test('xml escaping, column letters, sheet names, style indexes', () => {
	assert.equal(xmlEscape('a<b>&"c"\u0000\u0008\ud800x😀￾'), 'a&lt;b&gt;&amp;&quot;c&quot;x😀');
	assert.deepEqual([0, 25, 26, 27, 51, 52, 701, 702].map(columnLetter), ['A', 'Z', 'AA', 'AB', 'AZ', 'BA', 'ZZ', 'AAA']);
	assert.deepEqual(sheetNames(['DA', 'da', 'Da', '', 'a/b[c]:d*e?f\\g', "'quoted'", 'x'.repeat(40), 'x'.repeat(40)]), [
		'DA', 'da (2)', 'Da (3)', 'Flow 4', 'a b c d e f g', 'quoted', 'x'.repeat(31), 'x'.repeat(27) + ' (2)'
	]);
	assert.equal(cellStyleIndex(true, null), 2);
	assert.equal(cellStyleIndex(false, { bold: true, crossed: true, hl: 3 }), 2 + 16 + 12 + 3);
	assert.equal(isSideA({ invert: false }, 0), true);
	assert.equal(isSideA({ invert: true }, 0), false);
	assert.equal(isSideA({ invert: true }, 1), true);
});

test('xlsx: valid zip with the expected parts and content', () => {
	const { round } = sample();
	round.notes = 'line one\nline two';
	round.meta.judge = 'Kim & Lee';
	const bytes = buildXlsx(round, { date: new Date(2026, 0, 1) });
	assert.equal(String.fromCharCode(bytes[0], bytes[1]), 'PK');
	const text = new TextDecoder().decode(bytes);
	for (const part of ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/styles.xml', 'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet4.xml']) {
		assert.ok(text.includes(part), 'has ' + part);
	}
	assert.match(text, /<sheet name="Adv 1" sheetId="1" r:id="rId1"\/><sheet name="T" sheetId="2"/);
	assert.match(text, /<sheet name="Notes"[^>]*\/><sheet name="Round info"/);
	assert.ok(text.includes('<t xml:space="preserve">=SUM(A1)</t>'), 'formula-looking text is stored as a plain string');
	assert.ok(text.includes('Kim &amp; Lee'));
	const again = buildXlsx(round, { date: new Date(2026, 0, 1) });
	assert.deepEqual(again, bytes, 'same input, same bytes');
});

test('xlsx: two flows with the same name both export (the bug Flower has)', () => {
	const { round } = build({ flows: [{ name: 'Mystery Neg', cells: ['a'] }, { name: 'mystery neg', cells: ['b'] }, { name: '', cells: ['c'] }] });
	const text = new TextDecoder().decode(buildXlsx(round));
	assert.match(text, /name="Mystery Neg".*name="mystery neg \(2\)".*name="Flow 3"/);
});

test('xlsx: an empty round still produces a workbook', () => {
	const { round } = build({ flows: [] });
	const text = new TextDecoder().decode(buildXlsx(round));
	assert.match(text, /<sheet name="Round info"|<sheet name="Flow"/);
});

const hasOpenpyxl = spawnSync('python3', ['-c', 'import openpyxl'], { stdio: 'ignore' }).status === 0;

test('xlsx: opens in a real spreadsheet library with the right cells and styles', { skip: !hasOpenpyxl && 'python3 with openpyxl is not available' }, () => {
	const { round } = sample();
	round.notes = 'note line';
	round.meta.tournament = 'State';
	const dir = mkdtempSync(join(tmpdir(), 'petal-xlsx-'));
	try {
		const file = join(dir, 'out.xlsx');
		writeFileSync(file, buildXlsx(round));
		const py = `
import json, sys, zipfile, openpyxl
assert zipfile.ZipFile(sys.argv[1]).testzip() is None
wb = openpyxl.load_workbook(sys.argv[1])
ws = wb['Adv 1']
out = {
  'sheets': wb.sheetnames,
  'header': [c.value for c in ws[1]],
  'rows': [[c.value for c in row] for row in ws.iter_rows(min_row=2)],
  'bold': ws['A2'].font.b, 'header_bold': ws['A1'].font.b,
  'strike': ws['B3'].font.strike,
  'fillA': ws['A2'].fill.fgColor.rgb, 'fillB': ws['B2'].fill.fgColor.rgb, 'fillHl': ws['C4'].fill.fgColor.rgb,
  'wrap': ws['A2'].alignment.wrap_text, 'frozen': ws.freeze_panes, 'width': ws.column_dimensions['A'].width,
  't_first': wb['T']['A2'].value, 't_fill': wb['T']['A2'].fill.fgColor.rgb, 't_type': wb['T']['A2'].data_type,
  'notes': wb['Notes']['A1'].value, 'info': [wb['Round info']['A1'].value, wb['Round info']['B1'].value, wb['Round info']['A2'].value],
}
print(json.dumps(out))
`;
		const out = JSON.parse(execFileSync('python3', ['-I', '-c', py, file], { encoding: 'utf8' }));
		assert.deepEqual(out.sheets, ['Adv 1', 'T', 'Notes', 'Round info']);
		assert.deepEqual(out.header, ['1AC', '1NC', '2AC', '2NC']);
		assert.deepEqual(out.rows, [
			['growth', 'no link', 'newer ev', null],
			[null, 'turn', null, null],
			['war', '→', 'extend war', null],
			[null, 'late arg', null, null]
		]);
		assert.equal(out.bold, true);
		assert.equal(out.header_bold, true);
		assert.equal(out.strike, true);
		assert.equal(out.fillA, 'FFDCEBFF');
		assert.equal(out.fillB, 'FFFFE1DC');
		assert.equal(out.fillHl, 'FFFFF3B0');
		assert.equal(out.wrap, true);
		assert.equal(out.frozen, 'A2');
		assert.equal(out.width, 30);
		assert.equal(out.t_first, '=SUM(A1)');
		assert.equal(out.t_type, 's', 'a string, not a formula');
		assert.equal(out.t_fill, 'FFFFE1DC', 'inverted flow starts with side B colour');
		assert.equal(out.notes, 'note line');
		assert.deepEqual(out.info, ['Title', 'Finals', 'Tournament']);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
