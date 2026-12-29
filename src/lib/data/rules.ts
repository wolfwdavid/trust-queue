// The rule set, as data. The engine validates it before use.
export const RULES_DATA = [
	{ id: 'ip-risk', name: 'High-risk network address', field: 'ipRisk', op: 'gte', threshold: 70, weight: 25 },
	{ id: 'shared-device', name: 'Device shared by many accounts', field: 'deviceAccounts', op: 'gte', threshold: 4, weight: 20 },
	{ id: 'burst', name: 'Many attempts in the last hour', field: 'attemptsLastHour', op: 'gte', threshold: 10, weight: 20 },
	{ id: 'new-email', name: 'Email address first seen days ago', field: 'emailAgeDays', op: 'lte', threshold: 3, weight: 10 },
	{ id: 'geo-mismatch', name: 'Address country differs from declared country', field: 'geoMismatch', op: 'eq', threshold: 1, weight: 10 },
	{ id: 'large-payment', name: 'Payment of 500.00 or more', field: 'amountCents', op: 'gte', threshold: 50000, weight: 20 },
	{ id: 'link-heavy', name: 'Three or more links in a message', field: 'linkCount', op: 'gte', threshold: 3, weight: 15 },
	{ id: 'disposable-email', name: 'Disposable email domain', field: 'disposableEmail', op: 'eq', threshold: 1, weight: 25 }
];

// An event is flagged when its score reaches this.
export const FLAG_THRESHOLD = 40;
