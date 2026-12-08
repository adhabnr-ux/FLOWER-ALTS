import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fromFlower, toFlower, looksLikeFlower, looksLikeFlowerSettings, fromFlowerSettings } from '../../src/js/flower.js';
import { checkIntegrity, depthOf } from '../../src/js/model.js';
import { build, picture } from './helpers.mjs';

const fixture = (name) => JSON.parse(readFileSync(new URL('../fixtures/' + name, import.meta.url), 'utf8'));

test("reads Flower's original save format (real file from the Flower repo)", () => {
	const data = fixture('flower-v0-calzone.json');
	assert.equal(looksLikeFlower(data), true);
	const round = fromFlower(data);
	checkIntegrity(round);
	assert.equal(round.flows.length, data.length);
	const flow = round.nodes[round.flows[0]];
	assert.equal(flow.name, 'AC: Calzones have bread');
	assert.deepEqual(flow.columns, ['1AC', '1NC', '2AC', '2NC/1NR', '1AR', '2NR', '2AR']);
	const first = round.nodes[flow.kids[0]];
	assert.equal(first.text, 'Calzones have bread according - Merriam Webster');
	assert.equal(round.nodes[first.kids[0]].text, 'Bread is not well-defined');
	// every box in the file arrives, none invented
	const count = (boxes) => boxes.reduce((n, b) => n + 1 + count(b.children), 0);
	const expected = data.reduce((n, f) => n + count(f.children), 0);
	const got = Object.values(round.nodes).filter((n) => n.kind === 'cell').length;
	assert.equal(got, expected);
});

test("reads Flower's current save format with every field it stores", () => {
	const data = fixture('flower-v1.json');
	const round = fromFlower(data);
	checkIntegrity(round);
	assert.equal(round.notes, 'Judge likes clash.\nAsk about prep.');
	const [aff, neg] = round.flows.map((id) => round.nodes[id]);
	assert.equal(aff.name, 'Adv 1: Economy');
	assert.equal(neg.invert, true);
	assert.equal(
		picture(round, aff.id),
		[
			'Plan boosts growth *b',
			'  No link - growth resilient',
			'    Our ev is newer',
			'  Turn - inflation *x',
			'Growth solves war',
			'  (ext)',
			'    Extend: dropped',
			'(spacer)',
			'  New DA in the block'
		].join('\n')
	);
	assert.equal(round.nodes[neg.kids[0]].ph, 'type here');
});

test('Flower -> Petal -> Flower keeps everything Flower understands', () => {
	const data = fixture('flower-v1.json');
	const out = toFlower(fromFlower(data));
	assert.equal(out.version, 1);
	assert.equal(out.sideDocText, data.sideDocText);
	assert.deepEqual(out.nodes.root, { value: { tag: 'root' }, level: -1, parent: null, children: out.nodes.root.children });
	// compare the two trees by content, since ids are regenerated on import
	const shape = (file) => {
		const walk = (id) => {
			const n = file.nodes[id];
			const v = { ...n.value };
			delete v.flowId;
			return { v, level: n.level, kids: n.children.map(walk) };
		};
		return file.nodes.root.children.map(walk);
	};
	assert.deepEqual(shape(out), shape(data));
	// structural details Flower relies on
	for (const [id, node] of Object.entries(out.nodes)) {
		if (id === 'root') continue;
		assert.ok(out.nodes[node.parent].children.includes(id), 'parent lists the child');
		assert.equal(node.level, out.nodes[node.parent].level + 1);
		if (node.value.tag === 'box') {
			assert.equal(out.nodes[node.value.flowId].value.tag, 'flow');
			assert.equal(typeof node.value.content, 'string');
		}
	}
});

test('Petal -> Flower -> Petal keeps the flow (Petal-only extras are dropped)', () => {
	const { round, ids } = build({
		title: 'R3',
		flows: [
			{ name: 'case', columns: ['1AC', '1NC', '2AC'], cells: [[{ text: 'adv', bold: true, hl: 2 }, [{ text: 'no link', crossed: true }]], { empty: true, kids: ['late arg'] }] },
			{ name: 'DA', invert: true, columns: ['1NC', '2AC'], cells: [[{ text: 'da shell', fold: true }, ['answer']]] }
		]
	});
	round.notes = 'notes here';
	const back = fromFlower(JSON.parse(JSON.stringify(toFlower(round))));
	assert.equal(back.notes, 'notes here');
	assert.equal(picture(back, back.flows[0]), picture(round, ids.case).replace(' *h2', ''));
	assert.equal(picture(back, back.flows[1]), picture(round, ids.DA).replace(' *f', ''));
	assert.equal(depthOf(back, Object.values(back.nodes).find((n) => n.text === 'late arg').id), 1);
});

test('newlines inside Flower cells become spaces, like Flower itself does', () => {
	const round = fromFlower([{ content: 'f', columns: ['a', 'b'], invert: false, children: [{ content: 'one\r\ntwo\nthree', children: [] }] }]);
	assert.equal(round.nodes[round.nodes[round.flows[0]].kids[0]].text, 'one two three');
});

test('rejects non-Flower data and tolerates damaged Flower files', () => {
	for (const bad of [null, 3, 'x', {}, { nodes: {} }, { nodes: { root: 5 } }, [{ nope: 1 }]]) {
		assert.equal(looksLikeFlower(bad), false);
		assert.throws(() => fromFlower(bad), /Not a Flower file/);
	}
	const damaged = {
		version: 1,
		nodes: {
			root: { value: { tag: 'root' }, level: -1, parent: null, children: ['f', 'f', 'ghost', 7, '__proto__'] },
			f: { value: { tag: 'flow', content: 5, columns: 'oops', invert: 'yes' }, children: ['a', 'a', 'f', 'ghost'] },
			a: { value: { tag: 'box', content: null, bold: 'true' }, children: ['a', 'b'] },
			b: { value: { tag: 'box', content: 'kept' }, children: 'nope' }
		}
	};
	const round = fromFlower(damaged);
	checkIntegrity(round);
	assert.equal(round.flows.length, 1);
	const flow = round.nodes[round.flows[0]];
	assert.equal(flow.name, '');
	assert.equal(flow.invert, false);
	assert.equal(picture(round, flow.id), '\n  kept');
});

test('an empty Flower file imports as an empty round', () => {
	const round = fromFlower([]);
	assert.equal(round.flows.length, 0);
	const v1 = fromFlower({ version: 1, nodes: { root: { value: { tag: 'root' }, level: -1, parent: null, children: [] } } });
	assert.equal(v1.flows.length, 0);
});

test('Flower settings files map onto the matching Petal settings', () => {
	const file = { isSettings: true, version: 1, settings: { debateStyle: 2, LDSubstyle: 1, columnWidth: 180.4, accentHue: 200, accentSecondaryHue: 30, consistentEnterBehaviour: true, tabReturnsToParent: false, fontSize: 1 } };
	assert.equal(looksLikeFlowerSettings(file), true);
	assert.deepEqual(fromFlowerSettings(file), {
		format: 'lincolnDouglasCircuit', columnWidth: 180, hueA: 200, hueB: 30, enterAlwaysCreates: true, tabReturnsToParent: false
	});
	assert.deepEqual(fromFlowerSettings({ isSettings: true, settings: { debateStyle: 99, columnWidth: 'wide' } }), {});
	assert.deepEqual(fromFlowerSettings({ nodes: {} }), {});
});
