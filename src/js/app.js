// Start-up and everything that spans screens: settings, saving, routing, importing, commands.

import { h, clear, download, readFileText } from './dom.js';
import { debounce, isObject, uid } from './util.js';
import { Doc, newRound, reidRound } from './model.js';
import { getFormat } from './formats.js';
import { addFlow, duplicateFlow } from './commands.js';
import { openStore, saveDraft, clearDraft, recoverDrafts } from './storage.js';
import { sanitizeSettings, updateSettings, resolveTheme } from './settings.js';
import { parseImportText, planImport, MAX_IMPORT_BYTES } from './importer.js';
import { toast, showMenu, closeMenu, confirmDialog, keyLabel } from './ui.js';
import { buildCommands, buildKeymap, comboOf } from './actions.js';
import { openPalette, closePalette } from './palette.js';
import { Library } from './library.js';
import { Editor } from './editor.js';
import {
	detailsDialog, exportDialog, shareDialog, importDialog, settingsDialog, shortcutsDialog, historyDialog, columnsDialog, trashDialog,
	aboutDialog, printFlows, preparePrint, backupFileName, APP_VERSION
} from './dialogs.js';
import { sampleRound } from './sample.js';
import { runSelfTest } from './selftest.js';

const SNAPSHOT_EVERY_MS = 4 * 60_000;

export class App {
	constructor(root) {
		this.root = root;
		this.store = null;
		this.settings = sanitizeSettings(null);
		this.editor = null;
		this.library = null;
		this.dirty = false;
		this.saving = 0; // saves on their way to storage
		this.reloadWanted = false; // another window saved while one of ours was on its way
		this.muted = false;
		this.saveState = 'saved';
		this.saveFailed = false;
		this.saveChain = Promise.resolve();
		this.changedSinceSnapshot = false;
		this.routeToken = 0;
		this.pendingOpen = null;
		this.tabId = uid();
		this.clipValue = null;
		this.clip = { get: () => this.clipValue, set: (value) => (this.clipValue = value) };
		this.commands = buildCommands(this);
		this.commandMap = new Map(this.commands.map((c) => [c.id, c]));
		this.keymap = buildKeymap(this.commands);
		this.autosave = debounce(() => this.saveNow(), 600);
		this.saveSettings = debounce(() => this.store && this.store.setKV('settings', this.settings).catch(() => {}), 300);
	}

	toast(message, opts) {
		return toast(message, opts);
	}

	command(id) {
		return this.commandMap.get(id) || null;
	}

	/** Run a command by id. `anchor` is the button it came from, for commands that open a menu. */
	run(id, anchor) {
		const command = this.commandMap.get(id);
		if (!command) return false;
		if (command.when && !command.when()) return false;
		try {
			command.run(anchor);
		} catch (err) {
			console.error(err);
			this.toast('That did not work: ' + (err && err.message ? err.message : err), { kind: 'error' });
		}
		return true;
	}

	// ---- start-up ----------------------------------------------------------------------------

	async start() {
		this.store = await openStore();
		this.settings = sanitizeSettings(await this.store.getKV('settings').catch(() => null));
		this.applySettings();
		const media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
		if (media && media.addEventListener) media.addEventListener('change', () => this.applySettings());

		let recovered = [];
		try {
			recovered = await recoverDrafts(this.store);
			await this.store.sweepTrash();
		} catch {
			// neither is needed to start
		}

		document.addEventListener('keydown', (e) => this.onKeyDown(e));
		window.addEventListener('hashchange', () => this.route());
		document.addEventListener('visibilitychange', () => {
			if (document.visibilityState === 'hidden') this.onHide();
			else this.catchUp();
		});
		window.addEventListener('pagehide', () => this.onHide());
		// Coming back to this window. Another one may have saved in the meantime, and a browser
		// can drop the message that says so while a window sleeps in the background.
		window.addEventListener('focus', () => this.catchUp());
		window.addEventListener('pageshow', (e) => {
			if (e.persisted) this.catchUp();
		});
		window.addEventListener('beforeunload', (e) => {
			if (this.dirty && (this.saveFailed || this.store.kind === 'memory')) {
				e.preventDefault();
				e.returnValue = '';
			}
		});
		// Printing from the browser's own menu gets the same clean tables as the Print command.
		let undoPrint = null;
		window.addEventListener('beforeprint', () => {
			if (this.editor && !document.getElementById('print-root')) undoPrint = preparePrint(this.editor.round, this.editor.round.flows);
		});
		window.addEventListener('afterprint', () => {
			if (undoPrint) undoPrint();
			undoPrint = null;
		});
		this.wireFileDrop();
		this.wireChannel();
		setInterval(() => {
			if (this.editor && this.changedSinceSnapshot) this.snapshotNow('While editing').catch(() => {});
		}, SNAPSHOT_EVERY_MS);
		this.store.persist();
		this.registerServiceWorker();

		const share = /^#share=(.+)$/.exec(location.hash);
		if (share) {
			history.replaceState(null, '', location.pathname + location.search + '#/');
			await this.showLibrary();
			await this.importText(share[1], '');
		} else {
			await this.route();
		}
		if (recovered.length) this.toast('Recovered unsaved changes from last time.', { kind: 'ok' });
		document.documentElement.dataset.ready = 'true';
	}

	applySettings() {
		const s = this.settings;
		const root = document.documentElement;
		const dark = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)').matches : false;
		const theme = resolveTheme(s.theme, dark);
		root.dataset.theme = theme;
		root.style.setProperty('--hue-a', String(s.hueA));
		root.style.setProperty('--hue-b', String(s.hueB));
		root.style.setProperty('--font-size', s.fontSize + 'px');
		root.classList.toggle('compact', s.compact);
		const meta = document.querySelector('meta[name="theme-color"]');
		if (meta) meta.setAttribute('content', theme === 'dark' ? '#16181d' : '#f6f7f9');
		if (this.editor) this.editor.applySettings();
	}

	setSettings(patch) {
		this.settings = updateSettings(this.settings, patch);
		this.applySettings();
		this.saveSettings();
	}

	cycleTheme() {
		const now = document.documentElement.dataset.theme;
		this.setSettings({ theme: now === 'dark' ? 'light' : 'dark' });
	}

	// ---- routing -----------------------------------------------------------------------------

	async route() {
		const token = ++this.routeToken;
		const match = /^#\/r\/([A-Za-z0-9_-]{1,64})$/.exec(location.hash);
		closeMenu();
		closePalette();
		if (match) {
			if (this.editor && this.editor.doc.id === match[1]) return;
			await this.showRound(match[1], token);
		} else {
			await this.showLibrary(token);
		}
	}

	async closeEditor() {
		const editor = this.editor;
		if (!editor) return;
		editor.destroy();
		await this.saveNow();
		if (this.changedSinceSnapshot) await this.snapshotNow('While editing').catch(() => {});
		this.editor = null;
	}

	async showLibrary(token = ++this.routeToken) {
		await this.closeEditor();
		if (token !== this.routeToken) return;
		if (this.library) this.library.destroy();
		clear(this.root);
		this.library = new Library(this);
		await this.library.mount(this.root);
	}

	async showRound(id, token = ++this.routeToken) {
		const opts = this.pendingOpen && this.pendingOpen.id === id ? this.pendingOpen.opts : {};
		this.pendingOpen = null;
		await this.closeEditor();
		let round = null;
		let saved = {};
		try {
			round = await this.store.getRound(id);
			if (round) {
				const [ui, timers] = await Promise.all([this.store.getKV('ui:' + id), this.store.getKV('timers:' + id)]);
				saved = { ui, timers };
			}
		} catch (err) {
			this.toast('Could not open that round: ' + (err && err.message ? err.message : err), { kind: 'error' });
		}
		if (token !== this.routeToken) return;
		if (!round) {
			if (location.hash !== '#/') history.replaceState(null, '', location.pathname + location.search + '#/');
			this.toast('That round is not saved on this device.');
			await this.showLibrary(token);
			return;
		}
		if (this.library) {
			this.library.destroy();
			this.library = null;
		}
		clear(this.root);
		this.dirty = false;
		this.changedSinceSnapshot = false;
		this.setSaveState(this.store.kind === 'memory' ? 'memory' : 'saved');
		this.editor = new Editor(this, round, saved);
		this.editor.mount(this.root, opts);
		this.store.addSnapshot(round, 'Opened').catch(() => {});
	}

	openRound(id, opts = {}) {
		this.pendingOpen = { id, opts };
		const hash = '#/r/' + id;
		if (location.hash === hash) this.route();
		else location.hash = hash;
	}

	goHome() {
		if (location.hash === '#/' || location.hash === '') this.route();
		else location.hash = '#/';
	}

	// ---- saving ------------------------------------------------------------------------------

	setSaveState(state) {
		this.saveState = state;
		if (this.editor) this.editor.setSaveState(state);
	}

	/** Called by the editor after every change to the round. */
	roundChanged() {
		if (this.muted) return;
		this.dirty = true;
		this.changedSinceSnapshot = true;
		this.setSaveState(this.store.kind === 'memory' ? 'memory' : 'dirty');
		this.autosave();
	}

	saveNow() {
		this.autosave.cancel();
		const editor = this.editor;
		if (!editor) return this.saveChain;
		this.saveChain = this.saveChain.then(async () => {
			if (!this.dirty) return;
			this.dirty = false;
			this.saving++;
			const round = editor.doc.round;
			if (this.store.kind !== 'memory') this.setSaveState('saving');
			try {
				const { conflict } = await this.store.putRound(round);
				clearDraft(round.id);
				this.saveFailed = false;
				if (!this.dirty) this.setSaveState(this.store.kind === 'memory' ? 'memory' : 'saved');
				if (conflict) this.toast('This round was also changed in another window. That version is kept in History.', { ms: 8000 });
				this.announce({ type: 'saved', id: round.id });
			} catch (err) {
				this.dirty = true;
				this.setSaveState('error');
				saveDraft(round);
				if (!this.saveFailed) {
					this.saveFailed = true;
					const full = err && /quota/i.test(String(err.name) + String(err.message));
					this.toast(
						full
							? 'This browser’s storage is full, so the latest changes are not saved. Export this round now, then delete rounds you no longer need.'
							: 'Could not save: ' + (err && err.message ? err.message : err) + '. Export this round to keep it safe.',
						{ kind: 'error', ms: 15000, action: { label: 'Export', run: () => this.run('round.export') } }
					);
				}
				setTimeout(() => this.autosave(), 5000);
			} finally {
				this.saving--;
			}
			// Another window saved while this save was on its way: now it is safe to look.
			if (this.reloadWanted && !this.saving) {
				this.reloadWanted = false;
				if (!this.unsaved()) this.reloadFromStore();
			}
		});
		return this.saveChain;
	}

	async saveByHand() {
		if (this.editor) this.editor.doc.commit();
		this.dirty = this.dirty || this.saveState !== 'saved';
		await this.saveNow();
		if (this.saveState === 'saved') this.toast('Saved. Petal also saves by itself as you type.', { kind: 'ok' });
	}

	/** The page is going away: write a synchronous emergency copy, then try the normal save. */
	onHide() {
		const editor = this.editor;
		if (!editor) return;
		editor.commitNotes.flush();
		if (this.dirty) {
			saveDraft(editor.doc.round);
			this.saveNow();
		}
	}

	async snapshotNow(reason) {
		if (!this.editor) return null;
		this.changedSinceSnapshot = false;
		await this.saveNow();
		return this.store.addSnapshot(this.editor.doc.round, reason);
	}

	// ---- other windows -----------------------------------------------------------------------

	wireChannel() {
		this.channel = null;
		try {
			if (typeof BroadcastChannel !== 'undefined') this.channel = new BroadcastChannel('petal');
		} catch {
			this.channel = null;
		}
		if (!this.channel) return;
		this.channel.addEventListener('message', (e) => {
			const msg = e.data;
			if (!isObject(msg) || msg.from === this.tabId) return;
			if (msg.type === 'saved' && this.editor && this.editor.doc.id === msg.id) {
				// Unsaved work here wins for now; saving it files the other window's version in History.
				// A save already on its way must land first, or the screen and storage could disagree.
				if (this.saving) this.reloadWanted = true;
				else if (!this.unsaved()) this.reloadFromStore();
			} else if ((msg.type === 'saved' || msg.type === 'library') && this.library) this.library.reload();
		});
	}

	announce(message) {
		if (!this.channel) return;
		try {
			this.channel.postMessage({ ...message, from: this.tabId });
		} catch {
			// other windows will catch up when they next read storage
		}
	}

	/**
	 * This window is being looked at again: show whatever another window saved while it was away.
	 * Unsaved work here always stays; saving it files the other window's version in History.
	 */
	catchUp() {
		if (!this.store) return;
		if (this.editor) {
			if (this.saving) this.reloadWanted = true;
			else if (!this.unsaved()) this.reloadFromStore();
		} else if (this.library) this.library.refreshIfChanged();
	}

	/**
	 * Does this window hold words that are not in storage yet? Notes are handed to the round a
	 * moment after they are typed, so the ones still on their way are handed over first.
	 */
	unsaved() {
		if (this.editor) this.editor.commitNotes.flush();
		return this.dirty;
	}

	/** Another window saved the round this one has open (and this one has nothing unsaved). */
	async reloadFromStore() {
		const editor = this.editor;
		if (!editor) return;
		const id = editor.doc.id;
		// The index knows which revision is stored, so the usual answer ("nothing new") is cheap.
		const stored = await this.store.roundRev(id).catch(() => null);
		if (stored === null || this.editor !== editor || stored === (editor.doc.round.rev || 0)) return;
		const fresh = await this.store.getRound(id).catch(() => null);
		if (!fresh || this.editor !== editor || this.unsaved() || this.saving || fresh.rev === editor.doc.round.rev) return;
		// Keep the caret in the cell it is in, if that cell is still there.
		const grid = editor.grid;
		const place = grid.caretPlace();
		this.muted = true;
		try {
			editor.doc.replace(fresh, { keepFocus: true });
		} finally {
			this.muted = false;
		}
		if (place && grid.has(place.id)) grid.focusCell(place.id, place.offset === null ? 'end' : place.offset);
		this.toast('Updated with changes made in another window.');
	}

	// ---- keyboard ----------------------------------------------------------------------------

	onKeyDown(e) {
		if (e.defaultPrevented || e.isComposing) return;
		const combo = comboOf(e);
		if (!combo) return;
		if (document.querySelector('dialog[open]')) return; // dialogs own the keyboard while open
		if (combo === 'Esc' && this.editor && this.editor.closeDrawer()) {
			e.preventDefault();
			return;
		}
		if (combo === 'Esc' && this.editor && this.editor.find.open) {
			e.preventDefault();
			this.editor.closeFind(true);
			return;
		}
		const id = this.keymap.get(combo);
		if (!id) return;
		const command = this.commandMap.get(id);
		const target = e.target;
		const inField = target instanceof Element && !!target.closest('input, textarea, select') && !target.closest('.cell-text');
		if (inField && !command.field) return; // e.g. undo inside the notes box is the box's own undo
		if (command.when && !command.when()) return;
		e.preventDefault();
		this.run(id);
	}

	// ---- commands ----------------------------------------------------------------------------

	undo() {
		const doc = this.editor && this.editor.doc;
		if (!doc) return;
		if (!doc.canUndo()) this.toast('Nothing to undo');
		else doc.undo();
	}

	redo() {
		const doc = this.editor && this.editor.doc;
		if (!doc) return;
		if (!doc.canRedo()) this.toast('Nothing to redo');
		else doc.redo();
	}

	find() {
		if (this.editor) this.editor.openFind();
		else if (this.library) {
			this.library.search.focus();
			this.library.search.select();
		}
	}

	openPalette() {
		const items = this.commands.filter((c) => c.id !== 'app.palette' && c.id !== 'round.more' && (!c.when || c.when())).map((c) => ({ ...c, run: () => this.run(c.id) }));
		if (this.editor) {
			this.editor.round.flows.forEach((flowId, index) => {
				const flow = this.editor.round.nodes[flowId];
				items.push({ group: 'Go to flow', title: flow.name || 'untitled flow ' + (index + 1), icon: 'arrowRight', run: () => this.editor && this.editor.showFlow(flowId, { focus: true }) });
			});
		}
		const palette = openPalette(items);
		// Recent rounds are added once they have been read; the palette is usable meanwhile.
		this.store
			.listRounds()
			.then((entries) => {
				const current = this.editor ? this.editor.doc.id : null;
				const recent = entries.filter((e) => e.id !== current).sort((a, b) => (a.modified < b.modified ? 1 : -1)).slice(0, 25);
				for (const entry of recent) items.push({ group: 'Open round', title: entry.title || 'Untitled round', icon: 'file', run: () => this.openRound(entry.id) });
				if (recent.length) palette.refresh();
			})
			.catch(() => {});
	}

	async newRound() {
		const round = newRound({ format: this.settings.format });
		const doc = new Doc(round);
		addFlow(doc, getFormat(round.meta.format).templates[0], {});
		await this.store.putRound(round);
		this.announce({ type: 'library' });
		this.openRound(round.id);
	}

	async openSample() {
		const round = sampleRound();
		await this.store.putRound(round);
		this.announce({ type: 'library' });
		this.openRound(round.id);
	}

	/** Round details. With no id, edits the open round (undoable); with an id, a stored one. */
	async editDetails(id) {
		if (!id || (this.editor && this.editor.doc.id === id)) {
			const doc = this.editor && this.editor.doc;
			if (!doc) return;
			const result = await detailsDialog(doc.round);
			if (result && this.editor && this.editor.doc === doc) doc.apply({ op: 'meta', props: { title: result.title, meta: result.meta } });
			return;
		}
		const round = await this.store.getRound(id);
		if (!round) return;
		const result = await detailsDialog(round);
		if (!result) return;
		round.title = result.title;
		round.meta = { ...round.meta, ...result.meta };
		round.modified = new Date().toISOString();
		await this.store.putRound(round);
		this.announce({ type: 'library' });
		if (this.library) this.library.reload();
	}

	exportRound() {
		if (this.editor) {
			this.editor.doc.commit();
			exportDialog(this.editor.round, this.editor.activeFlow);
		}
	}

	async exportRoundById(id) {
		const round = await this.store.getRound(id);
		if (round) exportDialog(round, null);
	}

	shareRound() {
		if (this.editor) shareDialog(this.editor.round);
	}

	printRound() {
		if (!this.editor) return;
		this.editor.doc.commit();
		if (!this.editor.round.flows.length) this.toast('This round has no flows to print yet.');
		else printFlows(this.editor.round, this.editor.round.flows);
	}

	async duplicateRound(id) {
		const source = id ? await this.store.getRound(id) : this.editor ? this.editor.round : null;
		if (!source) return;
		const copy = reidRound(source);
		copy.title = (source.title || 'Untitled round') + ' copy';
		const now = new Date().toISOString();
		copy.created = now;
		copy.modified = now;
		await this.store.putRound(copy);
		this.announce({ type: 'library' });
		if (this.library) {
			await this.library.reload();
			this.toast('Duplicated', { kind: 'ok', action: { label: 'Open', run: () => this.openRound(copy.id) } });
		} else {
			this.openRound(copy.id);
		}
	}

	async trashRound(id) {
		const target = id || (this.editor ? this.editor.doc.id : null);
		if (!target) return;
		const wasOpen = this.editor && this.editor.doc.id === target;
		if (wasOpen) {
			this.autosave.cancel();
			await this.saveNow();
			this.editor.destroy();
			this.editor = null;
			this.dirty = false;
		}
		await this.store.deleteRound(target);
		this.announce({ type: 'library' });
		const undo = async () => {
			await this.store.restoreRound(target);
			this.announce({ type: 'library' });
			if (this.library) this.library.reload();
		};
		this.toast('Moved to the trash', { action: { label: 'Undo', run: undo } });
		if (wasOpen) this.goHome();
		else if (this.library) this.library.reload();
	}

	async openTrash() {
		const changed = await trashDialog(this);
		if (changed) {
			this.announce({ type: 'library' });
			if (this.library) this.library.reload();
		}
	}

	async backup() {
		if (this.editor) await this.saveNow();
		const data = await this.store.exportBackup(this.settings);
		if (!data.rounds.length) {
			this.toast('There are no rounds to back up yet.');
			return;
		}
		download(backupFileName(), JSON.stringify(data), 'application/json');
		this.toast('Backup of ' + data.rounds.length + (data.rounds.length === 1 ? ' round' : ' rounds') + ' saved to your downloads.', { kind: 'ok' });
	}

	openSettings() {
		settingsDialog(this);
	}

	openShortcuts() {
		shortcutsDialog(this);
	}

	openAbout() {
		aboutDialog(this);
	}

	editColumns() {
		if (this.editor && this.editor.activeFlow) columnsDialog(this, this.editor.doc, this.editor.activeFlow);
	}

	duplicateFlow() {
		if (this.editor && this.editor.activeFlow) duplicateFlow(this.editor.doc, this.editor.activeFlow);
	}

	async openHistory() {
		const editor = this.editor;
		if (!editor) return;
		await this.saveNow();
		const choice = await historyDialog(this, editor.doc.id);
		if (!choice || this.editor !== editor) return;
		const key = choice.restore || choice.copy;
		const version = await this.store.getSnapshot(key);
		if (!version) {
			this.toast('That version could not be read.', { kind: 'error' });
			return;
		}
		if (choice.copy) {
			const copy = reidRound(version);
			copy.title = (version.title || 'Untitled round') + ' (earlier version)';
			await this.store.putRound(copy);
			this.announce({ type: 'library' });
			this.openRound(copy.id);
			return;
		}
		await this.store.addSnapshot(editor.doc.round, 'Before restoring an earlier version');
		version.rev = editor.doc.round.rev;
		editor.doc.replace(version);
		this.toast('Restored. The version you had is in History too.', { kind: 'ok' });
	}

	moreMenu(anchor) {
		const item = (id) => {
			const c = this.command(id);
			return { label: c.title, icon: c.icon, keys: c.keys ? keyLabel(c.keys.split(' / ')[0]) : '', run: () => this.run(id), disabled: !!(c.when && !c.when()) };
		};
		showMenu(anchor, [
			item('round.details'),
			item('round.history'),
			item('round.duplicate'),
			item('round.print'),
			'separator',
			item('flow.columns'),
			item('flow.foldAll'),
			item('flow.unfoldAll'),
			item('view.unanswered'),
			{ label: 'Fit all speeches across the window', icon: 'columns', checked: this.settings.fitColumns, run: () => this.run('view.fit') },
			'separator',
			item('app.import'),
			item('app.settings'),
			item('app.shortcuts'),
			item('app.about'),
			'separator',
			{ ...item('round.delete'), danger: true }
		]);
	}

	highlightMenu(anchor) {
		showMenu(anchor, [
			{ label: 'Yellow', keys: keyLabel('Alt+1'), icon: 'highlight', run: () => this.run('cell.hl1') },
			{ label: 'Green', keys: keyLabel('Alt+2'), icon: 'highlight', run: () => this.run('cell.hl2') },
			{ label: 'Pink', keys: keyLabel('Alt+3'), icon: 'highlight', run: () => this.run('cell.hl3') },
			'separator',
			{ label: 'Remove highlight', keys: keyLabel('Alt+0'), icon: 'x', run: () => this.run('cell.hl0') }
		]);
	}

	// ---- importing ---------------------------------------------------------------------------

	async importFlow() {
		const picked = await importDialog();
		if (picked) await this.importText(picked.text, picked.filename);
	}

	async importText(text, filename) {
		let plan;
		try {
			plan = planImport(await parseImportText(text), { format: this.settings.format, filename });
		} catch (err) {
			this.toast(err && err.message ? err.message : String(err), { kind: 'error' });
			return false;
		}
		try {
			if (plan.kind === 'backup') {
				const r = await this.store.importBackup(plan.data);
				const parts = [r.added + ' added'];
				if (r.copied) parts.push(r.copied + ' kept as copies');
				if (r.skipped) parts.push(r.skipped + ' already here');
				if (r.failed) parts.push(r.failed + ' unreadable');
				this.toast('Backup restored: ' + parts.join(', ') + '.', { kind: r.failed ? 'info' : 'ok', ms: 7000 });
				this.announce({ type: 'library' });
				if (this.library) await this.library.reload();
				else this.goHome();
				return true;
			}
			if (plan.kind === 'settings') {
				const keys = Object.keys(plan.settings);
				if (!keys.length) {
					this.toast('That settings file has nothing Petal can use.');
					return false;
				}
				const ok = await confirmDialog({
					title: plan.from === 'flower' ? 'Use these Flower settings?' : 'Replace your settings?',
					message: plan.from === 'flower' ? 'Petal will take over the settings it shares with Flower (format, colours, column width, Enter and Tab behaviour).' : 'Your current settings will be replaced by the ones in this file.',
					confirm: 'Apply'
				});
				if (ok) {
					this.setSettings(plan.settings);
					this.toast('Settings applied', { kind: 'ok' });
				}
				return ok;
			}
			let round = plan.round;
			const existing = await this.store.getRound(round.id);
			if (existing) {
				if (existing.modified === round.modified) {
					this.toast('That round is already here. Opening it.');
					this.openRound(existing.id);
					return true;
				}
				round = reidRound(round); // never overwrite what is already in the library
			}
			round.rev = 0;
			if (!round.title) round.title = plan.from === 'flower' ? 'Imported from Flower' : 'Imported round';
			await this.store.putRound(round);
			this.announce({ type: 'library' });
			this.toast(plan.from === 'flower' ? 'Imported from Flower: ' + round.flows.length + (round.flows.length === 1 ? ' flow' : ' flows') : 'Imported', { kind: 'ok' });
			this.openRound(round.id);
			return true;
		} catch (err) {
			this.toast('Import failed: ' + (err && err.message ? err.message : err), { kind: 'error' });
			return false;
		}
	}

	/** Dropping a file anywhere on the window imports it. */
	wireFileDrop() {
		const hasFiles = (e) => !!e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
		window.addEventListener('dragover', (e) => {
			if (hasFiles(e)) e.preventDefault();
		});
		window.addEventListener('drop', async (e) => {
			if (!hasFiles(e)) return;
			e.preventDefault();
			const file = e.dataTransfer.files[0];
			if (!file) return;
			try {
				const text = await readFileText(file, MAX_IMPORT_BYTES);
				for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
				await this.importText(text, file.name);
			} catch (err) {
				this.toast(err && err.message ? err.message : String(err), { kind: 'error' });
			}
		});
	}

	// ---- web edition: offline support --------------------------------------------------------

	registerServiceWorker() {
		if (!/^https?:$/.test(location.protocol) || !('serviceWorker' in navigator)) return;
		try {
			// The page's security policy requires script URLs to pass through a named policy.
			let url = 'sw.js';
			if (window.trustedTypes && window.trustedTypes.createPolicy) {
				const policy = window.trustedTypes.createPolicy('petal', {
					createScriptURL: (value) => {
						if (value === 'sw.js') return value;
						throw new TypeError('Blocked script URL');
					}
				});
				url = policy.createScriptURL('sw.js');
			}
			const link = h('link', { rel: 'manifest', href: 'manifest.webmanifest' });
			document.head.appendChild(link);
			navigator.serviceWorker.register(url).catch(() => {});
		} catch {
			// offline support is optional
		}
	}
}

function fatal(root, err) {
	clear(root);
	const message = err && err.message ? err.message : String(err);
	root.appendChild(
		h(
			'div',
			{ class: 'fatal', role: 'alert' },
			h('h1', { text: 'Petal could not start' }),
			h('p', { text: message }),
			h('p', { text: 'Your saved rounds have not been touched. Reloading usually fixes this; if it does not, a newer browser will.' }),
			h('button', { class: 'btn btn-primary', type: 'button', text: 'Reload', on: { click: () => location.reload() } })
		)
	);
	document.documentElement.dataset.ready = 'error';
}

export function boot() {
	const root = document.getElementById('app');
	document.documentElement.dataset.version = APP_VERSION;
	if (location.hash === '#selftest') {
		runSelfTest(root);
		return null;
	}
	const app = new App(root);
	app.start().catch((err) => {
		console.error(err);
		fatal(root, err);
	});
	return app;
}
