// Working out what a file or pasted text is, and turning it into something Petal can open.
// Nothing here touches the DOM or storage, so it is covered by the unit tests.

import { isObject } from './util.js';
import { sanitizeRound } from './model.js';
import { looksLikeFlower, looksLikeFlowerSettings, fromFlower, fromFlowerSettings } from './flower.js';
import { isBackup } from './storage.js';
import { isSettingsFile, sanitizeSettings } from './settings.js';
import { extractShareCode, decodeShare } from './codec.js';

export const MAX_IMPORT_BYTES = 64_000_000;

/** 'backup' | 'settings' | 'flowerSettings' | 'round' | 'flower' | null */
export function classify(data) {
	if (isBackup(data)) return 'backup';
	if (isSettingsFile(data)) return 'settings';
	if (looksLikeFlowerSettings(data)) return 'flowerSettings';
	if (isObject(data) && Array.isArray(data.flows) && isObject(data.nodes) && !('root' in data.nodes && isObject(data.nodes.root) && isObject(data.nodes.root.value))) return 'round';
	if (looksLikeFlower(data)) return 'flower';
	return null;
}

/** Text from a file or the clipboard -> parsed data. Accepts JSON, a share code, or a share link. */
export async function parseImportText(text) {
	if (typeof text !== 'string' || !text.trim()) throw new Error('There is nothing to import.');
	const trimmed = text.replace(/^﻿/, '').trim();
	if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
		try {
			return JSON.parse(trimmed);
		} catch {
			throw new Error('That file is not valid JSON, so it is not a Petal or Flower file.');
		}
	}
	if (extractShareCode(trimmed)) return decodeShare(trimmed);
	throw new Error('That is not a Petal file, a Flower file, or a share code.');
}

function baseName(filename) {
	return String(filename || '').replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim();
}

/**
 * Turn parsed data into an import plan:
 *   { kind: 'round', round, from: 'petal' | 'flower' }
 *   { kind: 'backup', data }
 *   { kind: 'settings', settings (partial), from: 'petal' | 'flower' }
 * Throws a readable Error when the data is none of these.
 */
export function planImport(data, opts = {}) {
	const kind = classify(data);
	if (kind === 'backup') return { kind: 'backup', data };
	if (kind === 'settings') return { kind: 'settings', settings: sanitizeSettings(data.settings), from: 'petal' };
	if (kind === 'flowerSettings') return { kind: 'settings', settings: fromFlowerSettings(data), from: 'flower' };
	if (kind === 'round') {
		let round;
		try {
			round = sanitizeRound(data);
		} catch {
			throw new Error('That Petal file is damaged and could not be read.');
		}
		return { kind: 'round', round, from: 'petal' };
	}
	if (kind === 'flower') {
		let round;
		try {
			round = fromFlower(data, { format: opts.format, title: baseName(opts.filename) });
		} catch {
			throw new Error('That Flower file is damaged and could not be read.');
		}
		if (!round.flows.length) throw new Error('That Flower file has no flows in it.');
		return { kind: 'round', round, from: 'flower' };
	}
	throw new Error('That is not a Petal file, a Flower file, or a share code.');
}
