import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	encodeShare, decodeShare, extractShareCode, shareLink, bytesToBase64Url, base64UrlToBytes, deflate, canCompress,
	SHARE_PREFIX_DEFLATE, SHARE_PREFIX_PLAIN
} from '../../src/js/codec.js';
import { findUnanswered, flowStats, searchRound, roundMatches, roundTotals } from '../../src/js/analysis.js';
import { DEFAULT_SHORTHAND, cleanRules, matchShorthand } from '../../src/js/shorthand.js';
import {
	uid, clamp, formatClock, parseClock, relativeTime, safeFileName, fuzzyScore, truncate, debounce, stableStringify, countWords, dateStamp
} from '../../src/js/util.js';
import { exportRound, sanitizeRound } from '../../src/js/model.js';
import { build, picture } from './helpers.mjs';

test('share codes round-trip a whole round, compressed', async () => {
	const { round } = build({
		title: 'Semis → 🌸',
		flows: [{ name: 'aff', cells: Array.from({ length: 40 }, (_, i) => ['argument number ' + i, ['response to ' + i]]) }]
	});
	const code = await encodeShare(exportRound(round));
	assert.ok(code.startsWith(SHARE_PREFIX_DEFLATE));
	assert.match(code, /^petal1\.[A-Za-z0-9_-]+$/, 'safe to put in a URL');
	assert.ok(code.length < JSON.stringify(round).length / 3, 'actually compresses');
	const back = sanitizeRound(await decodeShare(code));
	assert.equal(back.title, round.title);
	assert.equal(picture(back, back.flows[0]), picture(round, round.flows[0]));
});

test('share codes are found inside links and surrounding text', async () => {
	const code = await encodeShare({ a: 1 });
	const link = shareLink('https://example.test/petal/#old', code);
	assert.equal(link, 'https://example.test/petal/#share=' + code);
	assert.equal(extractShareCode('here you go: ' + link + ' \n'), code);
	assert.deepEqual(await decodeShare('  ' + link + '  '), { a: 1 });
	assert.equal(extractShareCode('nothing here'), null);
	assert.equal(extractShareCode(42), null);
});

test('uncompressed share codes decode too', async () => {
	const raw = new TextEncoder().encode(JSON.stringify({ hello: 'wörld' }));
	assert.deepEqual(await decodeShare(SHARE_PREFIX_PLAIN + bytesToBase64Url(raw)), { hello: 'wörld' });
});

test('damaged, truncated and oversized share codes fail with a clear message', async () => {
	const code = await encodeShare({ text: 'x'.repeat(5000) });
	await assert.rejects(decodeShare(code.slice(0, code.length - 12)), /damaged or incomplete/);
	await assert.rejects(decodeShare('petal1.AAAA'), /damaged or incomplete/);
	await assert.rejects(decodeShare('petal0.' + bytesToBase64Url(new TextEncoder().encode('{not json'))), /damaged or incomplete/);
	await assert.rejects(decodeShare('petal0.' + bytesToBase64Url(new Uint8Array([0xff, 0xfe, 0xfd]))), /damaged or incomplete/);
	await assert.rejects(decodeShare('hello'), /not a Petal share code/);
	// a "zip bomb": 40 MB of zeros packs to a few KB, and must be refused while unpacking
	assert.equal(canCompress(), true);
	const bomb = await deflate(new Uint8Array(40_000_000));
	assert.ok(bomb.length < 100_000);
	await assert.rejects(decodeShare(SHARE_PREFIX_DEFLATE + bytesToBase64Url(bomb)), /more data than Petal accepts/);
});

test('base64url helpers', () => {
	const bytes = new Uint8Array(70000).map((_, i) => (i * 31) & 255);
	const text = bytesToBase64Url(bytes);
	assert.doesNotMatch(text, /[+/=]/);
	assert.deepEqual(base64UrlToBytes(text), bytes);
	assert.throws(() => base64UrlToBytes('abc$'), /characters/);
});

test('unanswered arguments', () => {
	const { round, ids } = build({
		flows: [
			{
				name: 'f',
				columns: ['1AC', '1NC', '2AC', '2NC'],
				cells: [
					['answered', [['reply', ['rebuild']]]],
					'dropped',
					{ text: 'crossed out', crossed: true },
					'   ',
					['extended', [{ ext: true, kids: ['ext text'] }]],
					{ empty: true, kids: ['late'] }
				]
			}
		]
	});
	assert.deepEqual(findUnanswered(round, ids.f), [ids.dropped, ids.late]);
	const stats = flowStats(round, ids.f);
	assert.deepEqual(stats.map((s) => [s.name, s.cells, s.unanswered]), [['1AC', 4, 1], ['1NC', 2, 1], ['2AC', 2, 0], ['2NC', 0, 0]]);
	assert.equal(stats[0].words, 5);
	assert.deepEqual(findUnanswered(round, 'missing'), []);
});

test('nothing is unanswered while only the first speech has been flowed', () => {
	const { round, ids } = build({ flows: [{ name: 'f', columns: ['1AC', '1NC'], cells: ['one', 'two'] }] });
	assert.deepEqual(findUnanswered(round, ids.f), []);
});

test('the last speech can never be unanswered', () => {
	const { round, ids } = build({ flows: [{ name: 'f', columns: ['A', 'B'], cells: [['one', ['last word']], 'two'] }] });
	assert.deepEqual(findUnanswered(round, ids.f), [ids.two]);
});

test('search ignores case and accents and needs every word', () => {
	const { round, ids } = build({
		flows: [
			{ name: 'one', cells: ['Hegemony good', 'heg bad - Café card', { empty: true, kids: ['HEG turn'] }] },
			{ name: 'two', cells: ['nothing', 'heg again'] }
		]
	});
	assert.equal(searchRound(round, 'heg').length, 4);
	assert.deepEqual(searchRound(round, 'cafe HEG').map((h) => h.id), [ids['heg bad - Café card']]);
	assert.deepEqual(searchRound(round, 'heg', [ids.two]).map((h) => h.id), [ids['heg again']]);
	assert.deepEqual(searchRound(round, '   '), []);
	round.meta.judge = 'Okafor';
	assert.equal(roundMatches(round, 'okafor heg'), true);
	assert.equal(roundMatches(round, 'okafor missing'), false);
	assert.equal(roundMatches(round, ''), true);
	assert.deepEqual(roundTotals(round), { flows: 2, cells: 5, words: 12 });
});

test('shorthand rules', () => {
	const rules = cleanRules(DEFAULT_SHORTHAND);
	assert.deepEqual(matchShorthand('impact ->', rules), { remove: 2, insert: '→' });
	assert.deepEqual(matchShorthand('a <=', rules), { remove: 2, insert: '≤' });
	assert.equal(matchShorthand('plain text', rules), null);
	assert.equal(matchShorthand('savv', rules), null, 'letters only fire at the start of a word');
	assert.deepEqual(matchShorthand('econ vv', rules), { remove: 2, insert: '↓' });
	assert.deepEqual(matchShorthand('vv', rules), { remove: 2, insert: '↓' });
	const custom = cleanRules([{ from: ';t', to: 'turn' }, { from: ';tt', to: 'link turn' }, { from: 'x', to: 'too short' }, { from: 'a b', to: 'space' }, { from: ';t', to: 'dup' }, null, { from: 'same', to: 'same' }]);
	assert.deepEqual(custom.map((r) => r.from), [';tt', ';t']);
	assert.deepEqual(matchShorthand('the ;tt', custom), { remove: 3, insert: 'link turn' });
	assert.deepEqual(cleanRules('nope'), []);
});

test('util: ids, clocks, names, fuzzy match', async () => {
	const ids = new Set(Array.from({ length: 5000 }, uid));
	assert.equal(ids.size, 5000);
	assert.match(uid(), /^[0-9a-z]{16}$/);
	assert.equal(clamp(5, 0, 3), 3);
	assert.deepEqual([0, 999, 1000, 61000, 600000, -5].map(formatClock), ['0:00', '0:01', '0:01', '1:01', '10:00', '0:00']);
	assert.deepEqual(['1:30', '90', '2m', '1.5', '0:05', '45s', '8 min'].map(parseClock), [90000, 90000, 120000, 90000, 5000, 45000, 480000]);
	assert.deepEqual(['', 'abc', '1:75', '-3'].map(parseClock), [null, null, null, null]);
	const now = Date.parse('2026-12-08T12:00:00Z');
	assert.equal(relativeTime('2026-12-08T11:59:40Z', now), 'just now');
	assert.equal(relativeTime('2026-12-08T11:30:00Z', now), '30 min ago');
	assert.equal(relativeTime('2026-12-08T07:00:00Z', now), '5 h ago');
	assert.equal(relativeTime('2026-12-07T10:00:00Z', now), 'yesterday');
	assert.equal(relativeTime('2026-12-04T10:00:00Z', now), '4 days ago');
	assert.match(relativeTime('2026-03-05T10:00:00Z', now), /^Mar [45]$/);
	assert.match(relativeTime('2024-03-05T10:00:00Z', now), /^Mar [45], 2024$/);
	assert.equal(relativeTime('garbage', now), '');
	assert.equal(safeFileName('  R3: aff/neg? "final"  '), 'R3 aff neg final');
	assert.equal(safeFileName('...'), 'round');
	assert.equal(safeFileName('', 'x'), 'x');
	assert.ok(fuzzyScore('nf', 'New flow') > 0);
	assert.ok(fuzzyScore('new', 'New flow') > fuzzyScore('nw', 'New flow'));
	assert.equal(fuzzyScore('zzz', 'New flow'), -1);
	assert.equal(truncate('ab😀', 3), 'ab', 'never splits an emoji');
	assert.equal(stableStringify({ b: 1, a: [{ d: 1, c: 2 }] }), '{"a":[{"c":2,"d":1}],"b":1}');
	assert.equal(countWords('  one two\nthree '), 3);
	assert.match(dateStamp(new Date(2026, 0, 5)), /^2026-01-05$/);
	let calls = 0;
	const d = debounce(() => calls++, 10);
	d(); d(); d();
	assert.equal(d.pending(), true);
	d.flush();
	assert.equal(calls, 1);
	d();
	d.cancel();
	await new Promise((r) => setTimeout(r, 30));
	assert.equal(calls, 1);
});
