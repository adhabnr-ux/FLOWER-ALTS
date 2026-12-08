// Settings: one flat object, validated key by key so a damaged or foreign file can never put the
// app into a state it does not understand.

import { isObject, clamp } from './util.js';
import { FORMAT_KEYS, DEFAULT_FORMAT } from './formats.js';
import { DEFAULT_SHORTHAND, cleanRules } from './shorthand.js';

export const SETTINGS_SCHEMA = 1;

const SPEC = {
	format: { type: 'enum', values: FORMAT_KEYS, def: DEFAULT_FORMAT },
	theme: { type: 'enum', values: ['system', 'light', 'dark'], def: 'system' },
	hueA: { type: 'int', min: 0, max: 360, def: 212 },
	hueB: { type: 'int', min: 0, max: 360, def: 8 },
	fontSize: { type: 'int', min: 11, max: 24, def: 14 },
	columnWidth: { type: 'int', min: 110, max: 480, def: 190 },
	fitColumns: { type: 'bool', def: false },
	compact: { type: 'bool', def: false },
	enterAlwaysCreates: { type: 'bool', def: false },
	tabReturnsToParent: { type: 'bool', def: false },
	arrowMode: { type: 'enum', values: ['cells', 'caret'], def: 'cells' },
	backspaceDeletesEmpty: { type: 'bool', def: true },
	spellcheck: { type: 'bool', def: false },
	shorthand: { type: 'bool', def: true },
	lineage: { type: 'bool', def: true },
	showToolbar: { type: 'bool', def: true },
	showSidebar: { type: 'bool', def: true },
	showTimers: { type: 'bool', def: true },
	timerSound: { type: 'bool', def: true },
	timerWarn: { type: 'int', min: 0, max: 300, def: 30 },
	sort: { type: 'enum', values: ['modified', 'created', 'title', 'tournament'], def: 'modified' }
};

export const SETTING_KEYS = Object.keys(SPEC);

export function defaultSettings() {
	const out = {};
	for (const key of SETTING_KEYS) out[key] = SPEC[key].def;
	out.shorthandRules = DEFAULT_SHORTHAND.map((r) => ({ ...r }));
	return out;
}

function coerce(spec, value) {
	if (spec.type === 'bool') return typeof value === 'boolean' ? value : spec.def;
	if (spec.type === 'enum') return spec.values.includes(value) ? value : spec.def;
	if (spec.type === 'int') return typeof value === 'number' && Number.isFinite(value) ? clamp(Math.round(value), spec.min, spec.max) : spec.def;
	return spec.def;
}

/** Any value -> a complete, valid settings object. Unknown keys are dropped. */
export function sanitizeSettings(raw) {
	const out = defaultSettings();
	if (!isObject(raw)) return out;
	for (const key of SETTING_KEYS) {
		if (Object.prototype.hasOwnProperty.call(raw, key)) out[key] = coerce(SPEC[key], raw[key]);
	}
	if (Array.isArray(raw.shorthandRules)) out.shorthandRules = cleanRules(raw.shorthandRules);
	return out;
}

/** Apply a partial change and return the new, validated settings. */
export function updateSettings(settings, patch) {
	return sanitizeSettings({ ...settings, ...patch });
}

export function settingsFile(settings) {
	return { app: 'petal', type: 'settings', schema: SETTINGS_SCHEMA, settings: sanitizeSettings(settings) };
}

export function isSettingsFile(data) {
	return isObject(data) && data.app === 'petal' && data.type === 'settings' && isObject(data.settings);
}

export function settingRange(key) {
	const spec = SPEC[key];
	return spec && spec.type === 'int' ? { min: spec.min, max: spec.max, def: spec.def } : null;
}

/** 'light' or 'dark' for a theme setting, given whether the system prefers dark. */
export function resolveTheme(theme, systemDark) {
	if (theme === 'light' || theme === 'dark') return theme;
	return systemDark ? 'dark' : 'light';
}
