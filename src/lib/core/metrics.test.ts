import { describe, expect, it } from 'vitest';
import { measure, SWEEP_STEP } from './metrics.ts';
import { ResultsSchema, type Event, type Label, type Rule } from './schemas.ts';

// A case small enough to work out by hand. Two rules:
//   R1 "risky"    ipRisk >= 70       weight 10
//   R2 "mismatch" geoMismatch = 1    weight 5
// Threshold 10.
//
//   id  ipRisk geo  R1  R2  score  class       flagged (score >= 10)
//   e1    90    1   yes yes   15   abusive     yes
//   e2    10    1   no  yes    5   abusive     no   -> missed
//   e3    10    1   no  yes    5   abusive     no   -> missed
//   e4    80    0   yes no    10   legitimate  yes  -> false alarm
//   e5    70    1   yes yes   15   legitimate  yes  -> false alarm
//   e6     0    0   no  no     0   legitimate  no
//
// Totals: 6 events, 3 abusive (e1 e2 e3), 3 legitimate (e4 e5 e6), 3 flagged (e1 e4 e5).
// Overall: flagged e1 e4 e5, of which abusive e1.
//   precision 1 of 3, recall 1 of 3, false positives 2 of 3.
// R1 fires on e1 e4 e5 (abusive: e1):       precision 1 of 3, recall 1 of 3, false positives 2 of 3.
// R2 fires on e1 e2 e3 e5 (abusive: e1 e2 e3): precision 3 of 4, recall 3 of 3, false positives 1 of 3.
// Missed, score then id: e2 (5), e3 (5). False alarms, score then id: e5 (15), e4 (10).
// Sweep, 0 to 15 (the sum of the weights) in steps of 5:
//    0: all six flagged             precision 3 of 6, recall 3 of 3, false positives 3 of 3
//    5: e1 e2 e3 e4 e5              precision 3 of 5, recall 3 of 3, false positives 2 of 3
//   10: e1 e4 e5                    precision 1 of 3, recall 1 of 3, false positives 2 of 3
//   15: e1 e5                       precision 1 of 2, recall 1 of 3, false positives 1 of 3

function event(id: string, ipRisk: number, geoMismatch: number): Event {
	return {
		id,
		type: 'signup',
		fields: {
			ipRisk,
			deviceAccounts: 0,
			attemptsLastHour: 0,
			emailAgeDays: 0,
			geoMismatch,
			amountCents: 0,
			linkCount: 0,
			disposableEmail: 0
		}
	};
}

// Deliberately not in id order, so the ordering of the two lists is the code's doing.
const EVENTS = [
	event('e5', 70, 1),
	event('e3', 10, 1),
	event('e1', 90, 1),
	event('e6', 0, 0),
	event('e2', 10, 1),
	event('e4', 80, 0)
];

const LABELS: Record<string, Label> = {
	e1: 'abusive',
	e2: 'abusive',
	e3: 'abusive',
	e4: 'legitimate',
	e5: 'legitimate',
	e6: 'legitimate'
};

const R1: Rule = { id: 'r1', name: 'risky', field: 'ipRisk', op: 'gte', threshold: 70, weight: 10 };
const R2: Rule = { id: 'r2', name: 'mismatch', field: 'geoMismatch', op: 'eq', threshold: 1, weight: 5 };
// Fires on nothing: every amount in the case is 0.
const R3: Rule = { id: 'r3', name: 'never', field: 'amountCents', op: 'gte', threshold: 1, weight: 5 };

const r = (count: number, of: number) => ({ count, of });

describe('measure, on the hand-computed case', () => {
	const results = measure(EVENTS, LABELS, [R1, R2], 10);

	it('counts the totals', () => {
		expect(results.threshold).toBe(10);
		expect(results.totals).toEqual({ events: 6, abusive: 3, legitimate: 3, flagged: 3 });
		expect(results.overall.precision.of).toBe(results.totals.flagged);
	});

	it('gives the overall precision, recall and false positives', () => {
		expect(results.overall).toEqual({
			precision: r(1, 3),
			recall: r(1, 3),
			falsePositives: r(2, 3)
		});
	});

	it('gives each rule its own precision, recall and false positives', () => {
		expect(results.rules).toEqual([
			{ ruleId: 'r1', name: 'risky', precision: r(1, 3), recall: r(1, 3), falsePositives: r(2, 3) },
			{ ruleId: 'r2', name: 'mismatch', precision: r(3, 4), recall: r(3, 3), falsePositives: r(1, 3) }
		]);
	});

	it('lists the missed and the false alarms, score first, then id', () => {
		expect(results.missed).toEqual([
			{ id: 'e2', type: 'signup', score: 5 },
			{ id: 'e3', type: 'signup', score: 5 }
		]);
		expect(results.falseAlarms).toEqual([
			{ id: 'e5', type: 'signup', score: 15 },
			{ id: 'e4', type: 'signup', score: 10 }
		]);
	});

	it('sweeps the threshold from 0 to the sum of the weights', () => {
		expect(SWEEP_STEP).toBe(5);
		expect(results.sweep).toEqual([
			{ threshold: 0, precision: r(3, 6), recall: r(3, 3), falsePositives: r(3, 3) },
			{ threshold: 5, precision: r(3, 5), recall: r(3, 3), falsePositives: r(2, 3) },
			{ threshold: 10, precision: r(1, 3), recall: r(1, 3), falsePositives: r(2, 3) },
			{ threshold: 15, precision: r(1, 2), recall: r(1, 3), falsePositives: r(1, 3) }
		]);
		const { threshold, ...atDefault } = results.sweep[2];
		expect(threshold).toBe(results.threshold);
		expect(atDefault).toEqual(results.overall);
	});

	it('parses with the results schema', () => {
		expect(ResultsSchema.parse(results)).toEqual(results);
	});
});

describe('measure, zero denominators', () => {
	function plain(results: unknown) {
		const text = JSON.stringify(results);
		expect(text).not.toMatch(/null|NaN|\./);
		expect(() => ResultsSchema.parse(results)).not.toThrow();
	}

	it('a rule that fires on nothing has precision 0 of 0', () => {
		const results = measure(EVENTS, LABELS, [R1, R2, R3], 10);
		expect(results.rules[2]).toEqual({
			ruleId: 'r3',
			name: 'never',
			precision: r(0, 0),
			recall: r(0, 3),
			falsePositives: r(0, 3)
		});
		// The sum of the weights is now 20, and no event scores 20.
		expect(results.sweep.map((entry) => entry.threshold)).toEqual([0, 5, 10, 15, 20]);
		expect(results.sweep[4].precision).toEqual(r(0, 0));
		plain(results);
	});

	it('with no abusive event, every recall has denominator 0', () => {
		const labels = Object.fromEntries(EVENTS.map((e) => [e.id, 'legitimate' as const]));
		const results = measure(EVENTS, labels, [R1, R2], 10);
		expect(results.totals).toEqual({ events: 6, abusive: 0, legitimate: 6, flagged: 3 });
		for (const entry of [results.overall, ...results.rules, ...results.sweep]) {
			expect(entry.recall).toEqual(r(0, 0));
		}
		expect(results.missed).toEqual([]);
		expect(results.falseAlarms).toHaveLength(3);
		plain(results);
	});

	it('a threshold above every score has precision 0 of 0', () => {
		const results = measure(EVENTS, LABELS, [R1, R2], 20);
		expect(results.totals.flagged).toBe(0);
		expect(results.overall).toEqual({
			precision: r(0, 0),
			recall: r(0, 3),
			falsePositives: r(0, 3)
		});
		expect(results.missed).toHaveLength(3);
		expect(results.falseAlarms).toEqual([]);
		plain(results);
	});

	it('refuses an event with no class', () => {
		expect(() => measure(EVENTS, { e1: 'abusive' }, [R1, R2], 10)).toThrow();
	});
});
