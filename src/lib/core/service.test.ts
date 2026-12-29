import { describe, expect, it } from 'vitest';
import { QueueResponseSchema } from './schemas.ts';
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
