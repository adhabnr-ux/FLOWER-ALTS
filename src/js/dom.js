// DOM helpers. Everything on screen is built with createElement and textContent; no HTML strings
// are ever parsed, so text from a file or a share code can only ever be shown as text.

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * h('button', { class: 'btn', title: 'Save', on: { click } }, 'Save')
 * Attribute keys: class, text, dataset, on, style (object of CSS properties), hidden, disabled,
 * value, checked; anything else is set as an attribute. Null/false attributes are skipped.
 */
export function h(tag, attrs, ...children) {
	const el = document.createElement(tag);
	if (attrs) {
		for (const key of Object.keys(attrs)) {
			const value = attrs[key];
			if (value === null || value === undefined || value === false) continue;
			if (key === 'class') el.className = value;
			else if (key === 'text') el.textContent = value;
			else if (key === 'dataset') Object.assign(el.dataset, value);
			else if (key === 'on') for (const type of Object.keys(value)) el.addEventListener(type, value[type]);
			else if (key === 'style') for (const prop of Object.keys(value)) el.style.setProperty(prop, value[prop]);
			else if (key === 'value') el.value = value;
			else if (key === 'checked' || key === 'disabled' || key === 'hidden' || key === 'selected') el[key] = !!value;
			else el.setAttribute(key, value === true ? '' : String(value));
		}
	}
	append(el, children);
	return el;
}

export function append(el, children) {
	for (const child of children) {
		if (child === null || child === undefined || child === false) continue;
		if (Array.isArray(child)) append(el, child);
		else el.appendChild(typeof child === 'object' ? child : document.createTextNode(String(child)));
	}
	return el;
}

export function clear(el) {
	while (el.firstChild) el.removeChild(el.firstChild);
	return el;
}

export function $(selector, root = document) {
	return root.querySelector(selector);
}

export function $$(selector, root = document) {
	return Array.from(root.querySelectorAll(selector));
}

// ---- icons ---------------------------------------------------------------------------------
// 24x24, drawn with strokes. Each entry is a list of path "d" strings.

const ICONS = {
	plus: ['M12 5v14', 'M5 12h14'],
	minus: ['M5 12h14'],
	x: ['M6 6l12 12', 'M18 6L6 18'],
	check: ['M5 12.5l4.5 4.5L19 7.5'],
	trash: ['M4 7h16', 'M9 7V4h6v3', 'M6 7l1 13h10l1-13', 'M10 11v6', 'M14 11v6'],
	undo: ['M9 7L4 12l5 5', 'M4 12h10a6 6 0 0 1 0 12'],
	redo: ['M15 7l5 5-5 5', 'M20 12H10a6 6 0 0 0 0 12'],
	bold: ['M7 4h6a4 4 0 0 1 0 8H7z', 'M7 12h7a4 4 0 0 1 0 8H7z'],
	strike: ['M4 12h16', 'M16 7c-.6-1.8-2.2-3-4.3-3C9.4 4 7.5 5.3 7.5 7.3c0 1.5 1 2.4 2.6 3', 'M8 17c.6 1.8 2.2 3 4.3 3 2.3 0 4.2-1.3 4.2-3.3 0-.6-.2-1.2-.5-1.7'],
	highlight: ['M4 20h16', 'M7 16l-1-4 9-9 4 4-9 9z', 'M13 5l4 4'],
	arrowRight: ['M4 12h15', 'M13 6l6 6-6 6'],
	arrowLeft: ['M20 12H5', 'M11 6l-6 6 6 6'],
	arrowUp: ['M12 20V5', 'M6 11l6-6 6 6'],
	arrowDown: ['M12 4v15', 'M6 13l6 6 6-6'],
	rowBelow: ['M4 5h16v6H4z', 'M12 15v6', 'M9 18h6'],
	rowAbove: ['M4 13h16v6H4z', 'M12 3v6', 'M9 6h6'],
	respond: ['M3 6h8v5H3z', 'M13 14h8v5h-8z', 'M7 11v5.5h6'],
	fold: ['M9 6l6 6-6 6'],
	unfold: ['M6 9l6 6 6-6'],
	search: ['M11 4a7 7 0 1 0 0 14a7 7 0 0 0 0-14z', 'M16 16l4.5 4.5'],
	download: ['M12 4v11', 'M7 11l5 5 5-5', 'M5 20h14'],
	upload: ['M12 16V5', 'M7 9l5-5 5 5', 'M5 20h14'],
	share: ['M12 15V4', 'M8 8l4-4 4 4', 'M6 12H5v8h14v-8h-1'],
	gear: [
		'M12 8.5a3.5 3.5 0 1 0 0 7a3.5 3.5 0 0 0 0-7z',
		'M12 2.5v3', 'M12 18.5v3', 'M2.5 12h3', 'M18.5 12h3', 'M5.3 5.3l2.1 2.1', 'M16.6 16.6l2.1 2.1', 'M5.3 18.7l2.1-2.1', 'M16.6 7.4l2.1-2.1'
	],
	help: ['M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18z', 'M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1 1-1 1.7', 'M12 16.8v.2'],
	home: ['M4 11l8-7 8 7', 'M6 10v9h4v-5h4v5h4v-9'],
	clock: ['M12 4a8 8 0 1 0 0 16a8 8 0 0 0 0-16z', 'M12 8v4l3 2'],
	play: ['M8 5l11 7-11 7z'],
	pause: ['M8 5v14', 'M16 5v14'],
	reset: ['M5 12a7 7 0 1 0 2.2-5.1', 'M5 4v4h4'],
	notes: ['M6 3h9l4 4v14H6z', 'M14 3v5h5', 'M9 12h7', 'M9 16h7'],
	command: ['M9 9h6v6H9z', 'M9 9V6.5A2.5 2.5 0 1 0 6.5 9H9', 'M15 9V6.5A2.5 2.5 0 1 1 17.5 9H15', 'M9 15v2.5A2.5 2.5 0 1 1 6.5 15H9', 'M15 15v2.5a2.5 2.5 0 1 0 2.5-2.5H15'],
	more: ['M6 12h.01', 'M12 12h.01', 'M18 12h.01'],
	copy: ['M9 9h11v11H9z', 'M5 15H4V4h11v1'],
	history: ['M4 12a8 8 0 1 0 2.5-5.8', 'M4 4v4.5h4.5', 'M12 8v4l3 2'],
	print: ['M7 8V3h10v5', 'M7 17H4V9h16v8h-3', 'M7 14h10v7H7z'],
	alert: ['M12 3l10 18H2z', 'M12 10v5', 'M12 17.8v.2'],
	eye: ['M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z', 'M12 9a3 3 0 1 0 0 6a3 3 0 0 0 0-6z'],
	file: ['M6 3h9l4 4v14H6z', 'M14 3v5h5'],
	columns: ['M4 4h16v16H4z', 'M9.3 4v16', 'M14.7 4v16'],
	info: ['M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18z', 'M12 11v6', 'M12 7.3v.2'],
	sidebar: ['M4 4h16v16H4z', 'M9 4v16'],
	extend: ['M3 12h4', 'M17 12h4', 'M12 8a4 4 0 1 0 0 8a4 4 0 0 0 0-8z', 'M10.5 12h3', 'M12.5 10.5l1.5 1.5-1.5 1.5'],
	link: ['M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1', 'M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1'],
	tag: ['M3 12V4h8l10 10-8 8z', 'M7.5 8v.01'],
	duplicate: ['M8 8h12v12H8z', 'M4 16V4h12', 'M14 11v6', 'M11 14h6'],
	drag: ['M9 6h.01', 'M15 6h.01', 'M9 12h.01', 'M15 12h.01', 'M9 18h.01', 'M15 18h.01']
};

export function icon(name, size = 16) {
	const svg = document.createElementNS(SVG_NS, 'svg');
	svg.setAttribute('viewBox', '0 0 24 24');
	svg.setAttribute('width', String(size));
	svg.setAttribute('height', String(size));
	svg.setAttribute('fill', 'none');
	svg.setAttribute('stroke', 'currentColor');
	svg.setAttribute('stroke-width', name === 'more' || name === 'drag' ? '3' : '1.8');
	svg.setAttribute('stroke-linecap', 'round');
	svg.setAttribute('stroke-linejoin', 'round');
	svg.setAttribute('aria-hidden', 'true');
	svg.classList.add('icon');
	for (const d of ICONS[name] || ICONS.info) {
		const path = document.createElementNS(SVG_NS, 'path');
		path.setAttribute('d', d);
		svg.appendChild(path);
	}
	return svg;
}

export function hasIcon(name) {
	return Object.prototype.hasOwnProperty.call(ICONS, name);
}

/** The Petal mark: five petals around a centre. */
export function logo(size = 22) {
	const svg = document.createElementNS(SVG_NS, 'svg');
	svg.setAttribute('viewBox', '0 0 48 48');
	svg.setAttribute('width', String(size));
	svg.setAttribute('height', String(size));
	svg.setAttribute('aria-hidden', 'true');
	svg.classList.add('logo');
	for (let i = 0; i < 5; i++) {
		const petal = document.createElementNS(SVG_NS, 'ellipse');
		petal.setAttribute('cx', '24');
		petal.setAttribute('cy', '12.5');
		petal.setAttribute('rx', '6.6');
		petal.setAttribute('ry', '10.5');
		petal.setAttribute('transform', `rotate(${i * 72} 24 24)`);
		petal.setAttribute('class', i % 2 === 0 ? 'logo-a' : 'logo-b');
		svg.appendChild(petal);
	}
	const centre = document.createElementNS(SVG_NS, 'circle');
	centre.setAttribute('cx', '24');
	centre.setAttribute('cy', '24');
	centre.setAttribute('r', '4.6');
	centre.setAttribute('class', 'logo-c');
	svg.appendChild(centre);
	return svg;
}

// ---- files and clipboard -------------------------------------------------------------------

/** Save data as a file through the browser's normal download path. */
export function download(filename, data, mime = 'application/octet-stream') {
	const blob = data instanceof Blob ? data : new Blob([data], { type: mime });
	const url = URL.createObjectURL(blob);
	const a = h('a', { href: url, download: filename, hidden: true });
	document.body.appendChild(a);
	a.click();
	setTimeout(() => {
		a.remove();
		URL.revokeObjectURL(url);
	}, 1000);
}

export async function copyText(text) {
	try {
		if (navigator.clipboard && navigator.clipboard.writeText) {
			await navigator.clipboard.writeText(text);
			return true;
		}
	} catch {
		// fall through to the selection-based copy
	}
	const area = h('textarea', { class: 'offscreen', readonly: true, 'aria-hidden': 'true' });
	area.value = text;
	document.body.appendChild(area);
	const previous = document.activeElement;
	area.select();
	let ok = false;
	try {
		ok = document.execCommand('copy');
	} catch {
		ok = false;
	}
	area.remove();
	if (previous && previous.focus) previous.focus();
	return ok;
}

/** Ask the user for one file and resolve with it (or null if they cancel). */
export function pickFile(accept) {
	return new Promise((resolve) => {
		const input = h('input', { type: 'file', accept, hidden: true });
		let done = false;
		const finish = (file) => {
			if (done) return;
			done = true;
			input.remove();
			resolve(file);
		};
		input.addEventListener('change', () => finish(input.files && input.files[0] ? input.files[0] : null));
		input.addEventListener('cancel', () => finish(null));
		document.body.appendChild(input);
		input.click();
	});
}

export function readFileText(file, maxBytes) {
	return new Promise((resolve, reject) => {
		if (maxBytes && file.size > maxBytes) {
			reject(new Error('That file is too large (' + Math.round(file.size / 1e6) + ' MB).'));
			return;
		}
		const reader = new FileReader();
		reader.onload = () => resolve(String(reader.result));
		reader.onerror = () => reject(new Error('Could not read the file.'));
		reader.readAsText(file, 'utf-8');
	});
}

// ---- caret helpers for editable cells ------------------------------------------------------

function selectionIn(el) {
	const sel = window.getSelection();
	if (!sel || sel.rangeCount === 0) return null;
	const range = sel.getRangeAt(0);
	return el.contains(range.startContainer) ? { sel, range } : null;
}

/** Caret position as a character offset into the element's text (or null). */
export function caretOffset(el) {
	const s = selectionIn(el);
	if (!s) return null;
	const pre = document.createRange();
	pre.selectNodeContents(el);
	pre.setEnd(s.range.startContainer, s.range.startOffset);
	return pre.toString().length;
}

export function hasSelection(el) {
	const s = selectionIn(el);
	return !!s && !s.range.collapsed;
}

/** Put the caret at a character offset, or 'end'. */
export function setCaret(el, offset) {
	const sel = window.getSelection();
	if (!sel) return;
	const range = document.createRange();
	if (offset === 'end' || offset === null || offset === undefined) {
		range.selectNodeContents(el);
		range.collapse(false);
	} else {
		let remaining = Math.max(0, offset);
		const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
		let node = walker.nextNode();
		let placed = false;
		while (node) {
			if (remaining <= node.length) {
				range.setStart(node, remaining);
				placed = true;
				break;
			}
			remaining -= node.length;
			node = walker.nextNode();
		}
		if (!placed) range.selectNodeContents(el);
		range.collapse(placed);
	}
	sel.removeAllRanges();
	sel.addRange(range);
}

export function textBeforeCaret(el) {
	const offset = caretOffset(el);
	return offset === null ? null : el.textContent.slice(0, offset);
}

function caretRect(el) {
	const s = selectionIn(el);
	if (!s) return null;
	const range = s.range.cloneRange();
	range.collapse(true);
	const rects = range.getClientRects();
	if (rects.length) return rects[0];
	// An empty line gives no rects; measure a temporary zero-width marker instead.
	const probe = document.createTextNode('​');
	range.insertNode(probe);
	const rect = range.getBoundingClientRect();
	probe.remove();
	el.normalize();
	return rect;
}

/** Is the caret on the first (edge = 'top') or last ('bottom') visual line of the element? */
export function caretOnEdgeLine(el, edge) {
	if (!el.textContent) return true;
	const rect = caretRect(el);
	if (!rect || (rect.height === 0 && rect.top === 0)) return true;
	const box = el.getBoundingClientRect();
	const style = getComputedStyle(el);
	const line = parseFloat(style.lineHeight) || rect.height || 16;
	if (edge === 'top') return rect.top - box.top - parseFloat(style.paddingTop || '0') < line * 0.6;
	return box.bottom - rect.bottom - parseFloat(style.paddingBottom || '0') < line * 0.6;
}

/** Replace the current selection (inside an editable element) with plain text. */
export function insertPlainText(text) {
	let ok = false;
	try {
		ok = document.execCommand('insertText', false, text);
	} catch {
		ok = false;
	}
	if (ok) return;
	const sel = window.getSelection();
	if (!sel || !sel.rangeCount) return;
	const range = sel.getRangeAt(0);
	range.deleteContents();
	const node = document.createTextNode(text);
	range.insertNode(node);
	range.setStartAfter(node);
	range.collapse(true);
	sel.removeAllRanges();
	sel.addRange(range);
}

/** Delete `count` characters before the caret and insert `text` there. Keeps the caret after it. */
export function replaceBeforeCaret(el, count, text) {
	const offset = caretOffset(el);
	if (offset === null || offset < count) return false;
	const full = el.textContent;
	el.textContent = full.slice(0, offset - count) + text + full.slice(offset);
	setCaret(el, offset - count + text.length);
	return true;
}
