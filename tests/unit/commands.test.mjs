import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as cmd from '../../src/js/commands.js';
import { checkIntegrity, depthOf, Doc, newRound } from '../../src/js/model.js';
import { FORMATS, FORMAT_KEYS, templateColumns, getFormat, formatHasSwitch } from '../../src/js/formats.js';
import { stableStringify } from '../../src/js/util.js';
import { build, picture } from './helpers.mjs';

const sample = () =>
	build({
		flows: [{ name: 'aff', columns: ['1AC', '1NC', '2AC', '2NC'], cells: [['a1', [['b1', ['c1']], 'b2']], ['a2', ['b3']], 'a3'] }]
	});

test('addSibling below and above', () => {
	const { doc, ids, round } = sample();
	const below = cmd.addSibling(doc, ids.a1, 'below');
	const above = cmd.addSibling(doc, ids.a1, 'above');
	const kids = round.nodes[ids.aff].kids;
	assert.deepEqual(kids.slice(0, 3), [above, ids.a1, below]);
	checkIntegrity(round);
	doc.undo();
	doc.undo();
	assert.deepEqual(round.nodes[ids.aff].kids, [ids.a1, ids.a2, ids.a3]);
});

test('addChild goes to the next column, stops at the last one, and unfolds the parent', () => {
	const { doc, ids, round } = sample();
	round.nodes[ids.a2].fold = true;
	const kid = cmd.addChild(doc, ids.a2);
	assert.equal(round.nodes[ids.a2].kids[0], kid);
	assert.equal(round.nodes[ids.a2].fold, undefined);
	const d3 = cmd.addChild(doc, ids.c1);
	assert.equal(depthOf(round, d3), 3);
	assert.equal(cmd.addChild(doc, d3), null, 'no column to the right of 2NC');
});

test('addUnderNextParent answers the next argument in the previous column', () => {
	const { doc, ids, round } = sample();
	const made = cmd.addUnderNextParent(doc, ids.b1);
	assert.equal(round.nodes[made].parent, ids.a2);
	assert.equal(cmd.addUnderNextParent(doc, ids.a1), null, 'top-level cells have no parent column');
	assert.equal(round.nodes[cmd.addUnderNextParent(doc, ids.b3)].parent, ids.a3);
	const last = round.nodes[ids.a3].kids[0];
	assert.equal(cmd.addUnderNextParent(doc, last), null, 'a3 is the last argument, nothing after it to answer');
});

test('addUnderNextParent reaches the last parent', () => {
	const { doc, ids, round } = sample();
	const made = cmd.addUnderNextParent(doc, round.nodes[ids.a2].kids[0]);
	assert.equal(round.nodes[made].parent, ids.a3);
});

test('addInColumn builds spacers and deleting the cell removes them again', () => {
	const { doc, ids, round } = sample();
	const before = stableStringify(round.nodes);
	const cell = cmd.addInColumn(doc, ids.aff, 2);
	assert.equal(depthOf(round, cell), 2);
	assert.match(picture(round, ids.aff), /\(spacer\)\n  \(spacer\)\n    $/);
	checkIntegrity(round);
	const focus = cmd.deleteCell(doc, cell);
	assert.equal(stableStringify(round.nodes), before, 'spacer chain is gone');
	assert.equal(focus, ids.a3);
	assert.equal(depthOf(round, cmd.addInColumn(doc, ids.aff, 99)), 3, 'column is clamped');
});

test('deleteCell picks the same next focus as Flower', () => {
	let s = sample();
	assert.equal(cmd.deleteCell(s.doc, s.ids.b2), s.ids.b1, 'sibling above');
	s = sample();
	assert.equal(cmd.deleteCell(s.doc, s.ids.b1), s.ids.b2, 'sibling below when nothing is above');
	s = sample();
	assert.equal(cmd.deleteCell(s.doc, s.ids.b3), s.ids.a2, 'parent when it was the only response');
	s = sample();
	assert.equal(cmd.deleteCell(s.doc, s.ids.a1), s.ids.a2);
	assert.equal(s.round.nodes[s.ids.c1], undefined, 'responses are deleted with it');
});

test('a flow never ends up with zero cells', () => {
	const { doc, ids, round } = build({ flows: [{ name: 'f', cells: ['only'] }] });
	const focus = cmd.deleteCell(doc, ids.only);
	const kids = round.nodes[ids.f].kids;
	assert.equal(kids.length, 1);
	assert.equal(kids[0], focus);
	assert.equal(round.nodes[focus].text, '');
	doc.undo();
	assert.equal(round.nodes[round.nodes[ids.f].kids[0]].text, 'only');
});

test('formatting toggles', () => {
	const { doc, ids, round } = sample();
	cmd.toggleFlag(doc, ids.a1, 'bold');
	cmd.toggleFlag(doc, ids.a1, 'crossed');
	assert.equal(round.nodes[ids.a1].bold, true);
	assert.equal(round.nodes[ids.a1].crossed, true);
	cmd.toggleFlag(doc, ids.a1, 'bold');
	assert.equal(round.nodes[ids.a1].bold, undefined);
	assert.equal(cmd.toggleFlag(doc, ids.a1, 'kids'), false);
	cmd.setHighlight(doc, ids.a1, 2);
	assert.equal(round.nodes[ids.a1].hl, 2);
	cmd.setHighlight(doc, ids.a1, 2);
	assert.equal(round.nodes[ids.a1].hl, undefined, 'same colour again clears it');
});

test('fold is not an undo step and only applies when there is something to fold', () => {
	const { doc, ids, round } = sample();
	assert.equal(cmd.toggleFold(doc, ids.a3), false);
	assert.equal(cmd.toggleFold(doc, ids.a1), true);
	assert.equal(round.nodes[ids.a1].fold, true);
	assert.equal(doc.canUndo(), false);
});

test('extend adds an arrow plus a cell two columns over', () => {
	const { doc, ids, round } = sample();
	const made = cmd.extend(doc, ids.a3);
	assert.equal(depthOf(round, made), 2);
	const arrow = round.nodes[round.nodes[ids.a3].kids[0]];
	assert.equal(arrow.ext, true);
	assert.equal(cmd.extend(doc, ids.a3), null, 'already extended');
	assert.equal(cmd.extend(doc, ids.c1), null, 'no room: 2AC -> 2NC is the last column');
	// a response added afterwards goes below the arrow, and a sibling can never go above it
	const resp = cmd.addChild(doc, ids.a3);
	assert.deepEqual(round.nodes[ids.a3].kids, [arrow.id, resp]);
	const sib = cmd.addSibling(doc, resp, 'above');
	assert.deepEqual(round.nodes[ids.a3].kids, [arrow.id, sib, resp]);
	// deleting the extension cell removes the arrow too
	cmd.deleteCell(doc, made);
	assert.equal(round.nodes[arrow.id], undefined);
	checkIntegrity(round);
});

test('moveSibling reorders within a parent', () => {
	const { doc, ids, round } = sample();
	assert.equal(cmd.moveSibling(doc, ids.a1, 'up'), false);
	assert.equal(cmd.moveSibling(doc, ids.a1, 'down'), true);
	assert.deepEqual(round.nodes[ids.aff].kids, [ids.a2, ids.a1, ids.a3]);
	doc.undo();
	assert.deepEqual(round.nodes[ids.aff].kids, [ids.a1, ids.a2, ids.a3]);
});

test('copy, paste and duplicate keep structure and trim what would fall off the last column', () => {
	const { doc, ids, round } = sample();
	const clip = cmd.copySubtree(doc, ids.a1);
	assert.equal(clip.nodes.length, 4);
	const pasted = cmd.pasteBelow(doc, ids.a3, clip);
	assert.equal(round.nodes[ids.aff].kids[3], pasted);
	assert.equal(round.nodes[pasted].kids.length, 2);
	assert.notEqual(pasted, ids.a1);
	// pasting a 3-deep argument under a column-2 cell loses the part beyond column 4
	const deep = cmd.pasteBelow(doc, ids.c1, clip);
	assert.equal(depthOf(round, deep), 2);
	assert.equal(round.nodes[round.nodes[deep].kids[0]].kids.length, 0);
	checkIntegrity(round);
	const dup = cmd.duplicateCell(doc, ids.a2);
	assert.equal(round.nodes[round.nodes[dup].kids[0]].text, 'b3');
	assert.equal(cmd.pasteBelow(doc, ids.a1, { type: 'other' }), null);
});

test('flows: add from every template of every format', () => {
	for (const key of FORMAT_KEYS) {
		const doc = new Doc(newRound({ format: key }));
		for (const template of FORMATS[key].templates) {
			const { flowId, focus } = cmd.addFlow(doc, template);
			const flow = doc.node(flowId);
			assert.deepEqual(flow.columns, template.columns);
			assert.equal(flow.invert, template.invert);
			assert.equal(doc.node(focus).parent, flowId);
			assert.ok(flow.kids.length >= 1);
		}
		checkIntegrity(doc.round);
		assert.ok(FORMATS[key].speeches.length > 0 && FORMATS[key].speeches.every((s) => s.time > 0 && s.name));
	}
});

test('format details', () => {
	assert.equal(getFormat('nope').name, 'Policy');
	assert.equal(formatHasSwitch('publicForum'), true);
	assert.equal(formatHasSwitch('policy'), false);
	const pf = FORMATS.publicForum.templates[0];
	assert.deepEqual(templateColumns(pf, true), pf.columnsSwitch);
	assert.notEqual(templateColumns(pf, false), pf.columns, 'returns a copy');
	assert.equal(FORMATS.congress.templates[0].columns.length, 50);
	assert.deepEqual(FORMATS.congress.templates[0].columns.slice(0, 4), ['1A', 'Q/1N', 'Q/2A', 'Q/2N']);
	const ld = FORMATS.lincolnDouglas.templates[0];
	const doc = new Doc(newRound());
	const { flowId } = cmd.addFlow(doc, ld);
	assert.deepEqual(doc.node(flowId).kids.map((k) => doc.node(k).ph), ['Value', 'Criterion']);
});

test('flows: rename, move, duplicate, delete', () => {
	const { doc, ids, round } = build({ flows: [{ name: 'one', cells: ['x'] }, { name: 'two', cells: [['y', ['z']]] }] });
	assert.equal(cmd.renameFlow(doc, ids.one, 'renamed'), true);
	assert.equal(cmd.renameFlow(doc, ids.one, 'renamed'), false);
	cmd.moveFlow(doc, ids.two, 0);
	assert.deepEqual(round.flows, [ids.two, ids.one]);
	const dup = cmd.duplicateFlow(doc, ids.two);
	assert.deepEqual(round.flows, [ids.two, dup, ids.one]);
	assert.equal(round.nodes[dup].name, 'two copy');
	assert.equal(picture(round, dup), picture(round, ids.two));
	cmd.deleteFlow(doc, ids.two);
	assert.equal(round.nodes[ids.z], undefined);
	checkIntegrity(round);
	doc.undo();
	assert.equal(round.nodes[ids.z].text, 'z');
});

test('setColumns renames speeches, and removing speeches removes what was in them', () => {
	const { doc, ids, round } = sample();
	assert.equal(cmd.cellsBeyond(doc, ids.aff, 2), 1);
	assert.equal(cmd.setColumns(doc, ids.aff, ['X', 'Y', 'Z', 'W']), 0);
	assert.deepEqual(round.nodes[ids.aff].columns, ['X', 'Y', 'Z', 'W']);
	assert.equal(cmd.setColumns(doc, ids.aff, ['X', 'Y']), 1);
	assert.equal(round.nodes[ids.c1], undefined);
	assert.equal(cmd.setColumns(doc, ids.aff, []), -1);
	doc.undo();
	assert.equal(round.nodes[ids.c1].text, 'c1');
	assert.equal(round.nodes[ids.aff].columns.length, 4);
});

test('keyboard navigation targets', () => {
	const { doc, ids } = sample();
	assert.equal(cmd.navTarget(doc, ids.a1, 'up'), 'title');
	assert.equal(cmd.navTarget(doc, ids.a2, 'up'), ids.a1);
	assert.equal(cmd.navTarget(doc, ids.b2, 'down'), ids.b3);
	assert.equal(cmd.navTarget(doc, ids.c1, 'up'), null);
	assert.equal(cmd.navTarget(doc, ids.b1, 'left'), ids.a1);
	assert.equal(cmd.navTarget(doc, ids.a1, 'left'), 'title');
	assert.equal(cmd.navTarget(doc, ids.a1, 'right'), ids.b1);
	assert.equal(cmd.navTarget(doc, ids.a3, 'right'), null);
	assert.equal(cmd.navTarget(doc, ids.b1, 'next'), ids.b2);
	assert.equal(cmd.navTarget(doc, ids.b2, 'next'), null);
	assert.equal(cmd.navTarget(doc, ids.b2, 'next', { tabReturnsToParent: true }), ids.a1);
	assert.equal(cmd.navTarget(doc, ids.a3, 'next'), null);
	assert.equal(cmd.navTarget(doc, ids.b2, 'prev'), ids.b1);
	assert.equal(cmd.navTarget(doc, ids.b1, 'prev'), ids.a1);
	assert.equal(cmd.navTarget(doc, ids.a1, 'prev'), 'title');
	assert.equal(cmd.firstCell(doc, ids.aff), ids.a1);
});

test('navigation steps over spacers, arrows and folded branches', () => {
	const { doc, ids, round } = build({
		flows: [{ name: 'f', columns: ['1', '2', '3', '4'], cells: [['top', [{ ext: true, kids: ['far'] }, 'near']], { empty: true, kids: ['late'] }] }]
	});
	assert.equal(cmd.navTarget(doc, ids.top, 'right'), ids.far, 'through the arrow to the extension');
	assert.equal(cmd.navTarget(doc, ids.far, 'left'), ids.top);
	assert.equal(cmd.navTarget(doc, ids.late, 'left'), 'title');
	assert.equal(cmd.navTarget(doc, ids.near, 'down'), ids.late);
	round.nodes[ids.top].fold = true;
	assert.equal(cmd.navTarget(doc, ids.top, 'right'), null);
	assert.equal(cmd.firstCell(doc, ids.f), ids.top);
});
