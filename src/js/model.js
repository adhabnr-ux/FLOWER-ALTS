// The round document and every way it can change.
//
// A round holds flows (sheets). A flow holds a tree of cells: a cell's children are the responses
// to it, drawn one column to the right. Every change is one of five small operations, and each
// operation knows its own inverse, which is what makes undo/redo exact.
//
// This file has no DOM code; it runs unchanged in Node for the unit tests.

import { uid, clone, isObject, truncate } from './util.js';

export const SCHEMA = 1;
export const ROOT = 'root';

export const LIMITS = {
	nodes: 100_000,
	flows: 500,
	cols: 120,
	colName: 80,
	text: 20_000,
	title: 300,
	notes: 2_000_000,
	metaField: 300,
	tags: 30,
	history: 400,
	depth: 200
};

const CELL_KEYS = ['text', 'bold', 'crossed', 'empty', 'ext', 'hl', 'ph', 'fold'];
const FLOW_KEYS = ['name', 'columns', 'invert'];
const META_KEYS = ['format', 'tournament', 'round', 'opponent', 'judge', 'side', 'result', 'tags'];

export function emptyMeta(format = 'policy') {
	return { format, tournament: '', round: '', opponent: '', judge: '', side: '', result: '', tags: [] };
}

export function newRound(opts = {}) {
	const now = new Date().toISOString();
	return {
		app: 'petal',
		type: 'round',
		schema: SCHEMA,
		id: opts.id || uid(),
		title: opts.title || '',
		created: now,
		modified: now,
		rev: 0,
		meta: emptyMeta(opts.format),
		notes: '',
		flows: [],
		nodes: {}
	};
}

export function makeFlow(props = {}) {
	return {
		id: props.id || uid(),
		kind: 'flow',
		name: props.name || '',
		columns: (props.columns || ['1', '2']).slice(),
		invert: !!props.invert,
		kids: []
	};
}

export function makeCell(props = {}) {
	const cell = { id: props.id || uid(), kind: 'cell', parent: props.parent || '', text: props.text || '', kids: [] };
	if (props.bold) cell.bold = true;
	if (props.crossed) cell.crossed = true;
	if (props.empty) cell.empty = true;
	if (props.ext) cell.ext = true;
	if (props.hl) cell.hl = props.hl;
	if (props.ph) cell.ph = props.ph;
	if (props.fold) cell.fold = true;
	return cell;
}

// ---------------------------------------------------------------------------------------------
// Read-only tree helpers (work on a plain round object)

export function kidsOf(round, parentId) {
	if (parentId === ROOT) return round.flows;
	const node = round.nodes[parentId];
	return node ? node.kids : null;
}

export function parentIdOf(round, id) {
	const node = round.nodes[id];
	if (!node) return null;
	return node.kind === 'flow' ? ROOT : node.parent;
}

/** Column index of a cell: 0 for cells directly under the flow. -1 for a flow. */
export function depthOf(round, id) {
	let depth = -1;
	let node = round.nodes[id];
	let guard = 0;
	while (node && node.kind === 'cell') {
		depth++;
		node = round.nodes[node.parent];
		if (++guard > LIMITS.nodes) return -1;
	}
	return node ? depth : -1;
}

export function flowIdOf(round, id) {
	let node = round.nodes[id];
	let guard = 0;
	while (node && node.kind === 'cell') {
		node = round.nodes[node.parent];
		if (++guard > LIMITS.nodes) return null;
	}
	return node ? node.id : null;
}

/** All ids in a subtree, the root first, in display order. */
export function subtreeIds(round, id) {
	const out = [];
	const stack = [id];
	while (stack.length) {
		const cur = stack.pop();
		const node = round.nodes[cur];
		if (!node) continue;
		out.push(cur);
		for (let i = node.kids.length - 1; i >= 0; i--) stack.push(node.kids[i]);
	}
	return out;
}

export function isAncestor(round, ancestorId, id) {
	let node = round.nodes[id];
	let guard = 0;
	while (node && node.kind === 'cell') {
		if (node.parent === ancestorId) return true;
		node = round.nodes[node.parent];
		if (++guard > LIMITS.nodes) return false;
	}
	return false;
}

export function countCells(round, flowId) {
	if (flowId) return subtreeIds(round, flowId).length - 1;
	let n = 0;
	for (const key in round.nodes) if (round.nodes[key].kind === 'cell') n++;
	return n;
}

/** Is this cell something the user can put the caret in? (Spacers and extension arrows are not.) */
export function isEditable(node) {
	return !!node && node.kind === 'cell' && !node.empty && !node.ext;
}

/** Is the cell hidden because an ancestor is folded? */
export function isHidden(round, id) {
	let node = round.nodes[id];
	let guard = 0;
	while (node && node.kind === 'cell') {
		const parent = round.nodes[node.parent];
		if (parent && parent.kind === 'cell' && parent.fold) return true;
		node = parent;
		if (++guard > LIMITS.nodes) return true;
	}
	return false;
}

/**
 * The neighbouring cell in the same column, crossing over to the next parent when this one
 * runs out of children. Folded and childless parents are skipped.
 */
export function adjacentInColumn(round, id, dir) {
	const node = round.nodes[id];
	if (!node || node.kind !== 'cell') return null;
	const parent = round.nodes[node.parent];
	if (!parent) return null;
	const index = parent.kids.indexOf(id);
	const next = index + (dir === 'up' ? -1 : 1);
	if (next >= 0 && next < parent.kids.length) return parent.kids[next];
	if (parent.kind !== 'cell') return null;
	let uncle = adjacentInColumn(round, parent.id, dir);
	while (uncle) {
		const u = round.nodes[uncle];
		if (u.kids.length > 0 && !u.fold) return dir === 'up' ? u.kids[u.kids.length - 1] : u.kids[0];
		uncle = adjacentInColumn(round, uncle, dir);
	}
	return null;
}

/** Like adjacentInColumn, but only lands on cells the caret can go into. */
export function adjacentEditable(round, id, dir) {
	let cur = adjacentInColumn(round, id, dir);
	let guard = 0;
	while (cur && !isEditable(round.nodes[cur])) {
		cur = adjacentInColumn(round, cur, dir);
		if (++guard > LIMITS.nodes) return null;
	}
	return cur;
}

/** First editable cell at or below `id` going right (skips spacers and extension arrows). */
export function firstEditableDown(round, id) {
	let node = round.nodes[id];
	let guard = 0;
	while (node && !isEditable(node)) {
		if (!node.kids.length || node.fold) return null;
		node = round.nodes[node.kids[0]];
		if (++guard > LIMITS.nodes) return null;
	}
	return node ? node.id : null;
}

/** Nearest editable ancestor, or null when the next thing up is the flow itself. */
export function editableAncestor(round, id) {
	let node = round.nodes[id];
	if (!node) return null;
	node = round.nodes[node.parent];
	let guard = 0;
	while (node && node.kind === 'cell' && !isEditable(node)) {
		node = round.nodes[node.parent];
		if (++guard > LIMITS.nodes) return null;
	}
	return node && node.kind === 'cell' ? node.id : null;
}

/** First cell in a flow the caret can go into, in display order. */
export function firstEditableInFlow(round, flowId) {
	const ids = subtreeIds(round, flowId);
	for (let i = 1; i < ids.length; i++) {
		if (isEditable(round.nodes[ids[i]]) && !isHidden(round, ids[i])) return ids[i];
	}
	return null;
}

/** Throws a descriptive Error if the tree is inconsistent. Used by tests and after imports. */
export function checkIntegrity(round) {
	const seen = new Set();
	const fail = (msg) => {
		throw new Error('integrity: ' + msg);
	};
	if (!Array.isArray(round.flows) || !isObject(round.nodes)) fail('missing flows or nodes');
	const visit = (id, parentId, wantKind) => {
		const stack = [[id, parentId, wantKind]];
		while (stack.length) {
			const [cur, par, kind] = stack.pop();
			const node = round.nodes[cur];
			if (!node) fail('missing node ' + cur);
			if (node.id !== cur) fail('id mismatch on ' + cur);
			if (seen.has(cur)) fail('node reachable twice: ' + cur);
			seen.add(cur);
			if (kind === 'flow' && node.kind !== 'flow') fail('flow list holds a non-flow ' + cur);
			if (kind === 'cell') {
				if (node.kind !== 'cell') fail('child is not a cell: ' + cur);
				if (node.parent !== par) fail('wrong parent on ' + cur);
				if (typeof node.text !== 'string') fail('cell text is not a string: ' + cur);
			}
			if (!Array.isArray(node.kids)) fail('kids is not an array on ' + cur);
			for (const kid of node.kids) stack.push([kid, cur, 'cell']);
		}
	};
	for (const flowId of round.flows) visit(flowId, ROOT, 'flow');
	const total = Object.keys(round.nodes).length;
	if (seen.size !== total) fail('orphan nodes: ' + (total - seen.size));
	return true;
}

// ---------------------------------------------------------------------------------------------
// The five primitive operations. applyOp mutates the round and returns { inverse, event },
// or null when the operation does not apply (so a stale op is simply skipped).

function setProps(target, props, allowed) {
	const prev = {};
	const keys = [];
	for (const key of Object.keys(props)) {
		if (!allowed.includes(key)) continue;
		const value = props[key];
		prev[key] = key in target ? clone(target[key]) : null;
		const blank = value === null || value === undefined || value === false || value === 0;
		const emptyString = value === '' && key !== 'text' && key !== 'name';
		if (blank || emptyString) delete target[key];
		else target[key] = clone(value);
		keys.push(key);
	}
	return { prev, keys };
}

export function applyOp(round, op) {
	switch (op.op) {
		case 'ins': {
			const list = kidsOf(round, op.parent);
			if (!list || !Array.isArray(op.nodes) || !op.nodes.length) return null;
			const rootNode = op.nodes[0];
			if (round.nodes[rootNode.id]) return null;
			if ((op.parent === ROOT) !== (rootNode.kind === 'flow')) return null;
			if (Object.keys(round.nodes).length + op.nodes.length > LIMITS.nodes) return null;
			for (const node of op.nodes) {
				if (round.nodes[node.id]) return null;
			}
			for (const node of op.nodes) round.nodes[node.id] = clone(node);
			if (rootNode.kind === 'cell') round.nodes[rootNode.id].parent = op.parent;
			const index = Math.max(0, Math.min(op.index ?? list.length, list.length));
			list.splice(index, 0, rootNode.id);
			return {
				inverse: { op: 'del', id: rootNode.id },
				event: { t: 'ins', id: rootNode.id, parent: op.parent, index }
			};
		}
		case 'del': {
			const node = round.nodes[op.id];
			if (!node) return null;
			const parent = parentIdOf(round, op.id);
			const list = kidsOf(round, parent);
			const index = list ? list.indexOf(op.id) : -1;
			if (index === -1) return null;
			const ids = subtreeIds(round, op.id);
			const nodes = ids.map((id) => clone(round.nodes[id]));
			list.splice(index, 1);
			for (const id of ids) delete round.nodes[id];
			return {
				inverse: { op: 'ins', parent, index, nodes },
				event: { t: 'del', id: op.id, parent, index, ids }
			};
		}
		case 'set': {
			const node = round.nodes[op.id];
			if (!node || !isObject(op.props)) return null;
			const { prev, keys } = setProps(node, op.props, node.kind === 'flow' ? FLOW_KEYS : CELL_KEYS);
			if (!keys.length) return null;
			if (node.kind === 'cell' && typeof node.text !== 'string') node.text = '';
			if (node.kind === 'flow') {
				if (typeof node.name !== 'string') node.name = '';
				if (!Array.isArray(node.columns)) node.columns = [];
				node.invert = !!node.invert;
			}
			return {
				inverse: { op: 'set', id: op.id, props: prev },
				event: { t: 'set', id: op.id, keys }
			};
		}
		case 'move': {
			const node = round.nodes[op.id];
			if (!node) return null;
			const fromParent = parentIdOf(round, op.id);
			const fromList = kidsOf(round, fromParent);
			const toList = kidsOf(round, op.parent);
			if (!fromList || !toList) return null;
			if ((op.parent === ROOT) !== (node.kind === 'flow')) return null;
			if (op.parent === op.id || isAncestor(round, op.id, op.parent)) return null;
			const fromIndex = fromList.indexOf(op.id);
			if (fromIndex === -1) return null;
			fromList.splice(fromIndex, 1);
			const index = Math.max(0, Math.min(op.index ?? toList.length, toList.length));
			toList.splice(index, 0, op.id);
			if (node.kind === 'cell') node.parent = op.parent;
			return {
				inverse: { op: 'move', id: op.id, parent: fromParent, index: fromIndex },
				event: { t: 'move', id: op.id, parent: op.parent, index, from: fromParent, fromIndex }
			};
		}
		case 'meta': {
			if (!isObject(op.props)) return null;
			const prev = {};
			const keys = [];
			for (const key of Object.keys(op.props)) {
				if (key === 'title' || key === 'notes') {
					prev[key] = round[key];
					round[key] = String(op.props[key] ?? '');
					keys.push(key);
				} else if (key === 'meta' && isObject(op.props.meta)) {
					prev.meta = {};
					for (const mk of Object.keys(op.props.meta)) {
						if (!META_KEYS.includes(mk)) continue;
						prev.meta[mk] = clone(round.meta[mk]);
						round.meta[mk] = clone(op.props.meta[mk]);
					}
					keys.push('meta');
				}
			}
			if (!keys.length) return null;
			return { inverse: { op: 'meta', props: prev }, event: { t: 'meta', keys } };
		}
		default:
			return null;
	}
}

// ---------------------------------------------------------------------------------------------
// Doc: a round plus its undo history and change listeners.

export class Doc {
	constructor(round) {
		this.round = round;
		this.undoStack = [];
		this.redoStack = [];
		this.pending = null; // { id, before } while the user is typing in one cell
		this.listeners = new Set();
	}

	get id() {
		return this.round.id;
	}

	node(id) {
		return this.round.nodes[id];
	}

	on(listener) {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	emit(change) {
		this.round.modified = new Date().toISOString();
		for (const listener of this.listeners) listener(change);
	}

	/**
	 * Apply operations as one undo step.
	 * opts.undoable (default true), opts.before / opts.after: cell ids to focus when undoing / redoing.
	 * Returns the events for the operations that actually applied.
	 */
	apply(ops, opts = {}) {
		this.commit();
		const list = Array.isArray(ops) ? ops : [ops];
		const applied = [];
		const inverses = [];
		const events = [];
		for (const op of list) {
			const result = applyOp(this.round, op);
			if (!result) continue;
			applied.push(clone(op));
			inverses.unshift(result.inverse);
			events.push(result.event);
		}
		if (!events.length) return events;
		if (opts.undoable !== false) {
			this.undoStack.push({ fwd: applied, inv: inverses, before: opts.before ?? null, after: opts.after ?? null });
			if (this.undoStack.length > LIMITS.history) this.undoStack.shift();
			this.redoStack.length = 0;
		}
		this.emit({ source: 'apply', events, focus: opts.after ?? null });
		return events;
	}

	/** Text typed into a cell. Keystrokes in the same cell merge into one undo step. */
	editText(id, text) {
		const node = this.round.nodes[id];
		if (!node || node.kind !== 'cell') return;
		if (this.pending && this.pending.id !== id) this.commit();
		const next = truncate(String(text), LIMITS.text);
		if (node.text === next) return;
		if (!this.pending) this.pending = { id, before: node.text };
		node.text = next;
		this.emit({ source: 'edit', events: [{ t: 'set', id, keys: ['text'], live: true }], focus: null });
	}

	/** Close the current typing run and record it in the undo history. */
	commit() {
		const pending = this.pending;
		if (!pending) return;
		this.pending = null;
		const node = this.round.nodes[pending.id];
		if (!node || node.text === pending.before) return;
		this.undoStack.push({
			fwd: [{ op: 'set', id: pending.id, props: { text: node.text } }],
			inv: [{ op: 'set', id: pending.id, props: { text: pending.before } }],
			before: pending.id,
			after: pending.id
		});
		if (this.undoStack.length > LIMITS.history) this.undoStack.shift();
		this.redoStack.length = 0;
	}

	canUndo() {
		return this.undoStack.length > 0 || (!!this.pending && this.hasPendingChange());
	}

	canRedo() {
		return this.redoStack.length > 0 && !(this.pending && this.hasPendingChange());
	}

	hasPendingChange() {
		const node = this.pending && this.round.nodes[this.pending.id];
		return !!node && node.text !== this.pending.before;
	}

	undo() {
		this.commit();
		const entry = this.undoStack.pop();
		if (!entry) return null;
		const { events } = this.replay(entry.inv);
		this.redoStack.push(entry);
		this.emit({ source: 'undo', events, focus: entry.before });
		return events;
	}

	redo() {
		this.commit();
		const entry = this.redoStack.pop();
		if (!entry) return null;
		// Recompute the inverses from the state as it is now rather than trusting the old ones.
		const { events, inverses } = this.replay(entry.fwd);
		this.undoStack.push({ fwd: entry.fwd, inv: inverses, before: entry.before, after: entry.after });
		this.emit({ source: 'redo', events, focus: entry.after });
		return events;
	}

	replay(ops) {
		const events = [];
		const inverses = [];
		for (const op of ops) {
			const result = applyOp(this.round, op);
			if (!result) continue;
			inverses.unshift(result.inverse);
			events.push(result.event);
		}
		return { events, inverses };
	}

	/**
	 * Swap in a whole new round (import over the current one, restore a snapshot, catch up with
	 * another window). Clears history. opts.keepFocus: do not move the caret to the first cell.
	 */
	replace(round, opts = {}) {
		this.pending = null;
		this.round = round;
		this.undoStack.length = 0;
		this.redoStack.length = 0;
		this.emit({ source: 'replace', events: [{ t: 'replace' }], focus: null, keepFocus: !!opts.keepFocus });
	}
}

// ---------------------------------------------------------------------------------------------
// Sanitising: rebuild a round from untrusted JSON. Nothing from the input object is kept by
// reference and nothing unknown survives, so a hostile file cannot smuggle structure in.

function str(value, max) {
	return typeof value === 'string' ? truncate(value, max) : '';
}

// Ids become keys of a plain object, so anything that names a built-in object member
// ("__proto__", "constructor", "toString"...) is refused and replaced with a fresh id.
function cleanId(value) {
	if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(value)) return null;
	if (value === ROOT || value in Object.prototype) return null;
	return value;
}

function own(object, key) {
	return typeof key === 'string' && Object.prototype.hasOwnProperty.call(object, key) ? object[key] : undefined;
}

function isoDate(value, fallback) {
	const t = typeof value === 'string' ? Date.parse(value) : NaN;
	return Number.isFinite(t) ? new Date(t).toISOString() : fallback;
}

export function sanitizeMeta(raw, fallbackFormat = 'policy') {
	const meta = emptyMeta(fallbackFormat);
	if (!isObject(raw)) return meta;
	for (const key of ['format', 'tournament', 'round', 'opponent', 'judge', 'side', 'result']) {
		if (typeof raw[key] === 'string') meta[key] = truncate(raw[key], LIMITS.metaField);
	}
	if (!meta.format) meta.format = fallbackFormat;
	if (Array.isArray(raw.tags)) {
		meta.tags = [...new Set(raw.tags.filter((t) => typeof t === 'string').map((t) => truncate(t.trim(), 40)).filter(Boolean))].slice(
			0,
			LIMITS.tags
		);
	}
	return meta;
}

/**
 * @param raw     anything parsed from JSON
 * @param opts.keepIds  keep ids from the file when they are well-formed and unique (default true)
 */
export function sanitizeRound(raw, opts = {}) {
	if (!isObject(raw) || !Array.isArray(raw.flows) || !isObject(raw.nodes)) {
		throw new Error('Not a Petal round');
	}
	const keepIds = opts.keepIds !== false;
	const now = new Date().toISOString();
	const round = newRound({ id: (keepIds && cleanId(raw.id)) || undefined });
	round.title = str(raw.title, LIMITS.title);
	round.notes = str(raw.notes, LIMITS.notes);
	round.created = isoDate(raw.created, now);
	round.modified = isoDate(raw.modified, now);
	round.rev = Number.isSafeInteger(raw.rev) && raw.rev >= 0 ? raw.rev : 0;
	round.meta = sanitizeMeta(raw.meta);

	const used = new Set();
	let budget = LIMITS.nodes;
	const freshId = (wanted) => {
		const id = keepIds ? cleanId(wanted) : null;
		if (id && !used.has(id)) {
			used.add(id);
			return id;
		}
		let made = uid();
		while (used.has(made)) made = uid();
		used.add(made);
		return made;
	};
	const visited = new Set();

	for (const rawFlowId of raw.flows.slice(0, LIMITS.flows)) {
		const rawFlow = own(raw.nodes, rawFlowId);
		if (!isObject(rawFlow) || rawFlow.kind !== 'flow' || visited.has(rawFlowId)) continue;
		visited.add(rawFlowId);
		if (budget-- <= 0) break;
		const columns = Array.isArray(rawFlow.columns)
			? rawFlow.columns.slice(0, LIMITS.cols).map((c) => str(c, LIMITS.colName))
			: [];
		if (columns.length === 0) columns.push('1');
		const flow = makeFlow({ id: freshId(rawFlowId), name: str(rawFlow.name, LIMITS.title), columns, invert: !!rawFlow.invert });
		round.nodes[flow.id] = flow;
		round.flows.push(flow.id);

		// Iterative walk: [raw child id, new parent id, depth]
		const stack = [];
		const pushKids = (rawNode, newParentId, depth) => {
			if (!Array.isArray(rawNode.kids) || depth >= LIMITS.depth) return;
			for (let i = rawNode.kids.length - 1; i >= 0; i--) stack.push([rawNode.kids[i], newParentId, depth]);
		};
		pushKids(rawFlow, flow.id, 0);
		while (stack.length) {
			const [rawId, newParentId, depth] = stack.pop();
			if (typeof rawId !== 'string' || visited.has(rawId)) continue;
			const rawNode = own(raw.nodes, rawId);
			if (!isObject(rawNode) || rawNode.kind !== 'cell') continue;
			visited.add(rawId);
			if (budget-- <= 0) break;
			const hl = Number.isInteger(rawNode.hl) && rawNode.hl >= 1 && rawNode.hl <= 3 ? rawNode.hl : 0;
			const cell = makeCell({
				id: freshId(rawId),
				parent: newParentId,
				text: str(rawNode.text, LIMITS.text),
				bold: rawNode.bold === true,
				crossed: rawNode.crossed === true,
				empty: rawNode.empty === true,
				ext: rawNode.ext === true,
				hl,
				ph: str(rawNode.ph, 120),
				fold: rawNode.fold === true
			});
			if (cell.empty || cell.ext) cell.text = '';
			if (cell.empty && cell.ext) delete cell.ext;
			round.nodes[cell.id] = cell;
			round.nodes[newParentId].kids.push(cell.id);
			pushKids(rawNode, cell.id, depth + 1);
		}
	}
	checkIntegrity(round);
	return round;
}

/** A round as it is written to a file: no revision counter, stable key order. */
export function exportRound(round) {
	const out = clone(round);
	delete out.rev;
	out.app = 'petal';
	out.type = 'round';
	out.schema = SCHEMA;
	return out;
}

/** Copy of a round with every id replaced, for "duplicate" and "import as copy". */
export function reidRound(round) {
	const map = new Map();
	const idFor = (old) => {
		if (!map.has(old)) map.set(old, uid());
		return map.get(old);
	};
	const out = clone(round);
	out.id = uid();
	out.rev = 0;
	out.flows = round.flows.map(idFor);
	out.nodes = {};
	for (const key of Object.keys(round.nodes)) {
		const node = clone(round.nodes[key]);
		node.id = idFor(key);
		if (node.kind === 'cell') node.parent = idFor(node.parent);
		node.kids = node.kids.map(idFor);
		out.nodes[node.id] = node;
	}
	return out;
}

/** Short description used by the library list, so listing rounds never has to load them all. */
export function summarize(round) {
	return {
		id: round.id,
		title: round.title,
		created: round.created,
		modified: round.modified,
		meta: clone(round.meta),
		flows: round.flows.map((id) => ({ name: round.nodes[id].name, invert: round.nodes[id].invert })),
		cells: countCells(round)
	};
}
