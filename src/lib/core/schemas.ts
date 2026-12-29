import { z } from 'zod';

export const EVENT_TYPES = ['signup', 'payment', 'message'] as const;

export const FIELDS = [
	'ipRisk',
	'deviceAccounts',
	'attemptsLastHour',
	'emailAgeDays',
	'geoMismatch',
	'amountCents',
	'linkCount',
	'disposableEmail'
] as const;

const field = z.int().nonnegative();

// Strict objects throughout: an unknown key is an error, not silently dropped.
const FieldsSchema = z.strictObject({
	ipRisk: field,
	deviceAccounts: field,
	attemptsLastHour: field,
	emailAgeDays: field,
	geoMismatch: field,
	amountCents: field,
	linkCount: field,
	disposableEmail: field
});

export const EventSchema = z.strictObject({
	id: z.string(),
	type: z.enum(EVENT_TYPES),
	fields: FieldsSchema
});
export type Event = z.infer<typeof EventSchema>;

export type Label = 'abusive' | 'legitimate';

export const RuleSchema = z.strictObject({
	id: z.string().min(1),
	name: z.string().min(1),
	field: z.enum(FIELDS),
	op: z.enum(['gte', 'lte', 'eq']),
	threshold: z.int().nonnegative(),
	weight: z.int().positive()
});
export type Rule = z.infer<typeof RuleSchema>;

export const FiredSchema = z.strictObject({
	ruleId: z.string(),
	name: z.string(),
	weight: z.int()
});
export type Fired = z.infer<typeof FiredSchema>;

export const QueueItemSchema = z.strictObject({
	id: z.string(),
	type: z.enum(EVENT_TYPES),
	fields: FieldsSchema,
	score: z.int(),
	fired: z.array(FiredSchema)
});
export type QueueItem = z.infer<typeof QueueItemSchema>;

export const RequestSchema = z.discriminatedUnion('op', [z.strictObject({ op: z.literal('queue') })]);

export const ErrorSchema = z.strictObject({
	code: z.enum(['invalid_request', 'internal']),
	message: z.string()
});
export type ServiceError = z.infer<typeof ErrorSchema>;

export const QueueResponseSchema = z.strictObject({
	ok: z.literal(true),
	threshold: z.number(),
	items: z.array(QueueItemSchema)
});
export type QueueResponse = z.infer<typeof QueueResponseSchema>;
