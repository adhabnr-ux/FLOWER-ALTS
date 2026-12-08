// Small interface pieces shared by every screen: dialogs, menus, toasts, form rows.

import { h, icon, clear } from './dom.js';

// ---- toasts --------------------------------------------------------------------------------

let toastHost = null;

/**
 * Brief message at the bottom of the window.
 * opts.action { label, run }  adds a button (e.g. Undo)
 * opts.kind   'info' | 'error' | 'ok'
 */
export function toast(message, opts = {}) {
	if (!toastHost) {
		toastHost = h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' });
		document.body.appendChild(toastHost);
	}
	// A dialog opened with showModal() sits in the top layer, above everything else, so the
	// host moves inside the dialog while one is open.
	const top = document.querySelector('dialog[open]:last-of-type');
	const parent = top || document.body;
	if (toastHost.parentNode !== parent) parent.appendChild(toastHost);

	const el = h('div', { class: 'toast toast-' + (opts.kind || 'info') }, h('span', { class: 'toast-text', text: message }));
	let timer = 0;
	const close = () => {
		clearTimeout(timer);
		el.remove();
	};
	if (opts.action) {
		el.appendChild(
			h('button', {
				class: 'toast-action',
				type: 'button',
				text: opts.action.label,
				on: {
					click: () => {
						close();
						opts.action.run();
					}
				}
			})
		);
	}
	el.appendChild(h('button', { class: 'toast-close', type: 'button', 'aria-label': 'Dismiss', on: { click: close } }, icon('x', 14)));
	toastHost.appendChild(el);
	while (toastHost.children.length > 4) toastHost.firstChild.remove();
	timer = setTimeout(close, opts.ms || (opts.action ? 8000 : opts.kind === 'error' ? 7000 : 3200));
	return close;
}

// ---- dialogs -------------------------------------------------------------------------------

/**
 * Modal dialog built on the native <dialog> element (focus trap, Escape, backdrop for free).
 * opts.title, opts.body (node or nodes), opts.buttons [{ label, value, kind: 'primary'|'danger', run }]
 * A button's run() may return false to keep the dialog open.
 * Returns { el, body, close(value), closed: Promise<value> }.
 */
export function openDialog(opts) {
	let resolve;
	const closed = new Promise((r) => (resolve = r));
	let result;
	const body = h('div', { class: 'dialog-body' }, opts.body || null);
	const footer = h('div', { class: 'dialog-foot' });
	const el = h(
		'dialog',
		{ class: 'dialog' + (opts.wide ? ' dialog-wide' : '') + (opts.class ? ' ' + opts.class : ''), 'aria-label': opts.title },
		h(
			'div',
			{ class: 'dialog-head' },
			h('h2', { class: 'dialog-title', text: opts.title }),
			h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close', title: 'Close (Esc)', on: { click: () => api.close() } }, icon('x'))
		),
		body,
		footer
	);
	const previous = document.activeElement;
	const api = {
		el,
		body,
		closed,
		close(value) {
			result = value;
			if (el.open) el.close();
			else finish();
		}
	};
	let finished = false;
	function finish() {
		if (finished) return;
		finished = true;
		el.remove();
		if (opts.onClose) opts.onClose(result);
		if (previous && previous.isConnected && previous.focus) previous.focus();
		resolve(result);
	}
	for (const button of opts.buttons || []) {
		footer.appendChild(
			h('button', {
				class: 'btn' + (button.kind ? ' btn-' + button.kind : ''),
				type: 'button',
				text: button.label,
				autofocus: button.autofocus || null,
				on: {
					click: async () => {
						if (button.run && (await button.run(api)) === false) return;
						api.close(button.value);
					}
				}
			})
		);
	}
	if (!footer.children.length) footer.hidden = true;
	el.addEventListener('close', finish);
	// Click on the backdrop (the dialog element itself, outside its content box) closes.
	el.addEventListener('mousedown', (e) => {
		if (e.target !== el) return;
		const r = el.getBoundingClientRect();
		if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) api.close();
	});
	document.body.appendChild(el);
	if (typeof el.showModal === 'function') el.showModal();
	else el.setAttribute('open', '');
	return api;
}

/** Yes/no question. Resolves true only when the confirm button is pressed. */
export function confirmDialog(opts) {
	const d = openDialog({
		title: opts.title,
		body: h('p', { class: 'dialog-text', text: opts.message }),
		buttons: [
			{ label: opts.cancel || 'Cancel', value: false },
			{ label: opts.confirm || 'OK', value: true, kind: opts.danger ? 'danger' : 'primary', autofocus: true }
		]
	});
	return d.closed.then((v) => v === true);
}

/** One-line text question. Resolves the string, or null when cancelled. */
export function promptDialog(opts) {
	const input = h('input', { class: 'input', type: 'text', value: opts.value || '', placeholder: opts.placeholder || '', maxlength: opts.max || 300, 'aria-label': opts.label || opts.title });
	const d = openDialog({
		title: opts.title,
		body: [opts.message ? h('p', { class: 'dialog-text', text: opts.message }) : null, input],
		buttons: [
			{ label: 'Cancel', value: null },
			{ label: opts.confirm || 'OK', kind: 'primary', run: (api) => (api.close(input.value), false) }
		]
	});
	input.addEventListener('keydown', (e) => {
		if (e.key === 'Enter' && !e.isComposing) {
			e.preventDefault();
			d.close(input.value);
		}
	});
	input.focus();
	input.select();
	return d.closed.then((v) => (typeof v === 'string' ? v : null));
}

// ---- menus ---------------------------------------------------------------------------------

let openMenu = null;

export function closeMenu() {
	if (openMenu) openMenu();
}

/**
 * Popup menu next to an element or at a point.
 * items: [{ label, icon, keys, run, danger, disabled, checked } | 'separator' | { heading }]
 * anchor: an element, or { x, y }.
 */
export function showMenu(anchor, items) {
	closeMenu();
	const menu = h('div', { class: 'menu', role: 'menu', tabindex: '-1' });
	const previous = document.activeElement;
	const buttons = [];
	let restoreFocus = true;
	const close = () => {
		if (openMenu !== close) return;
		openMenu = null;
		menu.remove();
		document.removeEventListener('pointerdown', onOutside, true);
		window.removeEventListener('blur', close);
		window.removeEventListener('resize', close);
		if (restoreFocus && previous && previous.isConnected && previous.focus) previous.focus();
	};
	const onOutside = (e) => {
		if (!menu.contains(e.target)) {
			restoreFocus = false;
			close();
		}
	};
	for (const item of items) {
		if (!item) continue;
		if (item === 'separator') {
			menu.appendChild(h('div', { class: 'menu-sep', role: 'separator' }));
			continue;
		}
		if (item.heading) {
			menu.appendChild(h('div', { class: 'menu-heading', text: item.heading }));
			continue;
		}
		const button = h(
			'button',
			{
				class: 'menu-item' + (item.danger ? ' danger' : ''),
				type: 'button',
				role: item.checked === undefined ? 'menuitem' : 'menuitemcheckbox',
				'aria-checked': item.checked === undefined ? null : String(!!item.checked),
				disabled: !!item.disabled,
				on: {
					click: () => {
						close();
						item.run();
					}
				}
			},
			h('span', { class: 'menu-icon' }, item.checked ? icon('check', 15) : item.icon ? icon(item.icon, 15) : null),
			h('span', { class: 'menu-label', text: item.label }),
			item.keys ? h('span', { class: 'menu-keys', text: item.keys }) : null
		);
		buttons.push(button);
		menu.appendChild(button);
	}
	menu.addEventListener('keydown', (e) => {
		const enabled = buttons.filter((b) => !b.disabled);
		const index = enabled.indexOf(document.activeElement);
		if (e.key === 'Escape') {
			e.preventDefault();
			e.stopPropagation();
			close();
		} else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
			e.preventDefault();
			const step = e.key === 'ArrowDown' ? 1 : -1;
			const next = enabled[(index + step + enabled.length) % enabled.length];
			if (next) next.focus();
		} else if (e.key === 'Home' || e.key === 'End') {
			e.preventDefault();
			const next = e.key === 'Home' ? enabled[0] : enabled[enabled.length - 1];
			if (next) next.focus();
		} else if (e.key === 'Tab') {
			e.preventDefault();
			close();
		}
	});

	const host = document.querySelector('dialog[open]:last-of-type') || document.body;
	host.appendChild(menu);
	// Position: below the anchor, flipped or shifted to stay inside the window.
	const rect = anchor instanceof Element ? anchor.getBoundingClientRect() : { left: anchor.x, right: anchor.x, top: anchor.y, bottom: anchor.y };
	const mw = menu.offsetWidth;
	const mh = menu.offsetHeight;
	let x = rect.left;
	let y = rect.bottom + 4;
	if (x + mw > window.innerWidth - 8) x = Math.max(8, rect.right - mw);
	if (y + mh > window.innerHeight - 8) y = Math.max(8, rect.top - mh - 4);
	menu.style.left = Math.round(x) + 'px';
	menu.style.top = Math.round(y) + 'px';

	openMenu = close;
	document.addEventListener('pointerdown', onOutside, true);
	window.addEventListener('blur', close);
	window.addEventListener('resize', close);
	const first = buttons.find((b) => !b.disabled);
	if (first) first.focus();
	else menu.focus();
	return close;
}

// ---- form helpers --------------------------------------------------------------------------

let fieldCounter = 0;

/** A labelled form row. `control` is the input element; hint is optional small text. */
export function field(label, control, hint) {
	const id = control.id || 'f' + ++fieldCounter;
	control.id = id;
	return h(
		'div',
		{ class: 'field' },
		h('label', { class: 'field-label', for: id, text: label }),
		h('div', { class: 'field-control' }, control, hint ? h('div', { class: 'field-hint', text: hint }) : null)
	);
}

export function checkbox(label, checked, onChange, hint) {
	const input = h('input', { type: 'checkbox', checked, on: { change: () => onChange(input.checked) } });
	return h(
		'label',
		{ class: 'check' },
		input,
		h('span', { class: 'check-text' }, h('span', { text: label }), hint ? h('span', { class: 'field-hint', text: hint }) : null)
	);
}

export function select(options, value, onChange, attrs = {}) {
	const el = h(
		'select',
		{ class: 'input', ...attrs, on: { change: () => onChange(el.value) } },
		options.map((o) => h('option', { value: o.value, text: o.label, selected: o.value === value }))
	);
	el.value = value;
	return el;
}

/** Button with an icon and optional text. */
export function button(opts) {
	const el = h(
		'button',
		{
			class: (opts.class || (opts.label ? 'btn' : 'icon-btn')) + (opts.kind ? ' btn-' + opts.kind : ''),
			type: 'button',
			title: opts.title || null,
			'aria-label': opts.label ? null : opts.title,
			disabled: !!opts.disabled,
			dataset: opts.cmd ? { cmd: opts.cmd } : null,
			on: opts.run ? { click: opts.run } : null
		},
		opts.icon ? icon(opts.icon, opts.size || 16) : null,
		opts.label ? h('span', { text: opts.label }) : null
	);
	return el;
}

/** Replace the contents of an element. */
export function setChildren(el, ...children) {
	clear(el);
	for (const child of children.flat()) if (child) el.appendChild(child);
	return el;
}

/** Render a shortcut like "Mod+Shift+Z" for this platform: ⌘⇧Z on a Mac, Ctrl+Shift+Z elsewhere. */
export const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || '');

export function keyLabel(combo) {
	if (!combo) return '';
	return combo
		.split(' / ')
		.map((one) =>
			one
				.split('+')
				.map((part) => {
					if (IS_MAC) {
						return { Mod: '⌘', Ctrl: '⌃', Alt: '⌥', Shift: '⇧', Enter: '↵', Backspace: '⌫', Up: '↑', Down: '↓', Left: '←', Right: '→', Tab: '⇥' }[part] || part;
					}
					return { Mod: 'Ctrl', Up: '↑', Down: '↓', Left: '←', Right: '→' }[part] || part;
				})
				.join(IS_MAC ? '' : '+')
		)
		.join(' / ');
}
