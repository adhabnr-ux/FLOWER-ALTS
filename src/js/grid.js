// The flow itself: a tree of cells drawn as columns, edited in place.
//
// DOM shape (one .node per cell; a cell's responses sit to its right, stacked):
//   .node > .cell > .cell-text[contenteditable]
//         > .kids > .node ...
// The model is the source of truth. Typing writes into it through doc.editText(); every other
// change arrives as an event from the Doc and is patched into the DOM here, one node at a time.

import { h, clear, icon, caretOffset, hasSelection, setCaret, textBeforeCaret, caretOnEdgeLine, insertPlainText, replaceBeforeCaret } from './dom.js';
import { ROOT, makeCell, isEditable, isHidden, firstEditableDown, subtreeIds, LIMITS } from './model.js';
import {
	addSibling, addChild, addUnderNextParent, addInColumn, deleteCell, toggleFlag, setHighlight, toggleFold, extend, moveSibling,
	copySubtree, pasteBelow, duplicateCell, renameFlow, navTarget, firstCell
} from './commands.js';
import { isSideA } from './exporters.js';
import { matchShorthand, cleanRules } from './shorthand.js';
import { IS_MAC } from './ui.js';

let plaintextOnly = null;

/** Does this browser support contenteditable="plaintext-only"? (Older Firefox does not.) */
function supportsPlaintextOnly() {
	if (plaintextOnly === null) {
		const probe = document.createElement('div');
		try {
			probe.contentEditable = 'plaintext-only';
			plaintextOnly = probe.contentEditable === 'plaintext-only';
		} catch {
			plaintextOnly = false;
		}
	}
	return plaintextOnly;
}

const MAX_PASTE_LINES = 200;

export class FlowGrid {
	/**
	 * ctx: { doc, settings(), focusCell(id, caret), run(commandId), toast(msg, opts), clip: { get(), set(v) }, onFocus(id) }
	 */
	constructor(ctx) {
		this.ctx = ctx;
		this.flowId = null;
		this.els = new Map(); // id -> { el, cell, text, kids, depth }
		this.focusedId = null;
		this.lastId = null;
		this.pathEls = [];
		this.marks = { unanswered: new Set(), hits: new Set(), current: null };
		this.rules = [];

		this.title = h('input', {
			class: 'flow-title',
			type: 'text',
			placeholder: 'Name this flow',
			'aria-label': 'Flow name',
			maxlength: LIMITS.title,
			spellcheck: 'false',
			autocomplete: 'off'
		});
		this.head = h('div', { class: 'flow-head', role: 'row' });
		this.cols = h('div', { class: 'flow-cols', 'aria-hidden': 'true' });
		this.rootKids = h('div', { class: 'kids root-kids' });
		this.body = h('div', { class: 'flow-body' }, this.cols, this.rootKids);
		this.sheet = h('div', { class: 'flow-sheet' }, this.head, this.body);
		this.scroller = h('div', { class: 'flow-scroll' }, this.sheet);
		this.el = h('div', { class: 'flow' }, h('div', { class: 'flow-title-row' }, this.title), this.scroller);

		this.body.addEventListener('keydown', (e) => this.onKeyDown(e));
		this.body.addEventListener('beforeinput', (e) => this.onBeforeInput(e));
		this.body.addEventListener('input', (e) => this.onInput(e));
		this.body.addEventListener('paste', (e) => this.onPaste(e));
		this.body.addEventListener('drop', (e) => this.onDrop(e));
		this.body.addEventListener('focusin', (e) => this.onFocusIn(e));
		this.body.addEventListener('focusout', (e) => this.onFocusOut(e));
		this.body.addEventListener('click', (e) => this.onClick(e));
		this.head.addEventListener('click', (e) => this.onHeadClick(e));
		this.head.addEventListener('dblclick', (e) => {
			if (e.target.closest('.col-name')) this.ctx.run('flow.columns');
		});
		this.title.addEventListener('change', () => {
			if (this.flowId) renameFlow(this.doc, this.flowId, this.title.value.trim());
		});
		this.title.addEventListener('keydown', (e) => {
			if ((e.key === 'Enter' || e.key === 'ArrowDown') && !e.isComposing) {
				e.preventDefault();
				this.title.blur();
				// Back to where the caret was (after a rename), or into the first cell (a new flow).
				const target = this.lastId && this.els.has(this.lastId) ? this.lastId : this.flowId && firstCell(this.doc, this.flowId);
				if (target) this.focusCell(target, 'end');
			} else if (e.key === 'Escape') {
				const flow = this.doc.node(this.flowId);
				this.title.value = flow ? flow.name : '';
				this.title.blur();
			}
		});
		if (typeof ResizeObserver !== 'undefined') {
			this.resizer = new ResizeObserver(() => this.layout());
			this.resizer.observe(this.scroller);
		}
	}

	get doc() {
		return this.ctx.doc;
	}

	destroy() {
		if (this.resizer) this.resizer.disconnect();
		this.el.remove();
	}

	// ---- rendering ---------------------------------------------------------------------------

	/** Draw a flow from scratch. */
	show(flowId) {
		const flow = this.doc.node(flowId);
		const scroll = this.flowId === flowId ? { x: this.scroller.scrollLeft, y: this.scroller.scrollTop } : { x: 0, y: 0 };
		this.flowId = flow ? flowId : null;
		this.els.clear();
		this.pathEls = [];
		this.focusedId = null;
		clear(this.head);
		clear(this.cols);
		clear(this.rootKids);
		this.el.classList.toggle('flow-none', !flow);
		if (!flow) {
			this.title.value = '';
			return;
		}
		if (document.activeElement !== this.title) this.title.value = flow.name;
		this.rules = cleanRules(this.ctx.settings().shorthandRules);
		this.els.set(flowId, { el: this.body, cell: null, text: null, kids: this.rootKids, depth: -1 });

		const frag = document.createDocumentFragment();
		let deepest = flow.columns.length - 1;
		for (const kid of flow.kids) frag.appendChild(this.renderNode(kid, 0));
		for (const rec of this.els.values()) if (rec.depth > deepest) deepest = rec.depth;
		this.rootKids.appendChild(frag);
		this.columnCount = deepest + 1;

		for (let i = 0; i < this.columnCount; i++) {
			const side = isSideA(flow, i) ? 'side-a' : 'side-b';
			const named = i < flow.columns.length;
			this.head.appendChild(
				h(
					'div',
					{ class: 'col-head ' + side, role: 'columnheader', dataset: { col: String(i) } },
					h('span', { class: 'col-name', text: named ? flow.columns[i] : '', title: named ? 'Double-click to edit the speeches' : null }),
					named
						? h('button', { class: 'col-add', type: 'button', title: 'New argument starting in ' + (flow.columns[i] || 'this speech'), 'aria-label': 'New argument in ' + (flow.columns[i] || 'this speech') }, icon('plus', 13))
						: null
				)
			);
			this.cols.appendChild(h('div', { class: 'col-bg ' + side }));
		}
		this.layout();
		this.applyMarks();
		this.scroller.scrollLeft = scroll.x;
		this.scroller.scrollTop = scroll.y;
	}

	renderNode(id, depth) {
		const node = this.doc.node(id);
		const flow = this.doc.node(this.flowId);
		const el = h('div', { class: 'node', dataset: { id } });
		const cell = h('div', { class: 'cell ' + (isSideA(flow, depth) ? 'side-a' : 'side-b') });
		let text = null;
		if (node.empty) {
			cell.classList.add('spacer');
		} else if (node.ext) {
			cell.classList.add('ext');
			cell.appendChild(h('span', { class: 'ext-arrow', title: 'Extended through this speech', role: 'img', 'aria-label': 'extended' }, icon('arrowRight', 15)));
		} else {
			const settings = this.ctx.settings();
			text = h('div', {
				class: 'cell-text',
				contenteditable: supportsPlaintextOnly() ? 'plaintext-only' : 'true',
				spellcheck: settings.spellcheck ? 'true' : 'false',
				role: 'textbox',
				'aria-label': (flow.columns[depth] || 'Speech ' + (depth + 1)) + ' argument',
				autocapitalize: 'sentences',
				dataset: { ph: node.ph || '' }
			});
			if (node.text) text.textContent = node.text;
			cell.appendChild(text);
			cell.appendChild(h('button', { class: 'fold-btn', type: 'button', tabindex: '-1', title: 'Fold or unfold the responses (Ctrl+L)' }));
		}
		const kids = h('div', { class: 'kids' });
		for (const kid of node.kids) kids.appendChild(this.renderNode(kid, depth + 1));
		el.appendChild(cell);
		el.appendChild(kids);
		this.els.set(id, { el, cell, text, kids, depth });
		this.decorate(id);
		return el;
	}

	/** Bring a cell's classes in line with the model. */
	decorate(id) {
		const rec = this.els.get(id);
		const node = this.doc.node(id);
		if (!rec || !rec.cell || !node) return;
		const c = rec.cell.classList;
		c.toggle('bold', !!node.bold);
		c.toggle('crossed', !!node.crossed);
		c.toggle('hl-1', node.hl === 1);
		c.toggle('hl-2', node.hl === 2);
		c.toggle('hl-3', node.hl === 3);
		c.toggle('has-kids', node.kids.length > 0);
		rec.el.classList.toggle('folded', !!node.fold);
		if (rec.text) {
			if ((rec.text.dataset.ph || '') !== (node.ph || '')) rec.text.dataset.ph = node.ph || '';
			const button = rec.cell.querySelector('.fold-btn');
			if (button) {
				const hidden = node.fold ? subtreeIds(this.doc.round, id).length - 1 : 0;
				button.textContent = node.fold ? '+' + hidden : '';
				button.setAttribute('aria-label', node.fold ? 'Unfold ' + hidden + ' hidden responses' : 'Fold responses');
			}
		}
	}

	layout() {
		const settings = this.ctx.settings();
		let width = settings.columnWidth;
		if (settings.fitColumns && this.columnCount) {
			const available = this.scroller.clientWidth;
			if (available > 0) width = Math.max(110, Math.floor(available / this.columnCount));
		}
		this.el.style.setProperty('--colw', width + 'px');
	}

	/** Settings changed: refresh what depends on them without rebuilding the flow. */
	refreshSettings() {
		const settings = this.ctx.settings();
		this.rules = cleanRules(settings.shorthandRules);
		const spell = settings.spellcheck ? 'true' : 'false';
		for (const rec of this.els.values()) if (rec.text) rec.text.spellcheck = spell === 'true';
		this.layout();
	}

	// ---- model -> DOM ------------------------------------------------------------------------

	applyChange(change) {
		if (!this.flowId) return;
		for (const ev of change.events) {
			if (ev.t === 'replace') {
				this.show(this.doc.node(this.flowId) ? this.flowId : null);
				return;
			}
			if (ev.t === 'ins') {
				const parent = this.els.get(ev.parent);
				if (!parent || ev.parent === ROOT) continue;
				// Rendering reads the finished round, so a node inserted under one inserted earlier in
				// the same change is already on screen.
				if (this.els.has(ev.id)) continue;
				const el = this.renderNode(ev.id, parent.depth + 1);
				parent.kids.insertBefore(el, parent.kids.children[ev.index] || null);
				this.decorate(ev.parent);
				this.growColumns();
			} else if (ev.t === 'del') {
				if (ev.id === this.flowId) {
					this.show(null);
					return;
				}
				const rec = this.els.get(ev.id);
				if (!rec) continue;
				rec.el.remove();
				for (const gone of ev.ids) this.els.delete(gone);
				if (ev.ids.includes(this.focusedId)) this.focusedId = null;
				if (ev.ids.includes(this.lastId)) this.lastId = null;
				this.decorate(ev.parent);
			} else if (ev.t === 'set') {
				if (ev.id === this.flowId) {
					if (ev.keys.includes('columns') || ev.keys.includes('invert')) {
						const keep = this.focusedId;
						this.show(this.flowId);
						if (keep) this.focusCell(keep, 'end');
					}
					if (ev.keys.includes('name') && document.activeElement !== this.title) this.title.value = this.doc.node(this.flowId).name;
					continue;
				}
				const rec = this.els.get(ev.id);
				if (!rec) continue;
				if (ev.keys.includes('text') && !ev.live && rec.text) {
					const want = this.doc.node(ev.id).text;
					if (rec.text.textContent !== want) rec.text.textContent = want;
				}
				this.decorate(ev.id);
			} else if (ev.t === 'move') {
				const rec = this.els.get(ev.id);
				const parent = this.els.get(ev.parent);
				if (!rec || !parent) continue;
				rec.el.remove();
				if (rec.depth === parent.depth + 1) {
					parent.kids.insertBefore(rec.el, parent.kids.children[ev.index] || null);
				} else {
					for (const gone of subtreeIds(this.doc.round, ev.id)) this.els.delete(gone);
					parent.kids.insertBefore(this.renderNode(ev.id, parent.depth + 1), parent.kids.children[ev.index] || null);
				}
				this.decorate(ev.from);
				this.decorate(ev.parent);
			}
		}
		this.applyMarks();
	}

	/** A cell landed past the last drawn column (only possible with imported data): redraw. */
	growColumns() {
		let deepest = 0;
		for (const rec of this.els.values()) if (rec.depth > deepest) deepest = rec.depth;
		if (deepest + 1 > this.columnCount) this.show(this.flowId);
	}

	// ---- focus -------------------------------------------------------------------------------

	has(id) {
		return this.els.has(id);
	}

	/** Put the caret in a cell. caret: 'end' | 'start' | number. Returns false if it is not here. */
	focusCell(id, caret = 'end') {
		let rec = this.els.get(id);
		if (!rec || !rec.text) return false;
		if (isHidden(this.doc.round, id)) {
			const ops = [];
			let node = this.doc.node(this.doc.node(id).parent);
			while (node && node.kind === 'cell') {
				if (node.fold) ops.push({ op: 'set', id: node.id, props: { fold: null } });
				node = this.doc.node(node.parent);
			}
			if (ops.length) this.doc.apply(ops, { undoable: false });
			rec = this.els.get(id);
			if (!rec || !rec.text) return false;
		}
		if (document.activeElement !== rec.text) {
			rec.text.focus({ preventScroll: true });
			setCaret(rec.text, caret === 'start' ? 0 : caret);
		}
		rec.cell.scrollIntoView({ block: 'nearest', inline: 'nearest' });
		return true;
	}

	/**
	 * Where the caret is: { id, offset } of the cell being edited, or null. Asked of the document
	 * rather than of focus events, so it is also right while this window is behind another one
	 * (a browser blurs the cell then, but the window still knows where its caret is).
	 */
	caretPlace() {
		const el = document.activeElement;
		if (!el || !el.classList || !el.classList.contains('cell-text') || !this.body.contains(el)) return null;
		const node = el.closest('.node');
		return node ? { id: node.dataset.id, offset: caretOffset(el) } : null;
	}

	focusTitle() {
		this.title.focus();
		this.title.select();
	}

	/** The cell commands act on: the focused one, or the one that had focus last. */
	targetId() {
		const id = this.focusedId || this.lastId;
		return id && this.els.has(id) ? id : null;
	}

	go(target, caret) {
		if (target === 'title') this.focusTitle();
		else if (target) this.ctx.focusCell(target, caret);
	}

	onFocusIn(e) {
		const text = e.target.closest ? e.target.closest('.cell-text') : null;
		if (!text) return;
		const id = text.closest('.node').dataset.id;
		this.focusedId = id;
		this.lastId = id;
		this.setPath(id);
		this.ctx.onFocus(id);
	}

	onFocusOut(e) {
		const text = e.target.closest ? e.target.closest('.cell-text') : null;
		if (!text) return;
		this.focusedId = null;
		this.doc.commit(); // one undo step per visit to a cell
		this.ctx.onFocus(null);
	}

	/** Light up the chain of arguments leading to the focused cell. */
	setPath(id) {
		for (const el of this.pathEls) el.classList.remove('in-path', 'current');
		this.pathEls = [];
		if (!id) return;
		const self = this.els.get(id);
		if (self && self.cell) {
			self.cell.classList.add('current');
			this.pathEls.push(self.cell);
		}
		if (!this.ctx.settings().lineage) return;
		let node = this.doc.node(id);
		node = node && this.doc.node(node.parent);
		while (node && node.kind === 'cell') {
			const rec = this.els.get(node.id);
			if (rec && rec.cell) {
				rec.cell.classList.add('in-path');
				this.pathEls.push(rec.cell);
			}
			node = this.doc.node(node.parent);
		}
	}

	// ---- marks (unanswered arguments, search hits) -------------------------------------------

	setMarks(marks) {
		this.clearMarks();
		this.marks = { unanswered: marks.unanswered || new Set(), hits: marks.hits || new Set(), current: marks.current || null };
		this.applyMarks();
	}

	clearMarks() {
		for (const el of this.body.querySelectorAll('.unanswered, .hit, .hit-current')) el.classList.remove('unanswered', 'hit', 'hit-current');
	}

	applyMarks() {
		const { unanswered, hits, current } = this.marks;
		if (!unanswered.size && !hits.size && !current) return;
		for (const [id, rec] of this.els) {
			if (!rec.cell) continue;
			rec.cell.classList.toggle('unanswered', unanswered.has(id));
			rec.cell.classList.toggle('hit', hits.has(id));
			rec.cell.classList.toggle('hit-current', current === id);
		}
	}

	// ---- typing ------------------------------------------------------------------------------

	cellOf(target) {
		const text = target && target.closest ? target.closest('.cell-text') : null;
		if (!text) return null;
		return { text, id: text.closest('.node').dataset.id };
	}

	/** Collapse anything the browser inserted (a <br>, a <div>, a line break) back to plain text. */
	flatten(text) {
		const offset = caretOffset(text);
		const clean = text.textContent.replace(/\r?\n|\r/g, ' ');
		text.textContent = clean;
		if (offset !== null) setCaret(text, Math.min(offset, clean.length));
	}

	onBeforeInput(e) {
		const hit = this.cellOf(e.target);
		if (!hit) return;
		const type = e.inputType || '';
		if (type === 'historyUndo') {
			e.preventDefault();
			this.ctx.run('edit.undo');
		} else if (type === 'historyRedo') {
			e.preventDefault();
			this.ctx.run('edit.redo');
		} else if (type.startsWith('format')) {
			e.preventDefault();
		} else if (type === 'insertParagraph' || type === 'insertLineBreak') {
			// Reached only when keydown did not handle Enter (on-screen keyboards).
			e.preventDefault();
			if (!e.isComposing) this.act('enter', hit.id);
		}
	}

	onInput(e) {
		const hit = this.cellOf(e.target);
		if (!hit) return;
		const { text, id } = hit;
		if (text.firstElementChild || /[\r\n]/.test(text.textContent)) this.flatten(text);
		if (!e.isComposing && e.inputType === 'insertText' && this.ctx.settings().shorthand && this.rules.length) {
			const before = textBeforeCaret(text);
			const match = before ? matchShorthand(before, this.rules) : null;
			if (match) replaceBeforeCaret(text, match.remove, match.insert);
		}
		this.doc.editText(id, text.textContent);
	}

	onPaste(e) {
		const hit = this.cellOf(e.target);
		if (!hit) return;
		e.preventDefault();
		const raw = e.clipboardData ? e.clipboardData.getData('text/plain') : '';
		this.insertText(hit, raw);
	}

	onDrop(e) {
		const hit = this.cellOf(e.target);
		e.preventDefault();
		if (!hit || !e.dataTransfer) return;
		const raw = e.dataTransfer.getData('text/plain');
		if (!raw) return;
		hit.text.focus();
		setCaret(hit.text, 'end');
		this.insertText(hit, raw);
	}

	/**
	 * Text arriving from outside. One line goes in at the caret. Several lines pasted into an
	 * empty cell become one cell per line (a list of arguments); otherwise they are joined.
	 */
	insertText(hit, raw) {
		const clean = String(raw || '').replace(/\r\n?/g, '\n');
		const lines = clean.split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
		if (!lines.length) return;
		const { text, id } = hit;
		if (lines.length > 1 && lines.length <= MAX_PASTE_LINES && text.textContent.trim() === '') {
			const node = this.doc.node(id);
			const parent = this.doc.node(node.parent);
			const index = parent.kids.indexOf(id);
			const ops = [{ op: 'set', id, props: { text: lines[0].slice(0, LIMITS.text) } }];
			let last = id;
			lines.slice(1).forEach((line, i) => {
				const cell = makeCell({ parent: node.parent, text: line.slice(0, LIMITS.text) });
				ops.push({ op: 'ins', parent: node.parent, index: index + 1 + i, nodes: [cell] });
				last = cell.id;
			});
			this.doc.apply(ops, { before: id, after: last });
			this.ctx.toast('Pasted ' + lines.length + ' lines as ' + lines.length + ' cells', { action: { label: 'Undo', run: () => this.ctx.run('edit.undo') } });
			return;
		}
		// Going into existing text: keep a space at either end, so " word" pasted mid-sentence stays apart.
		let joined = lines.join(' ');
		if (/^[ \t]/.test(clean)) joined = ' ' + joined;
		if (/[ \t]$/.test(clean)) joined += ' ';
		insertPlainText(joined);
		if (text.firstElementChild) this.flatten(text);
		this.doc.editText(id, text.textContent);
	}

	// ---- keyboard ----------------------------------------------------------------------------

	onKeyDown(e) {
		const hit = this.cellOf(e.target);
		if (!hit || e.isComposing || e.keyCode === 229) return;
		const { text, id } = hit;
		const mod = IS_MAC ? e.metaKey : e.ctrlKey;
		const anyMod = e.ctrlKey || e.metaKey;
		const settings = this.ctx.settings();
		const key = e.key;
		const stop = () => {
			e.preventDefault();
			e.stopPropagation();
		};

		if (key === 'Enter') {
			stop();
			if (e.altKey && e.shiftKey) this.act('respondNext', id);
			else if (e.altKey) this.act('addAbove', id);
			else if (e.shiftKey) this.act('respond', id);
			else if (anyMod) this.act('addBelow', id);
			else this.act('enter', id);
			return;
		}
		if (key === 'Tab' && !anyMod && !e.altKey) {
			stop();
			this.go(navTarget(this.doc, id, e.shiftKey ? 'prev' : 'next', { tabReturnsToParent: settings.tabReturnsToParent }), 'end');
			return;
		}
		if (key === 'Escape') {
			stop();
			text.blur();
			return;
		}
		if (key === 'ArrowUp' || key === 'ArrowDown') {
			if (anyMod) return; // Mod+Alt+arrows switch flows (handled by the app)
			if (e.altKey) {
				stop();
				this.act(key === 'ArrowUp' ? 'moveUp' : 'moveDown', id);
				return;
			}
			if (e.shiftKey) return;
			const dir = key === 'ArrowUp' ? 'up' : 'down';
			if (settings.arrowMode === 'caret' && !caretOnEdgeLine(text, dir === 'up' ? 'top' : 'bottom')) return;
			stop();
			this.go(navTarget(this.doc, id, dir), 'end');
			return;
		}
		if (key === 'ArrowLeft' || key === 'ArrowRight') {
			if (e.shiftKey || e.altKey || anyMod || hasSelection(text)) return;
			const offset = caretOffset(text);
			if (key === 'ArrowLeft' && offset === 0) {
				stop();
				this.go(navTarget(this.doc, id, 'left'), 'end');
			} else if (key === 'ArrowRight' && offset === text.textContent.length) {
				const target = navTarget(this.doc, id, 'right');
				if (target) {
					stop();
					this.go(target, 'start');
				}
			}
			return;
		}
		if ((key === 'Home' || key === 'End') && IS_MAC && !anyMod && !e.altKey) {
			// A Mac scrolls the page on Home and End and leaves the caret where it was. In a cell
			// they go to the ends of the line, as on every other computer (Shift selects).
			const selection = window.getSelection();
			if (selection && typeof selection.modify === 'function') {
				stop();
				selection.modify(e.shiftKey ? 'extend' : 'move', key === 'Home' ? 'backward' : 'forward', 'lineboundary');
			}
			return;
		}
		if (key === 'Backspace') {
			if (mod && !e.altKey && !e.shiftKey) {
				stop();
				this.act('delete', id);
			} else if (!anyMod && !e.altKey && settings.backspaceDeletesEmpty && text.textContent === '' && this.doc.node(id).kids.length === 0) {
				stop();
				this.act('delete', id);
			}
			return;
		}

		const letter = /^Key[A-Z]$/.test(e.code) ? e.code.slice(3) : key.length === 1 ? key.toUpperCase() : '';
		const typed = key.length === 1 && /[a-z]/i.test(key) ? key.toUpperCase() : letter;
		if (anyMod && e.shiftKey && !e.altKey && typed === 'X') {
			stop();
			this.act('cross', id);
		} else if (mod && !e.shiftKey && !e.altKey) {
			const name = { B: 'bold', E: 'extend', D: 'duplicate' }[typed];
			if (name) {
				stop();
				this.act(name, id);
			}
		}
		if (e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey && typed === 'L') {
			stop();
			this.act('fold', id);
		}
		if (e.altKey && !anyMod && !e.shiftKey) {
			const name = { Digit1: 'hl1', Digit2: 'hl2', Digit3: 'hl3', Digit0: 'hl0', KeyC: 'copy', KeyX: 'cut', KeyV: 'paste' }[e.code];
			if (name) {
				stop();
				this.act(name, id);
			}
		}
	}

	onClick(e) {
		const button = e.target.closest ? e.target.closest('.fold-btn') : null;
		if (button) {
			const id = button.closest('.node').dataset.id;
			toggleFold(this.doc, id);
			return;
		}
		// A click on the cell's padding still puts the caret in it.
		const cell = e.target.classList && e.target.classList.contains('cell') ? e.target : null;
		if (cell) {
			const text = cell.querySelector('.cell-text');
			if (text && document.activeElement !== text) {
				text.focus();
				setCaret(text, 'end');
			}
		}
	}

	onHeadClick(e) {
		const button = e.target.closest ? e.target.closest('.col-add') : null;
		if (!button || !this.flowId) return;
		const col = Number(button.closest('.col-head').dataset.col);
		addInColumn(this.doc, this.flowId, col);
	}

	// ---- cell commands -----------------------------------------------------------------------

	/**
	 * Run an editing command on a cell (default: the focused one). The Doc reports where the
	 * caret should go, so nothing here touches focus directly unless no change was made.
	 */
	act(name, id = this.targetId()) {
		const doc = this.doc;
		const node = id ? doc.node(id) : null;
		if (!node || node.kind !== 'cell') {
			this.ctx.toast('Click a cell first');
			return false;
		}
		const nudge = (message) => {
			this.ctx.toast(message);
			return false;
		};
		switch (name) {
			case 'enter': {
				if (!this.ctx.settings().enterAlwaysCreates) {
					const parent = doc.node(node.parent);
					const next = parent.kids[parent.kids.indexOf(id) + 1];
					const target = next ? firstEditableDown(doc.round, next) : null;
					if (target) {
						this.ctx.focusCell(target, 'end');
						return true;
					}
				}
				return !!addSibling(doc, id, 'below');
			}
			case 'addBelow':
				return !!addSibling(doc, id, 'below');
			case 'addAbove':
				return !!addSibling(doc, id, 'above');
			case 'respond':
				return addChild(doc, id) ? true : nudge('That is the last speech on this flow. Use “Edit speeches” to add another.');
			case 'respondNext':
				return addUnderNextParent(doc, id) ? true : nudge('There is no next argument to answer in the previous speech.');
			case 'extend':
				return extend(doc, id) ? true : nudge(doc.node(node.kids[0]) && doc.node(node.kids[0]).ext ? 'Already extended.' : 'No room to extend: it needs two more speeches.');
			case 'delete': {
				const flow = doc.node(this.flowId);
				if (flow.kids.length === 1 && flow.kids[0] === id && !node.text && !node.kids.length && !node.bold && !node.crossed && !node.hl) return false;
				return !!deleteCell(doc, id);
			}
			case 'bold':
				return toggleFlag(doc, id, 'bold');
			case 'cross':
				return toggleFlag(doc, id, 'crossed');
			case 'hl0':
				return node.hl ? setHighlight(doc, id, node.hl) : false;
			case 'hl1':
			case 'hl2':
			case 'hl3':
				return setHighlight(doc, id, Number(name.slice(2)));
			case 'fold':
				return toggleFold(doc, id) ? true : nudge('Nothing to fold: this argument has no responses.');
			case 'moveUp':
			case 'moveDown':
				return moveSibling(doc, id, name === 'moveUp' ? 'up' : 'down');
			case 'duplicate':
				return !!duplicateCell(doc, id);
			case 'copy':
			case 'cut': {
				const clip = copySubtree(doc, id);
				if (!clip) return false;
				this.ctx.clip.set(clip);
				const count = clip.nodes.length;
				if (name === 'cut') this.act('delete', id);
				this.ctx.toast((name === 'cut' ? 'Cut ' : 'Copied ') + (count === 1 ? 'the cell' : 'the argument and ' + (count - 1) + ' responses') + '. Alt+V pastes it below a cell.');
				return true;
			}
			case 'paste': {
				const clip = this.ctx.clip.get();
				if (!clip) return nudge('Nothing copied yet. Alt+C copies an argument with its responses.');
				return pasteBelow(doc, id, clip) ? true : nudge('That does not fit here.');
			}
			default:
				return false;
		}
	}
}

/** Is this node something FlowGrid would let the caret into? Re-exported for the editor. */
export function canFocus(node) {
	return isEditable(node);
}
