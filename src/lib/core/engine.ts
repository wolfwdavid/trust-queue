import { z } from 'zod';
import { RuleSchema, type Event, type Fired, type Rule } from './schemas.ts';

// Rules arrive as data. A malformed rule is refused with the path of the faulty field.
export function parseRules(input: unknown): Rule[] {
	const parsed = z.array(RuleSchema).safeParse(input);
	if (parsed.success) return parsed.data;
	const issue = parsed.error.issues[0];
	throw new Error(`Invalid rule at ${issue.path.join('.')}: ${issue.message}`);
}

const OPS: Record<Rule['op'], (value: number, threshold: number) => boolean> = {
	gte: (value, threshold) => value >= threshold,
	lte: (value, threshold) => value <= threshold,
	eq: (value, threshold) => value === threshold
};

// The score is the sum of the weights of the rules that fire, listed in rule order.
export function score(event: Event, rules: Rule[]): { total: number; fired: Fired[] } {
	const fired = rules
		.filter((rule) => OPS[rule.op](event.fields[rule.field], rule.threshold))
		.map((rule) => ({ ruleId: rule.id, name: rule.name, weight: rule.weight }));
	return { total: fired.reduce((sum, rule) => sum + rule.weight, 0), fired };
}
