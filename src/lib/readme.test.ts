import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Results } from './core/schemas.ts';
import { ratioText } from './ui/ratio.ts';

const read = (path: string) =>
	readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

const readme = read('../../README.md');
const results = JSON.parse(read('./data/results.json')) as Results;

const HEADINGS = [
	'## What it is',
	'## Run it',
	'## Results',
	'## What the rules get wrong',
	'## What these numbers do not show',
	'## Accessibility',
	'## How it is built',
	'## Not checked',
	'## Build',
	'## License'
];

// Every line of the README that carries a measured number, built from the results file.
function generated(R: Results): string[] {
	return [
		`- Events: ${R.totals.events} invented events, ${R.totals.abusive} abusive and ${R.totals.legitimate} legitimate`,
		`- Flagged at the default threshold of ${R.threshold}: ${R.totals.flagged} of ${R.totals.events}`,
		`- Precision: ${ratioText(R.overall.precision)}`,
		`- Recall: ${ratioText(R.overall.recall)}`,
		`- False positives: ${ratioText(R.overall.falsePositives)}`,
		`- Missed: ${R.missed.length} of ${R.totals.abusive} abusive events scored below ${R.threshold}`,
		...R.rules.map(
			(rule) =>
				`| ${rule.name} | ${ratioText(rule.precision)} | ${ratioText(rule.recall)} | ${ratioText(rule.falsePositives)} |`
		)
	];
}

describe('README', () => {
	const lines = readme.split('\n');

	it('has its ten sections once each, in order', () => {
		expect(lines.filter((line) => line.startsWith('## '))).toEqual(HEADINGS);
	});

	it('gives the measured results word for word, in order, in the Results section', () => {
		const start = lines.indexOf('## Results');
		const section = lines.slice(start + 1, lines.indexOf('## What the rules get wrong'));
		const expected = generated(results);
		expect(expected).toHaveLength(6 + results.rules.length);
		expect(section.filter((line) => expected.includes(line))).toEqual(expected);
		const header = section.indexOf('| Rule | Precision | Recall | False positives |');
		expect(header).toBeGreaterThanOrEqual(0);
		// The table: header, separator, then one row for each rule and nothing else.
		expect(section.slice(header + 2, header + 2 + results.rules.length)).toEqual(expected.slice(6));
		expect(section[header + 2 + results.rules.length]).toBe('');
	});

	it('writes no count or percentage anywhere else', () => {
		const expected = generated(results);
		const numbered = lines.filter((line) => /\d+ of \d+|\d+\s?%/.test(line));
		expect(numbered.length).toBeGreaterThan(0);
		expect(numbered.filter((line) => !expected.includes(line))).toEqual([]);
	});

	it('would fail on a changed count', () => {
		const changed = structuredClone(results);
		changed.overall.precision.count += 1;
		const line = generated(changed)[2];
		expect(line).not.toBe(generated(results)[2]);
		expect(readme).not.toContain(line);
		expect(readme).toContain(generated(results)[2]);
	});

	// The two plain statements the README makes about the numbers, held to the file as well.
	it('is right that half of what is flagged is legitimate and that no rule is right half the time', () => {
		const flat = readme.replace(/\s+/g, ' ');
		expect(flat).toContain('Half of what the queue flags is legitimate');
		expect(flat).toContain('No single rule is right even half of the time it fires');
		const { count, of } = results.overall.precision;
		expect(Math.round(((of - count) * 100) / of)).toBe(50);
		for (const rule of results.rules) {
			expect(rule.precision.count * 2, rule.name).toBeLessThan(rule.precision.of);
		}
		expect(results.missed.length).toBeGreaterThan(0);
		expect(results.falseAlarms.length).toBe(results.overall.falsePositives.count);
	});

	it('says where it is, what the numbers do not show and what was not checked', () => {
		const flat = readme.replace(/\s+/g, ' ');
		for (const phrase of [
			'https://wolfwdavid.github.io/trust-queue/',
			'rules, not a model',
			'one reviewer',
			'held in memory',
			'No screen reader',
			'Chromium',
			'No automated accessibility scanner'
		]) {
			expect(flat).toContain(phrase);
		}
	});

	it('names no assistant and no planning tool', () => {
		for (const word of ['claude', 'chatgpt', 'gemini', 'copilot', 'gsd', '.planning']) {
			expect(readme.toLowerCase()).not.toContain(word);
		}
	});
});
