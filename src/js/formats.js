// Debate formats: which sheets a round usually has, the speech order (columns) on each, and speech times.
// Speech names and times are the published rules of each event.

const MIN = 60_000;

function sp(name, minutes, side) {
	return { name, time: Math.round(minutes * MIN), side };
}

/**
 * templates: one button per entry in the "new flow" bar.
 *   columns        speeches, left to right
 *   columnsSwitch  speeches when the second team speaks first (Public Forum coin flip)
 *   invert         false: first column is side A (aff/pro). true: first column is side B (neg/con)
 *   starters       placeholder text for the first cells
 * speeches: the timer's speech list. side 'a' | 'b' | null (shared, e.g. crossfire)
 * prep: prep time per team in ms (0 = none)
 */
export const FORMATS = {
	policy: {
		name: 'Policy',
		sides: ['Aff', 'Neg'],
		templates: [
			{ name: 'aff', columns: ['1AC', '1NC', '2AC', '2NC/1NR', '1AR', '2NR', '2AR'], invert: false },
			{ name: 'neg', columns: ['1NC', '2AC', '2NC/1NR', '1AR', '2NR', '2AR'], invert: true }
		],
		speeches: [
			sp('1AC', 8, 'a'), sp('CX', 3, 'b'), sp('1NC', 8, 'b'), sp('CX', 3, 'a'),
			sp('2AC', 8, 'a'), sp('CX', 3, 'b'), sp('2NC', 8, 'b'), sp('CX', 3, 'a'),
			sp('1NR', 5, 'b'), sp('1AR', 5, 'a'), sp('2NR', 5, 'b'), sp('2AR', 5, 'a')
		],
		prep: 8 * MIN
	},
	publicForum: {
		name: 'Public Forum',
		sides: ['Pro', 'Con'],
		templates: [
			{
				name: 'aff',
				columns: ['AC', 'NC', 'AR', 'NR', 'AS', 'NS', 'AFF', 'NFF'],
				columnsSwitch: ['AC', 'NR', 'AR', 'NS', 'AS', 'NFF', 'AFF'],
				invert: false
			},
			{
				name: 'neg',
				columns: ['NC', 'AR', 'NR', 'AS', 'NS', 'AFF', 'NFF'],
				columnsSwitch: ['NC', 'AC', 'NR', 'AR', 'NS', 'AS', 'NFF', 'AFF'],
				invert: true
			}
		],
		speeches: [
			sp('AC', 4, 'a'), sp('NC', 4, 'b'), sp('CX', 3, null), sp('AR', 4, 'a'), sp('NR', 4, 'b'),
			sp('CX', 3, null), sp('AS', 3, 'a'), sp('NS', 3, 'b'), sp('GCX', 3, null),
			sp('AFF', 2, 'a'), sp('NFF', 2, 'b')
		],
		prep: 3 * MIN
	},
	lincolnDouglas: {
		name: 'Lincoln-Douglas',
		sides: ['Aff', 'Neg'],
		templates: [
			{ name: 'aff', columns: ['AC', 'NR', '1AR', '2NR', '2AR'], starters: ['Value', 'Criterion'], invert: false },
			{ name: 'neg', columns: ['NC', '1AR', '2NR', '2AR'], starters: ['Value', 'Criterion'], invert: true }
		],
		speeches: [
			sp('AC', 6, 'a'), sp('CX', 3, 'b'), sp('NC', 7, 'b'), sp('CX', 3, 'a'),
			sp('1AR', 4, 'a'), sp('NR', 6, 'b'), sp('2AR', 3, 'a')
		],
		prep: 4 * MIN
	},
	lincolnDouglasCircuit: {
		name: 'Lincoln-Douglas (TOC circuit)',
		sides: ['Aff', 'Neg'],
		templates: [
			{ name: 'aff', columns: ['AC', 'NR', '1AR', '2NR', '2AR'], invert: false },
			{ name: 'neg', columns: ['NC', '1AR', '2NR', '2AR'], invert: true },
			{ name: '1ar', columns: ['1AR', '2NR', '2AR'], invert: false },
			{ name: '2nr', columns: ['2NR', '2AR'], invert: true }
		],
		speeches: [
			sp('AC', 6, 'a'), sp('CX', 3, 'b'), sp('NC', 7, 'b'), sp('CX', 3, 'a'),
			sp('1AR', 4, 'a'), sp('NR', 6, 'b'), sp('2AR', 3, 'a')
		],
		prep: 5 * MIN
	},
	congress: {
		name: 'Congress',
		sides: ['Aff', 'Neg'],
		templates: [{ name: 'bill', columns: congressColumns(25), invert: false }],
		speeches: [sp('Speech', 3, null), sp('Questioning', 1, null), sp('Authorship', 3, 'a'), sp('Authorship Q', 2, null)],
		prep: 0
	},
	worldSchools: {
		name: 'World Schools',
		sides: ['Prop', 'Opp'],
		templates: [
			{ name: 'prop', columns: ['P1', 'O1', 'P2', 'O2', 'PW', 'OW', 'OR', 'PR'], invert: false },
			{ name: 'opp', columns: ['O1', 'P2', 'O2', 'PW', 'OW', 'OR', 'PR'], invert: true }
		],
		speeches: [
			sp('P1', 8, 'a'), sp('O1', 8, 'b'), sp('P2', 8, 'a'), sp('O2', 8, 'b'),
			sp('PW', 8, 'a'), sp('OW', 8, 'b'), sp('OR', 4, 'b'), sp('PR', 4, 'a')
		],
		prep: 0
	},
	bigQuestions: {
		name: 'Big Questions',
		sides: ['Aff', 'Neg'],
		templates: [
			{ name: 'aff', columns: ['AC', 'NC', 'ARb', 'NRb', 'A3', 'N3', 'ARt', 'NRt'], invert: false },
			{ name: 'neg', columns: ['NC', 'ARb', 'NRb', 'A3', 'N3', 'ARt', 'NRt'], invert: true }
		],
		speeches: [
			sp('AC', 5, 'a'), sp('NC', 5, 'b'), sp('QS', 3, null), sp('ARb', 4, 'a'), sp('NRb', 4, 'b'),
			sp('QS', 3, null), sp('A3', 3, 'a'), sp('N3', 3, 'b'), sp('ARt', 3, 'a'), sp('NRt', 3, 'b')
		],
		prep: 3 * MIN
	},
	spar: {
		name: 'SPAR',
		sides: ['Pro', 'Con'],
		templates: [
			{ name: 'pro', columns: ['PC', 'CC', 'PR', 'CR'], invert: false },
			{ name: 'con', columns: ['CC', 'PR', 'CR'], invert: true }
		],
		speeches: [
			sp('Prep', 2, null), sp('PC', 2, 'a'), sp('CC', 2, 'b'), sp('CX', 4, null), sp('PR', 2, 'a'), sp('CR', 2, 'b')
		],
		prep: 0
	},
	parli: {
		name: 'Parliamentary',
		sides: ['Gov', 'Opp'],
		templates: [
			{ name: 'pro', columns: ['1PC', '1OC', '2PC', '2OC/OR', 'PR'], invert: false },
			{ name: 'opp', columns: ['1OC', '2PC', '2OC/OR', 'PR'], invert: true }
		],
		speeches: [
			sp('1PC', 7, 'a'), sp('1OC', 8, 'b'), sp('2PC', 8, 'a'), sp('2OC', 8, 'b'), sp('OR', 4, 'b'), sp('PR', 5, 'a')
		],
		prep: 0
	},
	classic: {
		name: 'Classic',
		sides: ['Aff', 'Neg'],
		templates: [
			{ name: 'aff', columns: ['AC', 'NC/1NR', '1AR', '2NR', '2AR', 'NS', 'AS'], invert: false },
			{ name: 'neg', columns: ['NC/1NR', '1AR', '2NR', '2AR', 'AS', 'NS'], invert: true }
		],
		speeches: [
			sp('AC', 6, 'a'), sp('CX', 3, 'b'), sp('NC', 6, 'b'), sp('CX', 3, 'a'), sp('1NR', 5, 'b'), sp('CX', 3, 'a'),
			sp('1AR', 7, 'a'), sp('CX', 3, 'b'), sp('2NR', 6, 'b'), sp('2AR', 4, 'a'), sp('NS', 3, 'b'), sp('AS', 3, 'a')
		],
		prep: 2 * MIN
	},
	britishParliamentary: {
		name: 'British Parliamentary',
		sides: ['Gov', 'Opp'],
		templates: [
			{ name: 'OG', columns: ['PM', 'LO', 'DPM', 'DLO', 'MG', 'MO', 'GW', 'CW'], invert: false },
			{ name: 'OO', columns: ['LO', 'DPM', 'DLO', 'MG', 'MO', 'GW', 'CW'], invert: true },
			{ name: 'CG', columns: ['MG', 'MO', 'GW', 'CW'], invert: false },
			{ name: 'CO', columns: ['MO', 'GW', 'CW'], invert: true }
		],
		speeches: [
			sp('PM', 7, 'a'), sp('LO', 7, 'b'), sp('DPM', 7, 'a'), sp('DLO', 7, 'b'),
			sp('MG', 7, 'a'), sp('MO', 7, 'b'), sp('GW', 7, 'a'), sp('CW', 7, 'b')
		],
		prep: 0
	},
	ippf: {
		name: 'IPPF',
		sides: ['Aff', 'Neg'],
		templates: [
			{ name: 'aff', columns: ['A1', 'N1', 'A2', 'N2', 'AR', 'NR'], invert: false },
			{ name: 'neg', columns: ['N1', 'A2', 'N2', 'AR', 'NR'], invert: true }
		],
		speeches: [
			sp('A1', 5, 'a'), sp('N1', 5, 'b'), sp('Break', 1.5, null), sp('A2', 5, 'a'), sp('N2', 5, 'b'),
			sp('ACX', 1, 'a'), sp('NCX', 1, 'b'), sp('AR', 5, 'a'), sp('NR', 5, 'b')
		],
		prep: 0
	}
};

export const FORMAT_KEYS = Object.keys(FORMATS);
export const DEFAULT_FORMAT = 'policy';

function congressColumns(pairs) {
	const cols = ['1A'];
	for (let i = 1; i <= pairs; i++) {
		cols.push('Q/' + i + 'N');
		if (i < pairs) cols.push('Q/' + (i + 1) + 'A');
	}
	return cols;
}

export function getFormat(key) {
	return FORMATS[key] || FORMATS[DEFAULT_FORMAT];
}

/** Columns for a template, honouring the "second team speaks first" switch when the format has one. */
export function templateColumns(template, switched) {
	return (switched && template.columnsSwitch ? template.columnsSwitch : template.columns).slice();
}

export function formatHasSwitch(key) {
	return getFormat(key).templates.some((t) => Array.isArray(t.columnsSwitch));
}
