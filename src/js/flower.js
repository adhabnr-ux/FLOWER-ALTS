// Reading and writing Flower's own file formats (github.com/Ashwagandhae/debate-flow), so
// flows move between the two apps in both directions.
//
// Flower "version 1" file:  { version: 1, sideDocText, nodes: { root, <id>: { value, level, parent, children } } }
//   value.tag is 'root' | 'flow' | 'box'. root.level is -1, flows are 0, boxes count up from 1.
// Flower "version 0" file:  an array of flows, each with nested children.

import { uid, isObject } from './util.js';
import { newRound, makeFlow, makeCell, sanitizeRound, depthOf, LIMITS } from './model.js';

export function looksLikeFlower(data) {
	if (Array.isArray(data)) {
		return data.length === 0 || (isObject(data[0]) && Array.isArray(data[0].columns) && Array.isArray(data[0].children));
	}
	return isObject(data) && isObject(data.nodes) && isObject(data.nodes.root);
}

export function looksLikeFlowerSettings(data) {
	return isObject(data) && data.isSettings === true;
}

/** Flower file (either version) -> Petal round. Throws on anything that is not a Flower file. */
export function fromFlower(data, opts = {}) {
	if (!looksLikeFlower(data)) throw new Error('Not a Flower file');
	const round = newRound({ format: opts.format });
	round.title = opts.title || '';
	const raw = { ...round, flows: [], nodes: {} };
	let budget = LIMITS.nodes;

	if (Array.isArray(data)) {
		// version 0: nested objects
		for (const oldFlow of data) {
			if (!isObject(oldFlow)) continue;
			const flow = makeFlow({ columns: Array.isArray(oldFlow.columns) ? oldFlow.columns : [], invert: oldFlow.invert === true });
			flow.name = typeof oldFlow.content === 'string' ? oldFlow.content : '';
			raw.nodes[flow.id] = flow;
			raw.flows.push(flow.id);
			const stack = [];
			const push = (children, parentId) => {
				if (!Array.isArray(children)) return;
				for (let i = children.length - 1; i >= 0; i--) stack.push([children[i], parentId]);
			};
			push(oldFlow.children, flow.id);
			while (stack.length && budget > 0) {
				const [box, parentId] = stack.pop();
				if (!isObject(box)) continue;
				budget--;
				const cell = boxToCell(box, parentId);
				raw.nodes[cell.id] = cell;
				raw.nodes[parentId].kids.push(cell.id);
				push(box.children, cell.id);
			}
		}
	} else {
		// version 1: flat node map
		const nodes = data.nodes;
		const rootKids = Array.isArray(nodes.root.children) ? nodes.root.children : [];
		const seen = new Set();
		for (const flowKey of rootKids) {
			const src = own(nodes, flowKey);
			if (!isObject(src) || !isObject(src.value) || src.value.tag !== 'flow' || seen.has(flowKey)) continue;
			seen.add(flowKey);
			const flow = makeFlow({ columns: Array.isArray(src.value.columns) ? src.value.columns : [], invert: src.value.invert === true });
			flow.name = typeof src.value.content === 'string' ? src.value.content : '';
			raw.nodes[flow.id] = flow;
			raw.flows.push(flow.id);
			const stack = [];
			const push = (children, parentId) => {
				if (!Array.isArray(children)) return;
				for (let i = children.length - 1; i >= 0; i--) stack.push([children[i], parentId]);
			};
			push(src.children, flow.id);
			while (stack.length && budget > 0) {
				const [key, parentId] = stack.pop();
				const node = own(nodes, key);
				if (typeof key !== 'string' || seen.has(key) || !isObject(node) || !isObject(node.value) || node.value.tag !== 'box') continue;
				seen.add(key);
				budget--;
				const cell = boxToCell(node.value, parentId);
				raw.nodes[cell.id] = cell;
				raw.nodes[parentId].kids.push(cell.id);
				push(node.children, cell.id);
			}
		}
		if (typeof data.sideDocText === 'string') raw.notes = data.sideDocText;
	}
	// One more pass through the sanitiser so limits and types are enforced in a single place.
	return sanitizeRound(raw);
}

function own(object, key) {
	return typeof key === 'string' && Object.prototype.hasOwnProperty.call(object, key) ? object[key] : undefined;
}

function boxToCell(box, parentId) {
	return makeCell({
		id: uid(),
		parent: parentId,
		text: typeof box.content === 'string' ? box.content.replace(/\r?\n|\r/g, ' ') : '',
		bold: box.bold === true,
		crossed: box.crossed === true,
		empty: box.empty === true,
		ext: box.isExtension === true,
		ph: typeof box.placeholder === 'string' ? box.placeholder : ''
	});
}

/** Petal round -> Flower version 1 file object (pass to JSON.stringify). */
export function toFlower(round) {
	const nodes = { root: { value: { tag: 'root' }, level: -1, parent: null, children: round.flows.slice() } };
	for (const flowId of round.flows) {
		const flow = round.nodes[flowId];
		nodes[flowId] = {
			value: { tag: 'flow', content: flow.name, invert: !!flow.invert, columns: flow.columns.slice() },
			level: 0,
			parent: 'root',
			children: flow.kids.slice()
		};
		const stack = flow.kids.slice();
		while (stack.length) {
			const id = stack.pop();
			const cell = round.nodes[id];
			const value = { tag: 'box', content: cell.text, flowId };
			if (cell.ph) value.placeholder = cell.ph;
			if (cell.empty) value.empty = true;
			if (cell.crossed) value.crossed = true;
			if (cell.bold) value.bold = true;
			if (cell.ext) value.isExtension = true;
			nodes[id] = { value, level: depthOf(round, id) + 1, parent: cell.parent, children: cell.kids.slice() };
			for (const kid of cell.kids) stack.push(kid);
		}
	}
	return { nodes, sideDocText: round.notes || '', version: 1 };
}

/**
 * Pick out the few Flower settings that have a direct Petal equivalent.
 * Returns a partial Petal settings object (possibly empty).
 */
export function fromFlowerSettings(data) {
	const out = {};
	if (!looksLikeFlowerSettings(data)) return out;
	const get = (key) => {
		const entry = isObject(data.settings) ? data.settings[key] : data[key];
		return isObject(entry) && 'value' in entry ? entry.value : entry;
	};
	const styles = [
		'policy', 'publicForum', 'lincolnDouglas', 'congress', 'worldSchools', 'bigQuestions',
		'spar', 'parli', 'classic', 'britishParliamentary', 'ippf'
	];
	const style = get('debateStyle');
	if (Number.isInteger(style) && styles[style]) {
		out.format = styles[style];
		if (out.format === 'lincolnDouglas' && get('LDSubstyle') === 1) out.format = 'lincolnDouglasCircuit';
	}
	const width = get('columnWidth');
	if (typeof width === 'number' && width >= 80 && width <= 600) out.columnWidth = Math.round(width);
	const hueA = get('accentHue');
	if (typeof hueA === 'number' && hueA >= 0 && hueA <= 360) out.hueA = Math.round(hueA);
	const hueB = get('accentSecondaryHue');
	if (typeof hueB === 'number' && hueB >= 0 && hueB <= 360) out.hueB = Math.round(hueB);
	const enter = get('consistentEnterBehaviour');
	if (typeof enter === 'boolean') out.enterAlwaysCreates = enter;
	const tab = get('tabReturnsToParent');
	if (typeof tab === 'boolean') out.tabReturnsToParent = tab;
	return out;
}
