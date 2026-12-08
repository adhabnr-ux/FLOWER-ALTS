// A small sample round, so a first-time user has something real to look at and edit.

import { newRound, makeFlow, makeCell } from './model.js';
import { getFormat } from './formats.js';

function addTree(round, parentId, spec) {
	const [props, kids] = Array.isArray(spec) ? spec : [spec, []];
	const cell = makeCell({ ...(typeof props === 'string' ? { text: props } : props), parent: parentId });
	round.nodes[cell.id] = cell;
	round.nodes[parentId].kids.push(cell.id);
	for (const kid of kids || []) addTree(round, cell.id, kid);
	return cell.id;
}

export function sampleRound() {
	const round = newRound({ format: 'policy' });
	const format = getFormat('policy');
	round.title = 'Sample round — try editing it';
	round.meta.tournament = 'Practice';
	round.meta.round = 'R1';
	round.meta.opponent = 'Sample HS';
	round.meta.side = 'Aff';
	round.meta.tags = ['sample'];
	round.notes = 'Notes for the round go here: judge preferences, prep reminders, what to say in the 2AR.';

	const adv = makeFlow({ name: 'Adv 1: Grid', columns: format.templates[0].columns, invert: false });
	round.nodes[adv.id] = adv;
	round.flows.push(adv.id);
	addTree(round, adv.id, [
		{ text: 'Grid fails now → blackouts', bold: true },
		[
			['Status quo upgrades solve - $20bn passed', [[{ text: 'Money is not spent until 2031 - our ev is newer', hl: 1 }, [['No answer to "already obligated"']]]]],
			[{ text: 'Blackouts are regional, not cascading', crossed: true }, []]
		]
	]);
	addTree(round, adv.id, ['Blackouts kill the economy', [[{ ext: true }, [['Extend: dropped by the 1NC, this is the impact']]]]]);
	addTree(round, adv.id, ['Plan modernizes transmission', [['Plan takes a decade to build', []]]]);

	const da = makeFlow({ name: 'Spending DA', columns: format.templates[1].columns, invert: true });
	round.nodes[da.id] = da;
	round.flows.push(da.id);
	addTree(round, da.id, ['Uniqueness: deficit is stable now', [['Non-unique - omnibus just passed', [['Omnibus was already priced in']]]]]);
	addTree(round, da.id, ['Link: plan costs $400bn', [['Link turn - plan pays for itself by 2035', []], ['No link - funded by user fees', []]]]);
	addTree(round, da.id, [{ text: 'Impact: debt crisis → recession', hl: 3 }, []]);
	addTree(round, da.id, [{ empty: true }, [['2AC add-on: case outweighs on timeframe']]]);

	const now = new Date().toISOString();
	round.created = now;
	round.modified = now;
	return round;
}
