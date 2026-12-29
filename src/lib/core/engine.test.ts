import { describe, expect, it } from 'vitest';
import { RULES_DATA } from '../data/rules.ts';
import { parseRules, score } from './engine.ts';
import { generate } from './generator.ts';
import type { Event } from './schemas.ts';

const rules = parseRules(RULES_DATA);

// A payment with every field on the quiet side of its rule.
function event(fields: Partial<Event['fields']> = {}): Event {
	return {
		id: 'e000',
		type: 'payment',
		fields: {
			ipRisk: 10,
			deviceAccounts: 1,
			attemptsLastHour: 1,
			emailAgeDays: 500,
			geoMismatch: 0,
			amountCents: 100,
			linkCount: 0,
			disposableEmail: 0,
			...fields
		}
	};
}

function withThird(change: Record<string, unknown>): unknown[] {
	return RULES_DATA.map((rule, i) => (i === 2 ? { ...rule, ...change } : rule));
}

describe('parseRules', () => {
	it('accepts the rule set: 8 rules with unique ids', () => {
		expect(rules).toHaveLength(8);
		expect(new Set(rules.map((rule) => rule.id)).size).toBe(8);
	});

	it('rejects an invalid rule, naming the faulty field', () => {
		expect(() => parseRules(withThird({ weight: 'high' }))).toThrow(/weight/);
		expect(() => parseRules(withThird({ field: 'shoeSize' }))).toThrow(/field/);
		expect(() => parseRules(withThird({ op: 'near' }))).toThrow(/op/);
		expect(() => parseRules(withThird({ weight: 'high' }))).toThrow(Error);
	});

	it('rejects a rule with an extra key', () => {
		expect(() => parseRules(withThird({ note: 'x' }))).toThrow(Error);
	});
});

describe('score', () => {
	it('adds the weights of the rules that fire, in rule order', () => {
		const result = score(event({ ipRisk: 80, deviceAccounts: 4 }), rules);
		expect(result.total).toBe(45);
		expect(result.fired.map((fired) => [fired.ruleId, fired.weight])).toEqual([
			['ip-risk', 25],
			['shared-device', 20]
		]);
	});

	it('gives 0 and no fired rule for a quiet event', () => {
		expect(score(event(), rules)).toEqual({ total: 0, fired: [] });
	});

	it('fires gte at the threshold and above', () => {
		expect(score(event({ ipRisk: 69 }), rules).total).toBe(0);
		expect(score(event({ ipRisk: 70 }), rules).total).toBe(25);
		expect(score(event({ ipRisk: 71 }), rules).total).toBe(25);
	});

	it('fires lte at the threshold and below', () => {
		expect(score(event({ emailAgeDays: 4 }), rules).total).toBe(0);
		expect(score(event({ emailAgeDays: 3 }), rules).total).toBe(10);
		expect(score(event({ emailAgeDays: 0 }), rules).total).toBe(10);
	});

	it('fires eq only on equality', () => {
		expect(score(event({ geoMismatch: 0 }), rules).total).toBe(0);
		expect(score(event({ geoMismatch: 1 }), rules).total).toBe(10);
		expect(score(event({ geoMismatch: 2 }), rules).total).toBe(0);
	});

	it('gives a total equal to the sum of the fired weights for every generated event', () => {
		for (const generated of generate().events) {
			const { total, fired } = score(generated, rules);
			expect(fired.reduce((sum, rule) => sum + rule.weight, 0)).toBe(total);
		}
	});
});
