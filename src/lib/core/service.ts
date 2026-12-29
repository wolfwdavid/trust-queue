import { FLAG_THRESHOLD, RULES_DATA } from '../data/rules.ts';
import { parseRules, score } from './engine.ts';
import { generate } from './generator.ts';
import { measureFixed } from './metrics.ts';
import {
	DecideResponseSchema,
	LogResponseSchema,
	MetricsResponseSchema,
	QueueResponseSchema,
	RequestSchema,
	type Decision,
	type DecideResponse,
	type LogEntry,
	type LogResponse,
	type MetricsResponse,
	type QueueItem,
	type QueueResponse,
	type Ratio,
	type Request,
	type Results,
	type ServiceError
} from './schemas.ts';

export type { Decision, LogEntry, QueueItem, QueueResponse, Ratio, Results, ServiceError };

type Failure = { ok: false; error: ServiceError };
type Response = QueueResponse | DecideResponse | LogResponse | MetricsResponse;

function failure(code: ServiceError['code'], message: string): Failure {
	return { ok: false, error: { code, message } };
}

const INTERNAL = failure('internal', 'Something went wrong inside the page. Reload to start again.');

const STATUS_AFTER = { approve: 'approved', block: 'blocked', skip: 'skipped' } as const;

// The one entry point pages use. Requests and responses are both checked; request never throws.
export function createService() {
	let items: QueueItem[] | undefined;
	// Append-only: decide() pushes, nothing else writes. Responses carry copies.
	const log: LogEntry[] = [];
	// Measured once per service. The queue above never sees it.
	let results: Results | undefined;

	function flagged(): QueueItem[] {
		if (items) return items;
		// Only the events are taken: the hidden classes never reach the rules or the queue.
		const { events } = generate();
		const rules = parseRules(RULES_DATA);
		items = events
			.map((event) => {
				const { total, fired } = score(event, rules);
				return { ...event, score: total, fired, status: 'pending' as const };
			})
			.filter((item) => item.score >= FLAG_THRESHOLD)
			.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1));
		return items;
	}

	function decide(request: Extract<Request, { op: 'decide' }>): DecideResponse | Failure {
		const item = flagged().find((candidate) => candidate.id === request.eventId);
		if (!item) return failure('unknown_event', 'That event is not in the queue.');
		if (item.status !== 'pending') {
			return failure('already_decided', 'That event already has a decision.');
		}
		const reason = (request.reason ?? '').trim();
		if (request.decision === 'block' && reason === '') {
			return failure('reason_required', 'A block needs a reason. Type a reason, then block again.');
		}
		// No clock: the order of decisions is the sequence number.
		const entry = { seq: log.length + 1, eventId: item.id, decision: request.decision, reason };
		log.push(Object.freeze(entry));
		item.status = STATUS_AFTER[request.decision];
		return { ok: true, entry };
	}

	function request(input: Extract<Request, { op: 'queue' }>): QueueResponse | Failure;
	function request(input: Extract<Request, { op: 'decide' }>): DecideResponse | Failure;
	function request(input: Extract<Request, { op: 'log' }>): LogResponse | Failure;
	function request(input: Extract<Request, { op: 'metrics' }>): MetricsResponse | Failure;
	function request(input: unknown): Response | Failure;
	function request(input: unknown): Response | Failure {
		try {
			const parsed = RequestSchema.safeParse(input);
			if (!parsed.success) {
				const path = parsed.error.issues[0].path.join('.') || 'request';
				return failure('invalid_request', `The request was not valid: ${path}.`);
			}
			// Parsing a response also copies it, so a caller cannot reach the service's own state.
			let response;
			if (parsed.data.op === 'decide') {
				const result = decide(parsed.data);
				if (!result.ok) return result;
				response = DecideResponseSchema.safeParse(result);
			} else if (parsed.data.op === 'log') {
				response = LogResponseSchema.safeParse({ ok: true, entries: log });
			} else if (parsed.data.op === 'metrics') {
				results ??= measureFixed();
				response = MetricsResponseSchema.safeParse({ ok: true, results });
			} else {
				response = QueueResponseSchema.safeParse({
					ok: true,
					threshold: FLAG_THRESHOLD,
					items: flagged()
				});
			}
			return response.success ? response.data : INTERNAL;
		} catch {
			return INTERNAL;
		}
	}

	return { request };
}
