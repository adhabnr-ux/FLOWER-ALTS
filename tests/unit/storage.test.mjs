import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	openStore, Store, memoryBackend, webStorageBackend, isBackup, saveDraft, readDrafts, clearDraft, recoverDrafts,
	MAX_SNAPSHOTS, TRASH_DAYS, DRAFT_PREFIX
} from '../../src/js/storage.js';
import { sanitizeSettings, defaultSettings, updateSettings, settingsFile, isSettingsFile, resolveTheme, settingRange } from '../../src/js/settings.js';
import { Countdown, RoundTimers } from '../../src/js/timers.js';
import { build, picture } from './helpers.mjs';

/** A stand-in for window.localStorage, with an optional size limit to test "storage full". */
function fakeStorage(limit = Infinity) {
	const map = new Map();
	return {
		get length() {
			return map.size;
		},
		key: (i) => [...map.keys()][i] ?? null,
		getItem: (k) => (map.has(k) ? map.get(k) : null),
		setItem(k, v) {
			let size = String(v).length;
			for (const [key, value] of map) if (key !== k) size += value.length;
			if (size > limit) throw new DOMException('full', 'QuotaExceededError');
			map.set(k, String(v));
		},
		removeItem: (k) => void map.delete(k),
		map
	};
}

const sample = (title = 'R1') => build({ title, flows: [{ name: 'aff', cells: [['one', ['two']], 'three'] }] }).round;

for (const [label, make] of [
	['memory', () => new Store(memoryBackend())],
	['localStorage', () => new Store(webStorageBackend(fakeStorage()))]
]) {
	test(`${label}: save, list, load`, async () => {
		const store = make();
		const round = sample();
		assert.deepEqual(await store.putRound(round), { rev: 1, conflict: false });
		assert.equal(round.rev, 1);
		const list = await store.listRounds();
		assert.equal(list.length, 1);
		assert.equal(list[0].title, 'R1');
		assert.equal(list[0].cells, 3);
		assert.equal(list[0].rev, 1);
		const back = await store.getRound(round.id);
		assert.equal(picture(back, back.flows[0]), picture(round, round.flows[0]));
		assert.equal(back.rev, 1);
		assert.equal(await store.getRound('missing'), null);
		// the stored revision can be asked for without loading the round (how a window notices
		// that another one has saved)
		assert.equal(await store.roundRev(round.id), 1);
		await store.putRound(round);
		assert.equal(await store.roundRev(round.id), 2);
		assert.equal(await store.roundRev('missing'), null);
		await store.deleteRound(round.id);
		assert.equal(await store.roundRev(round.id), null, 'a round in the trash is not a stored round');
	});

	test(`${label}: a save from another window is kept in history, not lost`, async () => {
		const store = make();
		const mine = sample();
		await store.putRound(mine);
		const theirs = await store.getRound(mine.id);
		theirs.title = 'their edit';
		theirs.modified = new Date(Date.now() + 1000).toISOString();
		await store.putRound(theirs); // rev 2
		mine.title = 'my edit';
		const result = await store.putRound(mine); // still thinks rev 1
		assert.equal(result.conflict, true);
		assert.equal(result.rev, 3);
		assert.equal((await store.getRound(mine.id)).title, 'my edit');
		const snaps = await store.listSnapshots(mine.id);
		assert.equal(snaps.length, 1);
		assert.equal(snaps[0].reason, 'Saved from another window');
		assert.equal((await store.getSnapshot(snaps[0].key)).title, 'their edit');
	});

	test(`${label}: two saves started at the same moment cannot both think they were first`, async () => {
		const store = make();
		const base = sample();
		await store.putRound(base);
		const a = await store.getRound(base.id);
		const b = await store.getRound(base.id);
		a.title = 'from A';
		b.title = 'from B';
		const [ra, rb] = await Promise.all([store.putRound(a), store.putRound(b)]);
		assert.deepEqual([ra.conflict, rb.conflict].sort(), [false, true]);
		assert.deepEqual([ra.rev, rb.rev].sort(), [2, 3]);
		const kept = (await store.getRound(base.id)).title;
		const snaps = await store.listSnapshots(base.id);
		assert.equal(snaps.length, 1);
		const filed = (await store.getSnapshot(snaps[0].key)).title;
		assert.deepEqual([kept, filed].sort(), ['from A', 'from B'], 'one version is current, the other is in history');
	});

	test(`${label}: conflict snapshots respect the history cap`, async () => {
		const store = make();
		const mine = sample();
		await store.putRound(mine);
		for (let i = 0; i < MAX_SNAPSHOTS + 5; i++) {
			const stale = await store.getRound(mine.id);
			stale.rev -= 1; // pretend this copy was loaded before the last save
			stale.title = 'edit ' + i;
			stale.modified = new Date(Date.now() + i * 1000).toISOString();
			const r = await store.putRound(stale, Date.now() + i);
			assert.equal(r.conflict, true);
		}
		assert.equal((await store.listSnapshots(mine.id)).length, MAX_SNAPSHOTS);
	});

	test(`${label}: trash, restore, purge, sweep`, async () => {
		const store = make();
		const a = sample('A');
		const b = sample('B');
		await store.putRound(a);
		await store.putRound(b);
		await store.addSnapshot(a, 'manual');
		const now = Date.now();
		assert.equal(await store.deleteRound(a.id, now), true);
		assert.equal(await store.deleteRound('nope'), false);
		assert.deepEqual((await store.listRounds()).map((r) => r.title), ['B']);
		assert.deepEqual((await store.listTrash()).map((t) => t.summary.title), ['A']);
		const restored = await store.restoreRound(a.id);
		assert.equal(restored.title, 'A');
		assert.equal((await store.listRounds()).length, 2);
		assert.equal((await store.listTrash()).length, 0);
		assert.equal((await store.listSnapshots(a.id)).length, 1, 'history survives a trip through the trash');
		await store.deleteRound(a.id, now - (TRASH_DAYS + 1) * 86_400_000);
		await store.deleteRound(b.id, now);
		assert.equal(await store.sweepTrash(now), 1);
		assert.deepEqual((await store.listTrash()).map((t) => t.summary.title), ['B']);
		assert.equal((await store.listSnapshots(a.id)).length, 0, 'purging removes history too');
		assert.equal(await store.emptyTrash(), 1);
		assert.equal(await store.restoreRound(b.id), null);
	});

	test(`${label}: snapshots are deduplicated, ordered and capped`, async () => {
		const store = make();
		const round = sample();
		assert.ok(await store.addSnapshot(round, 'auto', 1000));
		assert.equal(await store.addSnapshot(round, 'auto', 2000), null, 'nothing changed');
		for (let i = 0; i < MAX_SNAPSHOTS + 5; i++) {
			round.modified = new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString();
			round.title = 'v' + i;
			await store.addSnapshot(round, 'auto', 1000); // same clock value on purpose
		}
		const list = await store.listSnapshots(round.id);
		assert.equal(list.length, MAX_SNAPSHOTS);
		assert.equal(list[0].title, 'v' + (MAX_SNAPSHOTS + 4));
		assert.ok(list.every((m, i) => i === 0 || list[i - 1].ts > m.ts));
		assert.equal((await store.getSnapshot(list[0].key)).title, list[0].title);
		assert.equal(await store.getSnapshot('nope'), null);
	});

	test(`${label}: key/value`, async () => {
		const store = make();
		assert.equal(await store.getKV('x', 'fallback'), 'fallback');
		await store.setKV('x', { a: [1, 2] });
		assert.deepEqual(await store.getKV('x'), { a: [1, 2] });
		await store.delKV('x');
		assert.equal(await store.getKV('x'), null);
	});

	test(`${label}: backup and restore never overwrite`, async () => {
		const store = make();
		const a = sample('A');
		const b = sample('B');
		await store.putRound(a);
		await store.putRound(b);
		const backup = JSON.parse(JSON.stringify(await store.exportBackup({ theme: 'dark' })));
		assert.equal(isBackup(backup), true);
		assert.equal(backup.rounds.length, 2);
		assert.equal(backup.rounds[0].rev, undefined);
		// same library: everything is already there
		assert.deepEqual(await store.importBackup(backup), { added: 0, skipped: 2, copied: 0, failed: 0 });
		// a fresh library gets both
		const fresh = make();
		assert.deepEqual(await fresh.importBackup(backup), { added: 2, skipped: 0, copied: 0, failed: 0 });
		// a round edited since the backup is kept, and the backup's version arrives as a copy
		const edited = await store.getRound(a.id);
		edited.title = 'A edited';
		edited.modified = new Date(Date.now() + 5000).toISOString();
		await store.putRound(edited);
		backup.rounds.push({ nonsense: true });
		assert.deepEqual(await store.importBackup(backup), { added: 0, skipped: 1, copied: 1, failed: 1 });
		assert.deepEqual((await store.listRounds()).map((r) => r.title).sort(), ['A (restored)', 'A edited', 'B']);
		await assert.rejects(store.importBackup({ rounds: [] }), /Not a Petal backup/);
	});
}

test('a corrupted stored round does not break loading', async () => {
	const backend = memoryBackend();
	const store = new Store(backend);
	await backend.batch([{ store: 'rounds', key: 'bad', value: { flows: 'nope' } }, { store: 'index', key: 'bad', value: { id: 'bad', title: 'x' } }]);
	assert.equal(await store.getRound('bad'), null);
	assert.equal((await store.listRounds()).length, 1);
});

test('openStore falls back: IndexedDB -> localStorage -> memory', async () => {
	const brokenIdb = { open: () => { throw new Error('denied'); } };
	const ls = fakeStorage();
	const a = await openStore({ indexedDB: brokenIdb, localStorage: ls });
	assert.equal(a.kind, 'localstorage');
	assert.match(a.fallbackReason, /denied/);
	await a.putRound(sample());
	assert.ok([...ls.map.keys()].some((k) => k.startsWith('petal:rounds:')));

	const silentIdb = { open: () => ({}) }; // never calls back
	const b = await openStore({ indexedDB: silentIdb, localStorage: ls, timeoutMs: 20 });
	assert.equal(b.kind, 'localstorage');
	assert.match(b.fallbackReason, /did not respond/);

	const c = await openStore({ indexedDB: null, localStorage: fakeStorage(0) });
	assert.equal(c.kind, 'memory');
	const d = await openStore({ indexedDB: null, localStorage: null });
	assert.equal(d.kind, 'memory');
	await d.putRound(sample());
	assert.equal((await d.listRounds()).length, 1);
});

test('localStorage backend reports a full disk instead of pretending to save', async () => {
	const store = new Store(webStorageBackend(fakeStorage(600)));
	await assert.rejects(store.putRound(sample()), /full|Quota/i);
});

test('emergency drafts: written synchronously, recovered when newer', async () => {
	const ls = fakeStorage();
	const store = new Store(memoryBackend());
	const round = sample('saved');
	await store.putRound(round);

	const newer = await store.getRound(round.id);
	newer.title = 'typed just before closing';
	newer.modified = new Date(Date.now() + 60_000).toISOString();
	assert.equal(saveDraft(newer, ls), true);
	assert.ok(ls.getItem(DRAFT_PREFIX + round.id));
	assert.deepEqual(await recoverDrafts(store, ls), [round.id]);
	assert.equal((await store.getRound(round.id)).title, 'typed just before closing');
	assert.equal((await store.listSnapshots(round.id))[0].reason, 'Before recovering unsaved changes');
	assert.equal(ls.length, 0);

	// an older draft is dropped
	const older = await store.getRound(round.id);
	older.title = 'stale';
	older.modified = new Date(Date.now() - 60_000).toISOString();
	saveDraft(older, ls);
	assert.deepEqual(await recoverDrafts(store, ls), []);
	assert.equal((await store.getRound(round.id)).title, 'typed just before closing');
	assert.equal(ls.length, 0);

	// a draft for a round that never reached the database is recovered whole
	const orphan = sample('never saved');
	saveDraft(orphan, ls);
	assert.deepEqual(await recoverDrafts(store, ls), [orphan.id]);
	assert.equal((await store.getRound(orphan.id)).title, 'never saved');

	// garbage is removed, a full or missing storage is survived
	ls.setItem(DRAFT_PREFIX + 'x', '{broken');
	assert.deepEqual(readDrafts(ls), []);
	assert.equal(ls.length, 0);
	assert.equal(saveDraft(round, fakeStorage(10)), false);
	assert.equal(saveDraft(round, null), false);
	assert.deepEqual(readDrafts(null), []);
	clearDraft('x', null);
});

test('settings: defaults, validation, files', () => {
	const d = defaultSettings();
	assert.equal(d.format, 'policy');
	assert.equal(d.theme, 'system');
	assert.deepEqual(sanitizeSettings(null), d);
	assert.deepEqual(sanitizeSettings('junk'), d);
	const s = sanitizeSettings({
		format: 'publicForum', theme: 'neon', fontSize: 99, columnWidth: 'wide', hueA: -5, fitColumns: 'yes', arrowMode: 'caret',
		unknown: 1, __proto__: { polluted: true }, shorthandRules: [{ from: ';t', to: 'turn' }, { from: 'x', to: 'y' }]
	});
	assert.equal(s.format, 'publicForum');
	assert.equal(s.theme, 'system');
	assert.equal(s.fontSize, 24);
	assert.equal(s.columnWidth, d.columnWidth);
	assert.equal(s.hueA, 0);
	assert.equal(s.fitColumns, false);
	assert.equal(s.arrowMode, 'caret');
	assert.equal('unknown' in s, false);
	assert.equal(s.polluted, undefined);
	assert.deepEqual(s.shorthandRules, [{ from: ';t', to: 'turn' }]);
	assert.equal(updateSettings(s, { theme: 'dark' }).theme, 'dark');
	assert.equal(updateSettings(s, { theme: 'dark' }).format, 'publicForum');
	const file = JSON.parse(JSON.stringify(settingsFile(s)));
	assert.equal(isSettingsFile(file), true);
	assert.deepEqual(sanitizeSettings(file.settings), s);
	assert.equal(isSettingsFile({ isSettings: true }), false);
	assert.equal(resolveTheme('system', true), 'dark');
	assert.equal(resolveTheme('system', false), 'light');
	assert.equal(resolveTheme('light', true), 'light');
	assert.deepEqual(settingRange('fontSize'), { min: 11, max: 24, def: 14 });
	assert.equal(settingRange('theme'), null);
});

test('countdown: start, pause, expire, edit, restore', () => {
	const c = new Countdown(60_000);
	assert.equal(c.running, false);
	assert.equal(c.remaining(0), 60_000);
	assert.equal(c.start(1000), true);
	assert.equal(c.start(1500), false, 'already running');
	assert.equal(c.remaining(11_000), 50_000);
	assert.equal(c.pause(11_000), true);
	assert.equal(c.remaining(99_000), 50_000, 'time does not pass while paused');
	c.start(100_000);
	const saved = JSON.parse(JSON.stringify(c));
	const restored = Countdown.from(saved, 1);
	assert.equal(restored.running, true);
	assert.equal(restored.remaining(120_000), 30_000, 'keeps counting across a reload');
	assert.equal(restored.settle(149_999), false);
	assert.equal(restored.settle(150_000), true);
	assert.equal(restored.settle(150_001), false, 'only reported once');
	assert.equal(restored.remaining(999_999), 0);
	assert.equal(restored.start(999_999), false, 'cannot start at zero');
	restored.reset();
	assert.equal(restored.remaining(0), 60_000);
	restored.start(0);
	restored.setRemaining(90_000, 10_000);
	assert.equal(restored.remaining(20_000), 80_000);
	assert.equal(restored.total, 90_000);
	restored.reset(5000);
	assert.equal(restored.total, 5000);
	assert.equal(Countdown.from('junk', 7000).remaining(0), 7000);
	assert.equal(Countdown.from({ total: -1, left: 'x', endsAt: 'soon' }, 7000).running, false);
});

test('round timers: one clock at a time, speech list follows the format', () => {
	const t = new RoundTimers('policy');
	assert.equal(t.currentSpeech.name, '1AC');
	assert.equal(t.speech.total, 8 * 60_000);
	assert.equal(t.prepA.total, 8 * 60_000);
	t.toggle('speech', 0);
	t.toggle('prepA', 60_000);
	assert.equal(t.speech.running, false, 'starting prep pauses the speech');
	assert.equal(t.speech.remaining(0), 7 * 60_000);
	assert.equal(t.prepA.running, true);
	assert.equal(t.anyRunning(), true);
	assert.deepEqual(t.settle(60_000 + 8 * 60_000), ['prepA']);
	t.selectSpeech(2);
	assert.equal(t.currentSpeech.name, '1NC');
	t.selectSpeech(-1);
	assert.equal(t.currentSpeech.name, '2AR');
	t.nextSpeech();
	assert.equal(t.currentSpeech.name, '2AR', 'stays on the last speech');
	t.selectSpeech(1);
	assert.equal(t.speech.total, 3 * 60_000);
	t.toggle('speech', 1000);
	const back = RoundTimers.from(JSON.parse(JSON.stringify(t)), 'policy');
	assert.equal(back.speechIndex, 1);
	assert.equal(back.speech.running, true);
	assert.equal(back.prepA.remaining(0), 0);
	assert.equal(RoundTimers.from(JSON.parse(JSON.stringify(t)), 'publicForum').speech.total, 4 * 60_000, 'a different format starts fresh');
	assert.equal(RoundTimers.from(null, 'ippf').prepA.total, 0);
	assert.equal(t.toggle('nope', 0), false);
});
