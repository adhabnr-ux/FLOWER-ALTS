// Reading a flow for meaning: which arguments have no answer yet, per-speech counts, and search.

import { countWords } from './util.js';
import { subtreeIds, isEditable } from './model.js';

/**
 * Arguments nobody has answered: a cell with text, not crossed out, with nothing in the next
 * column, in a flow where some later speech already has writing. (While a speech is still the
 * newest one on the sheet, nothing in it counts as unanswered.)
 * Returns the ids in display order.
 */
export function findUnanswered(round, flowId) {
	const flow = round.nodes[flowId];
	if (!flow) return [];
	const ids = subtreeIds(round, flowId);
	const depth = new Map([[flowId, -1]]);
	let deepest = -1;
	for (let i = 1; i < ids.length; i++) {
		const node = round.nodes[ids[i]];
		const d = depth.get(node.parent) + 1;
		depth.set(node.id, d);
		if (isEditable(node) && node.text.trim() && d > deepest) deepest = d;
	}
	const out = [];
	for (let i = 1; i < ids.length; i++) {
		const node = round.nodes[ids[i]];
		if (!isEditable(node) || node.crossed || !node.text.trim() || node.kids.length) continue;
		const d = depth.get(node.id);
		if (d + 1 < flow.columns.length && d < deepest) out.push(node.id);
	}
	return out;
}

/** Per column: how many arguments, how many words, how many unanswered. */
export function flowStats(round, flowId) {
	const flow = round.nodes[flowId];
	if (!flow) return [];
	const stats = flow.columns.map((name) => ({ name, cells: 0, words: 0, unanswered: 0 }));
	const unanswered = new Set(findUnanswered(round, flowId));
	const walk = (id, d) => {
		const node = round.nodes[id];
		if (d >= 0 && d < stats.length && isEditable(node) && node.text.trim()) {
			stats[d].cells++;
			stats[d].words += countWords(node.text);
			if (unanswered.has(id)) stats[d].unanswered++;
		}
		for (const kid of node.kids) walk(kid, d + 1);
	};
	walk(flowId, -1);
	return stats;
}

function normalize(text) {
	return text.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');
}

/**
 * Find cells whose text contains every word of the query (case and accents ignored).
 * Returns [{ flowId, id }] in display order. flowIds limits the search.
 */
export function searchRound(round, query, flowIds = round.flows) {
	const words = normalize(query).split(/\s+/).filter(Boolean);
	if (!words.length) return [];
	const hits = [];
	for (const flowId of flowIds) {
		if (!round.nodes[flowId]) continue;
		const ids = subtreeIds(round, flowId);
		for (let i = 1; i < ids.length; i++) {
			const node = round.nodes[ids[i]];
			if (!isEditable(node) || !node.text) continue;
			const hay = normalize(node.text);
			if (words.every((w) => hay.includes(w))) hits.push({ flowId, id: node.id });
		}
	}
	return hits;
}

/** Does the round match a library search? Looks at title, details, flow names, notes and cell text. */
export function roundMatches(round, query) {
	const words = normalize(query).split(/\s+/).filter(Boolean);
	if (!words.length) return true;
	const m = round.meta || {};
	const parts = [round.title, m.tournament, m.round, m.opponent, m.judge, m.side, m.result, (m.tags || []).join(' '), round.notes];
	for (const key in round.nodes) {
		const node = round.nodes[key];
		parts.push(node.kind === 'flow' ? node.name : node.text);
	}
	const hay = normalize(parts.filter(Boolean).join('\n'));
	return words.every((w) => hay.includes(w));
}

export function roundTotals(round) {
	let cells = 0;
	let words = 0;
	for (const key in round.nodes) {
		const node = round.nodes[key];
		if (isEditable(node) && node.text.trim()) {
			cells++;
			words += countWords(node.text);
		}
	}
	return { flows: round.flows.length, cells, words };
}
