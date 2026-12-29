import { describe, expect, it } from 'vitest';
import { measureFixed } from './metrics.ts';
import { MetricsResponseSchema, OPS, QueueResponseSchema } from './schemas.ts';
import { createService } from './service.ts';

describe('queue request', () => {
	const response = createService().request({ op: 'queue' });
	if (!response.ok) throw new Error(response.error.message);

	it('lists the events at or above the threshold, highest score first, ties by id', () => {
		expect(response.threshold).toBe(40);
		const { items } = response;
		for (const item of items) expect(item.score).toBeGreaterThanOrEqual(40);
		for (let i = 1; i < items.length; i++) {
			const [a, b] = [items[i - 1], items[i]];
			expect(a.score > b.score || (a.score === b.score && a.id < b.id), `${a.id} then ${b.id}`).toBe(
				true
			);
		}
	});

	it('flags between 60 and 240 of the 600 events', () => {
		expect(response.items.length).toBeGreaterThanOrEqual(60);
		expect(response.items.length).toBeLessThanOrEqual(240);
	});

	it('matches the strict response schema and carries no label', () => {
		expect(() => QueueResponseSchema.parse(response)).not.toThrow();
		expect(JSON.stringify(response)).not.toMatch(/abusive|legitimate|label/);
	});

	it('is the same from a second service', () => {
		expect(createService().request({ op: 'queue' })).toEqual(response);
	});
});

const REASON_REQUIRED = 'A block needs a reason. Type a reason, then block again.';

// A fresh service, the ids of its queue, and helpers that fail loudly on an unexpected error.
function fresh() {
	const service = createService();
	const items = () => {
		const response = service.request({ op: 'queue' });
		if (!response.ok) throw new Error(response.error.message);
		return response.items;
	};
	const entries = () => {
		const response = service.request({ op: 'log' });
		if (!response.ok) throw new Error(response.error.message);
		return response.entries;
	};
	return { service, items, entries, ids: items().map((item) => item.id) };
}

function code(response: { ok: true } | { ok: false; error: { code: string } }): string {
	return response.ok ? 'ok' : response.error.code;
}

describe('decide', () => {
	it('starts with every item pending', () => {
		const { items } = fresh();
		expect(new Set(items().map((item) => item.status))).toEqual(new Set(['pending']));
	});

	it('approves the first item, keeps its position, and numbers the next decision 2', () => {
		const { service, items, ids } = fresh();
		const first = service.request({ op: 'decide', eventId: ids[0], decision: 'approve' });
		expect(first).toEqual({
			ok: true,
			entry: { seq: 1, eventId: ids[0], decision: 'approve', reason: '' }
		});
		expect(items().map((item) => item.id)).toEqual(ids);
		expect(items()[0].status).toBe('approved');
		expect(items()[1].status).toBe('pending');
		const second = service.request({ op: 'decide', eventId: ids[1], decision: 'approve' });
		expect(second.ok && second.entry.seq).toBe(2);
	});

	it.each([[undefined], [''], ['   ']])('refuses a block with reason %j', (reason) => {
		const { service, items, entries, ids } = fresh();
		const response = service.request({
			op: 'decide',
			eventId: ids[0],
			decision: 'block',
			...(reason === undefined ? {} : { reason })
		});
		expect(response).toEqual({
			ok: false,
			error: { code: 'reason_required', message: REASON_REQUIRED }
		});
		expect(entries()).toEqual([]);
		expect(items()[0].status).toBe('pending');
	});

	it('blocks with the reason trimmed', () => {
		const { service, items, entries, ids } = fresh();
		const response = service.request({
			op: 'decide',
			eventId: ids[0],
			decision: 'block',
			reason: '  stolen card  '
		});
		expect(response.ok && response.entry.reason).toBe('stolen card');
		expect(entries()).toEqual([{ seq: 1, eventId: ids[0], decision: 'block', reason: 'stolen card' }]);
		expect(items()[0].status).toBe('blocked');
	});

	it('skips and logs the skip', () => {
		const { service, items, entries, ids } = fresh();
		expect(code(service.request({ op: 'decide', eventId: ids[0], decision: 'skip' }))).toBe('ok');
		expect(items()[0].status).toBe('skipped');
		expect(entries()).toEqual([{ seq: 1, eventId: ids[0], decision: 'skip', reason: '' }]);
	});

	it('refuses an event that is not in the queue, flagged or not', () => {
		const { service, entries, ids } = fresh();
		const flagged = new Set(ids);
		const unflagged = Array.from({ length: 600 }, (_, i) => `e${String(i + 1).padStart(3, '0')}`).find(
			(id) => !flagged.has(id)
		);
		expect(unflagged).toBeDefined();
		for (const eventId of ['e000', unflagged ?? '']) {
			const response = service.request({ op: 'decide', eventId, decision: 'approve' });
			expect(response).toEqual({
				ok: false,
				error: { code: 'unknown_event', message: 'That event is not in the queue.' }
			});
		}
		expect(entries()).toEqual([]);
	});

	it('refuses a second decision on the same item', () => {
		const { service, items, entries, ids } = fresh();
		service.request({ op: 'decide', eventId: ids[0], decision: 'skip' });
		const again = service.request({ op: 'decide', eventId: ids[0], decision: 'approve' });
		expect(again).toEqual({
			ok: false,
			error: { code: 'already_decided', message: 'That event already has a decision.' }
		});
		expect(entries()).toHaveLength(1);
		expect(items()[0].status).toBe('skipped');
	});

	it('rejects a long reason, an unknown decision and a missing event id', () => {
		const { service, entries, ids } = fresh();
		const eventId = ids[0];
		expect(
			code(service.request({ op: 'decide', eventId, decision: 'block', reason: 'x'.repeat(200) }))
		).toBe('ok');
		for (const input of [
			{ op: 'decide', eventId: ids[1], decision: 'block', reason: 'x'.repeat(201) },
			{ op: 'decide', eventId: ids[1], decision: 'delete' },
			{ op: 'decide', decision: 'approve' }
		]) {
			expect(code(service.request(input))).toBe('invalid_request');
		}
		expect(entries()).toHaveLength(1);
	});
});

describe('log', () => {
	it('lists the entries in order and hands out copies', () => {
		const { service, entries, ids } = fresh();
		service.request({ op: 'decide', eventId: ids[0], decision: 'approve' });
		service.request({ op: 'decide', eventId: ids[1], decision: 'block', reason: 'spam links' });
		service.request({ op: 'decide', eventId: ids[2], decision: 'skip' });
		const expected = [
			{ seq: 1, eventId: ids[0], decision: 'approve', reason: '' },
			{ seq: 2, eventId: ids[1], decision: 'block', reason: 'spam links' },
			{ seq: 3, eventId: ids[2], decision: 'skip', reason: '' }
		];
		const first = entries();
		expect(first).toEqual(expected);
		first[0].reason = 'changed';
		first[1].seq = 99;
		first.push({ seq: 4, eventId: 'e000', decision: 'approve', reason: '' });
		first.shift();
		expect(entries()).toEqual(expected);
	});

	it('gives a decide response that cannot change the stored entry', () => {
		const { service, entries, ids } = fresh();
		const response = service.request({ op: 'decide', eventId: ids[0], decision: 'approve' });
		if (!response.ok) throw new Error(response.error.message);
		response.entry.decision = 'block';
		expect(entries()[0].decision).toBe('approve');
	});

	it('has no operation that edits or removes an entry', () => {
		expect(OPS).toEqual(['queue', 'decide', 'log', 'metrics']);
		const { service, entries, ids } = fresh();
		service.request({ op: 'decide', eventId: ids[0], decision: 'approve' });
		const before = entries();
		for (const input of [
			{ op: 'delete', seq: 1 },
			{ op: 'edit', seq: 1, reason: 'x' },
			{ op: 'clear' }
		]) {
			expect(code(service.request(input))).toBe('invalid_request');
		}
		expect(entries()).toEqual(before);
	});
});

describe('invalid request', () => {
	it.each([[{ op: 'nope' }], [{}], [null], ['queue'], [{ op: 'queue', extra: 1 }]])(
		'%j returns a typed error and does not throw',
		(input) => {
			const response = createService().request(input);
			expect(response.ok).toBe(false);
			if (response.ok) return;
			expect(response.error.code).toBe('invalid_request');
			expect(response.error.message.length).toBeGreaterThan(0);
		}
	);
});

describe('metrics', () => {
	function measured(service: ReturnType<typeof createService>) {
		const response = service.request({ op: 'metrics' });
		if (!response.ok) throw new Error(response.error.message);
		return response;
	}

	it('returns the measurement of the fixed experiment', () => {
		const response = measured(createService());
		expect(response.results).toEqual(measureFixed());
		expect(() => MetricsResponseSchema.parse(response)).not.toThrow();
	});

	it('hands out copies', () => {
		const service = createService();
		const first = measured(service).results;
		first.missed.push({ id: 'e000', type: 'signup', score: 0 });
		first.overall.precision.count += 1;
		first.rules[0].recall.of = 0;
		first.sweep.pop();
		expect(measured(service).results).toEqual(measureFixed());
	});

	it('counts as flagged exactly the items of the queue', () => {
		const { service, items } = fresh();
		expect(measured(service).results.totals.flagged).toBe(items().length);
	});

	it('rejects an extra key', () => {
		expect(code(createService().request({ op: 'metrics', extra: 1 }))).toBe('invalid_request');
	});

	it('leaves the queue, decide and log responses free of any class', () => {
		const { service, ids } = fresh();
		measured(service);
		const responses = [
			service.request({ op: 'queue' }),
			service.request({ op: 'decide', eventId: ids[0], decision: 'approve' }),
			service.request({ op: 'log' })
		];
		for (const response of responses) {
			expect(response.ok).toBe(true);
			expect(JSON.stringify(response)).not.toMatch(/abusive|legitimate|label/);
		}
	});
});
