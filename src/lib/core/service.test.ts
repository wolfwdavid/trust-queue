import { describe, expect, it } from 'vitest';
import { measureFixed } from './metrics.ts';
import { sha256 } from '../sha256.ts';
import { GENESIS_HASH, MetricsResponseSchema, OPS, QueueResponseSchema, type LogEntry } from './schemas.ts';
import { createService as createServiceWith } from './service.ts';

const createService = () => createServiceWith(sha256);

type Body = Omit<LogEntry, 'prevHash' | 'hash'>;

// The hash an entry must carry, computed here from the definition and not by the service.
function hashOf(entry: Body, prevHash: string): Promise<string> {
	const { seq, eventId, decision, reason, undoes } = entry;
	return sha256(JSON.stringify([seq, eventId, decision, reason, undoes ?? 0, prevHash]));
}

// The entries a log must hold for these decisions: each one chained to the one before it.
async function chained(bodies: Body[]): Promise<LogEntry[]> {
	const entries: LogEntry[] = [];
	for (const body of bodies) {
		const prevHash = entries.at(-1)?.hash ?? GENESIS_HASH;
		entries.push({ ...body, prevHash, hash: await hashOf(body, prevHash) });
	}
	return entries;
}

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

	it('approves the first item, keeps its position, and numbers the next decision 2', async () => {
		const { service, items, ids } = fresh();
		const first = await service.request({ op: 'decide', eventId: ids[0], decision: 'approve' });
		expect(first).toEqual({
			ok: true,
			entry: (await chained([{ seq: 1, eventId: ids[0], decision: 'approve', reason: '' }]))[0]
		});
		expect(items().map((item) => item.id)).toEqual(ids);
		expect(items()[0].status).toBe('approved');
		expect(items()[1].status).toBe('pending');
		const second = await service.request({ op: 'decide', eventId: ids[1], decision: 'approve' });
		expect(second.ok && second.entry.seq).toBe(2);
	});

	it.each([[undefined], [''], ['   ']])('refuses a block with reason %j', async (reason) => {
		const { service, items, entries, ids } = fresh();
		const response = await service.request({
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

	it('blocks with the reason trimmed', async () => {
		const { service, items, entries, ids } = fresh();
		const response = await service.request({
			op: 'decide',
			eventId: ids[0],
			decision: 'block',
			reason: '  stolen card  '
		});
		expect(response.ok && response.entry.reason).toBe('stolen card');
		expect(entries()).toEqual(
			await chained([{ seq: 1, eventId: ids[0], decision: 'block', reason: 'stolen card' }])
		);
		expect(items()[0].status).toBe('blocked');
	});

	it('skips and logs the skip', async () => {
		const { service, items, entries, ids } = fresh();
		expect(code(await service.request({ op: 'decide', eventId: ids[0], decision: 'skip' }))).toBe(
			'ok'
		);
		expect(items()[0].status).toBe('skipped');
		expect(entries()).toEqual(
			await chained([{ seq: 1, eventId: ids[0], decision: 'skip', reason: '' }])
		);
	});

	it('refuses an event that is not in the queue, flagged or not', async () => {
		const { service, entries, ids } = fresh();
		const flagged = new Set(ids);
		const unflagged = Array.from({ length: 600 }, (_, i) => `e${String(i + 1).padStart(3, '0')}`).find(
			(id) => !flagged.has(id)
		);
		expect(unflagged).toBeDefined();
		for (const eventId of ['e000', unflagged ?? '']) {
			const response = await service.request({ op: 'decide', eventId, decision: 'approve' });
			expect(response).toEqual({
				ok: false,
				error: { code: 'unknown_event', message: 'That event is not in the queue.' }
			});
		}
		expect(entries()).toEqual([]);
	});

	it('refuses a second decision on the same item', async () => {
		const { service, items, entries, ids } = fresh();
		await service.request({ op: 'decide', eventId: ids[0], decision: 'skip' });
		const again = await service.request({ op: 'decide', eventId: ids[0], decision: 'approve' });
		expect(again).toEqual({
			ok: false,
			error: { code: 'already_decided', message: 'That event already has a decision.' }
		});
		expect(entries()).toHaveLength(1);
		expect(items()[0].status).toBe('skipped');
	});

	it('rejects a long reason, an unknown decision and a missing event id', async () => {
		const { service, entries, ids } = fresh();
		const eventId = ids[0];
		expect(
			code(
				await service.request({ op: 'decide', eventId, decision: 'block', reason: 'x'.repeat(200) })
			)
		).toBe('ok');
		for (const input of [
			{ op: 'decide', eventId: ids[1], decision: 'block', reason: 'x'.repeat(201) },
			{ op: 'decide', eventId: ids[1], decision: 'delete' },
			{ op: 'decide', decision: 'approve' }
		]) {
			expect(code(await service.request(input))).toBe('invalid_request');
		}
		expect(entries()).toHaveLength(1);
	});
});

describe('log', () => {
	it('lists the entries in order and hands out copies', async () => {
		const { service, entries, ids } = fresh();
		await service.request({ op: 'decide', eventId: ids[0], decision: 'approve' });
		await service.request({ op: 'decide', eventId: ids[1], decision: 'block', reason: 'spam links' });
		await service.request({ op: 'decide', eventId: ids[2], decision: 'skip' });
		const expected = await chained([
			{ seq: 1, eventId: ids[0], decision: 'approve', reason: '' },
			{ seq: 2, eventId: ids[1], decision: 'block', reason: 'spam links' },
			{ seq: 3, eventId: ids[2], decision: 'skip', reason: '' }
		]);
		const first = entries();
		expect(first).toEqual(expected);
		first[0].reason = 'changed';
		first[1].seq = 99;
		first.push({ seq: 4, eventId: 'e000', decision: 'approve', reason: '', prevHash: '', hash: '' });
		first.shift();
		expect(entries()).toEqual(expected);
	});

	it('gives a decide response that cannot change the stored entry', async () => {
		const { service, entries, ids } = fresh();
		const response = await service.request({ op: 'decide', eventId: ids[0], decision: 'approve' });
		if (!response.ok) throw new Error(response.error.message);
		response.entry.decision = 'block';
		expect(entries()[0].decision).toBe('approve');
	});

	it('has no operation that edits or removes an entry', async () => {
		expect(OPS).toEqual(['queue', 'decide', 'log', 'metrics', 'undo', 'verify']);
		const { service, entries, ids } = fresh();
		await service.request({ op: 'decide', eventId: ids[0], decision: 'approve' });
		const before = entries();
		for (const input of [
			{ op: 'delete', seq: 1 },
			{ op: 'edit', seq: 1, reason: 'x' },
			{ op: 'clear' }
		]) {
			expect(code(await service.request(input))).toBe('invalid_request');
		}
		expect(entries()).toEqual(before);
	});
});

describe('invalid request', () => {
	it.each([[{ op: 'nope' }], [{}], [null], ['queue'], [{ op: 'queue', extra: 1 }]])(
		'%j returns a typed error and does not throw',
		async (input) => {
			const response = await createService().request(input);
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

	it('rejects an extra key', async () => {
		expect(code(await createService().request({ op: 'metrics', extra: 1 }))).toBe('invalid_request');
	});

	it('leaves the queue, decide and log responses free of any class', async () => {
		const { service, ids } = fresh();
		measured(service);
		const responses = [
			service.request({ op: 'queue' }),
			await service.request({ op: 'decide', eventId: ids[0], decision: 'approve' }),
			service.request({ op: 'log' })
		];
		for (const response of responses) {
			expect(response.ok).toBe(true);
			expect(JSON.stringify(response)).not.toMatch(/abusive|legitimate|label/);
		}
	});
});

// A service with n approved items, and its log.
async function decided(n: number) {
	const made = fresh();
	for (const eventId of made.ids.slice(0, n)) {
		await made.service.request({ op: 'decide', eventId, decision: 'approve' });
	}
	return { ...made, log: made.entries() };
}

describe('hash chain', () => {
	it('links each entry to the one before it', async () => {
		const { log } = await decided(3);
		expect(log[0].prevHash).toBe(GENESIS_HASH);
		expect(GENESIS_HASH).toBe('0'.repeat(64));
		for (const [index, entry] of log.entries()) {
			if (index > 0) expect(entry.prevHash).toBe(log[index - 1].hash);
			expect(entry.hash).toBe(await hashOf(entry, entry.prevHash));
			expect(entry.hash).toMatch(/^[0-9a-f]{64}$/);
		}
		expect(new Set(log.map((entry) => entry.hash)).size).toBe(3);
	});

	it('keeps two decisions made without waiting in order', async () => {
		const { service, entries, ids } = fresh();
		const [first, second] = await Promise.all([
			service.request({ op: 'decide', eventId: ids[0], decision: 'approve' }),
			service.request({ op: 'decide', eventId: ids[1], decision: 'skip' })
		]);
		expect(first.ok && first.entry.seq).toBe(1);
		expect(second.ok && second.entry.seq).toBe(2);
		expect(entries().map((entry) => [entry.seq, entry.eventId])).toEqual([
			[1, ids[0]],
			[2, ids[1]]
		]);
		expect(await service.request({ op: 'verify', entries: entries() })).toEqual({
			ok: true,
			intact: true,
			count: 2
		});
	});

	it('lets one of two decisions on the same event made without waiting through', async () => {
		const { service, entries, ids } = fresh();
		const responses = await Promise.all([
			service.request({ op: 'decide', eventId: ids[0], decision: 'approve' }),
			service.request({ op: 'decide', eventId: ids[0], decision: 'skip' })
		]);
		expect(responses.map(code)).toEqual(['ok', 'already_decided']);
		expect(entries()).toHaveLength(1);
	});

	it('answers an internal failure and writes nothing when hashing fails', async () => {
		const service = createServiceWith(() => Promise.reject(new Error('no hash')));
		const queue = service.request({ op: 'queue' });
		if (!queue.ok) throw new Error(queue.error.message);
		const eventId = queue.items[0].id;
		expect(code(await service.request({ op: 'decide', eventId, decision: 'approve' }))).toBe(
			'internal'
		);
		expect(service.request({ op: 'log' })).toEqual({ ok: true, entries: [] });
		const after = service.request({ op: 'queue' });
		expect(after.ok && after.items[0].status).toBe('pending');
	});
});

describe('verify', () => {
	async function check(service: ReturnType<typeof createService>, entries: unknown) {
		return service.request({ op: 'verify', entries });
	}

	it('finds the log of the service intact, and an empty list too', async () => {
		const { service, log } = await decided(5);
		expect(await check(service, log)).toEqual({ ok: true, intact: true, count: 5 });
		expect(await check(service, [])).toEqual({ ok: true, intact: true, count: 0 });
	});

	const CHANGES: [string, number, (log: LogEntry[]) => Promise<LogEntry[]> | LogEntry[]][] = [
		['the reason of entry 3 changed', 3, (log) => ((log[2].reason = 'x'), log)],
		['the decision of entry 2 changed', 2, (log) => ((log[1].decision = 'block'), log)],
		['the event of entry 1 changed', 1, (log) => ((log[0].eventId = 'e000'), log)],
		['the hash of entry 4 changed', 4, (log) => ((log[3].hash = 'f'.repeat(64)), log)],
		['the previous hash of entry 2 changed', 2, (log) => ((log[1].prevHash = 'f'.repeat(64)), log)],
		['entry 2 removed', 2, (log) => log.filter((entry) => entry.seq !== 2)],
		['entries 2 and 3 swapped', 2, (log) => [log[0], log[2], log[1], log[3], log[4]]],
		['an undone sequence number added to entry 5', 5, (log) => ((log[4].undoes = 1), log)],
		[
			// Entry 3 on its own is consistent again; the link from entry 4 is what gives it away.
			'entry 3 changed and its own hash recomputed',
			4,
			async (log) => {
				log[2].reason = 'x';
				log[2].hash = await hashOf(log[2], log[2].prevHash);
				return log;
			}
		]
	];

	it.each(CHANGES)('reports the first bad entry: %s', async (_name, firstBad, change) => {
		const { service, entries, log } = await decided(5);
		const before = entries();
		const copy = await change(log);
		expect(await check(service, copy)).toEqual({
			ok: true,
			intact: false,
			count: copy.length,
			firstBad
		});
		// A failed verification changes nothing.
		expect(entries()).toEqual(before);
	});

	it('rejects a request without entries and an entry with an unknown key or a bad hash', async () => {
		const { service, log } = await decided(1);
		for (const input of [
			{ op: 'verify' },
			{ op: 'verify', entries: [{ ...log[0], extra: 1 }] },
			{ op: 'verify', entries: [{ ...log[0], hash: 'ABC' }] },
			{ op: 'verify', entries: log, extra: 1 }
		]) {
			expect(code(await service.request(input))).toBe('invalid_request');
		}
	});
});

describe('undo', () => {
	const NOT_DECIDED = { code: 'not_decided', message: 'That event has no decision to undo.' };

	it('appends an entry, keeps the undone one, and makes the item pending again', async () => {
		const { service, items, entries, ids, log } = await decided(1);
		const response = await service.request({ op: 'undo', eventId: ids[0] });
		const expected = await chained([
			{ seq: 1, eventId: ids[0], decision: 'approve', reason: '' },
			{ seq: 2, eventId: ids[0], decision: 'undo', reason: '', undoes: 1 }
		]);
		expect(response).toEqual({ ok: true, entry: expected[1] });
		expect(entries()).toEqual(expected);
		expect(entries()[0]).toEqual(log[0]);
		expect(items()[0].status).toBe('pending');
		expect(items().map((item) => item.id)).toEqual(ids);

		const again = await service.request({ op: 'decide', eventId: ids[0], decision: 'skip' });
		expect(again.ok && again.entry.seq).toBe(3);
		expect(items()[0].status).toBe('skipped');
		const second = await service.request({ op: 'undo', eventId: ids[0] });
		expect(second.ok && [second.entry.seq, second.entry.undoes]).toEqual([4, 3]);
		expect(await service.request({ op: 'verify', entries: entries() })).toEqual({
			ok: true,
			intact: true,
			count: 4
		});
	});

	it('refuses a pending item, an item already undone and an unknown event', async () => {
		const { service, entries, ids } = await decided(1);
		expect(await service.request({ op: 'undo', eventId: ids[1] })).toEqual({
			ok: false,
			error: NOT_DECIDED
		});
		expect(await service.request({ op: 'undo', eventId: 'e000' })).toEqual({
			ok: false,
			error: { code: 'unknown_event', message: 'That event is not in the queue.' }
		});
		expect(entries()).toHaveLength(1);
		await service.request({ op: 'undo', eventId: ids[0] });
		expect(await service.request({ op: 'undo', eventId: ids[0] })).toEqual({
			ok: false,
			error: NOT_DECIDED
		});
		expect(entries()).toHaveLength(2);
	});

	it('rejects a request without an event id or with an extra key', async () => {
		const { service, entries, ids } = await decided(1);
		for (const input of [{ op: 'undo' }, { op: 'undo', eventId: ids[0], seq: 1 }]) {
			expect(code(await service.request(input))).toBe('invalid_request');
		}
		expect(entries()).toHaveLength(1);
	});
});

describe('queue filters', () => {
	function filtered(service: ReturnType<typeof createService>, filter: object) {
		const response = service.request({ op: 'queue', ...filter });
		if (!response.ok) throw new Error(response.error.message);
		return response;
	}

	it('counts every flagged event as the total when no filter is set', () => {
		const { service, items } = fresh();
		const response = filtered(service, {});
		expect(response.total).toBe(response.items.length);
		expect(response.items).toEqual(items());
	});

	it('filters by event type, keeps the order, and still gives the unfiltered total', () => {
		const { service, items } = fresh();
		const all = items();
		let sum = 0;
		for (const type of ['signup', 'payment', 'message'] as const) {
			const response = filtered(service, { type });
			expect(response.items.length).toBeGreaterThan(0);
			expect(response.items).toEqual(all.filter((item) => item.type === type));
			expect(response.total).toBe(all.length);
			expect(JSON.stringify(response)).not.toMatch(/abusive|legitimate|label/);
			sum += response.items.length;
		}
		expect(sum).toBe(all.length);
		// Filtering changed nothing that is stored.
		expect(items()).toEqual(all);
	});

	it('filters by decision status, alone and together with the type', async () => {
		const { service, items, entries, ids } = fresh();
		await service.request({ op: 'decide', eventId: ids[0], decision: 'approve' });
		await service.request({ op: 'decide', eventId: ids[1], decision: 'block', reason: 'spam' });
		const all = items();
		const ofStatus = (status: string) => filtered(service, { status }).items.map((item) => item.id);
		expect(ofStatus('approved')).toEqual([ids[0]]);
		expect(ofStatus('blocked')).toEqual([ids[1]]);
		expect(ofStatus('skipped')).toEqual([]);
		expect(ofStatus('pending')).toEqual(ids.slice(2));
		expect(filtered(service, { status: 'pending' }).total).toBe(all.length);

		const type = all[0].type;
		const other = (['signup', 'payment', 'message'] as const).find((name) => name !== type);
		expect(filtered(service, { type, status: 'approved' }).items).toEqual([all[0]]);
		expect(filtered(service, { type: other, status: 'approved' }).items).toEqual([]);
		expect(filtered(service, { type, status: 'pending' }).items).toEqual(
			all.filter((item) => item.type === type && item.status === 'pending')
		);
		expect(entries()).toHaveLength(2);
	});

	it.each([[{ type: 'refund' }], [{ status: 'done' }], [{ type: '' }], [{ extra: 1 }]])(
		'rejects %j',
		async (filter) => {
			expect(code(await createService().request({ op: 'queue', ...filter }))).toBe('invalid_request');
		}
	);

	it('adds no operation', () => {
		expect(OPS).toEqual(['queue', 'decide', 'log', 'metrics', 'undo', 'verify']);
	});
});
