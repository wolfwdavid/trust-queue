import { expect, test, type Page } from '@playwright/test';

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
	).toHaveText(['Event', 'Type', 'Score']);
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
