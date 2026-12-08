// What a file or pasted text turns into, and how keys map to commands.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { classify, parseImportText, planImport, MAX_IMPORT_BYTES } from '../../src/js/importer.js';
import { exportRound } from '../../src/js/model.js';
import { toFlower } from '../../src/js/flower.js';
import { encodeShare, shareLink } from '../../src/js/codec.js';
import { settingsFile, defaultSettings } from '../../src/js/settings.js';
import { memoryBackend, Store } from '../../src/js/storage.js';
import { comboOf, buildCommands, buildKeymap } from '../../src/js/actions.js';
import { build, picture } from './helpers.mjs';

const fixture = (name) => readFileSync(new URL('../fixtures/' + name, import.meta.url), 'utf8');

function sample() {
	return build({ title: 'Quarters', flows: [{ name: 'Adv', cells: [['claim', ['answer']], 'second'] }] });
}

test('classify tells the file kinds apart', async () => {
	const { round } = sample();
	assert.equal(classify(exportRound(round)), 'round');
	assert.equal(classify(toFlower(round)), 'flower');
	assert.equal(classify(JSON.parse(fixture('flower-v1.json'))), 'flower');
	assert.equal(classify(JSON.parse(fixture('flower-v0-calzone.json'))), 'flower');
	assert.equal(classify(settingsFile(defaultSettings())), 'settings');
	const store = new Store(memoryBackend());
	await store.putRound(round);
	assert.equal(classify(await store.exportBackup(defaultSettings())), 'backup');
	for (const junk of [null, 42, 'text', [1, 2], [{}], {}, { flows: [] }, { nodes: {} }, { flows: 'x', nodes: {} }]) assert.equal(classify(junk), null, JSON.stringify(junk));
	// an empty list is what old Flower saved with no flows open; importing it says so
	assert.equal(classify([]), 'flower');
	assert.throws(() => planImport([]), /no flows/);
});

test('parseImportText reads JSON, share codes and share links, and explains what it cannot read', async () => {
	const { round } = sample();
	const json = JSON.stringify(exportRound(round));
	assert.deepEqual(await parseImportText(json), JSON.parse(json));
	assert.deepEqual(await parseImportText('﻿  ' + json + '\n'), JSON.parse(json), 'a byte-order mark and spaces are ignored');
	const code = await encodeShare(exportRound(round));
	assert.equal((await parseImportText(code)).title, 'Quarters');
	assert.equal((await parseImportText('look at this: ' + shareLink('https://example.org/petal/#/r/abc', code) + ' !')).title, 'Quarters');
	await assert.rejects(parseImportText(''), /nothing to import/);
	await assert.rejects(parseImportText('   '), /nothing to import/);
	await assert.rejects(parseImportText(null), /nothing to import/);
	await assert.rejects(parseImportText('{ nope'), /not valid JSON/);
	await assert.rejects(parseImportText('hello there'), /not a Petal file, a Flower file, or a share code/);
	await assert.rejects(parseImportText('petal1.@@@'), /./);
	assert.ok(MAX_IMPORT_BYTES >= 1_000_000);
});

test('planImport: Petal rounds keep their identity, Flower files become new rounds', () => {
	const { round } = sample();
	const petal = planImport(exportRound(round));
	assert.equal(petal.kind, 'round');
	assert.equal(petal.from, 'petal');
	assert.equal(petal.round.id, round.id);
	assert.equal(picture(petal.round, petal.round.flows[0]), picture(round, round.flows[0]));

	const flower = planImport(toFlower(round), { filename: 'State_finals_R3.json', format: 'ld' });
	assert.equal(flower.kind, 'round');
	assert.equal(flower.from, 'flower');
	assert.equal(flower.round.title, 'State finals R3');
	assert.equal(flower.round.meta.format, 'ld');
	assert.notEqual(flower.round.id, round.id);
	assert.equal(picture(flower.round, flower.round.flows[0]), picture(round, round.flows[0]));

	const old = planImport(JSON.parse(fixture('flower-v0-calzone.json')), {});
	assert.equal(old.from, 'flower');
	assert.ok(old.round.flows.length >= 1);
});

test('planImport: backups, settings, and things that are neither', async () => {
	const { round } = sample();
	const store = new Store(memoryBackend());
	await store.putRound(round);
	const backup = await store.exportBackup(defaultSettings());
	assert.equal(planImport(backup).kind, 'backup');
	assert.equal(planImport(backup).data, backup);

	const mine = planImport(settingsFile({ ...defaultSettings(), fontSize: 18, theme: 'dark' }));
	assert.deepEqual([mine.kind, mine.from, mine.settings.fontSize, mine.settings.theme], ['settings', 'petal', 18, 'dark']);
	// a settings file cannot smuggle in values outside the allowed ranges
	const wild = planImport({ ...settingsFile(defaultSettings()), settings: { fontSize: 9999, theme: 'neon', hueA: -5, extra: '<script>' } });
	assert.ok(wild.settings.fontSize <= 24);
	assert.equal(wild.settings.theme, defaultSettings().theme);
	assert.equal('extra' in wild.settings, false);

	assert.throws(() => planImport({ hello: 'world' }), /not a Petal file, a Flower file, or a share code/);
	assert.throws(() => planImport(null), /not a Petal file/);
	// a Flower file with no flows in it
	assert.throws(() => planImport({ version: 1, sideDocText: '', nodes: { root: { value: { tag: 'root' }, level: -1, parent: null, children: [] } } }), /no flows/);
});

// ---- keys ------------------------------------------------------------------------------------

const key = (key, code, mods = {}) => ({ key, code, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods });

test('comboOf names key presses the same way on every keyboard', () => {
	// Windows / Linux: Ctrl is the modifier
	assert.equal(comboOf(key('k', 'KeyK', { ctrlKey: true }), false), 'Mod+K');
	assert.equal(comboOf(key('Z', 'KeyZ', { ctrlKey: true, shiftKey: true }), false), 'Mod+Shift+Z');
	assert.equal(comboOf(key('Enter', 'Enter', { altKey: true, shiftKey: true }), false), 'Alt+Shift+Enter');
	assert.equal(comboOf(key('ArrowDown', 'ArrowDown', { ctrlKey: true, altKey: true }), false), 'Mod+Alt+Down');
	assert.equal(comboOf(key('Escape', 'Escape'), false), 'Esc');
	assert.equal(comboOf(key('F2', 'F2'), false), 'F2');
	assert.equal(comboOf(key(',', 'Comma', { ctrlKey: true }), false), 'Mod+,');
	assert.equal(comboOf(key('?', 'Slash', { ctrlKey: true, shiftKey: true }), false), 'Mod+Shift+/');
	assert.equal(comboOf(key(' ', 'Space', { ctrlKey: true }), false), 'Mod+Space');
	// a Mac: Command is the modifier, Control is its own key, and Alt changes the letter typed
	assert.equal(comboOf(key('k', 'KeyK', { metaKey: true }), true), 'Mod+K');
	assert.equal(comboOf(key('l', 'KeyL', { ctrlKey: true }), true), 'Ctrl+L');
	assert.equal(comboOf(key('˙', 'KeyH', { altKey: true }), true), 'Alt+H', 'Option+H types a dot accent on a Mac');
	assert.equal(comboOf(key('¡', 'Digit1', { altKey: true }), true), 'Alt+1');
	// a layout where the letters are elsewhere (Dvorak: the key labelled K is in the V position)
	assert.equal(comboOf(key('k', 'KeyV', { ctrlKey: true }), false), 'Mod+K');
	// modifier keys on their own are not combos
	for (const name of ['Control', 'Meta', 'Alt', 'Shift', 'AltGraph']) assert.equal(comboOf(key(name, name + 'Left', { ctrlKey: name === 'Control' }), false), '');
});

test('every command is well formed and no two share a key', () => {
	for (const mac of [false, true]) {
		const commands = buildCommands({ editor: null });
		const ids = new Set();
		const seen = new Map();
		for (const c of commands) {
			assert.ok(c.id && c.title && c.group && typeof c.run === 'function', 'complete: ' + c.id);
			assert.ok(!ids.has(c.id), 'unique id: ' + c.id);
			ids.add(c.id);
			if (!c.keys) continue;
			for (const combo of c.keys.split(' / ')) {
				const resolved = !mac && combo.startsWith('Ctrl+') ? 'Mod+' + combo.slice(5) : combo;
				assert.ok(!seen.has(resolved), `${resolved} is bound to both ${seen.get(resolved)} and ${c.id}` + (mac ? ' on a Mac' : ''));
				seen.set(resolved, c.id);
			}
		}
		const map = buildKeymap(commands, mac);
		assert.equal(map.get('Mod+K'), 'app.palette');
		assert.equal(map.get('Mod+Z'), 'edit.undo');
		assert.equal(map.get('Mod+Y'), 'edit.redo');
		assert.equal(map.get('Alt+N'), 'flow.new0');
		assert.equal(map.get(mac ? 'Ctrl+N' : 'Mod+N'), 'flow.new0');
		assert.equal(map.has('Mod+B'), false, 'cell keys are handled by the grid, not globally');
		// commands that need a round say so when none is open
		for (const c of commands) if (c.id.startsWith('cell.') || c.id.startsWith('flow.')) assert.equal(c.when(), false, c.id);
	}
});
