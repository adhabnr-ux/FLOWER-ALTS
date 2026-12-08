// The command registry: one list that feeds the toolbar, the menus, the command palette, the
// shortcut help and the global key handler, so they can never disagree.

import { IS_MAC } from './ui.js';

/**
 * A key event as a string like "Mod+Shift+Z". "Mod" is ⌘ on a Mac and Ctrl elsewhere.
 * Letters come from the typed character when it is a plain letter (so Dvorak and AZERTY work),
 * and from the physical key otherwise (Alt on a Mac turns letters into symbols).
 */
export function comboOf(e, mac = IS_MAC) {
	const parts = [];
	const mod = mac ? e.metaKey : e.ctrlKey;
	if (mod) parts.push('Mod');
	if (mac && e.ctrlKey) parts.push('Ctrl');
	if (e.altKey) parts.push('Alt');
	if (e.shiftKey) parts.push('Shift');
	let key = e.key || '';
	const code = e.code || '';
	if (key.length === 1 && /[a-z]/i.test(key) && !e.altKey) key = key.toUpperCase();
	else if (/^Key[A-Z]$/.test(code)) key = code.slice(3);
	else if (/^Digit[0-9]$/.test(code)) key = code.slice(5);
	else if (key === ' ') key = 'Space';
	else if (key.length === 1) key = key.toUpperCase();
	key = { ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Escape: 'Esc', '?': '/' }[key] || key;
	if (['Control', 'Meta', 'Alt', 'Shift', 'AltGraph'].includes(key)) return '';
	parts.push(key);
	return parts.join('+');
}

/**
 * Build the commands for an app instance.
 * Fields: id, group, title, keys (display + global binding; " / " separates alternatives),
 * icon, when() (available?), run(anchor), cell (true: the key is handled inside the grid),
 * field (true: also fires while typing in an ordinary text field).
 */
export function buildCommands(app) {
	const ed = () => app.editor;
	const inRound = () => !!app.editor;
	const hasFlow = () => !!(app.editor && app.editor.activeFlow);
	const cell = (name) => () => {
		if (app.editor) app.editor.grid.act(name);
	};
	const C = (id, group, title, keys, iconName, when, run, extra = {}) => ({ id, group, title, keys, icon: iconName, when, run, ...extra });

	const list = [
		C('app.palette', 'App', 'Command palette', 'Mod+K', 'command', null, () => app.openPalette(), { field: true }),
		C('app.home', 'App', 'All rounds', 'Alt+H', 'home', inRound, () => app.goHome(), { field: true }),
		C('app.newRound', 'App', 'New round', 'Alt+R', 'plus', null, () => app.newRound(), { field: true }),
		C('app.import', 'App', 'Import a file or share code', 'Mod+O', 'upload', null, () => app.importFlow(), { field: true }),
		C('app.backup', 'App', 'Back up every round to a file', '', 'download', null, () => app.backup()),
		C('app.trash', 'App', 'Open the trash', '', 'trash', null, () => app.openTrash()),
		C('app.sample', 'App', 'Open a sample round', '', 'eye', null, () => app.openSample()),
		C('app.settings', 'App', 'Settings', 'Mod+,', 'gear', null, () => app.openSettings(), { field: true }),
		C('app.shortcuts', 'App', 'Keyboard shortcuts', 'Mod+/', 'help', null, () => app.openShortcuts(), { field: true }),
		C('app.about', 'App', 'About Petal', '', 'info', null, () => app.openAbout()),

		C('round.save', 'Round', 'Save now', 'Mod+S', 'check', inRound, () => app.saveByHand(), { field: true }),
		C('round.details', 'Round', 'Round details (tournament, opponent, judge…)', 'Mod+I', 'tag', inRound, () => app.editDetails(), { field: true }),
		C('round.export', 'Round', 'Export…', 'Mod+Shift+E', 'download', inRound, () => app.exportRound(), { field: true }),
		C('round.share', 'Round', 'Share with a code or link', '', 'share', inRound, () => app.shareRound()),
		C('round.history', 'Round', 'History: earlier versions of this round', 'Mod+Shift+H', 'history', inRound, () => app.openHistory(), { field: true }),
		C('round.print', 'Round', 'Print or save as PDF', 'Mod+P', 'print', inRound, () => app.printRound(), { field: true }),
		C('round.duplicate', 'Round', 'Duplicate this round', '', 'duplicate', inRound, () => app.duplicateRound()),
		C('round.delete', 'Round', 'Move this round to the trash', '', 'trash', inRound, () => app.trashRound()),
		C('round.more', 'Round', 'More', '', 'more', inRound, (anchor) => app.moreMenu(anchor)),

		C('edit.undo', 'Edit', 'Undo', 'Mod+Z', 'undo', inRound, () => app.undo()),
		C('edit.redo', 'Edit', 'Redo', 'Mod+Shift+Z / Mod+Y', 'redo', inRound, () => app.redo()),

		C('flow.new0', 'Flow', 'New flow (first side)', 'Alt+N / Ctrl+N', 'plus', inRound, () => ed().newFlow(0), { field: true }),
		C('flow.new1', 'Flow', 'New flow (second side)', 'Alt+Shift+N / Ctrl+Shift+N', 'plus', () => inRound() && ed().format.templates.length > 1, () => ed().newFlow(1), { field: true }),
		C('flow.next', 'Flow', 'Next flow', 'Mod+Alt+Down / Alt+PageDown', 'arrowDown', hasFlow, () => ed().switchFlow(1), { field: true }),
		C('flow.prev', 'Flow', 'Previous flow', 'Mod+Alt+Up / Alt+PageUp', 'arrowUp', hasFlow, () => ed().switchFlow(-1), { field: true }),
		C('flow.rename', 'Flow', 'Rename this flow', 'F2', 'file', hasFlow, () => ed().grid.focusTitle()),
		C('flow.columns', 'Flow', 'Edit speeches (columns)…', '', 'columns', hasFlow, () => app.editColumns()),
		C('flow.duplicate', 'Flow', 'Duplicate this flow', '', 'duplicate', hasFlow, () => app.duplicateFlow()),
		C('flow.delete', 'Flow', 'Delete this flow', '', 'trash', hasFlow, () => ed().removeFlow(ed().activeFlow)),
		C('flow.foldAll', 'Flow', 'Fold every argument', '', 'fold', hasFlow, () => ed().setAllFolds(true)),
		C('flow.unfoldAll', 'Flow', 'Unfold everything', '', 'unfold', hasFlow, () => ed().setAllFolds(false)),

		C('cell.addBelow', 'Cell', 'New cell below', 'Mod+Enter', 'rowBelow', hasFlow, cell('addBelow'), { cell: true }),
		C('cell.addAbove', 'Cell', 'New cell above', 'Alt+Enter', 'rowAbove', hasFlow, cell('addAbove'), { cell: true }),
		C('cell.respond', 'Cell', 'Respond in the next speech', 'Shift+Enter', 'respond', hasFlow, cell('respond'), { cell: true }),
		C('cell.respondNext', 'Cell', 'Answer the next argument', 'Alt+Shift+Enter', 'respond', hasFlow, cell('respondNext'), { cell: true }),
		C('cell.extend', 'Cell', 'Extend through the next speech', 'Mod+E', 'extend', hasFlow, cell('extend'), { cell: true }),
		C('cell.bold', 'Cell', 'Bold', 'Mod+B', 'bold', hasFlow, cell('bold'), { cell: true }),
		C('cell.cross', 'Cell', 'Cross out', 'Mod+Shift+X', 'strike', hasFlow, cell('cross'), { cell: true }),
		C('cell.highlight', 'Cell', 'Highlight…', '', 'highlight', hasFlow, (anchor) => app.highlightMenu(anchor)),
		C('cell.hl1', 'Cell', 'Highlight yellow', 'Alt+1', 'highlight', hasFlow, cell('hl1'), { cell: true }),
		C('cell.hl2', 'Cell', 'Highlight green', 'Alt+2', 'highlight', hasFlow, cell('hl2'), { cell: true }),
		C('cell.hl3', 'Cell', 'Highlight pink', 'Alt+3', 'highlight', hasFlow, cell('hl3'), { cell: true }),
		C('cell.hl0', 'Cell', 'Remove highlight', 'Alt+0', 'x', hasFlow, cell('hl0'), { cell: true }),
		C('cell.fold', 'Cell', 'Fold or unfold responses', 'Ctrl+L', 'fold', hasFlow, cell('fold'), { cell: true }),
		C('cell.moveUp', 'Cell', 'Move argument up', 'Alt+Up', 'arrowUp', hasFlow, cell('moveUp'), { cell: true }),
		C('cell.moveDown', 'Cell', 'Move argument down', 'Alt+Down', 'arrowDown', hasFlow, cell('moveDown'), { cell: true }),
		C('cell.duplicate', 'Cell', 'Duplicate argument with its responses', 'Mod+D', 'duplicate', hasFlow, cell('duplicate'), { cell: true }),
		C('cell.copy', 'Cell', 'Copy argument with its responses', 'Alt+C', 'copy', hasFlow, cell('copy'), { cell: true }),
		C('cell.cut', 'Cell', 'Cut argument with its responses', 'Alt+X', 'copy', hasFlow, cell('cut'), { cell: true }),
		C('cell.paste', 'Cell', 'Paste argument below', 'Alt+V', 'copy', hasFlow, cell('paste'), { cell: true }),
		C('cell.delete', 'Cell', 'Delete cell and its responses', 'Mod+Backspace', 'trash', hasFlow, cell('delete'), { cell: true }),

		C('view.find', 'View', 'Find', 'Mod+F', 'search', null, () => app.find(), { field: true }),
		C('view.notes', 'View', 'Show or hide notes', 'Mod+J', 'notes', inRound, () => ed().toggleNotes(), { field: true }),
		C('view.sidebar', 'View', 'Show or hide the sidebar', 'Mod+\\', 'sidebar', inRound, () => ed().toggleSidebar(), { field: true }),
		C('view.toolbar', 'View', 'Show or hide the toolbar', '', 'more', inRound, () => app.setSettings({ showToolbar: !app.settings.showToolbar })),
		C('view.unanswered', 'View', 'Highlight unanswered arguments', 'Mod+Shift+U', 'alert', hasFlow, () => ed().toggleUnanswered(), { field: true }),
		C('view.nextUnanswered', 'View', 'Jump to the next unanswered argument', 'Alt+U', 'alert', hasFlow, () => ed().nextUnanswered(), { field: true }),
		C('view.fit', 'View', 'Fit all speeches across the window', '', 'columns', null, () => app.setSettings({ fitColumns: !app.settings.fitColumns })),
		C('view.theme', 'View', 'Switch light / dark theme', '', 'eye', null, () => app.cycleTheme()),
		C('view.bigger', 'View', 'Larger text', 'Mod+=', 'plus', null, () => app.setSettings({ fontSize: app.settings.fontSize + 1 }), { field: true }),
		C('view.smaller', 'View', 'Smaller text', 'Mod+-', 'minus', null, () => app.setSettings({ fontSize: app.settings.fontSize - 1 }), { field: true }),

		C('timer.toggle', 'Timer', 'Start or pause the speech timer', 'Alt+T', 'clock', inRound, () => ed().timerView.toggle('speech'), { field: true }),
		C('timer.next', 'Timer', 'Next speech', 'Alt+Shift+T', 'arrowRight', inRound, () => ed().timerView.next(), { field: true }),
		C('timer.prepA', 'Timer', 'Start or pause first side prep', 'Alt+9', 'clock', () => inRound() && ed().format.prep > 0, () => ed().timerView.toggle('prepA'), { field: true }),
		C('timer.prepB', 'Timer', 'Start or pause second side prep', 'Alt+8', 'clock', () => inRound() && ed().format.prep > 0, () => ed().timerView.toggle('prepB'), { field: true })
	];
	return list;
}

/** combo string -> command id, for the commands the global handler owns. */
export function buildKeymap(commands, mac = IS_MAC) {
	const map = new Map();
	for (const command of commands) {
		if (!command.keys || command.cell) continue;
		for (const combo of command.keys.split(' / ')) {
			// "Ctrl+N" means the Control key itself: on Windows and Linux that is the same key as Mod.
			const key = !mac && combo.startsWith('Ctrl+') ? 'Mod+' + combo.slice(5) : combo;
			if (!map.has(key)) map.set(key, command.id);
		}
	}
	return map;
}
