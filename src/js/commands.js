// Editing commands. Each one turns a user intention ("add a response", "delete this argument")
// into primitive operations on the Doc, and returns the id of the cell that should get the caret.
// No DOM here, so every command is unit tested in Node.

import { uid, clone } from './util.js';
import { templateColumns } from './formats.js';
import {
	ROOT,
	LIMITS,
	makeCell,
	makeFlow,
	depthOf,
	flowIdOf,
	subtreeIds,
	isEditable,
	adjacentInColumn,
	adjacentEditable,
	firstEditableDown,
	firstEditableInFlow,
	editableAncestor,
	isAncestor
} from './model.js';

function cellOp(parent, index, props) {
	const cell = makeCell({ ...props, parent });
	return { op: { op: 'ins', parent, index, nodes: [cell] }, id: cell.id };
}

function columnCount(doc, id) {
	const flow = doc.node(flowIdOf(doc.round, id));
	return flow ? flow.columns.length : 0;
}

/** New empty cell next to `id` in the same column. where: 'below' | 'above'. */
export function addSibling(doc, id, where = 'below') {
	const node = doc.node(id);
	if (!node || node.kind !== 'cell') return null;
	const parent = doc.node(node.parent);
	const index = parent.kids.indexOf(id) + (where === 'below' ? 1 : 0);
	// An extension arrow always stays first among its siblings.
	const first = doc.node(parent.kids[0]);
	const safeIndex = first && first.ext ? Math.max(1, index) : index;
	const { op, id: newId } = cellOp(node.parent, safeIndex, {});
	doc.apply(op, { before: id, after: newId });
	return newId;
}

/** New response to `id`, in the next column. Returns null when `id` is in the last column. */
export function addChild(doc, id) {
	const node = doc.node(id);
	if (!node) return null;
	const depth = depthOf(doc.round, id);
	if (depth + 1 >= columnCount(doc, id)) return null;
	const first = doc.node(node.kids[0]);
	const index = first && first.ext ? 1 : 0;
	const ops = [];
	if (node.fold) ops.push({ op: 'set', id, props: { fold: null } });
	const { op, id: newId } = cellOp(id, index, {});
	ops.push(op);
	doc.apply(ops, { before: id, after: newId });
	return newId;
}

/**
 * New cell in the same column, answering the next argument of the previous column
 * (Flower's alt+shift+enter). Null when there is no next argument to answer.
 */
export function addUnderNextParent(doc, id) {
	const node = doc.node(id);
	if (!node || node.kind !== 'cell') return null;
	const parent = doc.node(node.parent);
	if (!parent || parent.kind !== 'cell') return null;
	const nextParent = adjacentInColumn(doc.round, parent.id, 'down');
	if (!nextParent) return null;
	const target = doc.node(nextParent);
	const first = doc.node(target.kids[0]);
	const ops = [];
	if (target.fold) ops.push({ op: 'set', id: nextParent, props: { fold: null } });
	const { op, id: newId } = cellOp(nextParent, first && first.ext ? 1 : 0, {});
	ops.push(op);
	doc.apply(ops, { before: id, after: newId });
	return newId;
}

/**
 * Start a new argument directly in column `col` of a flow (for arguments that first appear in a
 * later speech). Earlier columns get invisible spacer cells so the tree stays a tree.
 */
export function addInColumn(doc, flowId, col) {
	const flow = doc.node(flowId);
	if (!flow || flow.kind !== 'flow') return null;
	const target = Math.max(0, Math.min(col, flow.columns.length - 1));
	const ops = [];
	let parent = flowId;
	for (let i = 0; i < target; i++) {
		const spacer = makeCell({ parent, empty: true });
		ops.push({ op: 'ins', parent, index: i === 0 ? flow.kids.length : 0, nodes: [spacer] });
		parent = spacer.id;
	}
	const cell = makeCell({ parent });
	ops.push({ op: 'ins', parent, index: target === 0 ? flow.kids.length : 0, nodes: [cell] });
	doc.apply(ops, { after: cell.id });
	return cell.id;
}

/**
 * Delete a cell and everything answering it. Spacer/extension ancestors that are left with
 * nothing under them go too. A flow never ends up with zero cells.
 * Returns the id to focus afterwards.
 */
export function deleteCell(doc, id) {
	const round = doc.round;
	const node = doc.node(id);
	if (!node || node.kind !== 'cell') return null;
	const flowId = flowIdOf(round, id);

	// Climb while the parent is a spacer or extension arrow that only exists to hold this branch.
	let top = id;
	for (;;) {
		const parent = doc.node(doc.node(top).parent);
		if (!parent || parent.kind !== 'cell') break;
		if (!(parent.empty || parent.ext) || parent.kids.length !== 1) break;
		top = parent.id;
	}

	// Work out where the caret goes before the tree changes.
	const topNode = doc.node(top);
	const parent = doc.node(topNode.parent);
	const index = parent.kids.indexOf(top);
	let focus = null;
	// Same order as Flower: the sibling above, else the sibling below, else the parent.
	for (let i = index - 1; i >= 0 && !focus; i--) focus = editableAt(round, parent.kids[i]);
	for (let i = index + 1; i < parent.kids.length && !focus; i++) focus = editableAt(round, parent.kids[i]);
	if (!focus && parent.kind === 'cell') focus = isEditable(parent) ? parent.id : editableAncestor(round, parent.id);
	if (!focus) {
		const up = adjacentEditable(round, top, 'up');
		const down = adjacentEditable(round, top, 'down');
		focus = [up, down].find((c) => c && c !== top && !isAncestor(round, top, c)) || null;
	}

	const ops = [{ op: 'del', id: top }];
	const flow = doc.node(flowId);
	if (flow.kids.length === 1 && flow.kids[0] === top) {
		const fresh = makeCell({ parent: flowId });
		ops.push({ op: 'ins', parent: flowId, index: 0, nodes: [fresh] });
		focus = fresh.id;
	}
	doc.apply(ops, { before: id, after: focus });
	return focus;
}

function editableAt(round, id) {
	// The cell itself if the caret can go in it, otherwise its first editable descendant.
	return isEditable(round.nodes[id]) ? id : firstEditableDown(round, id);
}

export function toggleFlag(doc, id, flag) {
	const node = doc.node(id);
	if (!isEditable(node) || !['bold', 'crossed'].includes(flag)) return false;
	doc.apply({ op: 'set', id, props: { [flag]: node[flag] ? null : true } }, { before: id, after: id });
	return true;
}

/** Highlight colour 1..3, or 0 to clear. Choosing the colour a cell already has clears it. */
export function setHighlight(doc, id, colour) {
	const node = doc.node(id);
	if (!isEditable(node)) return false;
	const next = node.hl === colour ? 0 : colour;
	doc.apply({ op: 'set', id, props: { hl: next || null } }, { before: id, after: id });
	return true;
}

export function toggleFold(doc, id) {
	const node = doc.node(id);
	if (!node || node.kind !== 'cell') return false;
	if (!node.fold && node.kids.length === 0) return false;
	doc.apply({ op: 'set', id, props: { fold: node.fold ? null : true } }, { undoable: false });
	return true;
}

/**
 * "Extend": carry an argument through the next speech without an answer. Adds an arrow in the
 * next column and a new cell in the column after it. Returns the new cell id, or null if the
 * argument is already extended or there is no room.
 */
export function extend(doc, id) {
	const node = doc.node(id);
	if (!isEditable(node)) return null;
	const first = doc.node(node.kids[0]);
	if (first && first.ext) return null;
	if (depthOf(doc.round, id) + 2 >= columnCount(doc, id)) return null;
	const arrow = makeCell({ parent: id, ext: true });
	const cell = makeCell({ parent: arrow.id });
	arrow.kids = [cell.id];
	const ops = [];
	if (node.fold) ops.push({ op: 'set', id, props: { fold: null } });
	ops.push({ op: 'ins', parent: id, index: 0, nodes: [arrow, cell] });
	doc.apply(ops, { before: id, after: cell.id });
	return cell.id;
}

/** Move a cell (with its responses) up or down among its siblings. */
export function moveSibling(doc, id, dir) {
	const node = doc.node(id);
	if (!node || node.kind !== 'cell') return false;
	const parent = doc.node(node.parent);
	const index = parent.kids.indexOf(id);
	const target = index + (dir === 'up' ? -1 : 1);
	if (target < 0 || target >= parent.kids.length) return false;
	const neighbour = doc.node(parent.kids[target]);
	if (neighbour.ext || node.ext) return false;
	doc.apply({ op: 'move', id, parent: node.parent, index: target }, { before: id, after: id });
	return true;
}

// ---- copy / paste of whole arguments -------------------------------------------------------

/** A detached copy of a cell and its responses, safe to keep on a clipboard. */
export function copySubtree(doc, id) {
	const node = doc.node(id);
	if (!node || node.kind !== 'cell') return null;
	return { app: 'petal', type: 'cells', depth: depthOf(doc.round, id), nodes: subtreeIds(doc.round, id).map((i) => clone(doc.node(i))) };
}

/** Subtree with fresh ids, trimmed so nothing lands past the last column. */
function instantiate(clip, parentId, startDepth, columns) {
	const byId = new Map(clip.nodes.map((n) => [n.id, n]));
	const out = [];
	const build = (oldId, newParent, depth) => {
		const src = byId.get(oldId);
		if (!src || depth >= columns || out.length >= LIMITS.nodes) return null;
		const cell = makeCell({ ...src, id: uid(), parent: newParent });
		out.push(cell);
		for (const kid of src.kids || []) {
			const made = build(kid, cell.id, depth + 1);
			if (made) cell.kids.push(made);
		}
		return cell.id;
	};
	const rootId = build(clip.nodes[0].id, parentId, startDepth);
	return rootId ? out : null;
}

/** Paste a copied argument below `id` (same column). Returns the pasted root id. */
export function pasteBelow(doc, id, clip) {
	const node = doc.node(id);
	if (!node || node.kind !== 'cell' || !clip || clip.type !== 'cells' || !clip.nodes.length) return null;
	const parent = doc.node(node.parent);
	const nodes = instantiate(clip, node.parent, depthOf(doc.round, id), columnCount(doc, id));
	if (!nodes) return null;
	const index = parent.kids.indexOf(id) + 1;
	doc.apply({ op: 'ins', parent: node.parent, index, nodes }, { before: id, after: firstFocusable(nodes) });
	return nodes[0].id;
}

function firstFocusable(nodes) {
	const hit = nodes.find((n) => !n.empty && !n.ext);
	return hit ? hit.id : null;
}

export function duplicateCell(doc, id) {
	return pasteBelow(doc, id, copySubtree(doc, id));
}

// ---- flows ---------------------------------------------------------------------------------

/** Add a flow from a format template. Returns { flowId, focus }. */
export function addFlow(doc, template, opts = {}) {
	const flow = makeFlow({
		name: opts.name || '',
		columns: templateColumns(template, !!opts.switched),
		invert: template.invert
	});
	const nodes = [flow];
	const starters = template.starters && template.starters.length ? template.starters : [''];
	for (const ph of starters) {
		const cell = makeCell({ parent: flow.id, ph });
		flow.kids.push(cell.id);
		nodes.push(cell);
	}
	const index = opts.index ?? doc.round.flows.length;
	doc.apply({ op: 'ins', parent: ROOT, index, nodes }, { after: nodes[1].id });
	return { flowId: flow.id, focus: nodes[1].id };
}

export function deleteFlow(doc, flowId) {
	if (!doc.node(flowId)) return false;
	doc.apply({ op: 'del', id: flowId });
	return true;
}

export function moveFlow(doc, flowId, index) {
	if (!doc.node(flowId)) return false;
	return doc.apply({ op: 'move', id: flowId, parent: ROOT, index }).length > 0;
}

export function renameFlow(doc, flowId, name) {
	const flow = doc.node(flowId);
	if (!flow || flow.name === name) return false;
	doc.apply({ op: 'set', id: flowId, props: { name: String(name).slice(0, LIMITS.title) } });
	return true;
}

export function duplicateFlow(doc, flowId) {
	const flow = doc.node(flowId);
	if (!flow) return null;
	const ids = subtreeIds(doc.round, flowId);
	const map = new Map(ids.map((i) => [i, uid()]));
	const nodes = ids.map((i) => {
		const copy = clone(doc.node(i));
		copy.id = map.get(i);
		copy.kids = copy.kids.map((k) => map.get(k));
		if (copy.kind === 'cell') copy.parent = map.get(copy.parent);
		return copy;
	});
	nodes[0].name = flow.name ? flow.name + ' copy' : '';
	doc.apply({ op: 'ins', parent: ROOT, index: doc.round.flows.indexOf(flowId) + 1, nodes });
	return nodes[0].id;
}

/**
 * Change a flow's speeches. Cells deeper than the new last column are removed (the caller
 * warns first); returns how many cells that was.
 */
export function setColumns(doc, flowId, columns, invert) {
	const flow = doc.node(flowId);
	if (!flow) return -1;
	const cols = columns.map((c) => String(c).slice(0, LIMITS.colName)).slice(0, LIMITS.cols);
	if (!cols.length) return -1;
	const ops = [];
	let removed = 0;
	const walk = (id, depth) => {
		const node = doc.node(id);
		for (const kid of node.kids) {
			if (depth + 1 >= cols.length) {
				removed += subtreeIds(doc.round, kid).length;
				ops.push({ op: 'del', id: kid });
			} else walk(kid, depth + 1);
		}
	};
	walk(flowId, -1);
	const props = { columns: cols };
	if (invert !== undefined) props.invert = !!invert;
	ops.push({ op: 'set', id: flowId, props });
	doc.apply(ops);
	return removed;
}

/** How many cells sit beyond column `count` (used to warn before removing speeches). */
export function cellsBeyond(doc, flowId, count) {
	let n = 0;
	const walk = (id, depth) => {
		for (const kid of doc.node(id).kids) {
			if (depth + 1 >= count) n += subtreeIds(doc.round, kid).length;
			else walk(kid, depth + 1);
		}
	};
	if (doc.node(flowId)) walk(flowId, -1);
	return n;
}

// ---- keyboard navigation targets -----------------------------------------------------------

/** Where the caret goes for each navigation key. Returns a cell id, 'title', or null (stay). */
export function navTarget(doc, id, key, opts = {}) {
	const round = doc.round;
	const node = doc.node(id);
	if (!node) return null;
	const parent = doc.node(node.parent);
	switch (key) {
		case 'up': {
			const hit = adjacentEditable(round, id, 'up');
			if (hit) return hit;
			return depthOf(round, id) === 0 ? 'title' : null;
		}
		case 'down':
			return adjacentEditable(round, id, 'down');
		case 'left': {
			const anc = editableAncestor(round, id);
			return anc || 'title';
		}
		case 'right': {
			if (node.fold || !node.kids.length) return null;
			for (const kid of node.kids) {
				const hit = firstEditableDown(round, kid);
				if (hit) return hit;
			}
			return null;
		}
		case 'next': {
			// Tab: next sibling; past the last one, the first grandchild-level cell (Flower) or the parent.
			const index = parent.kids.indexOf(id);
			for (let i = index + 1; i < parent.kids.length; i++) {
				const hit = firstEditableDown(round, parent.kids[i]);
				if (hit) return hit;
			}
			if (opts.tabReturnsToParent) return editableAncestor(round, id) || null;
			if (!node.fold && node.kids.length) {
				for (const kid of node.kids) {
					const hit = firstEditableDown(round, kid);
					if (hit) return hit;
				}
			}
			return null;
		}
		case 'prev': {
			const index = parent.kids.indexOf(id);
			for (let i = index - 1; i >= 0; i--) {
				const hit = firstEditableDown(round, parent.kids[i]);
				if (hit) return hit;
			}
			return editableAncestor(round, id) || 'title';
		}
		default:
			return null;
	}
}

export function firstCell(doc, flowId) {
	return firstEditableInFlow(doc.round, flowId);
}
