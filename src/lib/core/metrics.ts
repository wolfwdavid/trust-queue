import { FLAG_THRESHOLD, RULES_DATA } from '../data/rules.ts';
import { parseRules, score } from './engine.ts';
import { generate } from './generator.ts';
import type { Event, Label, Metrics, Results, Rule } from './schemas.ts';

export const SWEEP_STEP = 5;

// Compares what the rules did with the hidden class of each event. Counts only: a ratio stays a
// count over its denominator, so nothing is divided and a zero denominator stays visible.
export function measure(
	events: Event[],
	labels: Record<string, Label>,
	rules: Rule[],
	threshold: number
): Results {
	const scored = events.map((event) => {
		const label = labels[event.id];
		if (label !== 'abusive' && label !== 'legitimate') {
			throw new Error(`No class for event ${event.id}.`);
		}
		const { total, fired } = score(event, rules);
		return {
			ref: { id: event.id, type: event.type, score: total },
			abusive: label === 'abusive',
			fired: new Set(fired.map((rule) => rule.ruleId))
		};
	});
	const abusive = scored.filter((item) => item.abusive).length;
	const legitimate = scored.length - abusive;

	// The three numbers for any way of picking events: flagged at a threshold, or fired on by a rule.
	function metrics(picked: (item: (typeof scored)[number]) => boolean): Metrics {
		const hits = scored.filter(picked);
		const truePositives = hits.filter((item) => item.abusive).length;
		return {
			precision: { count: truePositives, of: hits.length },
			recall: { count: truePositives, of: abusive },
			falsePositives: { count: hits.length - truePositives, of: legitimate }
		};
	}

	// The queue's order: score highest first, ties by event id.
	const refs = (wanted: (item: (typeof scored)[number]) => boolean) =>
		scored
			.filter(wanted)
			.map((item) => item.ref)
			.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1));

	const overall = metrics((item) => item.ref.score >= threshold);
	const weights = rules.reduce((sum, rule) => sum + rule.weight, 0);
	const sweep = [];
	for (let at = 0; at <= weights; at += SWEEP_STEP) {
		sweep.push({ threshold: at, ...metrics((item) => item.ref.score >= at) });
	}

	return {
		threshold,
		totals: { events: scored.length, abusive, legitimate, flagged: overall.precision.of },
		overall,
		rules: rules.map((rule) => ({
			ruleId: rule.id,
			name: rule.name,
			...metrics((item) => item.fired.has(rule.id))
		})),
		missed: refs((item) => item.abusive && item.ref.score < threshold),
		falseAlarms: refs((item) => !item.abusive && item.ref.score >= threshold),
		sweep
	};
}

// The fixed experiment: the seeded events, the rule set and the default threshold.
export function measureFixed(): Results {
	const { events, labels } = generate();
	return measure(events, labels, parseRules(RULES_DATA), FLAG_THRESHOLD);
}
