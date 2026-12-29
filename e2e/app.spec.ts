import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import type { Results } from '../src/lib/core/schemas.ts';
import { ratioText } from '../src/lib/ui/ratio.ts';

let failedResponses: string[];
let consoleErrors: string[];
let offOriginRequests: string[];

test.beforeEach(({ page, baseURL }) => {
	const origin = new URL(baseURL ?? '').origin + '/';
	failedResponses = [];
	consoleErrors = [];
	offOriginRequests = [];
	page.on('response', (response) => {
		if (response.status() >= 400) failedResponses.push(`${response.status()} ${response.url()}`);
	});
	page.on('console', (message) => {
		if (message.type() === 'error') consoleErrors.push(message.text());
	});
	page.on('request', (request) => {
		if (!request.url().startsWith(origin)) offOriginRequests.push(request.url());
	});
});

test.afterEach(() => {
	expect(failedResponses).toEqual([]);
	expect(consoleErrors).toEqual([]);
	expect(offOriginRequests).toEqual([]);
});

async function ready(page: Page) {
	await page.goto('./');
	await page.locator('section[data-ready]').waitFor();
}

// Body rows of a table found by its caption, as lists of cell texts.
async function rows(page: Page, caption: string): Promise<string[][]> {
	return page
		.getByRole('table', { name: caption })
		.locator('tbody tr')
		.evaluateAll((trs) =>
			trs.map((tr) => [...tr.querySelectorAll('th, td')].map((cell) => (cell.textContent ?? '').trim()))
		);
}

function integer(text: string): number {
	expect(text).toMatch(/^\d+$/);
	return Number(text);
}

test('loads under the base path with the invented-data notice', async ({ page }) => {
	await ready(page);
	expect(new URL(page.url()).pathname).toBe('/trust-queue/');
	await expect(page.locator('h1')).toHaveText('Review queue');
	await expect(page.getByText('All data on this page is invented.')).toBeVisible();
});

test('queue is sorted by score, highest first, ties by event id', async ({ page }) => {
	await ready(page);
	await expect(
		page.getByRole('table', { name: 'Flagged events' }).locator('thead th')
	).toHaveText(['Event', 'Type', 'Score', 'Status']);
	const queue = await rows(page, 'Flagged events');
	expect(queue.length).toBeGreaterThanOrEqual(1);
	expect(queue.length).toBeLessThan(600);
	const scores = queue.map((row) => integer(row[2]));
	for (const score of scores) expect(score).toBeGreaterThanOrEqual(40);
	for (let i = 1; i < queue.length; i++) {
		const inOrder =
			scores[i - 1] > scores[i] || (scores[i - 1] === scores[i] && queue[i - 1][0] < queue[i][0]);
		expect(inOrder, `rows ${i} and ${i + 1}`).toBe(true);
	}
	expect([...new Set(queue.map((row) => row[1]))].sort()).toEqual(['message', 'payment', 'signup']);
});

test('the current item explains its score', async ({ page }) => {
	await ready(page);
	const first = (await rows(page, 'Flagged events'))[0];
	await expect(page.getByRole('heading', { name: /^Current item/ })).toContainText(first[0]);
	const fired = await rows(page, 'Rules that fired');
	expect(fired.length).toBeGreaterThanOrEqual(1);
	const total = integer((await page.getByTestId('total-score').innerText()).trim());
	expect(fired.reduce((sum, row) => sum + integer(row[1]), 0)).toBe(total);
	expect(total).toBe(integer(first[2]));
});

test('the queue is the same after a reload', async ({ page }) => {
	await ready(page);
	const before = (await rows(page, 'Flagged events')).slice(0, 10);
	expect(before).toHaveLength(10);
	await page.reload();
	await page.locator('section[data-ready]').waitFor();
	expect((await rows(page, 'Flagged events')).slice(0, 10)).toEqual(before);
});

test('no label is shown', async ({ page }) => {
	await ready(page);
	await expect(page.locator('body')).not.toHaveText(/abusive|legitimate/i);
});

// The decision tests start with focus inside the queue, where the shortcuts act.
async function focusQueue(page: Page) {
	await page.getByRole('heading', { name: /^Current item/ }).focus();
}

function logRows(page: Page) {
	return page.getByRole('table', { name: 'Decision log' }).locator('tbody tr');
}

function outline(element: Element) {
	const style = getComputedStyle(element);
	return { style: style.outlineStyle, width: parseFloat(style.outlineWidth) };
}

const NO_DECISIONS = 'No decisions yet.';
const REFUSAL = 'A block needs a reason';

test('shortcuts are listed', async ({ page }) => {
	await ready(page);
	await expect(
		page.getByRole('list', { name: 'Keyboard shortcuts' }).getByRole('listitem')
	).toHaveText([/^A\s+approve/, /^B\s+block/, /^S\s+skip/]);
	await expect(
		page.getByText(
			'Shortcuts work while focus is inside the review queue and never while you are typing a reason.'
		)
	).toBeVisible();
});

test('a shortcut does nothing while focus is outside the queue', async ({ page }) => {
	await ready(page);
	expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true);
	for (const key of ['a', 'b', 's']) await page.keyboard.press(key);
	await expect(page.getByText(NO_DECISIONS)).toBeVisible();
	await expect(page.getByRole('status')).toHaveText('');
	expect((await rows(page, 'Flagged events'))[0][3]).toContain('pending');
});

test('approve from the keyboard', async ({ page }) => {
	await ready(page);
	const [first, second] = (await rows(page, 'Flagged events')).map((row) => row[0]);
	await focusQueue(page);
	await page.keyboard.press('a');
	await expect(logRows(page)).toHaveCount(1);
	expect(await rows(page, 'Decision log')).toEqual([['1', first, 'approve', '']]);
	const status = page.getByRole('status');
	await expect(status).toContainText(`Approved ${first}.`);
	await expect(status).toContainText(`Next: ${second}.`);
	const heading = page.getByRole('heading', { name: /^Current item/ });
	await expect(heading).toBeFocused();
	await expect(heading).toContainText(second);
	// The focused heading shows a focus indicator.
	const ring = await heading.evaluate(outline);
	expect(ring.style).not.toBe('none');
	expect(ring.width).toBeGreaterThanOrEqual(2);
	const queue = await rows(page, 'Flagged events');
	expect(queue[0][3]).toBe('approved');
	expect(queue[1][3]).toContain('current');
});

test('a block without a reason is refused', async ({ page }) => {
	await ready(page);
	await focusQueue(page);
	await page.keyboard.press('b');
	await expect(page.getByRole('status')).toContainText(REFUSAL);
	await expect(page.getByText(NO_DECISIONS)).toBeVisible();
	await expect(page.getByRole('textbox', { name: 'Reason for a block' })).toBeFocused();
});

test('typing a reason fires no shortcut, Enter blocks', async ({ page }) => {
	await ready(page);
	const first = (await rows(page, 'Flagged events'))[0][0];
	const box = page.getByRole('textbox', { name: 'Reason for a block' });
	await box.focus();
	await box.pressSequentially('abs test');
	await expect(box).toHaveValue('abs test');
	await expect(page.getByText(NO_DECISIONS)).toBeVisible();
	await page.keyboard.press('Enter');
	await expect(logRows(page)).toHaveCount(1);
	expect(await rows(page, 'Decision log')).toEqual([['1', first, 'block', 'abs test']]);
	await expect(page.getByRole('status')).toContainText(`Blocked ${first}.`);
	await expect(box).toHaveValue('');
});

test('buttons work and skip is logged', async ({ page }) => {
	await ready(page);
	const [first, second] = (await rows(page, 'Flagged events')).map((row) => row[0]);
	await page.getByRole('button', { name: 'Skip (S)' }).click();
	await expect(logRows(page)).toHaveCount(1);
	expect(await rows(page, 'Decision log')).toEqual([['1', first, 'skip', '']]);
	// A click moves focus off the button; it must land on the next item, not be lost.
	await expect(page.getByRole('heading', { name: /^Current item/ })).toBeFocused();
	await page.getByRole('button', { name: 'Approve (A)' }).click();
	await expect(logRows(page)).toHaveCount(2);
	expect(await rows(page, 'Decision log')).toEqual([
		['1', first, 'skip', ''],
		['2', second, 'approve', '']
	]);
	await page.getByRole('button', { name: 'Block (B)' }).click();
	await expect(page.getByRole('status')).toContainText(REFUSAL);
	await expect(logRows(page)).toHaveCount(2);
	await expect(page.getByRole('textbox', { name: 'Reason for a block' })).toBeFocused();
});

test('keyboard only, visible focus', async ({ page }) => {
	await ready(page);
	const approve = page.getByRole('button', { name: 'Approve (A)' });
	await expect(approve).toBeVisible();
	let presses = 0;
	while (!(await approve.evaluate((element) => element === document.activeElement))) {
		expect(++presses, 'Tab presses before reaching Approve').toBeLessThanOrEqual(40);
		await page.keyboard.press('Tab');
	}
	const ring = await approve.evaluate(outline);
	expect(ring.style).not.toBe('none');
	expect(ring.width).toBeGreaterThanOrEqual(2);
	await page.keyboard.press('Enter');
	await expect(logRows(page)).toHaveCount(1);
	await expect(page.getByRole('heading', { name: /^Current item/ })).toBeFocused();
});

test('one status region', async ({ page }) => {
	await ready(page);
	const status = page.getByRole('status');
	await expect(status).toHaveCount(1);
	await focusQueue(page);
	await page.keyboard.press('s');
	await expect(status).toContainText('Skipped');
	await expect(status).toHaveCount(1);
	// The framework's route announcer is a live region too; it sits outside main and stays empty.
	expect(await page.locator('main [aria-live], main [role="alert"]').count()).toBe(0);
	const others = page.locator('[aria-live]:not([role="status"]), [role="alert"]');
	expect(await others.evaluateAll((all) => all.map((element) => element.textContent))).toEqual(
		(await others.count()) === 0 ? [] : ['']
	);
});

test('working through the whole queue', async ({ page }) => {
	await ready(page);
	const n = (await rows(page, 'Flagged events')).length;
	await focusQueue(page);
	for (let i = 0; i < n; i++) await page.keyboard.press('a');
	await expect(logRows(page)).toHaveCount(n);
	await expect(page.getByRole('heading', { name: 'No items left to review' })).toBeFocused();
	await expect(page.getByRole('status')).toContainText('No items left to review.');
	await page.keyboard.press('a');
	await expect(logRows(page)).toHaveCount(n);
});

async function readyRules(page: Page) {
	await page.goto('./rules');
	await page.locator('section[data-ready]').waitFor();
}

// The committed measurement. Playwright runs from the project root.
function committed(): Results {
	return JSON.parse(readFileSync('src/lib/data/results.json', 'utf8')) as Results;
}

test('both pages link to each other', async ({ page }) => {
	await ready(page);
	const links = page.getByRole('navigation', { name: 'Pages' }).getByRole('link');
	await expect(links).toHaveText(['Review queue', 'Rule performance']);
	await links.nth(1).click();
	// The heading first: the queue page carries the same marker, so the marker alone proves nothing.
	await expect(page.locator('h1')).toHaveText('Rule performance');
	await page.locator('section[data-ready]').waitFor();
	expect(new URL(page.url()).pathname).toBe('/trust-queue/rules');
	await expect(page).toHaveTitle('Rule performance - trust-queue');
	await expect(page.getByText('All data on this page is invented.')).toBeVisible();
	await links.nth(0).click();
	await expect(page.locator('h1')).toHaveText('Review queue');
	await page.locator('section[data-ready]').waitFor();
	expect(new URL(page.url()).pathname).toBe('/trust-queue/');
});

test('overall numbers equal the committed results file', async ({ page }) => {
	const file = committed();
	await readyRules(page);
	const caption = `Queue at the default threshold of ${file.threshold}`;
	await expect(page.getByRole('table', { name: caption }).locator('thead th')).toHaveText([
		'Metric',
		'Result'
	]);
	expect(await rows(page, caption)).toEqual([
		['Precision', ratioText(file.overall.precision)],
		['Recall', ratioText(file.overall.recall)],
		['False positives', ratioText(file.overall.falsePositives)]
	]);
});

test('per-rule numbers equal the committed results file', async ({ page }) => {
	const file = committed();
	await readyRules(page);
	const table = page.getByRole('table', { name: 'Each rule on its own' });
	await expect(table.locator('thead th')).toHaveText([
		'Rule',
		'Precision',
		'Recall',
		'False positives'
	]);
	expect(await rows(page, 'Each rule on its own')).toEqual(
		file.rules.map((rule) => [
			rule.name,
			ratioText(rule.precision),
			ratioText(rule.recall),
			ratioText(rule.falsePositives)
		])
	);
	await expect(table.locator('tbody tr > :first-child:is(th[scope="row"])')).toHaveCount(
		file.rules.length
	);
});

test('definitions are one click away', async ({ page }) => {
	await readyRules(page);
	const details = page.locator('details');
	// Plain strings: the match ignores line breaks in the page source.
	const precision = details.getByText('how many are abusive');
	// It is in the page, closed: hidden must not pass because the text is missing.
	await expect(precision).toHaveCount(1);
	await expect(precision).toBeHidden();
	await details.locator('summary').filter({ hasText: 'What these numbers mean' }).click();
	await expect(precision).toBeVisible();
	await expect(details.getByText('Of all abusive events in the set')).toBeVisible();
	await expect(details.getByText('Legitimate events flagged')).toBeVisible();
	await expect(details.locator('dt')).toHaveText(['Flagged', 'Precision', 'Recall', 'False positives']);
});

test('decisions survive a visit to the rules page', async ({ page }) => {
	await ready(page);
	await focusQueue(page);
	await page.keyboard.press('a');
	await expect(logRows(page)).toHaveCount(1);
	const entry = await rows(page, 'Decision log');
	await page.getByRole('link', { name: 'Rule performance' }).click();
	await expect(page.locator('h1')).toHaveText('Rule performance');
	await page.locator('section[data-ready]').waitFor();
	await page.getByRole('link', { name: 'Review queue' }).click();
	await expect(page.locator('h1')).toHaveText('Review queue');
	await page.locator('section[data-ready]').waitFor();
	expect(await rows(page, 'Decision log')).toEqual(entry);
	expect((await rows(page, 'Flagged events'))[0][3]).toBe('approved');
});

test('the queue page shows no label after the rules page was visited', async ({ page }) => {
	await readyRules(page);
	await page.getByRole('link', { name: 'Review queue' }).click();
	await expect(page.locator('h1')).toHaveText('Review queue');
	await page.locator('section[data-ready]').waitFor();
	await expect(page.locator('main')).not.toHaveText(/abusive|legitimate|precision|recall/i);
});
