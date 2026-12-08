// Turning a round into other formats: a grid (the shared layout), CSV/TSV, Markdown, plain text,
// and a real .xlsx workbook written from scratch (no library: a ZIP container plus a few XML parts).

import { truncate } from './util.js';

// ---- shared layout -------------------------------------------------------------------------

/**
 * Lay a flow out as spreadsheet rows, the way it looks on screen: a cell sits on the first row
 * of its responses, each unanswered cell gets a row of its own.
 * Returns { columns: string[], rows: (cell|null)[][] }.
 */
export function flowToGrid(round, flowId) {
	const flow = round.nodes[flowId];
	const rows = [];
	let width = flow.columns.length;
	const place = (id, depth, row) => {
		const node = round.nodes[id];
		let height = 0;
		for (const kid of node.kids) height += place(kid, depth + 1, row + height);
		while (rows.length <= row) rows.push([]);
		rows[row][depth] = node;
		if (depth + 1 > width) width = depth + 1;
		return Math.max(1, height);
	};
	let y = 0;
	for (const kid of flow.kids) y += place(kid, 0, y);
	const columns = flow.columns.slice();
	while (columns.length < width) columns.push('');
	for (const row of rows) {
		for (let i = 0; i < width; i++) if (row[i] === undefined) row[i] = null;
	}
	return { columns, rows };
}

export function cellLabel(node) {
	if (!node || node.empty) return '';
	if (node.ext) return '→';
	return node.text;
}

/** Is column `index` side A (true) or side B (false)? */
export function isSideA(flow, index) {
	return (index % 2 === 0) !== !!flow.invert;
}

// ---- CSV / TSV -----------------------------------------------------------------------------

/**
 * Spreadsheet apps run text that starts with = + - @ as a formula. Flows are full of lines like
 * "- no link" and files get passed around, so such cells get a leading apostrophe.
 */
export function neutralizeFormula(text) {
	return /^[=+\-@\t\r]/.test(text) ? "'" + text : text;
}

function csvField(text) {
	const safe = neutralizeFormula(text);
	return /[",\r\n]/.test(safe) ? '"' + safe.replace(/"/g, '""') + '"' : safe;
}

export function toCsv(round, flowId) {
	const { columns, rows } = flowToGrid(round, flowId);
	const lines = [columns.map(csvField).join(',')];
	for (const row of rows) lines.push(row.map((cell) => csvField(cellLabel(cell))).join(','));
	// BOM so Excel reads the file as UTF-8.
	return '﻿' + lines.join('\r\n') + '\r\n';
}

/** Tab-separated, for pasting straight into Sheets or Excel. */
export function toTsv(round, flowId) {
	const { columns, rows } = flowToGrid(round, flowId);
	const clean = (text) => neutralizeFormula(text.replace(/[\t\r\n]+/g, ' '));
	const lines = [columns.map(clean).join('\t')];
	for (const row of rows) lines.push(row.map((cell) => clean(cellLabel(cell))).join('\t'));
	return lines.join('\n') + '\n';
}

// ---- Markdown / text -----------------------------------------------------------------------

function mdEscape(text) {
	return text.replace(/([\\`*_{}\[\]<>#|~])/g, '\\$1').replace(/\s*\n\s*/g, ' ');
}

function roundHeading(round) {
	const m = round.meta || {};
	const bits = [];
	if (m.tournament) bits.push(m.tournament);
	if (m.round) bits.push(m.round);
	if (m.opponent) bits.push('vs ' + m.opponent);
	if (m.judge) bits.push('judge: ' + m.judge);
	if (m.side) bits.push(m.side);
	if (m.result) bits.push(m.result);
	return bits;
}

function outline(round, flowId, render) {
	const flow = round.nodes[flowId];
	const lines = [];
	const walk = (id, depth, indent) => {
		const node = round.nodes[id];
		let nextIndent = indent;
		if (!node.empty) {
			lines.push(render(node, flow.columns[depth] || '', indent));
			nextIndent = indent + 1;
		}
		for (const kid of node.kids) walk(kid, depth + 1, nextIndent);
	};
	for (const kid of flow.kids) walk(kid, 0, 0);
	return lines;
}

export function toMarkdown(round, flowIds = round.flows) {
	const out = ['# ' + mdEscape(round.title || 'Untitled round'), ''];
	const bits = roundHeading(round);
	if (bits.length) out.push(bits.map(mdEscape).join(' · '), '');
	for (const flowId of flowIds) {
		const flow = round.nodes[flowId];
		out.push('## ' + mdEscape(flow.name || 'Untitled flow'), '');
		out.push('Speeches: ' + flow.columns.map(mdEscape).join(' → '), '');
		const lines = outline(round, flowId, (node, col, indent) => {
			let text = node.ext ? '→ *extended*' : mdEscape(node.text) || '*(blank)*';
			if (!node.ext && node.bold) text = '**' + text + '**';
			if (!node.ext && node.crossed) text = '~~' + text + '~~';
			return '  '.repeat(indent) + '- ' + (col ? '`' + col.replace(/`/g, "'") + '` ' : '') + text;
		});
		out.push(...lines, '');
	}
	if (round.notes && round.notes.trim()) out.push('## Notes', '', round.notes.trim(), '');
	return out.join('\n');
}

export function toText(round, flowIds = round.flows) {
	const out = [round.title || 'Untitled round'];
	const bits = roundHeading(round);
	if (bits.length) out.push(bits.join(' | '));
	out.push('');
	for (const flowId of flowIds) {
		const flow = round.nodes[flowId];
		const name = flow.name || 'Untitled flow';
		out.push(name, '='.repeat(Math.min(name.length, 60)));
		const lines = outline(round, flowId, (node, col, indent) => {
			let text = node.ext ? '-> (extended)' : node.text.replace(/\s*\n\s*/g, ' ');
			if (node.crossed) text = '[x] ' + text;
			return '    '.repeat(indent) + (col ? '[' + col + '] ' : '') + text;
		});
		out.push(...lines, '');
	}
	if (round.notes && round.notes.trim()) out.push('Notes', '=====', round.notes.trim(), '');
	return out.join('\n');
}

// ---- ZIP (stored, no compression) ----------------------------------------------------------

let crcTable = null;

export function crc32(bytes) {
	if (!crcTable) {
		crcTable = new Uint32Array(256);
		for (let n = 0; n < 256; n++) {
			let c = n;
			for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
			crcTable[n] = c >>> 0;
		}
	}
	let crc = 0xffffffff;
	for (let i = 0; i < bytes.length; i++) crc = crcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
	return (crc ^ 0xffffffff) >>> 0;
}

/** files: [{ name, data: Uint8Array }]. date sets every entry's timestamp. */
export function zipStore(files, date = new Date()) {
	const enc = new TextEncoder();
	const year = Math.max(1980, date.getFullYear());
	const dosTime = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
	const dosDate = ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
	const entries = files.map((f) => ({ name: enc.encode(f.name), data: f.data, crc: crc32(f.data) }));
	let size = 22;
	for (const e of entries) size += 30 + e.name.length + e.data.length + 46 + e.name.length;
	const out = new Uint8Array(size);
	const view = new DataView(out.buffer);
	let p = 0;
	const offsets = [];
	for (const e of entries) {
		offsets.push(p);
		view.setUint32(p, 0x04034b50, true);
		view.setUint16(p + 4, 20, true);
		view.setUint16(p + 6, 0x0800, true); // names are UTF-8
		view.setUint16(p + 8, 0, true); // stored
		view.setUint16(p + 10, dosTime, true);
		view.setUint16(p + 12, dosDate, true);
		view.setUint32(p + 14, e.crc, true);
		view.setUint32(p + 18, e.data.length, true);
		view.setUint32(p + 22, e.data.length, true);
		view.setUint16(p + 26, e.name.length, true);
		view.setUint16(p + 28, 0, true);
		out.set(e.name, p + 30);
		out.set(e.data, p + 30 + e.name.length);
		p += 30 + e.name.length + e.data.length;
	}
	const cdStart = p;
	entries.forEach((e, i) => {
		view.setUint32(p, 0x02014b50, true);
		view.setUint16(p + 4, 20, true);
		view.setUint16(p + 6, 20, true);
		view.setUint16(p + 8, 0x0800, true);
		view.setUint16(p + 10, 0, true);
		view.setUint16(p + 12, dosTime, true);
		view.setUint16(p + 14, dosDate, true);
		view.setUint32(p + 16, e.crc, true);
		view.setUint32(p + 20, e.data.length, true);
		view.setUint32(p + 24, e.data.length, true);
		view.setUint16(p + 28, e.name.length, true);
		view.setUint32(p + 42, offsets[i], true);
		out.set(e.name, p + 46);
		p += 46 + e.name.length;
	});
	view.setUint32(p, 0x06054b50, true);
	view.setUint16(p + 8, entries.length, true);
	view.setUint16(p + 10, entries.length, true);
	view.setUint32(p + 12, p - cdStart, true);
	view.setUint32(p + 16, cdStart, true);
	return out;
}

// ---- XLSX ----------------------------------------------------------------------------------

/** Escape for XML and drop characters XML 1.0 cannot carry (most control characters, lone surrogates). */
export function xmlEscape(text) {
	let out = '';
	for (let i = 0; i < text.length; i++) {
		const code = text.charCodeAt(i);
		if (code === 0x26) out += '&amp;';
		else if (code === 0x3c) out += '&lt;';
		else if (code === 0x3e) out += '&gt;';
		else if (code === 0x22) out += '&quot;';
		else if (code === 0x9 || code === 0xa || code === 0xd) out += text[i];
		else if (code < 0x20 || code === 0xfffe || code === 0xffff) continue;
		else if (code >= 0xd800 && code <= 0xdbff) {
			const next = text.charCodeAt(i + 1);
			if (next >= 0xdc00 && next <= 0xdfff) {
				out += text[i] + text[i + 1];
				i++;
			}
		} else if (code >= 0xdc00 && code <= 0xdfff) continue;
		else out += text[i];
	}
	return out;
}

export function columnLetter(index) {
	let n = index + 1;
	let out = '';
	while (n > 0) {
		const rem = (n - 1) % 26;
		out = String.fromCharCode(65 + rem) + out;
		n = Math.floor((n - 1) / 26);
	}
	return out;
}

/** Excel sheet names: at most 31 chars, none of * ? : \ / [ ], not blank, unique ignoring case. */
export function sheetNames(names) {
	const used = new Set();
	return names.map((raw, i) => {
		let base = String(raw || '')
			.replace(/[*?:\\/\[\]]/g, ' ')
			.replace(/\s+/g, ' ')
			.trim()
			.replace(/^'+|'+$/g, '');
		if (!base) base = 'Flow ' + (i + 1);
		base = truncate(base, 31);
		let name = base;
		let n = 2;
		while (used.has(name.toLowerCase())) {
			const suffix = ' (' + n++ + ')';
			name = truncate(base, 31 - suffix.length) + suffix;
		}
		used.add(name.toLowerCase());
		return name;
	});
}

// Style table. Cell style index = 2 + side*16 + highlight*4 + (bold ? 1 : 0) + (crossed ? 2 : 0)
const FILLS = ['FFDCEBFF', 'FFFFE1DC', 'FFFFF3B0', 'FFCDF2D0', 'FFFAD1E6']; // A, B, yellow, green, pink
const BORDERS = ['FF9DC3F5', 'FFF5AFA5'];
const HEADER_FILL = 'FFE9ECF1';

function stylesXml() {
	const fonts = [
		'<font><sz val="11"/><name val="Calibri"/></font>',
		'<font><b/><sz val="11"/><name val="Calibri"/></font>',
		'<font><strike/><sz val="11"/><color rgb="FF7A7A7A"/><name val="Calibri"/></font>',
		'<font><b/><strike/><sz val="11"/><color rgb="FF7A7A7A"/><name val="Calibri"/></font>'
	];
	const fills = [
		'<fill><patternFill patternType="none"/></fill>',
		'<fill><patternFill patternType="gray125"/></fill>',
		...[HEADER_FILL, ...FILLS].map(
			(rgb) => `<fill><patternFill patternType="solid"><fgColor rgb="${rgb}"/><bgColor indexed="64"/></patternFill></fill>`
		)
	];
	const edge = (rgb) => ['left', 'right', 'top', 'bottom'].map((s) => `<${s} style="thin"><color rgb="${rgb}"/></${s}>`).join('');
	const borders = [
		'<border><left/><right/><top/><bottom/><diagonal/></border>',
		...BORDERS.map((rgb) => `<border>${edge(rgb)}<diagonal/></border>`)
	];
	const wrap = '<alignment vertical="top" wrapText="1"/>';
	const xfs = [
		'<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>',
		'<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>'
	];
	for (let side = 0; side < 2; side++) {
		for (let hl = 0; hl < 4; hl++) {
			for (let fmt = 0; fmt < 4; fmt++) {
				const fillId = hl === 0 ? 3 + side : 4 + hl; // 3,4 = sides; 5,6,7 = highlights
				xfs.push(
					`<xf numFmtId="0" fontId="${fmt}" fillId="${fillId}" borderId="${1 + side}" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1">${wrap}</xf>`
				);
			}
		}
	}
	xfs.push(`<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1">${wrap}</xf>`); // plain wrapped
	xfs.push(`<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1">${wrap}</xf>`); // bold label
	return (
		'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
		'<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
		`<fonts count="${fonts.length}">${fonts.join('')}</fonts>` +
		`<fills count="${fills.length}">${fills.join('')}</fills>` +
		`<borders count="${borders.length}">${borders.join('')}</borders>` +
		'<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
		`<cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs>` +
		'<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
		'</styleSheet>'
	);
}

const STYLE_HEADER = 1;
const STYLE_PLAIN = 2 + 32;
const STYLE_LABEL = 2 + 33;

export function cellStyleIndex(sideA, node) {
	const side = sideA ? 0 : 1;
	const hl = node && node.hl >= 1 && node.hl <= 3 ? node.hl : 0;
	const fmt = (node && node.bold ? 1 : 0) + (node && node.crossed ? 2 : 0);
	return 2 + side * 16 + hl * 4 + fmt;
}

function cellXml(col, row, text, style) {
	const ref = columnLetter(col) + (row + 1);
	if (text === '' || text == null) return `<c r="${ref}" s="${style}"/>`;
	return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${xmlEscape(truncate(text, 32000))}</t></is></c>`;
}

function sheetXml(rowsXml, colWidths, frozen) {
	const cols = colWidths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('');
	const view = frozen
		? '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
		: '<sheetViews><sheetView workbookViewId="0"/></sheetViews>';
	return (
		'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
		'<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
		view +
		'<sheetFormatPr defaultRowHeight="15"/>' +
		(cols ? `<cols>${cols}</cols>` : '') +
		`<sheetData>${rowsXml.join('')}</sheetData>` +
		'</worksheet>'
	);
}

function flowSheet(round, flowId) {
	const flow = round.nodes[flowId];
	const { columns, rows } = flowToGrid(round, flowId);
	const out = [
		'<row r="1" ht="20" customHeight="1">' + columns.map((name, c) => cellXml(c, 0, name, STYLE_HEADER)).join('') + '</row>'
	];
	rows.forEach((row, r) => {
		const cells = row.map((node, c) => cellXml(c, r + 1, cellLabel(node), cellStyleIndex(isSideA(flow, c), node))).join('');
		out.push(`<row r="${r + 2}">${cells}</row>`);
	});
	return sheetXml(out, columns.map(() => 30), true);
}

function listSheet(pairs) {
	const rows = pairs.map(
		([label, value], r) =>
			`<row r="${r + 1}">` + cellXml(0, r, label, value === undefined ? STYLE_PLAIN : STYLE_LABEL) + (value === undefined ? '' : cellXml(1, r, value, STYLE_PLAIN)) + '</row>'
	);
	return rows;
}

/**
 * Build a workbook: one sheet per flow, then "Notes" and "Round info" when there is something
 * to put in them. Returns the .xlsx file as bytes.
 */
export function buildXlsx(round, opts = {}) {
	const enc = new TextEncoder();
	const flowIds = opts.flowIds || round.flows;
	const sheets = flowIds.map((id) => ({ name: round.nodes[id].name, xml: flowSheet(round, id) }));

	if (round.notes && round.notes.trim()) {
		const lines = round.notes.split(/\r?\n/).map((line) => [line, undefined]);
		sheets.push({ name: 'Notes', xml: sheetXml(listSheet(lines), [110], false) });
	}
	const m = round.meta || {};
	const info = [
		['Title', round.title],
		['Tournament', m.tournament],
		['Round', m.round],
		['Opponent', m.opponent],
		['Judge', m.judge],
		['Side', m.side],
		['Result', m.result],
		['Tags', (m.tags || []).join(', ')]
	].filter(([, v]) => v);
	if (info.length) sheets.push({ name: 'Round info', xml: sheetXml(listSheet(info), [18, 70], false) });
	if (!sheets.length) sheets.push({ name: 'Flow', xml: sheetXml([], [], false) });

	const names = sheetNames(sheets.map((s) => s.name));
	const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
	const files = [
		{
			name: '[Content_Types].xml',
			text:
				head +
				'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
				'<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
				'<Default Extension="xml" ContentType="application/xml"/>' +
				'<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
				'<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
				sheets
					.map(
						(_, i) =>
							`<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
					)
					.join('') +
				'</Types>'
		},
		{
			name: '_rels/.rels',
			text:
				head +
				'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
				'<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
				'</Relationships>'
		},
		{
			name: 'xl/workbook.xml',
			text:
				head +
				'<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
				'<sheets>' +
				names.map((name, i) => `<sheet name="${xmlEscape(name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') +
				'</sheets></workbook>'
		},
		{
			name: 'xl/_rels/workbook.xml.rels',
			text:
				head +
				'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
				sheets
					.map(
						(_, i) =>
							`<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`
					)
					.join('') +
				`<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
				'</Relationships>'
		},
		{ name: 'xl/styles.xml', text: stylesXml() },
		...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, text: s.xml }))
	];
	return zipStore(
		files.map((f) => ({ name: f.name, data: enc.encode(f.text) })),
		opts.date || new Date()
	);
}
