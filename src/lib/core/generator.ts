import { EVENT_TYPES, FIELDS, type Event, type Label } from './schemas.ts';

export const SEED = 20261228;
export const EVENT_COUNT = 600;

type Field = (typeof FIELDS)[number];
type EventType = (typeof EVENT_TYPES)[number];

// Each field's value from one raw draw v, on the suspicious side and on the clean side.
// The two sides overlap around the rule's threshold, so no single field settles a case.
const DRAW: Record<Field, { only?: EventType; suspicious: (v: number) => number; clean: (v: number) => number }> = {
	ipRisk: { suspicious: (v) => 60 + (v % 40), clean: (v) => v % 78 },
	deviceAccounts: { suspicious: (v) => 3 + (v % 10), clean: (v) => 1 + (v % 4) },
	attemptsLastHour: { suspicious: (v) => 7 + (v % 34), clean: (v) => 1 + (v % 10) },
	emailAgeDays: { suspicious: (v) => v % 6, clean: (v) => 2 + (v % 1999) },
	geoMismatch: { suspicious: (v) => (v % 5 < 4 ? 1 : 0), clean: (v) => (v % 10 < 1 ? 1 : 0) },
	amountCents: {
		only: 'payment',
		suspicious: (v) => 35000 + (v % 465001),
		clean: (v) => 100 + (v % 55400)
	},
	linkCount: { only: 'message', suspicious: (v) => 2 + (v % 9), clean: (v) => v % 4 },
	disposableEmail: {
		only: 'signup',
		suspicious: (v) => (v % 5 < 4 ? 1 : 0),
		clean: (v) => (v % 10 < 1 ? 1 : 0)
	}
};

// mulberry32: 32-bit integer arithmetic only, so every engine gives the same sequence.
function mulberry32(seed: number): () => number {
	let a = seed;
	return () => {
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return (t ^ (t >>> 14)) >>> 0;
	};
}

// The events and, apart from them, the hidden class of each. Always 18 draws per event.
export function generate(): { events: Event[]; labels: Record<string, Label> } {
	const next = mulberry32(SEED);
	const events: Event[] = [];
	const labels: Record<string, Label> = {};
	for (let i = 0; i < EVENT_COUNT; i++) {
		const id = `e${String(i + 1).padStart(3, '0')}`;
		const type = EVENT_TYPES[i % 3];
		const abusive = next() % 100 < 20;
		const r = next() % 100;
		// 15% of abusive events look clean; 8% of legitimate events look suspicious.
		const rate = abusive ? (r < 15 ? 5 : 65) : r < 8 ? 55 : 6;
		const fields = {} as Event['fields'];
		for (const field of FIELDS) {
			const { only, suspicious, clean } = DRAW[field];
			const side = next() % 100 < rate ? suspicious : clean;
			const value = side(next());
			fields[field] = only === undefined || only === type ? value : 0;
		}
		events.push({ id, type, fields });
		labels[id] = abusive ? 'abusive' : 'legitimate';
	}
	return { events, labels };
}
