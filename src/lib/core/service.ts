import { FLAG_THRESHOLD, RULES_DATA } from '../data/rules.ts';
import { parseRules, score } from './engine.ts';
import { generate } from './generator.ts';
import {
	QueueResponseSchema,
	RequestSchema,
	type QueueItem,
	type QueueResponse,
	type ServiceError
} from './schemas.ts';

export type { QueueItem, QueueResponse, ServiceError };

type Failure = { ok: false; error: ServiceError };

const INTERNAL: Failure = {
	ok: false,
	error: { code: 'internal', message: 'Something went wrong inside the page. Reload to start again.' }
};

// The one entry point pages use. Requests and responses are both checked; request never throws.
export function createService(): { request(input: unknown): QueueResponse | Failure } {
	function queue(): QueueItem[] {
		// Only the events are taken: the hidden classes never reach the rules or the queue.
		const { events } = generate();
		const rules = parseRules(RULES_DATA);
		return events
			.map((event) => {
				const { total, fired } = score(event, rules);
				return { ...event, score: total, fired };
			})
			.filter((item) => item.score >= FLAG_THRESHOLD)
			.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1));
	}

	return {
		request(input) {
			try {
				const parsed = RequestSchema.safeParse(input);
				if (!parsed.success) {
					const path = parsed.error.issues[0].path.join('.') || 'request';
					return {
						ok: false,
						error: { code: 'invalid_request', message: `The request was not valid: ${path}.` }
					};
				}
				const response = QueueResponseSchema.safeParse({
					ok: true,
					threshold: FLAG_THRESHOLD,
					items: queue()
				});
				return response.success ? response.data : INTERNAL;
			} catch {
				return INTERNAL;
			}
		}
	};
}
