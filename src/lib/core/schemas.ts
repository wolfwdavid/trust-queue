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

export const DECISIONS = ['approve', 'block', 'skip'] as const;
export type Decision = (typeof DECISIONS)[number];

export const STATUSES = ['pending', 'approved', 'blocked', 'skipped'] as const;

export const QueueItemSchema = z.strictObject({
	id: z.string(),
	type: z.enum(EVENT_TYPES),
	fields: FieldsSchema,
	score: z.int(),
	fired: z.array(FiredSchema),
	status: z.enum(STATUSES)
});
export type QueueItem = z.infer<typeof QueueItemSchema>;

// Every operation the service has. There is none that edits or removes a log entry.
export const OPS = ['queue', 'decide', 'log', 'metrics'] as const;

export const RequestSchema = z.discriminatedUnion('op', [
	z.strictObject({ op: z.literal(OPS[0]) }),
	z.strictObject({
		op: z.literal(OPS[1]),
		eventId: z.string(),
		decision: z.enum(DECISIONS),
		reason: z.string().max(200).optional()
	}),
	z.strictObject({ op: z.literal(OPS[2]) }),
	z.strictObject({ op: z.literal(OPS[3]) })
]);
export type Request = z.infer<typeof RequestSchema>;

export const LogEntrySchema = z.strictObject({
	seq: z.int().positive(),
	eventId: z.string(),
	decision: z.enum(DECISIONS),
	reason: z.string()
});
export type LogEntry = z.infer<typeof LogEntrySchema>;

export const ErrorSchema = z.strictObject({
	code: z.enum(['invalid_request', 'unknown_event', 'already_decided', 'reason_required', 'internal']),
	message: z.string()
});
export type ServiceError = z.infer<typeof ErrorSchema>;

export const DecideResponseSchema = z.strictObject({ ok: z.literal(true), entry: LogEntrySchema });
export type DecideResponse = z.infer<typeof DecideResponseSchema>;

export const LogResponseSchema = z.strictObject({
	ok: z.literal(true),
	entries: z.array(LogEntrySchema)
});
export type LogResponse = z.infer<typeof LogResponseSchema>;

export const QueueResponseSchema = z.strictObject({
	ok: z.literal(true),
	threshold: z.number(),
	items: z.array(QueueItemSchema)
});
export type QueueResponse = z.infer<typeof QueueResponseSchema>;

// A measured value is kept as a count over its denominator, never divided. A ratio with `of`
// equal to 0 is not defined.
const count = z.int().nonnegative();
export const RatioSchema = z.strictObject({ count, of: count });
export type Ratio = z.infer<typeof RatioSchema>;

export const ScoredRefSchema = z.strictObject({
	id: z.string(),
	type: z.enum(EVENT_TYPES),
	score: z.int()
});

const metrics = { precision: RatioSchema, recall: RatioSchema, falsePositives: RatioSchema };
export const MetricsSchema = z.strictObject(metrics);
export type Metrics = z.infer<typeof MetricsSchema>;

export const ResultsSchema = z.strictObject({
	threshold: z.int(),
	totals: z.strictObject({ events: count, abusive: count, legitimate: count, flagged: count }),
	overall: MetricsSchema,
	rules: z.array(z.strictObject({ ruleId: z.string(), name: z.string(), ...metrics })),
	missed: z.array(ScoredRefSchema),
	falseAlarms: z.array(ScoredRefSchema),
	sweep: z.array(z.strictObject({ threshold: z.int(), ...metrics }))
});
export type Results = z.infer<typeof ResultsSchema>;

export const MetricsResponseSchema = z.strictObject({ ok: z.literal(true), results: ResultsSchema });
export type MetricsResponse = z.infer<typeof MetricsResponseSchema>;
