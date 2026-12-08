// The home screen: every round saved on this device, searchable.

import { h, clear, icon, logo } from './dom.js';
import { relativeTime, debounce } from './util.js';
import { getFormat, FORMATS, FORMAT_KEYS } from './formats.js';
import { roundMatches } from './analysis.js';
import { showMenu, select, keyLabel } from './ui.js';

function summaryText(entry) {
	const m = entry.meta || {};
	return [entry.title, m.tournament, m.round, m.opponent, m.judge, m.side, m.result, (m.tags || []).join(' '), (entry.flows || []).map((f) => f.name).join(' ')]
		.filter(Boolean)
		.join('\n')
		.toLowerCase();
}

export class Library {
	constructor(app) {
		this.app = app;
		this.entries = [];
		this.query = '';
		this.tag = '';
		this.deep = new Map(); // round id -> true when the text inside its flows matches
		this.searchToken = 0;
		this.build();
	}

	build() {
		const app = this.app;
		this.search = h('input', {
			class: 'lib-search',
			type: 'search',
			placeholder: 'Search every round: titles, teams, judges, arguments…',
			'aria-label': 'Search rounds',
			autocomplete: 'off',
			spellcheck: 'false'
		});
		const runSearch = debounce(() => this.setQuery(this.search.value), 140);
		this.search.addEventListener('input', runSearch);
		this.search.addEventListener('keydown', (e) => {
			if (e.key === 'Escape' && this.search.value) {
				e.preventDefault();
				this.search.value = '';
				this.setQuery('');
			} else if (e.key === 'ArrowDown' || e.key === 'Enter') {
				const first = this.list.querySelector('.round-card');
				if (first) {
					e.preventDefault();
					if (e.key === 'Enter') first.click();
					else first.focus();
				}
			}
		});
		this.formatSelect = select(
			FORMAT_KEYS.map((key) => ({ value: key, label: FORMATS[key].name })),
			app.settings.format,
			(value) => app.setSettings({ format: value }),
			{ 'aria-label': 'Debate format for new rounds', title: 'Format for new rounds', class: 'input lib-format' }
		);
		this.sortSelect = select(
			[
				{ value: 'modified', label: 'Last edited' },
				{ value: 'created', label: 'Newest' },
				{ value: 'title', label: 'Title' },
				{ value: 'tournament', label: 'Tournament' }
			],
			app.settings.sort,
			(value) => {
				app.setSettings({ sort: value });
				this.render();
			},
			{ 'aria-label': 'Sort rounds', class: 'input lib-sort' }
		);
		this.count = h('span', { class: 'lib-count' });
		this.tagBar = h('div', { class: 'tag-bar' });
		this.list = h('div', { class: 'round-list', role: 'list' });
		this.notice = h('div', { class: 'lib-notice', hidden: true });
		this.list.addEventListener('keydown', (e) => {
			const card = e.target.closest ? e.target.closest('.round-card') : null;
			if (!card || e.target !== card) return;
			if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
				e.preventDefault();
				const next = e.key === 'ArrowDown' ? card.nextElementSibling : card.previousElementSibling;
				if (next) next.focus();
				else if (e.key === 'ArrowUp') this.search.focus();
			} else if (e.key === 'Enter') {
				e.preventDefault();
				card.click();
			} else if (e.key === 'Delete' || (e.key === 'Backspace' && (e.metaKey || e.ctrlKey))) {
				e.preventDefault();
				app.trashRound(card.dataset.id);
			}
		});

		const newKeys = app.command('app.newRound');
		this.el = h(
			'div',
			{ class: 'library' },
			h(
				'header',
				{ class: 'lib-head' },
				h('div', { class: 'brand' }, logo(30), h('h1', { class: 'brand-name', text: 'Petal' }), h('span', { class: 'brand-tag', text: 'debate flows' })),
				h('div', { class: 'tool-grow' }),
				h('button', { class: 'btn', type: 'button', on: { click: () => app.run('app.import') } }, icon('upload', 15), h('span', { text: 'Import' })),
				h(
					'button',
					{ class: 'icon-btn', type: 'button', title: 'Commands  (' + keyLabel('Mod+K') + ')', 'aria-label': 'Commands', on: { click: () => app.run('app.palette') } },
					icon('command')
				),
				h(
					'button',
					{
						class: 'icon-btn',
						type: 'button',
						title: 'More',
						'aria-label': 'More',
						on: {
							click: (e) =>
								showMenu(e.currentTarget, [
									{ label: 'Back up everything…', icon: 'download', run: () => app.run('app.backup') },
									{ label: 'Restore a backup…', icon: 'upload', run: () => app.run('app.import') },
									{ label: 'Trash', icon: 'trash', run: () => app.run('app.trash') },
									'separator',
									{ label: 'Settings', icon: 'gear', keys: keyLabel('Mod+,'), run: () => app.run('app.settings') },
									{ label: 'Keyboard shortcuts', icon: 'help', keys: keyLabel('Mod+/'), run: () => app.run('app.shortcuts') },
									{ label: 'About Petal', icon: 'info', run: () => app.run('app.about') }
								])
						}
					},
					icon('more')
				)
			),
			h(
				'div',
				{ class: 'lib-new' },
				h(
					'button',
					{ class: 'btn btn-primary btn-big', type: 'button', title: newKeys && newKeys.keys ? keyLabel(newKeys.keys) : null, on: { click: () => app.run('app.newRound') } },
					icon('plus', 16),
					h('span', { text: 'New round' })
				),
				this.formatSelect
			),
			h('div', { class: 'lib-bar' }, h('div', { class: 'lib-search-wrap' }, icon('search', 16), this.search), this.sortSelect),
			this.notice,
			this.tagBar,
			h('div', { class: 'lib-meta' }, this.count),
			this.list
		);
	}

	mount(parent) {
		parent.appendChild(this.el);
		document.title = 'Petal';
		this.formatSelect.value = this.app.settings.format;
		this.sortSelect.value = this.app.settings.sort;
		this.showNotice();
		return this.reload();
	}

	destroy() {
		this.searchToken++;
		this.el.remove();
	}

	showNotice() {
		const store = this.app.store;
		clear(this.notice);
		this.notice.hidden = store.kind === 'indexeddb';
		if (store.kind === 'memory') {
			this.notice.appendChild(icon('alert', 16));
			this.notice.appendChild(
				h('span', { text: 'This browser is blocking storage, so rounds will be lost when this window closes. Export anything you want to keep, or open Petal in a normal (not private) window.' })
			);
		} else if (store.kind === 'localstorage') {
			this.notice.appendChild(icon('info', 16));
			this.notice.appendChild(h('span', { text: 'This browser only offers limited storage (about 5 MB). Petal works, but back up your rounds regularly.' }));
		}
	}

	async reload() {
		try {
			this.entries = await this.app.store.listRounds();
		} catch (err) {
			this.entries = [];
			this.app.toast('Could not read saved rounds: ' + (err && err.message ? err.message : err), { kind: 'error' });
		}
		this.render();
		if (this.query) this.deepSearch();
	}

	/** Redraw only if another window changed the list, so coming back to this one disturbs nothing. */
	async refreshIfChanged() {
		const mark = (entries) => entries.map((e) => e.id + ':' + e.rev).sort().join(' ');
		let stored;
		try {
			stored = await this.app.store.listRounds();
		} catch {
			return; // the next real reload will say what is wrong
		}
		if (mark(stored) !== mark(this.entries || [])) await this.reload();
	}

	setQuery(query) {
		this.query = query.trim();
		this.deep.clear();
		this.render();
		this.deepSearch();
	}

	/** Search inside the flows themselves. Runs in the background so typing stays instant. */
	async deepSearch() {
		const token = ++this.searchToken;
		const query = this.query;
		if (!query) return;
		const words = query.toLowerCase().split(/\s+/).filter(Boolean);
		let found = false;
		for (const entry of this.entries) {
			const text = summaryText(entry);
			if (words.every((w) => text.includes(w))) continue; // already shown
			let round = null;
			try {
				round = await this.app.store.getRound(entry.id);
			} catch {
				round = null;
			}
			if (token !== this.searchToken) return;
			if (round && roundMatches(round, query)) {
				this.deep.set(entry.id, true);
				found = true;
			}
		}
		if (found && token === this.searchToken) this.render();
	}

	visible() {
		const words = this.query.toLowerCase().split(/\s+/).filter(Boolean);
		let list = this.entries.filter((entry) => {
			if (this.tag && !((entry.meta && entry.meta.tags) || []).includes(this.tag)) return false;
			if (!words.length) return true;
			if (this.deep.has(entry.id)) return true;
			const text = summaryText(entry);
			return words.every((w) => text.includes(w));
		});
		const sort = this.app.settings.sort;
		const title = (e) => (e.title || '').toLowerCase();
		list = list.slice().sort((a, b) => {
			if (sort === 'title') return title(a).localeCompare(title(b)) || (a.modified < b.modified ? 1 : -1);
			if (sort === 'tournament') {
				const ta = ((a.meta && a.meta.tournament) || '￿').toLowerCase();
				const tb = ((b.meta && b.meta.tournament) || '￿').toLowerCase();
				return ta.localeCompare(tb) || String((a.meta && a.meta.round) || '').localeCompare(String((b.meta && b.meta.round) || ''), undefined, { numeric: true });
			}
			const key = sort === 'created' ? 'created' : 'modified';
			return a[key] < b[key] ? 1 : a[key] > b[key] ? -1 : 0;
		});
		return list;
	}

	render() {
		const app = this.app;
		const list = this.visible();
		clear(this.list);
		clear(this.tagBar);

		const tags = new Map();
		for (const entry of this.entries) for (const tag of (entry.meta && entry.meta.tags) || []) tags.set(tag, (tags.get(tag) || 0) + 1);
		if (this.tag && !tags.has(this.tag)) this.tag = '';
		for (const [tag, n] of [...tags].sort((a, b) => a[0].localeCompare(b[0]))) {
			this.tagBar.appendChild(
				h('button', {
					class: 'chip' + (this.tag === tag ? ' active' : ''),
					type: 'button',
					'aria-pressed': String(this.tag === tag),
					text: tag + ' ' + n,
					on: {
						click: () => {
							this.tag = this.tag === tag ? '' : tag;
							this.render();
						}
					}
				})
			);
		}
		this.tagBar.hidden = tags.size === 0;

		const total = this.entries.length;
		this.count.textContent = !total ? '' : this.query || this.tag ? list.length + ' of ' + total + (total === 1 ? ' round' : ' rounds') : total + (total === 1 ? ' round' : ' rounds');

		if (!total) {
			this.list.appendChild(this.welcome());
			return;
		}
		if (!list.length) {
			this.list.appendChild(h('div', { class: 'lib-empty' }, h('p', { text: 'No rounds match “' + (this.query || this.tag) + '”.' })));
			return;
		}
		const now = Date.now();
		for (const entry of list) {
			const m = entry.meta || {};
			const format = getFormat(m.format);
			const bits = [m.tournament, m.round, m.opponent ? 'vs ' + m.opponent : '', m.judge ? 'judge ' + m.judge : '', m.side].filter(Boolean);
			const card = h(
				'div',
				{ class: 'round-card', role: 'listitem', tabindex: '0', dataset: { id: entry.id }, 'aria-label': (entry.title || 'Untitled round') + ', edited ' + relativeTime(entry.modified, now) },
				h(
					'div',
					{ class: 'card-main' },
					h(
						'div',
						{ class: 'card-top' },
						h('span', { class: 'card-title' + (entry.title ? '' : ' untitled'), text: entry.title || 'Untitled round' }),
						m.result ? h('span', { class: 'card-result', text: m.result }) : null,
						this.deep.has(entry.id) ? h('span', { class: 'card-deep', text: 'match inside flows' }) : null
					),
					h('div', { class: 'card-sub', text: [format.name, ...bits].join(' · ') }),
					h(
						'div',
						{ class: 'card-flows' },
						(entry.flows || []).slice(0, 12).map((f) => h('span', { class: 'flow-chip ' + (f.invert ? 'side-b' : 'side-a'), text: f.name || 'untitled' })),
						(entry.flows || []).length > 12 ? h('span', { class: 'flow-chip more', text: '+' + ((entry.flows || []).length - 12) }) : null,
						((m.tags || []).length ? m.tags : []).map((t) => h('span', { class: 'tag-chip', text: '#' + t }))
					)
				),
				h(
					'div',
					{ class: 'card-side' },
					h('span', { class: 'card-time', text: relativeTime(entry.modified, now), title: new Date(entry.modified).toLocaleString() }),
					h('span', { class: 'card-cells', text: (entry.cells || 0) + ' cells' }),
					h('button', { class: 'icon-btn card-menu', type: 'button', title: 'Round options', 'aria-label': 'Options for ' + (entry.title || 'untitled round') }, icon('more'))
				)
			);
			card.addEventListener('click', (e) => {
				const menu = e.target.closest('.card-menu');
				if (menu) {
					e.stopPropagation();
					this.cardMenu(entry, menu);
					return;
				}
				app.openRound(entry.id, this.deep.has(entry.id) ? { find: this.query } : {});
			});
			card.addEventListener('contextmenu', (e) => {
				e.preventDefault();
				this.cardMenu(entry, { x: e.clientX, y: e.clientY });
			});
			this.list.appendChild(card);
		}
	}

	cardMenu(entry, anchor) {
		const app = this.app;
		showMenu(anchor, [
			{ label: 'Open', icon: 'file', run: () => app.openRound(entry.id) },
			{ label: 'Details…', icon: 'tag', run: () => app.editDetails(entry.id) },
			{ label: 'Duplicate', icon: 'duplicate', run: () => app.duplicateRound(entry.id) },
			{ label: 'Export…', icon: 'download', run: () => app.exportRoundById(entry.id) },
			'separator',
			{ label: 'Move to trash', icon: 'trash', danger: true, run: () => app.trashRound(entry.id) }
		]);
	}

	welcome() {
		const app = this.app;
		const keys = [
			['Enter', 'next cell / new argument below'],
			['Shift+Enter', 'respond in the next speech'],
			['Alt+Enter', 'new argument above'],
			['Mod+E', 'extend an argument'],
			['Tab', 'move along the column'],
			['Mod+K', 'every command, searchable']
		];
		return h(
			'div',
			{ class: 'welcome' },
			h('h2', { text: 'Welcome to Petal' }),
			h('p', { text: 'A flow is a sheet of arguments: each speech is a column, and every response sits beside the argument it answers. Start a round and type — the keys work like Flower’s.' }),
			h(
				'div',
				{ class: 'welcome-keys' },
				keys.map(([k, text]) => h('div', { class: 'welcome-key' }, h('kbd', { text: keyLabel(k) }), h('span', { text })))
			),
			h(
				'div',
				{ class: 'welcome-actions' },
				h('button', { class: 'btn btn-primary', type: 'button', on: { click: () => app.run('app.newRound') } }, icon('plus', 15), h('span', { text: 'New round' })),
				h('button', { class: 'btn', type: 'button', on: { click: () => app.run('app.import') } }, icon('upload', 15), h('span', { text: 'Import from Flower or a file' })),
				h('button', { class: 'btn', type: 'button', on: { click: () => app.run('app.sample') } }, icon('eye', 15), h('span', { text: 'Open a sample round' }))
			),
			h(
				'p',
				{ class: 'welcome-note' },
				h('strong', { text: 'Coming from Flower? ' }),
				'In Flower, open a saved flow and use its download button to save a .json file, then Import it here. Petal reads Flower’s files directly and never touches the Flower app or its data.'
			),
			h('p', { class: 'welcome-note', text: 'Everything you write stays on this device. Petal makes no network requests at all.' })
		);
	}
}
