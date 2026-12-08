// The round screen: sidebar (flows, timers), toolbar, the flow grid, find bar, notes panel.

import { h, clear, icon, logo } from './dom.js';
import { debounce, isObject, countWords } from './util.js';
import { Doc, ROOT, flowIdOf, isEditable, subtreeIds } from './model.js';
import { addFlow, deleteFlow, moveFlow, duplicateFlow, firstCell } from './commands.js';
import { getFormat, formatHasSwitch } from './formats.js';
import { findUnanswered, searchRound } from './analysis.js';
import { RoundTimers } from './timers.js';
import { FlowGrid } from './grid.js';
import { TimerView } from './timerview.js';
import { showMenu, keyLabel } from './ui.js';

const TOOLBAR = [
	{ cmd: 'edit.undo', icon: 'undo' },
	{ cmd: 'edit.redo', icon: 'redo' },
	'sep',
	{ cmd: 'cell.addBelow', icon: 'rowBelow', label: 'Add' },
	{ cmd: 'cell.respond', icon: 'respond', label: 'Respond' },
	{ cmd: 'cell.extend', icon: 'extend', label: 'Extend' },
	'sep',
	{ cmd: 'cell.bold', icon: 'bold' },
	{ cmd: 'cell.cross', icon: 'strike' },
	{ cmd: 'cell.highlight', icon: 'highlight' },
	{ cmd: 'cell.fold', icon: 'fold' },
	{ cmd: 'cell.delete', icon: 'trash' },
	'grow',
	{ cmd: 'view.find', icon: 'search' },
	{ cmd: 'view.notes', icon: 'notes' },
	{ cmd: 'round.export', icon: 'download', label: 'Export' },
	{ cmd: 'round.share', icon: 'share' },
	{ cmd: 'app.palette', icon: 'command' },
	{ cmd: 'round.more', icon: 'more' }
];

export class Editor {
	/** saved: { ui, timers } as stored for this round; opts: { find } */
	constructor(app, round, saved = {}) {
		this.app = app;
		this.doc = new Doc(round);
		const ui = isObject(saved.ui) ? saved.ui : {};
		this.switched = ui.switched === true;
		this.showUnanswered = ui.unanswered === true;
		this.notesOpen = ui.notes === true;
		this.activeFlow = round.flows.includes(ui.flow) ? ui.flow : round.flows[0] || null;
		this.lastFocus = new Map(); // flow id -> last focused cell id
		this.focusedId = null;
		this.unanswered = [];
		this.find = { open: false, query: '', scope: 'flow', hits: [], index: -1 };
		this.timers = RoundTimers.from(saved.timers, round.meta.format);
		this.refresh = debounce(() => this.refreshNow(), 120);
		this.saveUi = debounce(() => this.app.store.setKV('ui:' + this.doc.id, this.uiState()).catch(() => {}), 400);
		this.commitNotes = debounce(() => this.writeNotes(), 350);
		this.build();
		this.off = this.doc.on((change) => this.onChange(change));
	}

	get round() {
		return this.doc.round;
	}

	get format() {
		return getFormat(this.round.meta.format);
	}

	uiState() {
		return { flow: this.activeFlow, switched: this.switched, unanswered: this.showUnanswered, notes: this.notesOpen };
	}

	// ---- construction ------------------------------------------------------------------------

	build() {
		const app = this.app;
		this.grid = new FlowGrid({
			doc: this.doc,
			settings: () => app.settings,
			focusCell: (id, caret) => this.focusCell(id, caret),
			run: (cmd) => app.run(cmd),
			toast: (message, opts) => app.toast(message, opts),
			clip: app.clip,
			onFocus: (id) => this.onCellFocus(id)
		});

		// sidebar
		this.titleInput = h('input', {
			class: 'round-title',
			type: 'text',
			placeholder: 'Untitled round',
			'aria-label': 'Round title',
			maxlength: 300,
			autocomplete: 'off',
			spellcheck: 'false',
			value: this.round.title,
			on: {
				change: () => {
					const title = this.titleInput.value.trim();
					if (title !== this.round.title) this.doc.apply({ op: 'meta', props: { title } });
					else this.renderSide();
				},
				keydown: (e) => {
					if (e.key === 'Enter') this.titleInput.blur();
				}
			}
		});
		this.shownTitle = this.round.title; // what the title box was last filled with
		this.metaLine = h('button', { class: 'round-meta', type: 'button', title: 'Round details', on: { click: () => app.run('round.details') } });
		this.tabs = h('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Flows', 'aria-orientation': 'vertical' });
		this.addBar = h('div', { class: 'add-flow' });
		this.timerView = new TimerView({
			timers: this.timers,
			settings: () => app.settings,
			onChange: () => app.store.setKV('timers:' + this.doc.id, this.timers.toJSON()).catch(() => {}),
			onTitle: (text) => {
				this.timerTitle = text;
				this.updateDocTitle();
			}
		});
		this.sidebar = h(
			'aside',
			{ class: 'sidebar', 'aria-label': 'Round' },
			h(
				'div',
				{ class: 'side-head' },
				h('button', { class: 'icon-btn home-btn', type: 'button', title: 'All rounds', 'aria-label': 'All rounds', on: { click: () => app.run('app.home') } }, logo(22)),
				h('div', { class: 'side-title' }, this.titleInput, this.metaLine)
			),
			h('div', { class: 'side-label', text: 'Flows' }),
			this.tabs,
			this.addBar,
			h('div', { class: 'side-grow' }),
			this.timerView.el
		);

		// toolbar
		this.toolbar = h('div', { class: 'toolbar', role: 'toolbar', 'aria-label': 'Editing' });
		this.toolbar.addEventListener('mousedown', (e) => {
			// Keep the caret in the cell while a toolbar button is pressed.
			if (e.target.closest('button')) e.preventDefault();
		});
		this.buttons = new Map();
		this.toolbar.appendChild(
			h('button', { class: 'icon-btn side-toggle', type: 'button', title: 'Show or hide the sidebar', 'aria-label': 'Show or hide the sidebar', on: { click: () => app.run('view.sidebar') } }, icon('sidebar'))
		);
		for (const item of TOOLBAR) {
			if (item === 'sep') {
				this.toolbar.appendChild(h('span', { class: 'tool-sep' }));
				continue;
			}
			if (item === 'grow') {
				this.toolbar.appendChild(h('span', { class: 'tool-grow' }));
				continue;
			}
			const command = app.command(item.cmd);
			const tip = command ? command.title + (command.keys ? '  (' + keyLabel(command.keys) + ')' : '') : item.cmd;
			const button = h(
				'button',
				{
					class: item.label ? 'tool-btn' : 'icon-btn',
					type: 'button',
					title: tip,
					'aria-label': command ? command.title : item.cmd,
					dataset: { cmd: item.cmd },
					on: { click: () => app.run(item.cmd, button) }
				},
				icon(item.icon),
				item.label ? h('span', { class: 'tool-label', text: item.label }) : null
			);
			this.buttons.set(item.cmd, button);
			this.toolbar.appendChild(button);
		}

		// find bar
		this.findInput = h('input', { class: 'find-input', type: 'search', placeholder: 'Find in flow', 'aria-label': 'Find', autocomplete: 'off', spellcheck: 'false' });
		this.findCount = h('span', { class: 'find-count', 'aria-live': 'polite' });
		this.findScope = h('button', { class: 'chip', type: 'button', title: 'Search this flow or every flow in the round', on: { click: () => this.setFindScope(this.find.scope === 'flow' ? 'round' : 'flow') } });
		this.findBar = h(
			'div',
			{ class: 'findbar', hidden: true, role: 'search' },
			icon('search', 15),
			this.findInput,
			this.findCount,
			this.findScope,
			h('button', { class: 'icon-btn', type: 'button', title: 'Previous (Shift+Enter)', 'aria-label': 'Previous match', on: { click: () => this.findStep(-1) } }, icon('arrowUp', 15)),
			h('button', { class: 'icon-btn', type: 'button', title: 'Next (Enter)', 'aria-label': 'Next match', on: { click: () => this.findStep(1) } }, icon('arrowDown', 15)),
			h('button', { class: 'icon-btn', type: 'button', title: 'Close (Esc)', 'aria-label': 'Close find', on: { click: () => this.closeFind() } }, icon('x', 15))
		);
		this.findInput.addEventListener('input', () => this.runFind(this.findInput.value));
		this.findInput.addEventListener('keydown', (e) => {
			if (e.key === 'Enter') {
				e.preventDefault();
				this.findStep(e.shiftKey ? -1 : 1);
			} else if (e.key === 'Escape') {
				e.preventDefault();
				e.stopPropagation();
				this.closeFind(true);
			}
		});

		// empty state for a round with no flows
		this.empty = h('div', { class: 'empty-flow', hidden: true });

		// status bar
		this.saveState = h('span', { class: 'save-state', role: 'status', 'aria-live': 'polite' });
		this.stats = h('span', { class: 'stats' });
		this.unansweredBtn = h('button', { class: 'chip unanswered-chip', type: 'button', title: 'Highlight arguments with no answer yet', 'aria-pressed': 'false', on: { click: () => app.run('view.unanswered') } });
		this.storageNote = h('span', { class: 'storage-note', hidden: true });
		this.status = h('div', { class: 'statusbar' }, this.saveState, this.storageNote, h('span', { class: 'tool-grow' }), this.stats, this.unansweredBtn);

		// notes
		this.notesArea = h('textarea', { class: 'notes-area', placeholder: 'Notes for this round: prep, judge paradigm, things to say in the next speech…', 'aria-label': 'Round notes', spellcheck: 'true' });
		this.notesArea.value = this.round.notes;
		this.notesArea.addEventListener('input', () => this.commitNotes());
		this.notesArea.addEventListener('blur', () => this.commitNotes.flush());
		this.notes = h(
			'aside',
			{ class: 'notes', hidden: !this.notesOpen, 'aria-label': 'Notes' },
			h(
				'div',
				{ class: 'notes-head' },
				h('span', { class: 'side-label', text: 'Notes' }),
				h('button', { class: 'icon-btn', type: 'button', title: 'Close notes', 'aria-label': 'Close notes', on: { click: () => app.run('view.notes') } }, icon('x', 15))
			),
			this.notesArea
		);

		this.main = h('main', { class: 'main' }, this.toolbar, this.findBar, h('div', { class: 'flow-host' }, this.grid.el, this.empty), this.status);
		// On a narrow screen the sidebar is a drawer over the flow; this is what closes it.
		this.backdrop = h('div', { class: 'drawer-backdrop', on: { click: () => this.closeDrawer() } });
		this.drawerOpen = false;
		this.el = h('div', { class: 'editor' }, this.sidebar, this.main, this.notes, this.backdrop);
	}

	/** Narrow screens show the sidebar as a drawer; wide ones keep it beside the flow. */
	isNarrow() {
		return typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 640px)').matches;
	}

	toggleSidebar() {
		if (this.isNarrow()) {
			this.drawerOpen = !this.drawerOpen;
			this.el.classList.toggle('drawer-open', this.drawerOpen);
		} else {
			this.app.setSettings({ showSidebar: !this.app.settings.showSidebar });
		}
	}

	closeDrawer() {
		if (!this.drawerOpen) return false;
		this.drawerOpen = false;
		this.el.classList.remove('drawer-open');
		return true;
	}

	mount(parent, opts = {}) {
		parent.appendChild(this.el);
		this.applySettings();
		this.renderSide();
		this.showFlow(this.activeFlow, { focus: !opts.find });
		this.setSaveState(this.app.saveState);
		this.updateDocTitle();
		this.refreshNow();
		if (opts.find) this.openFind(opts.find, 'round');
	}

	destroy() {
		this.commitNotes.flush();
		this.refresh.cancel();
		this.saveUi.flush();
		this.doc.commit();
		this.off();
		this.timerView.destroy();
		this.grid.destroy();
		this.el.remove();
	}

	applySettings() {
		const s = this.app.settings;
		this.el.classList.toggle('no-sidebar', !s.showSidebar);
		this.el.classList.toggle('no-toolbar-labels', false);
		this.toolbar.hidden = !s.showToolbar;
		this.timerView.el.hidden = !s.showTimers;
		this.grid.refreshSettings();
		this.grid.setPath(this.grid.focusedId);
	}

	// ---- sidebar -----------------------------------------------------------------------------

	renderSide() {
		const round = this.round;
		// A title that is being typed is left alone; one that is only being looked at is kept current.
		const typing = document.activeElement === this.titleInput && this.titleInput.value !== this.shownTitle;
		if (!typing) {
			if (this.titleInput.value !== round.title) this.titleInput.value = round.title;
			this.shownTitle = round.title;
		}
		const m = round.meta;
		const bits = [this.format.name, m.tournament, m.round, m.opponent ? 'vs ' + m.opponent : '', m.judge ? 'judge ' + m.judge : '', m.side, m.result].filter(Boolean);
		this.metaLine.textContent = bits.join(' · ');

		clear(this.tabs);
		round.flows.forEach((flowId, index) => {
			const flow = round.nodes[flowId];
			const active = flowId === this.activeFlow;
			const tab = h(
				'div',
				{
					class: 'tab' + (active ? ' active' : ''),
					role: 'tab',
					tabindex: active ? '0' : '-1',
					'aria-selected': String(active),
					draggable: 'true',
					dataset: { id: flowId },
					title: flow.name || 'Untitled flow'
				},
				h('span', { class: 'tab-dot ' + (flow.invert ? 'side-b' : 'side-a') }),
				h('span', { class: 'tab-name' + (flow.name ? '' : ' untitled'), text: flow.name || 'untitled' }),
				h('span', { class: 'tab-index', text: index < 9 ? String(index + 1) : '' }),
				h('button', { class: 'icon-btn tab-menu', type: 'button', tabindex: '-1', title: 'Flow options', 'aria-label': 'Options for ' + (flow.name || 'untitled flow') }, icon('more', 14))
			);
			this.tabs.appendChild(tab);
		});
		if (!this.tabsWired) {
			this.tabsWired = true;
			this.wireTabs();
		}

		clear(this.addBar);
		const format = this.format;
		format.templates.forEach((template, index) => {
			const side = template.invert ? format.sides[1] : format.sides[0];
			const command = this.app.command('flow.new' + index);
			this.addBar.appendChild(
				h(
					'button',
					{
						class: 'add-btn ' + (template.invert ? 'side-b' : 'side-a'),
						type: 'button',
						title: 'New flow that starts with the ' + side + (command && command.keys ? '  (' + keyLabel(command.keys) + ')' : ''),
						on: { click: () => this.newFlow(index) }
					},
					icon('plus', 13),
					h('span', { text: template.name })
				)
			);
		});
		if (formatHasSwitch(round.meta.format)) {
			const box = h('input', {
				type: 'checkbox',
				checked: this.switched,
				on: {
					change: () => {
						this.switched = box.checked;
						this.saveUi();
					}
				}
			});
			this.addBar.appendChild(h('label', { class: 'check switch-check', title: 'For new flows: the second team speaks first (after the coin flip)' }, box, h('span', { text: format.sides[1] + ' speaks first' })));
		}

		clear(this.empty);
		this.empty.hidden = round.flows.length > 0;
		this.grid.el.hidden = round.flows.length === 0;
		if (!round.flows.length) {
			this.empty.appendChild(h('p', { class: 'empty-title', text: 'No flows on this round yet' }));
			this.empty.appendChild(h('p', { class: 'empty-text', text: 'Add one for each position you need to flow.' }));
			this.empty.appendChild(
				h(
					'div',
					{ class: 'empty-actions' },
					format.templates.map((t, i) => h('button', { class: 'btn btn-primary', type: 'button', on: { click: () => this.newFlow(i) } }, icon('plus', 14), h('span', { text: 'New ' + t.name + ' flow' })))
				)
			);
		}
	}

	wireTabs() {
		const tabs = this.tabs;
		const idOf = (target) => {
			const tab = target.closest ? target.closest('.tab') : null;
			return tab ? tab.dataset.id : null;
		};
		tabs.addEventListener('click', (e) => {
			const id = idOf(e.target);
			if (!id) return;
			if (e.target.closest('.tab-menu')) this.flowMenu(id, e.target.closest('.tab-menu'));
			else this.showFlow(id, { focus: true });
		});
		tabs.addEventListener('dblclick', (e) => {
			const id = idOf(e.target);
			if (id && !e.target.closest('.tab-menu')) {
				this.showFlow(id);
				this.grid.focusTitle();
			}
		});
		tabs.addEventListener('contextmenu', (e) => {
			const id = idOf(e.target);
			if (!id) return;
			e.preventDefault();
			this.flowMenu(id, { x: e.clientX, y: e.clientY });
		});
		tabs.addEventListener('keydown', (e) => {
			const id = idOf(e.target);
			if (!id || e.target.closest('.tab-menu')) return;
			const flows = this.round.flows;
			const index = flows.indexOf(id);
			if (e.key === 'Enter' || e.key === ' ') {
				e.preventDefault();
				this.showFlow(id, { focus: true });
			} else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
				e.preventDefault();
				const next = flows[index + (e.key === 'ArrowDown' ? 1 : -1)];
				if (next) {
					this.showFlow(next);
					const el = tabs.querySelector('.tab.active');
					if (el) el.focus();
				}
			} else if (e.key === 'F2') {
				e.preventDefault();
				this.showFlow(id);
				this.grid.focusTitle();
			} else if (e.key === 'Delete') {
				e.preventDefault();
				this.removeFlow(id);
			}
		});
		// drag to reorder
		let dragging = null;
		const clearDrop = () => {
			for (const el of tabs.querySelectorAll('.drop-before, .drop-after')) el.classList.remove('drop-before', 'drop-after');
		};
		tabs.addEventListener('dragstart', (e) => {
			dragging = idOf(e.target);
			if (!dragging || !e.dataTransfer) return;
			e.dataTransfer.effectAllowed = 'move';
			e.dataTransfer.setData('text/plain', this.round.nodes[dragging].name || 'flow');
		});
		tabs.addEventListener('dragover', (e) => {
			if (!dragging) return;
			const tab = e.target.closest ? e.target.closest('.tab') : null;
			if (!tab) return;
			e.preventDefault();
			clearDrop();
			const r = tab.getBoundingClientRect();
			tab.classList.add(e.clientY < r.top + r.height / 2 ? 'drop-before' : 'drop-after');
		});
		tabs.addEventListener('dragleave', (e) => {
			if (!tabs.contains(e.relatedTarget)) clearDrop();
		});
		tabs.addEventListener('drop', (e) => {
			const tab = e.target.closest ? e.target.closest('.tab') : null;
			const moving = dragging;
			dragging = null;
			if (!moving || !tab) {
				clearDrop();
				return;
			}
			e.preventDefault();
			const after = tab.classList.contains('drop-after');
			clearDrop();
			const flows = this.round.flows;
			const from = flows.indexOf(moving);
			let to = flows.indexOf(tab.dataset.id) + (after ? 1 : 0);
			if (from < to) to--;
			if (from !== -1 && to !== from) moveFlow(this.doc, moving, to);
		});
		tabs.addEventListener('dragend', () => {
			dragging = null;
			clearDrop();
		});
	}

	flowMenu(flowId, anchor) {
		const flows = this.round.flows;
		const index = flows.indexOf(flowId);
		showMenu(anchor, [
			{ label: 'Rename', icon: 'file', keys: 'F2', run: () => (this.showFlow(flowId), this.grid.focusTitle()) },
			{ label: 'Edit speeches…', icon: 'columns', run: () => (this.showFlow(flowId), this.app.run('flow.columns')) },
			{ label: 'Duplicate', icon: 'duplicate', run: () => duplicateFlow(this.doc, flowId) },
			'separator',
			{ label: 'Move up', icon: 'arrowUp', disabled: index === 0, run: () => moveFlow(this.doc, flowId, index - 1) },
			{ label: 'Move down', icon: 'arrowDown', disabled: index === flows.length - 1, run: () => moveFlow(this.doc, flowId, index + 1) },
			'separator',
			{ label: 'Export this flow…', icon: 'download', run: () => (this.showFlow(flowId), this.app.run('round.export')) },
			{ label: 'Delete flow', icon: 'trash', danger: true, run: () => this.removeFlow(flowId) }
		]);
	}

	// ---- flows -------------------------------------------------------------------------------

	showFlow(flowId, opts = {}) {
		const exists = !!this.doc.node(flowId);
		this.doc.commit();
		this.activeFlow = exists ? flowId : this.round.flows[0] || null;
		this.closeDrawer();
		this.grid.show(this.activeFlow);
		this.renderSide();
		this.updateMarks();
		this.refresh();
		this.saveUi();
		if (opts.focus && this.activeFlow) {
			const remembered = this.lastFocus.get(this.activeFlow);
			const target = remembered && isEditable(this.doc.node(remembered)) ? remembered : firstCell(this.doc, this.activeFlow);
			if (target) this.grid.focusCell(target, 'end');
		}
	}

	newFlow(templateIndex) {
		const template = this.format.templates[templateIndex] || this.format.templates[0];
		const at = this.activeFlow ? this.round.flows.indexOf(this.activeFlow) + 1 : this.round.flows.length;
		addFlow(this.doc, template, { switched: this.switched, index: at });
		this.closeDrawer();
		// Like Flower: name the new flow first; Enter then drops into its first cell.
		this.grid.focusTitle();
	}

	removeFlow(flowId) {
		const flow = this.doc.node(flowId);
		if (!flow) return;
		const name = flow.name || 'Untitled flow';
		deleteFlow(this.doc, flowId);
		this.app.toast('Deleted “' + name + '”', { action: { label: 'Undo', run: () => this.app.run('edit.undo') } });
	}

	switchFlow(delta) {
		const flows = this.round.flows;
		if (!flows.length) return;
		const index = Math.max(0, flows.indexOf(this.activeFlow));
		const next = flows[(index + delta + flows.length) % flows.length];
		this.showFlow(next, { focus: true });
	}

	/** Put the caret in a cell, switching to its flow first if needed. */
	focusCell(id, caret) {
		const node = this.doc.node(id);
		if (!node || node.kind !== 'cell') return false;
		const flowId = flowIdOf(this.round, id);
		if (flowId !== this.activeFlow) this.showFlow(flowId);
		return this.grid.focusCell(id, caret);
	}

	onCellFocus(id) {
		this.focusedId = id;
		if (id && this.activeFlow) this.lastFocus.set(this.activeFlow, id);
		this.refresh();
	}

	// ---- model changes -----------------------------------------------------------------------

	onChange(change) {
		let side = false;
		let pick = null;
		for (const ev of change.events) {
			if (ev.t === 'replace') {
				this.activeFlow = this.round.flows.includes(this.activeFlow) ? this.activeFlow : this.round.flows[0] || null;
				this.lastFocus.clear();
				this.syncFormat();
				this.notesArea.value = this.round.notes;
				this.updateDocTitle();
				side = true;
				pick = this.activeFlow;
			} else if ((ev.t === 'ins' || ev.t === 'del' || ev.t === 'move') && ev.parent === ROOT) {
				side = true;
				if (ev.t === 'ins') pick = ev.id;
				if (ev.t === 'del' && ev.id === this.activeFlow) {
					const flows = this.round.flows;
					pick = flows[Math.min(ev.index, flows.length - 1)] || null;
					this.activeFlow = null;
				}
			} else if (ev.t === 'set' && this.doc.node(ev.id) && this.doc.node(ev.id).kind === 'flow') {
				side = true;
			} else if (ev.t === 'meta') {
				side = true;
				if (ev.keys.includes('notes') && document.activeElement !== this.notesArea) this.notesArea.value = this.round.notes;
				if (ev.keys.includes('meta')) this.syncFormat();
				this.updateDocTitle();
			}
		}
		if (pick !== null || (side && !this.activeFlow)) {
			this.activeFlow = pick || this.round.flows[0] || null;
			this.grid.show(this.activeFlow);
			this.saveUi();
		} else {
			this.grid.applyChange(change);
		}
		if (side) this.renderSide();
		if (change.focus && change.source !== 'edit') this.focusCell(change.focus, 'end');
		else if (pick && change.source !== 'edit' && !change.keepFocus) {
			const first = firstCell(this.doc, pick);
			if (first) this.grid.focusCell(first, 'end');
		}
		this.app.roundChanged();
		this.refresh();
	}

	/** The round's format changed: timers and the "new flow" buttons follow it. */
	syncFormat() {
		if (this.timers.formatKey !== this.round.meta.format) {
			this.timers = RoundTimers.from(null, this.round.meta.format);
			this.timerView.setTimers(this.timers);
			this.app.store.setKV('timers:' + this.doc.id, this.timers.toJSON()).catch(() => {});
		}
	}

	writeNotes() {
		const text = this.notesArea.value;
		if (text !== this.round.notes) this.doc.apply({ op: 'meta', props: { notes: text } }, { undoable: false });
	}

	// ---- derived display state ---------------------------------------------------------------

	refreshNow() {
		const doc = this.doc;
		const set = (cmd, props) => {
			const button = this.buttons.get(cmd);
			if (!button) return;
			if ('disabled' in props) button.disabled = props.disabled;
			if ('pressed' in props) button.setAttribute('aria-pressed', String(props.pressed));
		};
		set('edit.undo', { disabled: !doc.canUndo() });
		set('edit.redo', { disabled: !doc.canRedo() });
		const node = this.focusedId ? doc.node(this.focusedId) : null;
		set('cell.bold', { pressed: !!(node && node.bold) });
		set('cell.cross', { pressed: !!(node && node.crossed) });
		set('cell.highlight', { pressed: !!(node && node.hl) });
		set('view.notes', { pressed: this.notesOpen });
		set('view.find', { pressed: this.find.open });

		// stats for the active flow
		let cells = 0;
		let words = 0;
		if (this.activeFlow && doc.node(this.activeFlow)) {
			for (const id of subtreeIds(this.round, this.activeFlow)) {
				const n = doc.node(id);
				if (isEditable(n) && n.text.trim()) {
					cells++;
					words += countWords(n.text);
				}
			}
		}
		this.stats.textContent = this.activeFlow ? cells + (cells === 1 ? ' cell' : ' cells') + ' · ' + words + (words === 1 ? ' word' : ' words') : '';

		this.unanswered = this.activeFlow ? findUnanswered(this.round, this.activeFlow) : [];
		const n = this.unanswered.length;
		this.unansweredBtn.textContent = n === 0 ? 'No unanswered' : n + ' unanswered';
		this.unansweredBtn.setAttribute('aria-pressed', String(this.showUnanswered));
		this.unansweredBtn.classList.toggle('has', n > 0);
		this.unansweredBtn.hidden = !this.activeFlow;
		if (this.find.open) this.runFind(this.find.query, true);
		this.updateMarks();

		const store = this.app.store;
		this.storageNote.hidden = store.kind === 'indexeddb';
		if (store.kind === 'memory') this.storageNote.textContent = 'This browser is not letting Petal save. Export before closing.';
		else if (store.kind === 'localstorage') this.storageNote.textContent = 'Limited storage mode';
	}

	updateMarks() {
		const hits = new Set(this.find.open ? this.find.hits.map((x) => x.id) : []);
		const current = this.find.open && this.find.hits[this.find.index] ? this.find.hits[this.find.index].id : null;
		this.grid.setMarks({ unanswered: this.showUnanswered ? new Set(this.unanswered) : new Set(), hits, current });
	}

	setSaveState(state) {
		const text = { saved: 'Saved on this device', saving: 'Saving…', dirty: 'Saving…', error: 'Not saved — see message', memory: 'Not saved: storage is unavailable' }[state] || '';
		this.saveState.textContent = text;
		this.saveState.dataset.state = state;
	}

	updateDocTitle() {
		const name = this.round.title || 'Untitled round';
		document.title = (this.timerTitle ? '▶ ' + this.timerTitle + ' — ' : '') + name + ' · Petal';
	}

	// ---- view toggles ------------------------------------------------------------------------

	toggleNotes() {
		this.notesOpen = !this.notesOpen;
		this.notes.hidden = !this.notesOpen;
		if (this.notesOpen) this.notesArea.focus();
		else this.commitNotes.flush();
		this.saveUi();
		this.refresh();
	}

	toggleUnanswered() {
		this.showUnanswered = !this.showUnanswered;
		this.saveUi();
		this.refreshNow();
		if (this.showUnanswered) {
			const n = this.unanswered.length;
			this.app.toast(n ? n + ' unanswered ' + (n === 1 ? 'argument is' : 'arguments are') + ' outlined. Alt+U jumps to the next one.' : 'Every argument on this flow has an answer.');
		}
	}

	nextUnanswered() {
		this.unanswered = this.activeFlow ? findUnanswered(this.round, this.activeFlow) : [];
		if (!this.unanswered.length) {
			this.app.toast('Every argument on this flow has an answer.');
			return;
		}
		if (!this.showUnanswered) {
			this.showUnanswered = true;
			this.saveUi();
		}
		const at = this.unanswered.indexOf(this.grid.focusedId || this.grid.lastId);
		const next = this.unanswered[(at + 1) % this.unanswered.length];
		this.refreshNow();
		this.focusCell(next, 'end');
	}

	setAllFolds(folded) {
		if (!this.activeFlow) return;
		const ops = [];
		for (const id of subtreeIds(this.round, this.activeFlow)) {
			const node = this.doc.node(id);
			if (node.kind !== 'cell') continue;
			if (folded && !node.fold && node.kids.length && isEditable(node)) ops.push({ op: 'set', id, props: { fold: true } });
			if (!folded && node.fold) ops.push({ op: 'set', id, props: { fold: null } });
		}
		if (ops.length) this.doc.apply(ops, { undoable: false });
	}

	// ---- find --------------------------------------------------------------------------------

	openFind(query, scope) {
		this.find.open = true;
		this.findBar.hidden = false;
		if (scope) this.find.scope = scope;
		this.findScope.textContent = this.find.scope === 'flow' ? 'This flow' : 'All flows';
		if (typeof query === 'string') this.findInput.value = query;
		this.findInput.focus();
		this.findInput.select();
		this.runFind(this.findInput.value);
		this.refresh();
	}

	closeFind(focusHit) {
		const hit = this.find.hits[this.find.index];
		this.find.open = false;
		this.findBar.hidden = true;
		this.updateMarks();
		this.refresh();
		if (focusHit && hit && this.doc.node(hit.id)) this.focusCell(hit.id, 'end');
		else if (focusHit) {
			const back = this.grid.lastId;
			if (back) this.grid.focusCell(back, 'end');
		}
	}

	setFindScope(scope) {
		this.find.scope = scope;
		this.findScope.textContent = scope === 'flow' ? 'This flow' : 'All flows';
		this.runFind(this.find.query);
	}

	runFind(query, keepPosition) {
		const previous = this.find.hits[this.find.index];
		this.find.query = query;
		const flows = this.find.scope === 'flow' ? (this.activeFlow ? [this.activeFlow] : []) : this.round.flows;
		this.find.hits = query.trim() ? searchRound(this.round, query, flows) : [];
		let index = this.find.hits.length ? 0 : -1;
		if (keepPosition && previous) {
			const same = this.find.hits.findIndex((x) => x.id === previous.id);
			if (same !== -1) index = same;
		} else if (this.find.hits.length) {
			// Start from the first hit on the flow being looked at.
			const here = this.find.hits.findIndex((x) => x.flowId === this.activeFlow);
			if (here !== -1) index = here;
		}
		this.find.index = index;
		this.showFindPosition(!keepPosition);
	}

	findStep(delta) {
		const n = this.find.hits.length;
		if (!n) return;
		this.find.index = (this.find.index + delta + n) % n;
		this.showFindPosition(true);
	}

	showFindPosition(scroll) {
		const { hits, index, query } = this.find;
		this.findCount.textContent = !query.trim() ? '' : hits.length ? index + 1 + ' of ' + hits.length : 'No matches';
		this.findBar.classList.toggle('no-match', !!query.trim() && !hits.length);
		const hit = hits[index];
		if (hit && scroll && hit.flowId !== this.activeFlow) this.showFlow(hit.flowId);
		this.updateMarks();
		if (hit && scroll) {
			const rec = this.grid.els.get(hit.id);
			if (rec && rec.cell) rec.cell.scrollIntoView({ block: 'center', inline: 'nearest' });
		}
	}
}
