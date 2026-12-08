import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
	Doc, newRound, makeFlow, makeCell, applyOp, checkIntegrity, sanitizeRound, exportRound, reidRound, summarize,
	depthOf, flowIdOf, subtreeIds, adjacentInColumn, adjacentEditable, isHidden, ROOT, LIMITS
} from '../../src/js/model.js';
import { clone, stableStringify } from '../../src/js/util.js';
import { build, picture, rng } from './helpers.mjs';

const sample = () =>
	build({
		flows: [
			{
				name: 'aff',
				cells: [
					['a1', [['b1', ['c1', 'c2']], 'b2']],
					['a2', ['b3']],
					'a3'
				]
			}
		]
	});

test('ins / del are exact inverses and keep the tree consistent', () => {
	const { round, ids } = sample();
	const before = stableStringify(round);
	const res = applyOp(round, { op: 'del', id: ids.b1 });
	assert.ok(res);
	assert.equal(round.nodes[ids.c1], undefined, 'responses go with the cell');
	checkIntegrity(round);
	applyOp(round, res.inverse);
	checkIntegrity(round);
	assert.equal(stableStringify(round), before);
});

test('set stores, clears and restores properties', () => {
	const { round, ids } = sample();
	const r1 = applyOp(round, { op: 'set', id: ids.a1, props: { bold: true, hl: 2, text: 'changed' } });
	assert.deepEqual([round.nodes[ids.a1].bold, round.nodes[ids.a1].hl, round.nodes[ids.a1].text], [true, 2, 'changed']);
	applyOp(round, { op: 'set', id: ids.a1, props: { bold: null, hl: 0 } });
	assert.equal('bold' in round.nodes[ids.a1], false);
	assert.equal('hl' in round.nodes[ids.a1], false);
	applyOp(round, r1.inverse);
	assert.equal(round.nodes[ids.a1].text, 'a1');
	assert.equal(applyOp(round, { op: 'set', id: ids.a1, props: { kids: [], parent: 'x', id: 'y' } }), null, 'structure cannot be set');
});

test('move refuses to put a cell inside itself', () => {
	const { round, ids } = sample();
	assert.equal(applyOp(round, { op: 'move', id: ids.a1, parent: ids.c1, index: 0 }), null);
	assert.equal(applyOp(round, { op: 'move', id: ids.a1, parent: ROOT, index: 0 }), null, 'cells cannot become flows');
	const res = applyOp(round, { op: 'move', id: ids.b3, parent: ids.a1, index: 0 });
	assert.ok(res);
	assert.equal(round.nodes[ids.b3].parent, ids.a1);
	checkIntegrity(round);
	applyOp(round, res.inverse);
	assert.equal(round.nodes[ids.a2].kids[0], ids.b3);
	checkIntegrity(round);
});

test('stale operations are skipped instead of corrupting the round', () => {
	const { round } = sample();
	const before = stableStringify(round);
	assert.equal(applyOp(round, { op: 'del', id: 'nope' }), null);
	assert.equal(applyOp(round, { op: 'set', id: 'nope', props: { text: 'x' } }), null);
	assert.equal(applyOp(round, { op: 'ins', parent: 'nope', index: 0, nodes: [makeCell()] }), null);
	assert.equal(applyOp(round, { op: 'bogus' }), null);
	assert.equal(stableStringify(round), before);
});

test('undo and redo restore the exact document', () => {
	const { doc, ids } = sample();
	const s0 = stableStringify(doc.round.nodes);
	doc.apply({ op: 'set', id: ids.a1, props: { bold: true } });
	const s1 = stableStringify(doc.round.nodes);
	doc.apply([{ op: 'del', id: ids.a2 }, { op: 'set', id: ids.a3, props: { text: 'x' } }]);
	const s2 = stableStringify(doc.round.nodes);
	doc.undo();
	assert.equal(stableStringify(doc.round.nodes), s1);
	doc.undo();
	assert.equal(stableStringify(doc.round.nodes), s0);
	assert.equal(doc.canUndo(), false);
	doc.redo();
	doc.redo();
	assert.equal(stableStringify(doc.round.nodes), s2);
	assert.equal(doc.canRedo(), false);
	doc.undo();
	doc.apply({ op: 'set', id: ids.a1, props: { crossed: true } });
	assert.equal(doc.canRedo(), false, 'a new edit drops the redo branch');
});

test('typing in one cell is a single undo step; moving to another cell starts a new one', () => {
	const { doc, ids } = sample();
	for (const t of ['h', 'he', 'hel', 'hello']) doc.editText(ids.a3, t);
	doc.editText(ids.a2, 'second');
	assert.equal(doc.round.nodes[ids.a3].text, 'hello');
	doc.undo();
	assert.equal(doc.round.nodes[ids.a2].text, 'a2');
	assert.equal(doc.round.nodes[ids.a3].text, 'hello');
	doc.undo();
	assert.equal(doc.round.nodes[ids.a3].text, 'a3');
	doc.redo();
	assert.equal(doc.round.nodes[ids.a3].text, 'hello');
});

test('text edits that end where they started leave no undo step', () => {
	const { doc, ids } = sample();
	doc.editText(ids.a3, 'a3x');
	doc.editText(ids.a3, 'a3');
	doc.commit();
	assert.equal(doc.canUndo(), false);
});

test('listeners hear every change with its source', () => {
	const { doc, ids } = sample();
	const seen = [];
	const off = doc.on((c) => seen.push(c.source + ':' + c.events.map((e) => e.t).join(',')));
	doc.apply({ op: 'set', id: ids.a1, props: { bold: true } });
	doc.editText(ids.a1, 'zz');
	doc.undo();
	doc.undo();
	doc.redo();
	off();
	doc.redo();
	assert.deepEqual(seen, ['apply:set', 'edit:set', 'undo:set', 'undo:set', 'redo:set']);
});

test('fuzz: 300 random edits, undo all of them, redo all of them', () => {
	for (const seed of [1, 2, 3, 4, 5]) {
		const rand = rng(seed);
		const { doc, round } = sample();
		const flowId = round.flows[0];
		const start = stableStringify(round.nodes);
		let steps = 0;
		for (let i = 0; i < 300; i++) {
			const cells = subtreeIds(round, flowId).slice(1);
			const pick = cells[Math.floor(rand() * cells.length)];
			const r = rand();
			let ops;
			if (r < 0.35 || cells.length < 3) {
				const parent = rand() < 0.3 ? flowId : pick;
				const kids = round.nodes[parent].kids;
				ops = { op: 'ins', parent, index: Math.floor(rand() * (kids.length + 1)), nodes: [makeCell({ text: 't' + i })] };
			} else if (r < 0.5) ops = { op: 'del', id: pick };
			else if (r < 0.75) ops = { op: 'set', id: pick, props: { text: 'e' + i, bold: rand() < 0.5 ? true : null, hl: Math.floor(rand() * 4) } };
			else {
				const target = cells[Math.floor(rand() * cells.length)];
				ops = { op: 'move', id: pick, parent: rand() < 0.2 ? flowId : target, index: Math.floor(rand() * 3) };
			}
			if (doc.apply(ops).length) steps++;
			checkIntegrity(round);
		}
		const end = stableStringify(round.nodes);
		assert.ok(steps > 150, 'most random edits apply');
		while (doc.canUndo()) {
			doc.undo();
			checkIntegrity(round);
		}
		assert.equal(stableStringify(round.nodes), start, 'seed ' + seed + ': undo returns to the start');
		while (doc.canRedo()) doc.redo();
		assert.equal(stableStringify(round.nodes), end, 'seed ' + seed + ': redo returns to the end');
	}
});

test('history is capped', () => {
	const { doc, ids } = sample();
	for (let i = 0; i < LIMITS.history + 50; i++) doc.apply({ op: 'set', id: ids.a1, props: { text: 'v' + i } });
	assert.equal(doc.undoStack.length, LIMITS.history);
});

test('tree helpers', () => {
	const { round, ids } = sample();
	assert.equal(depthOf(round, ids.a1), 0);
	assert.equal(depthOf(round, ids.c2), 2);
	assert.equal(depthOf(round, ids.aff), -1);
	assert.equal(flowIdOf(round, ids.c2), ids.aff);
	assert.deepEqual(subtreeIds(round, ids.a1), [ids.a1, ids.b1, ids.c1, ids.c2, ids.b2]);
	assert.equal(adjacentInColumn(round, ids.b2, 'down'), ids.b3, 'crosses to the next parent');
	assert.equal(adjacentInColumn(round, ids.b3, 'up'), ids.b2);
	assert.equal(adjacentInColumn(round, ids.c2, 'down'), null, 'b2 and b3 have no responses');
	assert.equal(adjacentInColumn(round, ids.a1, 'up'), null);
	round.nodes[ids.b1].fold = true;
	assert.equal(isHidden(round, ids.c1), true);
	assert.equal(isHidden(round, ids.b1), false);
});

test('adjacentEditable skips spacers and extension arrows', () => {
	const { round, ids } = build({
		flows: [{ name: 'f', cells: ['one', { empty: true, kids: ['deep'] }, { ext: true, key: 'arrow' }, 'two'] }]
	});
	assert.equal(adjacentEditable(round, ids.one, 'down'), ids.two);
	assert.equal(adjacentEditable(round, ids.two, 'up'), ids.one);
});

test('sanitizeRound rebuilds hostile input into a clean round', () => {
	const good = sample().round;
	const flowId = good.flows[0];
	const hostile = clone(good);
	hostile.extra = { evil: true };
	hostile.title = 'x'.repeat(LIMITS.title + 500);
	hostile.meta = { format: 'policy', tags: ['a', 'a', 3, ' b '], junk: 1 };
	const firstCell = hostile.nodes[flowId].kids[0];
	hostile.nodes[firstCell].text = 42;
	hostile.nodes[firstCell].onclick = 'alert(1)';
	hostile.nodes[firstCell].hl = 99;
	hostile.nodes[firstCell].kids.push(firstCell, 'missing', flowId, 7);
	hostile.nodes[flowId].columns = ['ok', 5, null, 'y'.repeat(500)];
	hostile.flows.push('nope', flowId);
	const clean = sanitizeRound(hostile);
	checkIntegrity(clean);
	assert.equal(clean.extra, undefined);
	assert.equal(clean.title.length, LIMITS.title);
	assert.deepEqual(clean.meta.tags, ['a', 'b']);
	assert.equal(clean.meta.junk, undefined);
	assert.equal(clean.flows.length, 1);
	const cell = clean.nodes[clean.nodes[clean.flows[0]].kids[0]];
	assert.equal(cell.text, '');
	assert.equal(cell.onclick, undefined);
	assert.equal(cell.hl, undefined);
	assert.deepEqual(clean.nodes[clean.flows[0]].columns.map((c) => c.length), [2, 0, 0, LIMITS.colName]);
	assert.equal(Object.keys(clean.nodes).length, Object.keys(good.nodes).length, 'cycles and dangling ids are dropped, real cells kept');
});

test('sanitizeRound rejects things that are not rounds and survives extreme shapes', () => {
	for (const bad of [null, 5, 'x', [], {}, { flows: [], nodes: null }, { flows: 'a', nodes: {} }]) {
		assert.throws(() => sanitizeRound(bad), /Not a Petal round/);
	}
	// a 5,000-deep chain must not overflow the stack and is cut at the depth limit
	const deep = newRound();
	const flow = makeFlow({ name: 'deep', columns: ['a', 'b'] });
	deep.nodes[flow.id] = flow;
	deep.flows.push(flow.id);
	let parent = flow.id;
	for (let i = 0; i < 5000; i++) {
		const c = makeCell({ parent, text: 'n' + i });
		deep.nodes[c.id] = c;
		deep.nodes[parent].kids.push(c.id);
		parent = c.id;
	}
	const clean = sanitizeRound(deep);
	assert.equal(Object.keys(clean.nodes).length, LIMITS.depth + 1);
	// prototype pollution attempt stays inert
	const polluted = JSON.parse('{"flows":["__proto__"],"nodes":{"__proto__":{"kind":"flow","columns":["a"],"kids":[]}}}');
	const out = sanitizeRound(polluted);
	assert.equal({}.kind, undefined);
	assert.ok(out.flows.length <= 1);
});

test('export, re-id and summary', () => {
	const { round } = sample();
	round.rev = 9;
	const file = exportRound(round);
	assert.equal(file.rev, undefined);
	assert.equal(file.app, 'petal');
	const back = sanitizeRound(JSON.parse(JSON.stringify(file)));
	assert.equal(picture(back, back.flows[0]), picture(round, round.flows[0]));
	assert.equal(back.id, round.id, 'ids survive a round trip');
	const copy = reidRound(round);
	checkIntegrity(copy);
	assert.notEqual(copy.id, round.id);
	assert.equal(Object.keys(copy.nodes).some((k) => k in round.nodes), false);
	assert.equal(picture(copy, copy.flows[0]), picture(round, round.flows[0]));
	const sum = summarize(round);
	assert.equal(sum.cells, 8);
	assert.deepEqual(sum.flows, [{ name: 'aff', invert: false }]);
});

test('meta operations are undoable', () => {
	const doc = new Doc(newRound({ title: 'before' }));
	doc.apply({ op: 'meta', props: { title: 'after', meta: { judge: 'Kim', bogus: 1 } } });
	assert.equal(doc.round.title, 'after');
	assert.equal(doc.round.meta.judge, 'Kim');
	assert.equal(doc.round.meta.bogus, undefined);
	doc.undo();
	assert.equal(doc.round.title, 'before');
	assert.equal(doc.round.meta.judge, '');
});

test('replace swaps in a whole round, forgets undo history, and can leave the caret alone', () => {
	const { doc, ids } = sample();
	doc.apply({ op: 'set', id: ids.a1, props: { text: 'edited' } });
	doc.editText(ids.a2, 'half-typed');
	const seen = [];
	doc.on((change) => seen.push(change));
	const other = sample().round;
	doc.replace(other);
	assert.equal(doc.round, other);
	assert.equal(doc.canUndo(), false, 'undo cannot reach into the round that was replaced');
	assert.equal(doc.canRedo(), false);
	doc.commit(); // the half-typed edit belonged to the old round: nothing to record
	assert.equal(doc.canUndo(), false);
	assert.deepEqual(seen.map((c) => [c.source, c.events[0].t, c.keepFocus]), [['replace', 'replace', false]]);
	// catching up with another window must not pull the caret to the first cell
	doc.replace(sample().round, { keepFocus: true });
	assert.equal(seen[1].keepFocus, true);
});
