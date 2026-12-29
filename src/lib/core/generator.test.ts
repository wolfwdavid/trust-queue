import { describe, expect, it } from 'vitest';
import { EVENT_COUNT, generate } from './generator.ts';
import { EventSchema } from './schemas.ts';

describe('generate', () => {
	const { events, labels } = generate();

	it('gives 600 events with ids e001 to e600, 200 of each type', () => {
		expect(EVENT_COUNT).toBe(600);
		expect(events).toHaveLength(600);
		expect(events.map((event) => event.id)).toEqual(
			Array.from({ length: 600 }, (_, i) => `e${String(i + 1).padStart(3, '0')}`)
		);
		for (const type of ['signup', 'payment', 'message']) {
			expect(events.filter((event) => event.type === type)).toHaveLength(200);
		}
	});

	it('gives the same result on every call', () => {
		expect(generate()).toEqual({ events, labels });
	});

	it('gives valid events that carry no label', () => {
		for (const event of events) {
			expect(() => EventSchema.parse(event)).not.toThrow();
			expect(Object.hasOwn(event, 'label')).toBe(false);
		}
	});

	it('keeps one label per event in a separate record', () => {
		expect(Object.keys(labels)).toEqual(events.map((event) => event.id));
		const values = new Set(Object.values(labels));
		expect([...values].sort()).toEqual(['abusive', 'legitimate']);
	});

	it('sets fields that do not apply to the event type to 0', () => {
		for (const { type, fields } of events) {
			if (type !== 'payment') expect(fields.amountCents).toBe(0);
			if (type !== 'message') expect(fields.linkCount).toBe(0);
			if (type !== 'signup') expect(fields.disposableEmail).toBe(0);
		}
	});

	// These two literals pin the generator. They were recorded once from its first run and are
	// never edited to make a later change pass.
	it('matches the pinned first and last events', () => {
		expect(events[0]).toEqual(PIN_FIRST);
		expect(events[599]).toEqual(PIN_LAST);
	});
});

const PIN_FIRST = {
	id: 'e001',
	type: 'signup',
	fields: {
		ipRisk: 46,
		deviceAccounts: 10,
		attemptsLastHour: 9,
		emailAgeDays: 463,
		geoMismatch: 0,
		amountCents: 0,
		linkCount: 0,
		disposableEmail: 1
	}
};

const PIN_LAST = {
	id: 'e600',
	type: 'message',
	fields: {
		ipRisk: 2,
		deviceAccounts: 8,
		attemptsLastHour: 40,
		emailAgeDays: 4,
		geoMismatch: 0,
		amountCents: 0,
		linkCount: 3,
		disposableEmail: 0
	}
};
