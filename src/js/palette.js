// Command palette: every action in the app, found by typing a few letters.

import { h, clear, icon } from './dom.js';
import { fuzzyScore } from './util.js';
import { keyLabel } from './ui.js';

let open = null;

export function closePalette() {
	if (open) open();
}

/**
 * items: [{ title, group, keys, icon, run }]. The list is rebuilt on every keystroke, best
 * match first; with an empty query everything is shown in its natural order.
 * Returns { close(), refresh() }.
 */
export function openPalette(items, placeholder = 'Type a command…') {
	closePalette();
	const input = h('input', {
		class: 'palette-input',
		type: 'text',
		placeholder,
		'aria-label': 'Command',
		role: 'combobox',
		'aria-expanded': 'true',
		'aria-controls': 'palette-list',
		autocomplete: 'off',
		spellcheck: 'false'
	});
	const list = h('div', { class: 'palette-list', id: 'palette-list', role: 'listbox' });
	const el = h('dialog', { class: 'palette', 'aria-label': 'Command palette' }, h('div', { class: 'palette-head' }, icon('search', 16), input), list);
	const previous = document.activeElement;
	let shown = [];
	let selected = 0;
	let done = false;

	const close = (run) => {
		if (done) return;
		done = true;
		open = null;
		if (el.open) el.close();
		el.remove();
		if (previous && previous.isConnected && previous.focus) previous.focus();
		if (run) run();
	};

	const select = (index) => {
		selected = Math.max(0, Math.min(index, shown.length - 1));
		const rows = list.children;
		for (let i = 0; i < rows.length; i++) {
			const on = i === selected;
			rows[i].classList.toggle('selected', on);
			rows[i].setAttribute('aria-selected', String(on));
			if (on) rows[i].scrollIntoView({ block: 'nearest' });
		}
	};

	const render = () => {
		const query = input.value.trim();
		if (!query) {
			shown = items.slice();
		} else {
			shown = items
				.map((item) => ({ item, score: Math.max(fuzzyScore(query, item.title), fuzzyScore(query, (item.group || '') + ' ' + item.title) - 1) }))
				.filter((x) => x.score >= 0)
				.sort((a, b) => b.score - a.score)
				.map((x) => x.item);
		}
		clear(list);
		if (!shown.length) {
			list.appendChild(h('div', { class: 'palette-empty', text: 'No command matches “' + query + '”' }));
			return;
		}
		shown.slice(0, 60).forEach((item, index) => {
			list.appendChild(
				h(
					'div',
					{
						class: 'palette-item',
						role: 'option',
						on: {
							click: () => close(item.run),
							mousemove: () => {
								if (selected !== index) select(index);
							}
						}
					},
					h('span', { class: 'menu-icon' }, item.icon ? icon(item.icon, 15) : null),
					h('span', { class: 'palette-group', text: item.group || '' }),
					h('span', { class: 'palette-title', text: item.title }),
					item.keys ? h('span', { class: 'menu-keys', text: keyLabel(item.keys.split(' / ')[0]) }) : null
				)
			);
		});
		shown = shown.slice(0, 60);
		select(0);
	};

	input.addEventListener('input', render);
	el.addEventListener('keydown', (e) => {
		if (e.key === 'ArrowDown') {
			e.preventDefault();
			select((selected + 1) % Math.max(1, shown.length));
		} else if (e.key === 'ArrowUp') {
			e.preventDefault();
			select((selected - 1 + shown.length) % Math.max(1, shown.length));
		} else if (e.key === 'Enter' && !e.isComposing) {
			e.preventDefault();
			const item = shown[selected];
			if (item) close(item.run);
		} else if (e.key === 'Escape') {
			e.preventDefault();
			e.stopPropagation();
			close();
		}
	});
	el.addEventListener('cancel', (e) => {
		e.preventDefault();
		close();
	});
	el.addEventListener('mousedown', (e) => {
		if (e.target === el) close();
	});
	document.body.appendChild(el);
	if (typeof el.showModal === 'function') el.showModal();
	else el.setAttribute('open', '');
	open = () => close();
	render();
	input.focus();
	return {
		close,
		/** Call after adding to `items` while the palette is open; the highlighted row is kept. */
		refresh() {
			if (done) return;
			const keep = shown[selected];
			render();
			const index = shown.indexOf(keep);
			if (index > 0) select(index);
		}
	};
}
