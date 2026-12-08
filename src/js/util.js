// Small shared helpers. No DOM access at module load, so this file also runs in Node for tests.

const ID_ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';

/** Random 16-char id (~82 bits). Uses crypto.getRandomValues, which works on file:// and http:// too. */
export function uid() {
	const bytes = new Uint8Array(16);
	globalThis.crypto.getRandomValues(bytes);
	let out = '';
	for (let i = 0; i < 16; i++) out += ID_ALPHABET[bytes[i] % 36];
	return out;
}

export function clamp(n, lo, hi) {
	return Math.max(lo, Math.min(hi, n));
}

/** Deep clone for plain JSON data. */
export function clone(value) {
	return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

export function isObject(v) {
	return v !== null && typeof v === 'object' && !Array.isArray(v);
}

export function debounce(fn, ms) {
	let timer = null;
	let lastArgs = null;
	const wrapped = (...args) => {
		lastArgs = args;
		if (timer !== null) clearTimeout(timer);
		timer = setTimeout(() => {
			timer = null;
			fn(...lastArgs);
		}, ms);
	};
	wrapped.flush = () => {
		if (timer !== null) {
			clearTimeout(timer);
			timer = null;
			fn(...(lastArgs || []));
		}
	};
	wrapped.cancel = () => {
		if (timer !== null) clearTimeout(timer);
		timer = null;
	};
	wrapped.pending = () => timer !== null;
	return wrapped;
}

/** Cut a string to at most `max` UTF-16 units without splitting a surrogate pair. */
export function truncate(str, max) {
	if (str.length <= max) return str;
	let end = max;
	const code = str.charCodeAt(end - 1);
	if (code >= 0xd800 && code <= 0xdbff) end -= 1;
	return str.slice(0, end);
}

export function pad2(n) {
	return n < 10 ? '0' + n : '' + n;
}

/** 83000 -> "1:23"; negative values clamp to 0:00. */
export function formatClock(ms) {
	const total = Math.max(0, Math.ceil(ms / 1000));
	const m = Math.floor(total / 60);
	const s = total % 60;
	return m + ':' + pad2(s);
}

/** "1:30" -> 90000, "90" -> 90000, "2m" -> 120000, "1.5" (minutes when it has a dot) -> 90000. null if unparseable. */
export function parseClock(text) {
	const t = String(text).trim().toLowerCase();
	if (!t) return null;
	let m = /^(\d{1,3}):([0-5]?\d)$/.exec(t);
	if (m) return (parseInt(m[1], 10) * 60 + parseInt(m[2], 10)) * 1000;
	m = /^(\d{1,3}(?:\.\d+)?)\s*m(?:in)?$/.exec(t);
	if (m) return Math.round(parseFloat(m[1]) * 60000);
	m = /^(\d{1,5})\s*s?$/.exec(t);
	if (m) return parseInt(m[1], 10) * 1000;
	m = /^(\d{1,3}\.\d+)$/.exec(t);
	if (m) return Math.round(parseFloat(m[1]) * 60000);
	return null;
}

export function dateStamp(d = new Date()) {
	return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}

/** "just now", "5 min ago", "3 h ago", "yesterday", or a short date. */
export function relativeTime(iso, now = Date.now()) {
	const t = typeof iso === 'number' ? iso : Date.parse(iso);
	if (!Number.isFinite(t)) return '';
	const diff = now - t;
	if (diff < 45_000) return 'just now';
	if (diff < 3_600_000) return Math.max(1, Math.round(diff / 60_000)) + ' min ago';
	if (diff < 86_400_000) return Math.round(diff / 3_600_000) + ' h ago';
	if (diff < 2 * 86_400_000) return 'yesterday';
	if (diff < 7 * 86_400_000) return Math.round(diff / 86_400_000) + ' days ago';
	const d = new Date(t);
	const sameYear = d.getFullYear() === new Date(now).getFullYear();
	const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
	return months[d.getMonth()] + ' ' + d.getDate() + (sameYear ? '' : ', ' + d.getFullYear());
}

/** Turn any text into a safe file name stem. */
export function safeFileName(name, fallback = 'round') {
	const cleaned = String(name || '')
		.normalize('NFKC')
		.replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, ' ')
		.replace(/\s+/g, ' ')
		.trim()
		.replace(/^\.+/, '')
		.slice(0, 80)
		.trim();
	return cleaned || fallback;
}

/**
 * Subsequence fuzzy match. Returns a score (higher is better) or -1 for no match.
 * Consecutive and word-start matches score higher.
 */
export function fuzzyScore(query, text) {
	const q = query.toLowerCase();
	const t = text.toLowerCase();
	if (!q) return 0;
	const direct = t.indexOf(q);
	if (direct !== -1) return 1000 - direct - (t.length - q.length) * 0.01;
	let score = 0;
	let ti = 0;
	let streak = 0;
	for (let qi = 0; qi < q.length; qi++) {
		const ch = q[qi];
		if (ch === ' ') continue;
		let found = -1;
		for (let i = ti; i < t.length; i++) {
			if (t[i] === ch) {
				found = i;
				break;
			}
		}
		if (found === -1) return -1;
		const wordStart = found === 0 || /[\s\-_/:.(]/.test(t[found - 1]);
		streak = found === ti && qi > 0 ? streak + 1 : 0;
		score += 10 + (wordStart ? 15 : 0) + streak * 5 - Math.min(found - ti, 10);
		ti = found + 1;
	}
	return score;
}

/** Stable JSON: keys sorted, so equal data gives equal text. */
export function stableStringify(value) {
	return JSON.stringify(sortKeys(value));
}

function sortKeys(value) {
	if (Array.isArray(value)) return value.map(sortKeys);
	if (isObject(value)) {
		const out = {};
		for (const key of Object.keys(value).sort()) out[key] = sortKeys(value[key]);
		return out;
	}
	return value;
}

export function countWords(text) {
	const m = String(text).trim().match(/\S+/g);
	return m ? m.length : 0;
}
