// Shorthand: typed sequences that turn into symbols as you flow ("->" becomes "→").

export const DEFAULT_SHORTHAND = [
	{ from: '->', to: '→' },
	{ from: '<-', to: '←' },
	{ from: '=>', to: '⇒' },
	{ from: '!=', to: '≠' },
	{ from: '>=', to: '≥' },
	{ from: '<=', to: '≤' },
	{ from: '~=', to: '≈' },
	{ from: '+-', to: '±' },
	{ from: '^^', to: '↑' },
	{ from: 'vv', to: '↓' }
];

/** Keep only well-formed rules; longest trigger first so "<=" cannot shadow a longer rule. */
export function cleanRules(rules) {
	if (!Array.isArray(rules)) return [];
	const seen = new Set();
	const out = [];
	for (const rule of rules) {
		if (!rule || typeof rule.from !== 'string' || typeof rule.to !== 'string') continue;
		const from = rule.from.slice(0, 24);
		const to = rule.to.slice(0, 200);
		if (from.length < 2 || /\s/.test(from) || seen.has(from) || from === to) continue;
		seen.add(from);
		out.push({ from, to });
	}
	return out.sort((a, b) => b.from.length - a.from.length).slice(0, 200);
}

/**
 * Given the text left of the caret right after a keystroke, decide whether a rule fires.
 * Returns { remove, insert } (delete `remove` characters before the caret, then insert) or null.
 * A trigger that starts with a letter or digit only fires at the start of a word, so "savvy"
 * does not turn into "sa↓y".
 */
export function matchShorthand(before, rules) {
	for (const rule of rules) {
		if (!before.endsWith(rule.from)) continue;
		if (/^[\p{L}\p{N}]/u.test(rule.from)) {
			const prev = before.charAt(before.length - rule.from.length - 1);
			if (prev && /[\p{L}\p{N}]/u.test(prev)) continue;
		}
		return { remove: rule.from.length, insert: rule.to };
	}
	return null;
}
