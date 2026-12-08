// Shared builders for unit tests.
import { newRound, makeFlow, makeCell, Doc } from '../../src/js/model.js';

/**
 * Build a round from a compact description:
 *   flows: [{ name, columns, invert, cells: [ ['text', [children...]], 'leaf text', {text, bold, ...kids} ] }]
 * Returns { round, doc, ids } where ids maps each cell's text to its id.
 */
export function build(spec) {
	const round = newRound({ title: spec.title || 'Test round', format: spec.format });
	const ids = {};
	for (const f of spec.flows || []) {
		const flow = makeFlow({ name: f.name, columns: f.columns || ['A', 'B', 'C', 'D'], invert: f.invert });
		round.nodes[flow.id] = flow;
		round.flows.push(flow.id);
		ids[f.name] = flow.id;
		const add = (item, parentId) => {
			let props;
			let kids = [];
			if (typeof item === 'string') props = { text: item };
			else if (Array.isArray(item)) {
				props = typeof item[0] === 'string' ? { text: item[0] } : item[0];
				kids = item[1] || [];
			} else {
				props = item;
				kids = item.kids || [];
			}
			const cell = makeCell({ ...props, kids: undefined, parent: parentId });
			round.nodes[cell.id] = cell;
			round.nodes[parentId].kids.push(cell.id);
			const key = props.key || props.text || (props.empty ? 'empty' : props.ext ? 'ext' : '');
			if (key) ids[key] = cell.id;
			for (const kid of kids) add(kid, cell.id);
		};
		for (const item of f.cells || []) add(item, flow.id);
	}
	return { round, doc: new Doc(round), ids };
}

/** Indented text picture of a flow, for readable assertions. */
export function picture(round, flowId) {
	const lines = [];
	const walk = (id, depth) => {
		const n = round.nodes[id];
		const tag = n.empty ? '(spacer)' : n.ext ? '(ext)' : n.text;
		const flags = (n.bold ? ' *b' : '') + (n.crossed ? ' *x' : '') + (n.hl ? ' *h' + n.hl : '') + (n.fold ? ' *f' : '');
		lines.push('  '.repeat(depth) + tag + flags);
		for (const k of n.kids) walk(k, depth + 1);
	};
	for (const k of round.nodes[flowId].kids) walk(k, 0);
	return lines.join('\n');
}

/** Deterministic pseudo-random numbers for fuzz tests. */
export function rng(seed) {
	let s = seed >>> 0;
	return () => {
		s = (s + 0x6d2b79f5) >>> 0;
		let t = Math.imul(s ^ (s >>> 15), 1 | s);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}
