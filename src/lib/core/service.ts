import { FLAG_THRESHOLD, RULES_DATA } from '../data/rules.ts';
import { parseRules, score } from './engine.ts';
import { generate } from './generator.ts';
import { measureFixed } from './metrics.ts';
import {
	DecideResponseSchema,
	GENESIS_HASH,
	LogResponseSchema,
	MetricsResponseSchema,
	QueueResponseSchema,
	RequestSchema,
	VerifyResponseSchema,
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
	type ServiceError,
	type VerifyResponse
} from './schemas.ts';

export type { Decision, LogEntry, QueueItem, QueueResponse, Ratio, Results, ServiceError };

type Failure = { ok: false; error: ServiceError };
type Read = QueueResponse | LogResponse | MetricsResponse;
type Response = Read | DecideResponse | VerifyResponse;
// Hashing is asynchronous, so the writes and verify answer with a promise. A request that fails
// the schema is answered at once with a plain failure, so a caller can always await the result.
type Later<T> = Promise<T | Failure> | Failure;

function failure(code: ServiceError['code'], message: string): Failure {
	return { ok: false, error: { code, message } };
}

const INTERNAL = failure('internal', 'Something went wrong inside the page. Reload to start again.');

const STATUS_AFTER = { approve: 'approved', block: 'blocked', skip: 'skipped' } as const;

// The one entry point pages use. Requests and responses are both checked; request never throws
// and its promises never reject. The hash function is passed in: core has none of its own.
export function createService(hash: (text: string) => Promise<string>) {
	let items: QueueItem[] | undefined;
	// Append-only: append() pushes, nothing else writes. Responses carry copies.
	const log: LogEntry[] = [];
	// The last write. Each write starts after it, so sequence numbers and the chain stay in order.
	let last: Promise<unknown> = Promise.resolve();

	// The one definition of an entry's hash, used to write the chain and to verify it.
	function hashOf(entry: Omit<LogEntry, 'hash'>): Promise<string> {
		const { seq, eventId, decision, reason, undoes, prevHash } = entry;
		return hash(JSON.stringify([seq, eventId, decision, reason, undoes ?? 0, prevHash]));
	}

	// No clock: the order of entries is the sequence number.
	async function append(
		eventId: string,
		decision: LogEntry['decision'],
		reason: string,
		undoes?: number
	): Promise<LogEntry> {
		const body = {
			seq: log.length + 1,
			eventId,
			decision,
			reason,
			...(undoes ? { undoes } : {}),
			prevHash: log.at(-1)?.hash ?? GENESIS_HASH
		};
		const entry = { ...body, hash: await hashOf(body) };
		log.push(Object.freeze(entry));
		return entry;
	}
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

	async function decide(
		request: Extract<Request, { op: 'decide' }>
	): Promise<DecideResponse | Failure> {
		const item = flagged().find((candidate) => candidate.id === request.eventId);
		if (!item) return failure('unknown_event', 'That event is not in the queue.');
		if (item.status !== 'pending') {
			return failure('already_decided', 'That event already has a decision.');
		}
		const reason = (request.reason ?? '').trim();
		if (request.decision === 'block' && reason === '') {
			return failure('reason_required', 'A block needs a reason. Type a reason, then block again.');
		}
		const entry = await append(item.id, request.decision, reason);
		item.status = STATUS_AFTER[request.decision];
		return { ok: true, entry };
	}

	// Undoing adds an entry that names the decision it undoes. That decision stays in the log.
	async function undo(request: Extract<Request, { op: 'undo' }>): Promise<DecideResponse | Failure> {
		const item = flagged().find((candidate) => candidate.id === request.eventId);
		if (!item) return failure('unknown_event', 'That event is not in the queue.');
		const undone = log.findLast((entry) => entry.eventId === item.id && entry.decision !== 'undo');
		if (item.status === 'pending' || !undone) {
			return failure('not_decided', 'That event has no decision to undo.');
		}
		const entry = await append(item.id, 'undo', '', undone.seq);
		item.status = 'pending';
		return { ok: true, entry };
	}

	// Reads nothing but its argument and changes nothing.
	async function verify(entries: LogEntry[]): Promise<VerifyResponse> {
		let prevHash = GENESIS_HASH;
		for (const [index, entry] of entries.entries()) {
			if (
				entry.seq !== index + 1 ||
				entry.prevHash !== prevHash ||
				entry.hash !== (await hashOf(entry))
			) {
				return { ok: true, intact: false, count: entries.length, firstBad: index + 1 };
			}
			prevHash = entry.hash;
		}
		return { ok: true, intact: true, count: entries.length };
	}

	function request(input: Extract<Request, { op: 'queue' }>): QueueResponse | Failure;
	function request(input: Extract<Request, { op: 'decide' | 'undo' }>): Later<DecideResponse>;
	function request(input: Extract<Request, { op: 'verify' }>): Later<VerifyResponse>;
	function request(input: Extract<Request, { op: 'log' }>): LogResponse | Failure;
	function request(input: Extract<Request, { op: 'metrics' }>): MetricsResponse | Failure;
	function request(input: unknown): Read | Later<Response>;
	function request(input: unknown): Read | Later<Response> {
		try {
			const parsed = RequestSchema.safeParse(input);
			if (!parsed.success) {
				const path = parsed.error.issues[0].path.join('.') || 'request';
				return failure('invalid_request', `The request was not valid: ${path}.`);
			}
			const data = parsed.data;
			// Parsing a response also copies it, so a caller cannot reach the service's own state.
			if (data.op === 'decide' || data.op === 'undo') {
				const written = last
					.then(() => (data.op === 'decide' ? decide(data) : undo(data)))
					.then(
						(result) => (result.ok ? (DecideResponseSchema.safeParse(result).data ?? INTERNAL) : result),
						() => INTERNAL
					);
				last = written;
				return written;
			}
			if (data.op === 'verify') {
				return verify(data.entries).then(
					(result) => VerifyResponseSchema.safeParse(result).data ?? INTERNAL,
					() => INTERNAL
				);
			}
			let response;
			if (data.op === 'log') {
				response = LogResponseSchema.safeParse({ ok: true, entries: log });
			} else if (data.op === 'metrics') {
				results ??= measureFixed();
				response = MetricsResponseSchema.safeParse({ ok: true, results });
			} else {
				response = QueueResponseSchema.safeParse({
					ok: true,
					threshold: FLAG_THRESHOLD,
					total: flagged().length,
					// A filter narrows the answer only: the stored queue and its order stay as they are.
					items: flagged().filter(
						(item) =>
							(!data.type || item.type === data.type) && (!data.status || item.status === data.status)
					)
				});
			}
			return response.success ? response.data : INTERNAL;
		} catch {
			return INTERNAL;
		}
	}

	return { request };
}
