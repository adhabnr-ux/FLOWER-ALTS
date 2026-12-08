// Where rounds live. Everything stays on this computer: IndexedDB when the browser offers it,
// localStorage when it does not, and plain memory as the last resort (with a visible warning).
//
// The three backends share one tiny interface (get / getAll / keys / batch / transact), and all the real
// behaviour - the library index, the trash, history snapshots, backups - is written once on top.

import { clone, isObject } from './util.js';
import { sanitizeRound, summarize, exportRound, reidRound, SCHEMA } from './model.js';

const DB_VERSION = 1;
const STORES = ['rounds', 'index', 'snaps', 'snapmeta', 'trash', 'kv'];

export const MAX_SNAPSHOTS = 40;
export const TRASH_DAYS = 30;
export const DRAFT_PREFIX = 'petal-draft:';

// ---- backends ------------------------------------------------------------------------------

function prefixRange(prefix) {
	return prefix ? IDBKeyRange.bound(prefix, prefix + '￿') : undefined;
}

function request(req) {
	return new Promise((resolve, reject) => {
		req.onsuccess = () => resolve(req.result);
		req.onerror = () => reject(req.error || new Error('Storage request failed'));
	});
}

export function openIndexedDb(name, factory = globalThis.indexedDB, timeoutMs = 4000) {
	return new Promise((resolve, reject) => {
		if (!factory) {
			reject(new Error('IndexedDB is not available'));
			return;
		}
		let settled = false;
		const finish = (fn, value) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			fn(value);
		};
		// Some private-browsing modes never answer; do not hang the app on them.
		const timer = setTimeout(() => finish(reject, new Error('IndexedDB did not respond')), timeoutMs);
		let req;
		try {
			req = factory.open(name, DB_VERSION);
		} catch (err) {
			finish(reject, err);
			return;
		}
		req.onupgradeneeded = () => {
			const db = req.result;
			for (const store of STORES) {
				if (!db.objectStoreNames.contains(store)) db.createObjectStore(store);
			}
		};
		req.onblocked = () => finish(reject, new Error('Storage is busy in another window'));
		req.onerror = () => finish(reject, req.error || new Error('IndexedDB failed to open'));
		req.onsuccess = () => {
			const db = req.result;
			if (settled) {
				db.close();
				return;
			}
			db.onversionchange = () => db.close();
			finish(resolve, idbBackend(db));
		};
	});
}

function idbBackend(db) {
	const read = (store, fn) => {
		const tx = db.transaction(store, 'readonly');
		return request(fn(tx.objectStore(store)));
	};
	return {
		kind: 'indexeddb',
		get: (store, key) => read(store, (s) => s.get(key)).then((v) => (v === undefined ? null : v)),
		getAll: (store, prefix) => read(store, (s) => s.getAll(prefixRange(prefix))),
		keys: (store, prefix) => read(store, (s) => s.getAllKeys(prefixRange(prefix))),
		batch(ops) {
			return new Promise((resolve, reject) => {
				if (!ops.length) {
					resolve();
					return;
				}
				const names = [...new Set(ops.map((o) => o.store))];
				let tx;
				try {
					tx = db.transaction(names, 'readwrite');
				} catch (err) {
					reject(err);
					return;
				}
				tx.oncomplete = () => resolve();
				tx.onabort = () => reject(tx.error || new Error('Storage write was cancelled'));
				tx.onerror = () => reject(tx.error || new Error('Storage write failed'));
				try {
					for (const op of ops) {
						const store = tx.objectStore(op.store);
						if (op.del) store.delete(op.key);
						else store.put(op.value, op.key);
					}
				} catch (err) {
					try {
						tx.abort();
					} catch {
						// already finished
					}
					reject(err);
				}
			});
		},
		/**
		 * Read some values, decide, and write, as one step that no other window can interleave with
		 * (IndexedDB runs overlapping read-write transactions one after another, across windows).
		 * decide(values) must be synchronous and return { ops, result }.
		 */
		transact(reads, decide) {
			return new Promise((resolve, reject) => {
				let tx;
				try {
					tx = db.transaction(STORES, 'readwrite');
				} catch (err) {
					reject(err);
					return;
				}
				let result;
				tx.oncomplete = () => resolve(result);
				tx.onabort = () => reject(tx.error || new Error('Storage write was cancelled'));
				tx.onerror = () => reject(tx.error || new Error('Storage write failed'));
				const values = new Array(reads.length).fill(null);
				let pending = reads.length;
				const run = () => {
					try {
						const plan = decide(values);
						result = plan.result;
						for (const op of plan.ops) {
							const store = tx.objectStore(op.store);
							if (op.del) store.delete(op.key);
							else store.put(op.value, op.key);
						}
					} catch (err) {
						reject(err);
						try {
							tx.abort();
						} catch {
							// already finished
						}
					}
				};
				if (!pending) {
					run();
					return;
				}
				reads.forEach((read, i) => {
					const req = tx.objectStore(read.store).get(read.key);
					req.onsuccess = () => {
						values[i] = req.result === undefined ? null : req.result;
						if (--pending === 0) run();
					};
				});
			});
		},
		close: () => db.close()
	};
}

/** localStorage-backed fallback. `storage` is anything with the Web Storage interface. */
export function webStorageBackend(storage, prefix = 'petal:') {
	const full = (store, key) => prefix + store + ':' + key;
	const storeKeys = (store, keyPrefix = '') => {
		const want = prefix + store + ':' + keyPrefix;
		const out = [];
		for (let i = 0; i < storage.length; i++) {
			const key = storage.key(i);
			if (key && key.startsWith(want)) out.push(key.slice((prefix + store + ':').length));
		}
		return out.sort();
	};
	const getSync = (store, key) => {
		const raw = storage.getItem(full(store, key));
		if (raw === null) return null;
		try {
			return JSON.parse(raw);
		} catch {
			return null;
		}
	};
	// Not atomic, so write first and delete after: a failure part-way can leave an extra copy
	// behind but never loses the newer data.
	const write = (ops) => {
		for (const op of ops) if (!op.del) storage.setItem(full(op.store, op.key), JSON.stringify(op.value));
		for (const op of ops) if (op.del) storage.removeItem(full(op.store, op.key));
	};
	return {
		kind: 'localstorage',
		get: async (store, key) => getSync(store, key),
		getAll: async (store, keyPrefix) => storeKeys(store, keyPrefix).map((k) => getSync(store, k)).filter((v) => v !== null),
		keys: async (store, keyPrefix) => storeKeys(store, keyPrefix),
		async batch(ops) {
			write(ops);
		},
		// Synchronous from read to write, so nothing in this window can come between them.
		async transact(reads, decide) {
			const plan = decide(reads.map((r) => getSync(r.store, r.key)));
			write(plan.ops);
			return plan.result;
		},
		close() {}
	};
}

export function memoryBackend() {
	const stores = new Map(STORES.map((s) => [s, new Map()]));
	const pick = (store, prefix = '') => [...stores.get(store).keys()].filter((k) => k.startsWith(prefix)).sort();
	const write = (ops) => {
		for (const op of ops) {
			if (op.del) stores.get(op.store).delete(op.key);
			else stores.get(op.store).set(op.key, clone(op.value));
		}
	};
	return {
		kind: 'memory',
		get: async (store, key) => (stores.get(store).has(key) ? clone(stores.get(store).get(key)) : null),
		getAll: async (store, prefix) => pick(store, prefix).map((k) => clone(stores.get(store).get(k))),
		keys: async (store, prefix) => pick(store, prefix),
		async batch(ops) {
			write(ops);
		},
		async transact(reads, decide) {
			const plan = decide(reads.map((r) => (stores.get(r.store).has(r.key) ? clone(stores.get(r.store).get(r.key)) : null)));
			write(plan.ops);
			return plan.result;
		},
		close() {}
	};
}

function usableWebStorage(storage) {
	if (!storage) return false;
	try {
		const probe = 'petal:probe';
		storage.setItem(probe, '1');
		storage.removeItem(probe);
		return true;
	} catch {
		return false;
	}
}

function safeLocalStorage() {
	try {
		return globalThis.localStorage || null;
	} catch {
		return null; // access itself can throw when storage is disabled
	}
}

/**
 * Open the best storage this browser allows.
 * opts.name       database name (tests use their own)
 * opts.indexedDB  / opts.localStorage  injectable for tests; pass null to skip one
 */
export async function openStore(opts = {}) {
	const name = opts.name || 'petal';
	const idb = opts.indexedDB === undefined ? globalThis.indexedDB : opts.indexedDB;
	const ls = opts.localStorage === undefined ? safeLocalStorage() : opts.localStorage;
	let backend = null;
	let reason = '';
	if (idb) {
		try {
			backend = await openIndexedDb(name, idb, opts.timeoutMs);
			// Prove it can write before trusting it with anyone's flows.
			await backend.batch([{ store: 'kv', key: 'probe', value: 1 }]);
		} catch (err) {
			reason = err && err.message ? err.message : String(err);
			backend = null;
		}
	}
	if (!backend && usableWebStorage(ls)) backend = webStorageBackend(ls, name + ':');
	if (!backend) backend = memoryBackend();
	const store = new Store(backend);
	store.fallbackReason = backend.kind === 'indexeddb' ? '' : reason || 'IndexedDB is not available';
	return store;
}

// ---- the store -----------------------------------------------------------------------------

function snapKey(roundId, ts) {
	return roundId + ':' + String(ts).padStart(15, '0');
}

function snapMeta(round, key, ts, reason) {
	const summary = summarize(round);
	return { key, roundId: round.id, ts, reason, modified: round.modified, cells: summary.cells, flows: summary.flows.length, title: round.title };
}

function indexEntry(round) {
	return { ...summarize(round), rev: round.rev || 0 };
}

export class Store {
	constructor(backend) {
		this.b = backend;
		this.kind = backend.kind;
		this.fallbackReason = '';
	}

	/** Summaries of every round, for the library. Never loads the rounds themselves. */
	async listRounds() {
		return (await this.b.getAll('index')).filter((e) => isObject(e) && typeof e.id === 'string');
	}

	/** The revision of a round as it is stored now, or null if it is not stored. Cheap: reads the index only. */
	async roundRev(id) {
		const entry = await this.b.get('index', id);
		return isObject(entry) && Number.isInteger(entry.rev) ? entry.rev : null;
	}

	async getRound(id) {
		const raw = await this.b.get('rounds', id);
		if (!raw) return null;
		try {
			return sanitizeRound(raw);
		} catch {
			return null;
		}
	}

	/**
	 * Save a round. `round.rev` is the revision this copy was loaded at; if storage holds a
	 * different one (another window saved in between), that version is kept as a history
	 * snapshot before being replaced, so neither side's work is lost. The check, the snapshot
	 * and the write are one atomic step: two windows saving at the same instant cannot both
	 * believe they were first.
	 * Returns { rev, conflict }.
	 */
	async putRound(round, now = Date.now()) {
		const out = await this.b.transact(
			[
				{ store: 'index', key: round.id },
				{ store: 'rounds', key: round.id }
			],
			([existing, theirsRaw]) => {
				const theirRev = isObject(existing) && Number.isInteger(existing.rev) ? existing.rev : null;
				const conflict = theirRev !== null && theirRev !== (round.rev || 0);
				const ops = [];
				if (conflict && theirsRaw) {
					try {
						const theirs = sanitizeRound(theirsRaw);
						// A revision is stored once, so this key cannot collide with another snapshot.
						const key = snapKey(round.id, now) + ':r' + theirRev;
						ops.push({ store: 'snaps', key, value: theirs }, { store: 'snapmeta', key, value: snapMeta(theirs, key, now, 'Saved from another window') });
					} catch {
						// what is stored cannot be read, so there is nothing worth keeping
					}
				}
				const stored = clone(round);
				stored.rev = Math.max(round.rev || 0, theirRev || 0) + 1;
				ops.push({ store: 'rounds', key: stored.id, value: stored }, { store: 'index', key: stored.id, value: indexEntry(stored) });
				return { ops, result: { rev: stored.rev, conflict } };
			}
		);
		round.rev = out.rev;
		if (out.conflict) await this.trimSnapshots(round.id).catch(() => {});
		return out;
	}

	// ---- trash ----

	/** Move a round to the trash. Its history is kept until the trash is emptied. */
	async deleteRound(id, now = Date.now()) {
		const round = await this.getRound(id);
		const ops = [
			{ store: 'rounds', key: id, del: true },
			{ store: 'index', key: id, del: true }
		];
		if (round) ops.unshift({ store: 'trash', key: id, value: { id, deletedAt: now, summary: summarize(round), round } });
		await this.b.batch(ops);
		return !!round;
	}

	async listTrash() {
		const items = (await this.b.getAll('trash')).filter((e) => isObject(e) && isObject(e.summary));
		return items.map((e) => ({ id: e.id, deletedAt: e.deletedAt, summary: e.summary })).sort((a, b) => b.deletedAt - a.deletedAt);
	}

	async restoreRound(id) {
		const item = await this.b.get('trash', id);
		if (!item || !item.round) return null;
		let round;
		try {
			round = sanitizeRound(item.round);
		} catch {
			return null;
		}
		await this.b.batch([
			{ store: 'rounds', key: round.id, value: round },
			{ store: 'index', key: round.id, value: indexEntry(round) },
			{ store: 'trash', key: id, del: true }
		]);
		return round;
	}

	/** Delete a trashed round for good, with its history. */
	async purgeRound(id) {
		const ops = [
			{ store: 'trash', key: id, del: true },
			{ store: 'kv', key: 'ui:' + id, del: true },
			{ store: 'kv', key: 'timers:' + id, del: true }
		];
		for (const key of await this.b.keys('snapmeta', id + ':')) {
			ops.push({ store: 'snapmeta', key, del: true }, { store: 'snaps', key, del: true });
		}
		await this.b.batch(ops);
	}

	async emptyTrash() {
		const items = await this.listTrash();
		for (const item of items) await this.purgeRound(item.id);
		return items.length;
	}

	/** Remove trashed rounds older than TRASH_DAYS. Returns how many went. */
	async sweepTrash(now = Date.now()) {
		const limit = now - TRASH_DAYS * 86_400_000;
		let n = 0;
		for (const item of await this.listTrash()) {
			if (typeof item.deletedAt === 'number' && item.deletedAt < limit) {
				await this.purgeRound(item.id);
				n++;
			}
		}
		return n;
	}

	// ---- history snapshots ----

	/** Keep a copy of the round as it is now. Skipped when nothing changed since the last copy. */
	async addSnapshot(round, reason = '', now = Date.now()) {
		const metas = await this.listSnapshots(round.id);
		if (metas.length && metas[0].modified === round.modified && metas[0].reason === reason) return null;
		let ts = now;
		if (metas.length && metas[0].ts >= ts) ts = metas[0].ts + 1; // keep keys unique and ordered
		const key = snapKey(round.id, ts);
		const meta = snapMeta(round, key, ts, reason);
		const ops = [
			{ store: 'snaps', key, value: clone(round) },
			{ store: 'snapmeta', key, value: meta }
		];
		for (const old of metas.slice(MAX_SNAPSHOTS - 1)) {
			ops.push({ store: 'snaps', key: old.key, del: true }, { store: 'snapmeta', key: old.key, del: true });
		}
		await this.b.batch(ops);
		return meta;
	}

	/** Drop the oldest snapshots beyond the cap. */
	async trimSnapshots(roundId) {
		const extra = (await this.listSnapshots(roundId)).slice(MAX_SNAPSHOTS);
		if (!extra.length) return 0;
		await this.b.batch(extra.flatMap((old) => [{ store: 'snaps', key: old.key, del: true }, { store: 'snapmeta', key: old.key, del: true }]));
		return extra.length;
	}

	/** Newest first. */
	async listSnapshots(roundId) {
		const metas = (await this.b.getAll('snapmeta', roundId + ':')).filter((m) => isObject(m) && m.roundId === roundId);
		return metas.sort((a, b) => b.ts - a.ts);
	}

	async getSnapshot(key) {
		const raw = await this.b.get('snaps', key);
		if (!raw) return null;
		try {
			return sanitizeRound(raw);
		} catch {
			return null;
		}
	}

	// ---- small values (settings, timers, UI state) ----

	async getKV(key, fallback = null) {
		const value = await this.b.get('kv', key);
		return value === null || value === undefined ? fallback : value;
	}

	setKV(key, value) {
		return this.b.batch([{ store: 'kv', key, value }]);
	}

	delKV(key) {
		return this.b.batch([{ store: 'kv', key, del: true }]);
	}

	// ---- backup ----

	/** Everything in the library as one JSON-ready object. */
	async exportBackup(settings = null) {
		const rounds = [];
		for (const entry of await this.listRounds()) {
			const round = await this.getRound(entry.id);
			if (round) rounds.push(exportRound(round));
		}
		rounds.sort((a, b) => (a.created < b.created ? -1 : 1));
		return { app: 'petal', type: 'backup', schema: SCHEMA, exported: new Date().toISOString(), settings, rounds };
	}

	/**
	 * Add the rounds from a backup. Nothing already in the library is ever overwritten:
	 * an identical round is skipped, a different round with the same id comes in as a copy.
	 * Returns { added, skipped, copied, failed }.
	 */
	async importBackup(data) {
		const result = { added: 0, skipped: 0, copied: 0, failed: 0 };
		if (!isBackup(data)) throw new Error('Not a Petal backup');
		for (const raw of data.rounds) {
			let round;
			try {
				round = sanitizeRound(raw);
			} catch {
				result.failed++;
				continue;
			}
			const existing = await this.b.get('index', round.id);
			if (existing) {
				if (existing.modified === round.modified && existing.cells === summarize(round).cells) {
					result.skipped++;
					continue;
				}
				round = reidRound(round);
				round.title = (round.title || 'Untitled round') + ' (restored)';
				result.copied++;
			} else {
				result.added++;
			}
			round.rev = 0;
			await this.putRound(round);
		}
		return result;
	}

	/** { usage, quota } in bytes, or null when the browser will not say. */
	async estimate() {
		try {
			if (globalThis.navigator && navigator.storage && navigator.storage.estimate) {
				const { usage, quota } = await navigator.storage.estimate();
				return { usage: usage || 0, quota: quota || 0 };
			}
		} catch {
			// not available
		}
		return null;
	}

	/** Ask the browser not to evict this data under storage pressure. Returns true if granted. */
	async persist() {
		try {
			if (globalThis.navigator && navigator.storage && navigator.storage.persist) {
				if (await navigator.storage.persisted()) return true;
				return await navigator.storage.persist();
			}
		} catch {
			// not available
		}
		return false;
	}

	close() {
		this.b.close();
	}
}

export function isBackup(data) {
	return isObject(data) && data.app === 'petal' && data.type === 'backup' && Array.isArray(data.rounds);
}

// ---- emergency drafts ----------------------------------------------------------------------
// IndexedDB writes are asynchronous, and a closing tab does not wait for them. When the page is
// being hidden with unsaved changes the round is also written here, synchronously; the next
// start picks it up if it is newer than what made it to the database.

export function saveDraft(round, storage = safeLocalStorage()) {
	if (!storage) return false;
	try {
		storage.setItem(DRAFT_PREFIX + round.id, JSON.stringify(round));
		return true;
	} catch {
		return false; // full or disabled: the regular save is still in flight
	}
}

export function clearDraft(id, storage = safeLocalStorage()) {
	if (!storage) return;
	try {
		storage.removeItem(DRAFT_PREFIX + id);
	} catch {
		// nothing to clear
	}
}

/** All drafts that parse as rounds. Unreadable ones are removed. */
export function readDrafts(storage = safeLocalStorage()) {
	const out = [];
	if (!storage) return out;
	try {
		const keys = [];
		for (let i = 0; i < storage.length; i++) {
			const key = storage.key(i);
			if (key && key.startsWith(DRAFT_PREFIX)) keys.push(key);
		}
		for (const key of keys) {
			try {
				out.push(sanitizeRound(JSON.parse(storage.getItem(key))));
			} catch {
				storage.removeItem(key);
			}
		}
	} catch {
		// storage disabled
	}
	return out;
}

/**
 * Fold any drafts back into the store. A draft wins only when it is newer than the stored
 * round; the stored version is kept as a snapshot first. Returns the ids that were recovered.
 */
export async function recoverDrafts(store, storage = safeLocalStorage()) {
	const recovered = [];
	for (const draft of readDrafts(storage)) {
		try {
			const stored = await store.getRound(draft.id);
			if (!stored || Date.parse(draft.modified) > Date.parse(stored.modified)) {
				if (stored) {
					await store.addSnapshot(stored, 'Before recovering unsaved changes');
					draft.rev = stored.rev;
				} else {
					draft.rev = 0;
				}
				await store.putRound(draft);
				recovered.push(draft.id);
			}
			clearDraft(draft.id, storage);
		} catch {
			// leave the draft in place for the next start
		}
	}
	return recovered;
}
