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

// A log entry is a decision or the undoing of one.
export const ENTRY_KINDS = [...DECISIONS, 'undo'] as const;

const hash = z.string().regex(/^[0-9a-f]{64}$/);
// The previous hash of the first entry.
export const GENESIS_HASH = '0'.repeat(64);

// Each entry carries the hash of the one before it, so a change anywhere breaks the chain.
export const LogEntrySchema = z.strictObject({
	seq: z.int().positive(),
	eventId: z.string(),
	decision: z.enum(ENTRY_KINDS),
	reason: z.string(),
	// Only on an undo entry: the sequence number of the decision it undoes.
	undoes: z.int().positive().optional(),
	prevHash: hash,
	hash
});
export type LogEntry = z.infer<typeof LogEntrySchema>;

// Every operation the service has. There is none that edits or removes a log entry.
export const OPS = ['queue', 'decide', 'log', 'metrics', 'undo', 'verify'] as const;

export const RequestSchema = z.discriminatedUnion('op', [
	// Both filters are optional; without them the whole queue is returned.
	z.strictObject({
		op: z.literal(OPS[0]),
		type: z.enum(EVENT_TYPES).optional(),
		status: z.enum(STATUSES).optional()
	}),
	z.strictObject({
		op: z.literal(OPS[1]),
		eventId: z.string(),
		decision: z.enum(DECISIONS),
		reason: z.string().max(200).optional()
	}),
	z.strictObject({ op: z.literal(OPS[2]) }),
	z.strictObject({ op: z.literal(OPS[3]) }),
	z.strictObject({ op: z.literal(OPS[4]), eventId: z.string() }),
	z.strictObject({ op: z.literal(OPS[5]), entries: z.array(LogEntrySchema) })
]);
export type Request = z.infer<typeof RequestSchema>;

export const ErrorSchema = z.strictObject({
	code: z.enum([
		'invalid_request',
		'unknown_event',
		'already_decided',
		'reason_required',
		'not_decided',
		'internal'
	]),
	message: z.string()
});
export type ServiceError = z.infer<typeof ErrorSchema>;

export const DecideResponseSchema = z.strictObject({ ok: z.literal(true), entry: LogEntrySchema });
export type DecideResponse = z.infer<typeof DecideResponseSchema>;

export const UndoResponseSchema = DecideResponseSchema;
export type UndoResponse = DecideResponse;

export const VerifyResponseSchema = z.strictObject({
	ok: z.literal(true),
	intact: z.boolean(),
	count: z.int().nonnegative(),
	// Only when not intact: the position, from 1, of the first entry that fails.
	firstBad: z.int().positive().optional()
});
export type VerifyResponse = z.infer<typeof VerifyResponseSchema>;

export const LogResponseSchema = z.strictObject({
	ok: z.literal(true),
	entries: z.array(LogEntrySchema)
});
export type LogResponse = z.infer<typeof LogResponseSchema>;

export const QueueResponseSchema = z.strictObject({
	ok: z.literal(true),
	threshold: z.number(),
	// The number of flagged events before any filter.
	total: z.int().nonnegative(),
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
