import { readFileSync, writeFileSync } from 'node:fs';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { RULES_DATA } from '../data/rules.ts';
import { measureFixed } from './metrics.ts';
import { ResultsSchema, type Results } from './schemas.ts';

const file = fileURLToPath(new URL('../data/results.json', import.meta.url));
const committed = () => JSON.parse(readFileSync(file, 'utf8')) as Results;

describe('committed results file', () => {
	it('equals a fresh run of the generator, the rules and the metrics', () => {
		const fresh = measureFixed();
		// Regenerate with UPDATE_RESULTS=1 pnpm test. The file is never edited by hand.
		if (process.env.UPDATE_RESULTS) {
			writeFileSync(file, JSON.stringify(fresh, null, '\t') + '\n');
		}
		expect(fresh).toEqual(committed());
	});

	it('has the shape of a result, one entry per rule, over all 600 events', () => {
		const results = committed();
		expect(() => ResultsSchema.parse(results)).not.toThrow();
		expect(results.rules.map((rule) => rule.ruleId)).toEqual(RULES_DATA.map((rule) => rule.id));
		expect(results.rules).toHaveLength(8);
		expect(results.totals.events).toBe(600);
		expect(results.totals.abusive + results.totals.legitimate).toBe(600);
	});

	// No expected value is written here: only that the numbers agree with each other.
	it('is consistent with itself', () => {
		const { threshold, totals, overall, missed, falseAlarms, sweep } = committed();
		expect(overall.precision.of).toBe(totals.flagged);
		expect(overall.precision.count + overall.falsePositives.count).toBe(totals.flagged);
		expect(overall.recall.count + missed.length).toBe(totals.abusive);
		expect(falseAlarms.length).toBe(overall.falsePositives.count);
		for (const entry of missed) expect(entry.score).toBeLessThan(threshold);
		for (const entry of falseAlarms) expect(entry.score).toBeGreaterThanOrEqual(threshold);
		expect(sweep.filter((entry) => entry.threshold === threshold)).toEqual([
			{ threshold, ...overall }
		]);
	});
});
