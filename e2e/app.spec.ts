import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import type { Results } from '../src/lib/core/schemas.ts';
import { contrast, hexToRgb, type Rgb } from '../src/lib/ui/contrast.ts';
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

// Body rows of a table found by its caption, as lists of cell texts. A button inside a cell is
// a control, not part of the cell's value, so its text is left out.
async function rows(page: Page, caption: string): Promise<string[][]> {
	return page
		.getByRole('table', { name: caption })
		.locator('tbody tr')
		.evaluateAll((trs) =>
			trs.map((tr) =>
				[...tr.querySelectorAll('th, td')].map((cell) =>
					[...cell.childNodes]
						.filter((node) => node.nodeName !== 'BUTTON' && node.nodeType !== Node.COMMENT_NODE)
						.map((node) => node.textContent ?? '')
						.join('')
						.trim()
				)
			)
		);
}

const HASH = /^[0-9a-f]{64}$/;

// The first four cells of each log row, after checking that the rest are the undone sequence
// number (empty here) and two hashes.
async function logCells(page: Page): Promise<string[][]> {
	const all = await rows(page, 'Decision log');
	for (const row of all) {
		expect(row).toHaveLength(7);
		expect(row[5]).toMatch(HASH);
		expect(row[6]).toMatch(HASH);
	}
	return all.map((row) => row.slice(0, 4));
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
	expect(await logCells(page)).toEqual([['1', first, 'approve', '']]);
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
	expect(await logCells(page)).toEqual([['1', first, 'block', 'abs test']]);
	await expect(page.getByRole('status')).toContainText(`Blocked ${first}.`);
	await expect(box).toHaveValue('');
});

test('buttons work and skip is logged', async ({ page }) => {
	await ready(page);
	const [first, second] = (await rows(page, 'Flagged events')).map((row) => row[0]);
	await page.getByRole('button', { name: 'Skip (S)' }).click();
	await expect(logRows(page)).toHaveCount(1);
	expect(await logCells(page)).toEqual([['1', first, 'skip', '']]);
	// A click moves focus off the button; it must land on the next item, not be lost.
	await expect(page.getByRole('heading', { name: /^Current item/ })).toBeFocused();
	await page.getByRole('button', { name: 'Approve (A)' }).click();
	await expect(logRows(page)).toHaveCount(2);
	expect(await logCells(page)).toEqual([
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

const NOTICE =
	'The log is held in memory and is lost when the page is reloaded. Export it to keep a copy.';
const intact = (count: number) => `Log verified: all ${count} entries are intact.`;

// An approve, a block with a reason and a skip, from the keyboard.
async function threeDecisions(page: Page) {
	await focusQueue(page);
	await page.keyboard.press('a');
	await expect(logRows(page)).toHaveCount(1);
	await page.getByRole('textbox', { name: 'Reason for a block' }).fill('card testing');
	await page.keyboard.press('Enter');
	await expect(logRows(page)).toHaveCount(2);
	await expect(page.getByRole('heading', { name: /^Current item/ })).toBeFocused();
	await page.keyboard.press('s');
	await expect(logRows(page)).toHaveCount(3);
}

function logButton(page: Page, name: string) {
	return page.getByRole('button', { name, exact: true });
}

test('each entry shows its hash and the previous hash', async ({ page }) => {
	await ready(page);
	await threeDecisions(page);
	await expect(page.getByRole('table', { name: 'Decision log' }).locator('thead th')).toHaveText([
		'Sequence',
		'Event',
		'Decision',
		'Reason',
		'Undoes',
		'Previous hash',
		'Hash'
	]);
	const log = await rows(page, 'Decision log');
	expect(log.map((row) => row[2])).toEqual(['approve', 'block', 'skip']);
	expect(log[0][5]).toBe('0'.repeat(64));
	for (const [index, row] of log.entries()) {
		expect(row[4]).toBe('');
		expect(row[5]).toMatch(HASH);
		expect(row[6]).toMatch(HASH);
		if (index > 0) expect(row[5]).toBe(log[index - 1][6]);
	}
	expect(new Set(log.map((row) => row[6])).size).toBe(3);
});

test('verify reports an intact log', async ({ page }) => {
	await ready(page);
	await logButton(page, 'Verify log').click();
	await expect(page.getByTestId('verify-result')).toHaveText(intact(0));
	await expect(page.getByRole('status')).toHaveText(intact(0));
	await threeDecisions(page);
	// A decision changes the log shown, so the earlier result is gone.
	await expect(page.getByTestId('verify-result')).toHaveCount(0);
	await logButton(page, 'Verify log').click();
	await expect(page.getByTestId('verify-result')).toHaveText(intact(3));
	await expect(page.getByRole('status')).toHaveText(intact(3));
});

test('the tamper demo makes verification fail, and reset restores it', async ({ page }) => {
	await ready(page);
	const status = page.getByRole('status');
	await logButton(page, 'Tamper with an entry (demo)').click();
	await expect(status).toHaveText('There is no entry to alter yet. Decide an item first.');
	await expect(page.getByText(NO_DECISIONS)).toBeVisible();

	await threeDecisions(page);
	const before = await rows(page, 'Decision log');
	const demo = page.getByText(
		'Demo: entry 2 below was altered on this page. The log kept by the service is unchanged.'
	);
	await expect(demo).toHaveCount(0);
	await logButton(page, 'Tamper with an entry (demo)').click();
	await expect(status).toHaveText(
		'Demo: entry 2 was altered on this page only. Verify the log to see the check fail.'
	);
	await expect(demo).toBeVisible();
	const altered = await rows(page, 'Decision log');
	expect(altered[1][3]).toBe('card testing (altered)');
	// Only that one reason differs: the hashes are as they were.
	expect(altered.map((row, index) => (index === 1 ? [...row.slice(0, 3), ...row.slice(4)] : row))).toEqual(
		before.map((row, index) => (index === 1 ? [...row.slice(0, 3), ...row.slice(4)] : row))
	);

	await logButton(page, 'Verify log').click();
	const failed = 'Verification failed: entry 2 is the first that does not match.';
	await expect(page.getByTestId('verify-result')).toHaveText(failed);
	await expect(status).toHaveText(failed);

	await logButton(page, 'Reset the demo').click();
	await expect(status).toHaveText('Demo reset. The log shown is the one kept by the service.');
	await expect(demo).toHaveCount(0);
	await expect(page.getByTestId('verify-result')).toHaveCount(0);
	expect(await rows(page, 'Decision log')).toEqual(before);
	await logButton(page, 'Verify log').click();
	await expect(page.getByTestId('verify-result')).toHaveText(intact(3));
});

test('a new decision ends the tamper demo', async ({ page }) => {
	await ready(page);
	await threeDecisions(page);
	await logButton(page, 'Tamper with an entry (demo)').click();
	await expect(page.getByText(/^Demo: entry 2 below was altered/)).toBeVisible();
	await focusQueue(page);
	await page.keyboard.press('a');
	await expect(logRows(page)).toHaveCount(4);
	await expect(page.getByText(/^Demo: entry/)).toHaveCount(0);
	expect((await rows(page, 'Decision log'))[1][3]).toBe('card testing');
	await logButton(page, 'Verify log').click();
	await expect(page.getByTestId('verify-result')).toHaveText(intact(4));
});

test('undo adds an entry and returns the item to the queue', async ({ page }) => {
	await ready(page);
	const [first, second] = (await rows(page, 'Flagged events')).map((row) => row[0]);
	// Nothing is decided yet, so there is nothing to undo.
	await expect(page.getByRole('button', { name: /^Undo / })).toHaveCount(0);
	await focusQueue(page);
	await page.keyboard.press('a');
	await expect(logRows(page)).toHaveCount(1);
	const original = (await rows(page, 'Decision log'))[0];
	await expect(page.getByRole('button', { name: /^Undo / })).toHaveCount(1);
	const undo = page.getByRole('button', { name: `Undo ${first}`, exact: true });
	await expect(undo).toHaveText('Undo');
	await undo.click();

	await expect(logRows(page)).toHaveCount(2);
	const log = await rows(page, 'Decision log');
	expect(log[0]).toEqual(original);
	expect(log[1].slice(0, 5)).toEqual(['2', first, 'undo', '', '1']);
	expect(log[1][5]).toBe(original[6]);
	const queue = await rows(page, 'Flagged events');
	expect(queue[0]).toEqual([first, queue[0][1], queue[0][2], 'pending (current)']);
	expect(queue[1][0]).toBe(second);
	expect(queue[1][3]).toBe('pending');
	const heading = page.getByRole('heading', { name: /^Current item/ });
	await expect(heading).toContainText(first);
	await expect(heading).toBeFocused();
	await expect(page.getByRole('status')).toHaveText(
		`Undid the decision on ${first}. It is pending again.`
	);
	await expect(page.getByRole('button', { name: /^Undo / })).toHaveCount(0);
	await logButton(page, 'Verify log').click();
	await expect(page.getByTestId('verify-result')).toHaveText(intact(2));

	await focusQueue(page);
	await page.keyboard.press('a');
	await expect(logRows(page)).toHaveCount(3);
	expect((await rows(page, 'Decision log'))[2].slice(0, 5)).toEqual(['3', first, 'approve', '', '']);
	expect((await rows(page, 'Flagged events'))[0][3]).toBe('approved');
});

test('export downloads the log as JSON', async ({ page }) => {
	await ready(page);
	await focusQueue(page);
	await page.keyboard.press('a');
	await expect(logRows(page)).toHaveCount(1);
	await page.getByRole('textbox', { name: 'Reason for a block' }).fill('card testing');
	await page.keyboard.press('Enter');
	await expect(logRows(page)).toHaveCount(2);
	const table = await rows(page, 'Decision log');

	// The second export is made while the altered copy is on screen: the file must not hold it.
	for (const tampered of [false, true]) {
		if (tampered) {
			await logButton(page, 'Tamper with an entry (demo)').click();
			await expect(page.getByText(/^Demo: entry 1 below was altered/)).toBeVisible();
			expect((await rows(page, 'Decision log'))[0][3]).toBe('(altered)');
		}
		const [download] = await Promise.all([
			page.waitForEvent('download'),
			logButton(page, 'Export log as JSON').click()
		]);
		expect(download.suggestedFilename()).toBe('trust-queue-log.json');
		const text = readFileSync(await download.path(), 'utf8');
		expect(text).toContain('\n\t');
		const file = JSON.parse(text) as { entries: Record<string, unknown>[] };
		expect(Object.keys(file)).toEqual(['entries']);
		expect(
			file.entries.map((entry) => [
				String(entry.seq),
				entry.eventId,
				entry.decision,
				entry.reason,
				entry.undoes === undefined ? '' : String(entry.undoes),
				entry.prevHash,
				entry.hash
			])
		).toEqual(table);
		await expect(page.getByRole('status')).toHaveText('Exported 2 entries.');
	}
});

test('the page says the log is lost on reload', async ({ page }) => {
	await ready(page);
	await expect(page.getByText(NOTICE)).toBeVisible();
	await focusQueue(page);
	await page.keyboard.press('a');
	await expect(logRows(page)).toHaveCount(1);
	await page.reload();
	await page.locator('section[data-ready]').waitFor();
	await expect(page.getByText(NO_DECISIONS)).toBeVisible();
	expect((await rows(page, 'Flagged events'))[0][3]).toContain('pending');
});

test('every outcome goes through the one status region', async ({ page }) => {
	await ready(page);
	const status = page.getByRole('status');
	const first = (await rows(page, 'Flagged events'))[0][0];
	await focusQueue(page);
	await page.keyboard.press('a');
	await expect(status).toContainText(`Approved ${first}.`);
	const steps: [() => Promise<unknown>, RegExp][] = [
		[() => page.getByRole('button', { name: `Undo ${first}`, exact: true }).click(), /^Undid /],
		[() => page.keyboard.press('s'), /^Skipped /],
		[() => logButton(page, 'Verify log').click(), /^Log verified/],
		[() => logButton(page, 'Tamper with an entry (demo)').click(), /^Demo: entry 2 was altered/],
		[() => logButton(page, 'Verify log').click(), /^Verification failed: entry 2 /],
		[() => logButton(page, 'Reset the demo').click(), /^Demo reset/]
	];
	for (const [act, text] of steps) {
		await act();
		await expect(status).toHaveText(text);
		await expect(status).toHaveCount(1);
	}
	const [download] = await Promise.all([
		page.waitForEvent('download'),
		logButton(page, 'Export log as JSON').click()
	]);
	expect(download.suggestedFilename()).toBe('trust-queue-log.json');
	await expect(status).toHaveText('Exported 3 entries.');
	await expect(status).toHaveCount(1);
	expect(await page.locator('main [aria-live], main [role="alert"], main output').count()).toBe(0);
});

test('the log buttons are in order and outside the queue', async ({ page }) => {
	await ready(page);
	const names = [
		'Verify log',
		'Export log as JSON',
		'Tamper with an entry (demo)',
		'Reset the demo'
	];
	expect(
		await page
			.locator('main button')
			.evaluateAll((all) => all.filter((b) => !b.closest('section')).map((b) => b.textContent?.trim()))
	).toEqual(names);
	// A shortcut key pressed on one of them decides nothing.
	await logButton(page, 'Verify log').focus();
	for (const key of ['a', 'b', 's']) await page.keyboard.press(key);
	await expect(page.getByText(NO_DECISIONS)).toBeVisible();
});

const matching = (shown: number, total: number) => `Showing ${shown} of ${total} flagged events.`;

test('filter by event type', async ({ page }) => {
	await ready(page);
	const all = await rows(page, 'Flagged events');
	const type = page.getByRole('combobox', { name: 'Event type' });
	await expect(type.locator('option')).toHaveText(['All types', 'signup', 'payment', 'message']);
	await expect(page.getByTestId('match-count')).toHaveText(matching(all.length, all.length));
	// selectOption sets the value without focusing, so focus is put there first, as a visitor would.
	await type.focus();
	await type.selectOption('payment');
	const payments = all.filter((row) => row[1] === 'payment');
	expect(payments.length).toBeGreaterThan(0);
	await expect(page.getByTestId('match-count')).toHaveText(matching(payments.length, all.length));
	const shown = await rows(page, 'Flagged events');
	expect(shown.map((row) => row.slice(0, 3))).toEqual(payments.map((row) => row.slice(0, 3)));
	expect(shown[0][3]).toBe('pending (current)');
	await expect(page.getByRole('heading', { name: /^Current item/ })).toHaveText(
		`Current item: ${payments[0][0]}, payment`
	);
	// Choosing a filter is not announced and does not move focus.
	await expect(page.getByRole('status')).toHaveText('');
	await expect(type).toBeFocused();
	await type.selectOption('All types');
	await expect(page.getByTestId('match-count')).toHaveText(matching(all.length, all.length));
	expect(await rows(page, 'Flagged events')).toEqual(all);
});

test('filter by decision status', async ({ page }) => {
	await ready(page);
	const all = await rows(page, 'Flagged events');
	const [first, second] = all.map((row) => row[0]);
	const status = page.getByRole('combobox', { name: 'Decision status' });
	await expect(status.locator('option')).toHaveText([
		'All statuses',
		'pending',
		'approved',
		'blocked',
		'skipped'
	]);
	await focusQueue(page);
	await page.keyboard.press('a');
	await expect(logRows(page)).toHaveCount(1);
	await page.keyboard.press('s');
	await expect(logRows(page)).toHaveCount(2);

	await status.selectOption('approved');
	await expect(page.getByTestId('match-count')).toHaveText(matching(1, all.length));
	expect((await rows(page, 'Flagged events')).map((row) => [row[0], row[3]])).toEqual([
		[first, 'approved']
	]);
	await status.selectOption('skipped');
	await expect(page.getByTestId('match-count')).toHaveText(matching(1, all.length));
	expect((await rows(page, 'Flagged events')).map((row) => [row[0], row[3]])).toEqual([
		[second, 'skipped']
	]);
	await status.selectOption('pending');
	await expect(page.getByTestId('match-count')).toHaveText(matching(all.length - 2, all.length));
	expect((await rows(page, 'Flagged events')).map((row) => row[0])).toEqual(
		all.slice(2).map((row) => row[0])
	);
});

test('both filters together, and nothing matching', async ({ page }) => {
	await ready(page);
	const total = (await rows(page, 'Flagged events')).length;
	await page.getByRole('combobox', { name: 'Event type' }).selectOption('message');
	await page.getByRole('combobox', { name: 'Decision status' }).selectOption('blocked');
	await expect(page.getByTestId('match-count')).toHaveText(matching(0, total));
	await expect(page.getByRole('table', { name: 'Flagged events' }).locator('tbody tr')).toHaveCount(0);
	await expect(page.getByRole('heading', { level: 3 })).toHaveText(
		'No pending items match the filters'
	);
	// With nothing current, a shortcut decides nothing.
	await page.getByRole('heading', { level: 3 }).focus();
	await page.keyboard.press('a');
	await expect(page.getByText(NO_DECISIONS)).toBeVisible();
});

test('decisions act on the filtered queue', async ({ page }) => {
	await ready(page);
	const all = await rows(page, 'Flagged events');
	const messages = all.filter((row) => row[1] === 'message').map((row) => row[0]);
	// Otherwise the first message would be the current item with or without the filter.
	expect(all[0][0]).not.toBe(messages[0]);
	await page.getByRole('combobox', { name: 'Event type' }).selectOption('message');
	await expect(page.getByRole('heading', { name: /^Current item/ })).toContainText(messages[0]);
	await focusQueue(page);
	await page.keyboard.press('a');
	await expect(logRows(page)).toHaveCount(1);
	expect(await logCells(page)).toEqual([['1', messages[0], 'approve', '']]);
	const heading = page.getByRole('heading', { name: /^Current item/ });
	await expect(heading).toHaveText(`Current item: ${messages[1]}, message`);
	await expect(heading).toBeFocused();
	await expect(page.getByRole('status')).toContainText(`Next: ${messages[1]}.`);
	await expect(page.getByTestId('match-count')).toHaveText(matching(messages.length, all.length));
});

test('choosing a filter option fires no shortcut', async ({ page }) => {
	await ready(page);
	await page.getByRole('combobox', { name: 'Decision status' }).focus();
	for (const key of ['s', 'a', 'b']) await page.keyboard.press(key);
	await expect(page.getByText(NO_DECISIONS)).toBeVisible();
	await expect(page.getByRole('status')).toHaveText('');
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

const CHOSEN = 'At the chosen threshold';

// What the slider's table shows for one sweep entry.
function chosenRows(file: Results, entry: Results['sweep'][number]): string[][] {
	return [
		['Flagged', `${entry.precision.of} of ${file.totals.events}`],
		['Precision', ratioText(entry.precision)],
		['Recall', ratioText(entry.recall)],
		['False positives', ratioText(entry.falsePositives)]
	];
}

function slider(page: Page) {
	return page.getByRole('slider', { name: 'Flag threshold' });
}

test('the slider starts at the default, marked as the default', async ({ page }) => {
	const file = committed();
	await readyRules(page);
	await expect(page.getByRole('heading', { level: 2, name: 'Move the threshold' })).toBeVisible();
	await expect(slider(page)).toHaveValue(String(file.threshold));
	const line = page.locator('#threshold-value');
	await expect(line).toHaveText(`Threshold ${file.threshold} (default)`);
	await expect(slider(page)).toHaveAttribute('aria-valuetext', `Threshold ${file.threshold} (default)`);
	await expect(page.getByRole('table', { name: CHOSEN }).locator('thead th')).toHaveText([
		'Metric',
		'Result'
	]);
	expect(await rows(page, CHOSEN)).toEqual([
		['Flagged', `${file.totals.flagged} of ${file.totals.events}`],
		['Precision', ratioText(file.overall.precision)],
		['Recall', ratioText(file.overall.recall)],
		['False positives', ratioText(file.overall.falsePositives)]
	]);
});

test('the slider moves from the keyboard', async ({ page }) => {
	const file = committed();
	const at = file.sweep.findIndex((entry) => entry.threshold === file.threshold);
	const next = file.sweep[at + 1];
	const first = file.sweep[0];
	const last = file.sweep[file.sweep.length - 1];
	await readyRules(page);
	await slider(page).focus();

	await page.keyboard.press('ArrowRight');
	await expect(slider(page)).toHaveValue(String(next.threshold));
	const text = `Threshold ${next.threshold}. The default is ${file.threshold}.`;
	await expect(page.locator('#threshold-value')).toHaveText(text);
	await expect(slider(page)).toHaveAttribute('aria-valuetext', text);
	await expect.poll(() => rows(page, CHOSEN)).toEqual(chosenRows(file, next));

	// No event can fire all eight rules: three of them read a field only one event type has.
	await page.keyboard.press('End');
	await expect(slider(page)).toHaveValue(String(last.threshold));
	await expect.poll(() => rows(page, CHOSEN)).toEqual(chosenRows(file, last));
	expect((await rows(page, CHOSEN))[1]).toEqual(['Precision', 'not defined (0 of 0)']);

	await page.keyboard.press('Home');
	await expect(slider(page)).toHaveValue('0');
	expect(first.threshold).toBe(0);
	await expect.poll(() => rows(page, CHOSEN)).toEqual(chosenRows(file, first));
	const atZero = await rows(page, CHOSEN);
	expect(atZero[0]).toEqual(['Flagged', `${file.totals.events} of ${file.totals.events}`]);
	expect(atZero[2]).toEqual(['Recall', ratioText(first.recall)]);
});

test('the slider moves with the pointer', async ({ page }) => {
	const file = committed();
	const middle = Math.floor(file.sweep.length / 2);
	const entry =
		file.sweep[middle].threshold === file.threshold ? file.sweep[middle + 1] : file.sweep[middle];
	await readyRules(page);
	await slider(page).fill(String(entry.threshold));
	await expect(page.locator('#threshold-value')).toHaveText(
		`Threshold ${entry.threshold}. The default is ${file.threshold}.`
	);
	await expect.poll(() => rows(page, CHOSEN)).toEqual(chosenRows(file, entry));
	await page.getByRole('button', { name: `Reset to default (${file.threshold})`, exact: true }).click();
	await expect(slider(page)).toHaveValue(String(file.threshold));
	await expect(page.locator('#threshold-value')).toHaveText(/\(default\)$/);
});

test('the slider does not change the published numbers or the queue', async ({ page }) => {
	const file = committed();
	const last = file.sweep[file.sweep.length - 1];
	const overall = `Queue at the default threshold of ${file.threshold}`;
	await readyRules(page);
	const before = [await rows(page, overall), await rows(page, 'Each rule on its own')];
	expect(before[0]).toHaveLength(3);
	expect(before[1]).toHaveLength(file.rules.length);
	await slider(page).focus();
	await page.keyboard.press('End');
	await expect.poll(() => rows(page, CHOSEN)).toEqual(chosenRows(file, last));
	expect([await rows(page, overall), await rows(page, 'Each rule on its own')]).toEqual(before);
	await page.getByRole('link', { name: 'Review queue' }).click();
	await expect(page.locator('h1')).toHaveText('Review queue');
	await page.locator('section[data-ready]').waitFor();
	const queue = await rows(page, 'Flagged events');
	expect(queue).toHaveLength(file.totals.flagged);
	for (const row of queue) expect(integer(row[2])).toBeGreaterThanOrEqual(file.threshold);
});

test('the missed and flagged-in-error lists equal the committed results file', async ({ page }) => {
	const file = committed();
	await readyRules(page);
	await expect(
		page.getByRole('heading', { level: 2, name: 'What the rules get wrong at the default threshold' })
	).toBeVisible();
	for (const [title, list] of [
		['Abusive events the rules missed', file.missed],
		['Legitimate events the rules flagged', file.falseAlarms]
	] as const) {
		const caption = `${title} (${list.length})`;
		await expect(page.getByRole('table', { name: caption }).locator('thead th')).toHaveText([
			'Event',
			'Type',
			'Score'
		]);
		expect(await rows(page, caption)).toEqual(
			list.length === 0
				? [['None.']]
				: list.map((entry) => [entry.id, entry.type, String(entry.score)])
		);
	}
	for (const entry of file.missed) expect(entry.score).toBeLessThan(file.threshold);
	for (const entry of file.falseAlarms) expect(entry.score).toBeGreaterThanOrEqual(file.threshold);
});

test('one status region on the rules page', async ({ page }) => {
	await readyRules(page);
	const status = page.getByRole('status');
	await expect(status).toHaveCount(1);
	await slider(page).focus();
	for (const key of ['ArrowRight', 'End', 'Home', 'ArrowLeft']) {
		await page.keyboard.press(key);
		await expect(status).toHaveText('');
	}
	await expect(page.locator('#threshold-value')).not.toHaveText(/\(default\)$/);
	await expect(status).toHaveCount(1);
	await expect(status).toHaveText('');
});

const PAGES = ['./', './rules'] as const;
const SCHEMES = ['light', 'dark'] as const;

// Each page in a state that shows everything it has. The queue page: one item approved, one
// blocked with a reason, the first decision undone, so the log table, its hashes and an Undo
// button are on screen. The rules page: the definitions opened.
async function everything(page: Page, path: (typeof PAGES)[number]) {
	if (path === './rules') {
		await readyRules(page);
		await page.locator('summary').click();
		await expect(page.locator('details dd').first()).toBeVisible();
		return;
	}
	await ready(page);
	const first = (await rows(page, 'Flagged events'))[0][0];
	await focusQueue(page);
	await page.keyboard.press('a');
	await expect(logRows(page)).toHaveCount(1);
	await page.getByRole('textbox', { name: 'Reason for a block' }).fill('card testing');
	await page.keyboard.press('Enter');
	await expect(logRows(page)).toHaveCount(2);
	await page.getByRole('button', { name: `Undo ${first}`, exact: true }).click();
	await expect(logRows(page)).toHaveCount(3);
	await expect(page.getByRole('button', { name: /^Undo / })).toHaveCount(1);
}

// The seven colour tokens of each scheme, read from the stylesheet, as the browser reports colours.
function tokens(): Record<(typeof SCHEMES)[number], Record<string, string>> {
	const [light, dark] = readFileSync('src/lib/ui/theme.css', 'utf8').split(
		'@media (prefers-color-scheme: dark)'
	);
	const read = (block: string) =>
		Object.fromEntries(
			[...block.matchAll(/(--[a-z]+): (#[0-9a-f]{6});/g)].map((match) => [
				match[1],
				`rgb(${hexToRgb(match[2]).join(', ')})`
			])
		);
	const found = { light: read(light), dark: read(dark) };
	expect(Object.keys(found.light)).toHaveLength(7);
	expect(Object.keys(found.dark)).toEqual(Object.keys(found.light));
	return found;
}

// A colour the page reports that is not a plain opaque rgb() counts as no contrast at all.
function ratio(foreground: string, background: string): number {
	const read = (text: string): Rgb | null => {
		const parts = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(text);
		return parts ? [Number(parts[1]), Number(parts[2]), Number(parts[3])] : null;
	};
	const [a, b] = [read(foreground), read(background)];
	return a && b ? contrast(a, b) : 0;
}

// The colours of everything visible that holds text or is a control, and of the focused element's
// outline, as computed by the browser.
function colours(page: Page) {
	return page.evaluate(() => {
		// The nearest ancestor-or-self that paints a background.
		const behind = (start: Element | null): string => {
			for (let node = start; node; node = node.parentElement) {
				const colour = getComputedStyle(node).backgroundColor;
				if (colour !== 'rgba(0, 0, 0, 0)') return colour;
			}
			return 'none';
		};
		const what = (element: Element) =>
			`${element.tagName} ${(element.textContent ?? '').trim().slice(0, 40)}`;
		const focused = document.activeElement!;
		const outline = getComputedStyle(focused);
		return {
			body: getComputedStyle(document.body).backgroundColor,
			text: [
				...document.body.querySelectorAll(
					'h1, h2, h3, p, li, dt, dd, label, summary, a, button, input, select, option, th, td, caption, kbd, code'
				)
			]
				.filter((element) => element.checkVisibility())
				.map((element) => ({
					what: what(element),
					color: getComputedStyle(element).color,
					background: behind(element)
				})),
			borders: [...document.body.querySelectorAll('button, input, select, th, td')]
				.filter((element) => element.checkVisibility())
				.map((element) => ({
					what: what(element),
					style: getComputedStyle(element).borderTopStyle,
					color: getComputedStyle(element).borderTopColor,
					around: behind(element.parentElement)
				})),
			outline: {
				what: what(focused),
				style: outline.outlineStyle,
				color: outline.outlineColor,
				own: behind(focused),
				around: behind(focused.parentElement)
			}
		};
	});
}

// Puts keyboard focus on a control, so its focus outline is drawn.
async function focusByKeyboard(page: Page, path: (typeof PAGES)[number]) {
	const control =
		path === './'
			? page.getByRole('button', { name: 'Verify log', exact: true })
			: page.getByRole('button', { name: /^Reset to default/ });
	await control.focus();
	await page.keyboard.press('Tab');
	await page.keyboard.press('Shift+Tab');
	await expect(control).toBeFocused();
}

test('meets contrast in light and dark themes', async ({ page }) => {
	const theme = tokens();
	const lowest: Record<string, number> = {};
	for (const path of PAGES) {
		await everything(page, path);
		await focusByKeyboard(page, path);
		for (const scheme of SCHEMES) {
			await page.emulateMedia({ colorScheme: scheme });
			const seen = await colours(page);
			expect(seen.body).toBe(theme[scheme]['--bg']);
			expect(seen.text.length).toBeGreaterThan(20);
			const measured = seen.text.map((entry) => ({
				...entry,
				ratio: ratio(entry.color, entry.background)
			}));
			expect(measured.filter((entry) => entry.ratio < 4.5)).toEqual([]);
			expect(seen.borders.length).toBeGreaterThan(5);
			expect(
				seen.borders.filter((entry) => entry.style !== 'solid' || ratio(entry.color, entry.around) < 3)
			).toEqual([]);
			expect(seen.outline.style).toBe('solid');
			expect(ratio(seen.outline.color, seen.outline.own)).toBeGreaterThanOrEqual(3);
			expect(ratio(seen.outline.color, seen.outline.around)).toBeGreaterThanOrEqual(3);
			lowest[scheme] = Math.min(lowest[scheme] ?? 21, ...measured.map((entry) => entry.ratio));
		}
		await page.emulateMedia({ colorScheme: null });
	}
	// Shown in the test report: the lowest text contrast found on the rendered pages.
	test.info().annotations.push({
		type: 'lowest text contrast',
		description: `light ${lowest.light.toFixed(2)}, dark ${lowest.dark.toFixed(2)}`
	});
	console.log(`lowest text contrast: light ${lowest.light.toFixed(2)}, dark ${lowest.dark.toFixed(2)}`);
});

test('state is never shown by colour alone', async ({ page }) => {
	const theme = tokens();
	for (const path of PAGES) {
		await everything(page, path);
		await focusByKeyboard(page, path);
		for (const scheme of SCHEMES) {
			await page.emulateMedia({ colorScheme: scheme });
			const seen = await colours(page);
			const used = new Set([
				...seen.text.flatMap((entry) => [entry.color, entry.background]),
				...seen.borders.map((entry) => entry.color),
				seen.outline.color
			]);
			// Every colour on the page is one of the theme's tokens for the scheme in use.
			expect([...used].filter((colour) => !Object.values(theme[scheme]).includes(colour))).toEqual(
				[]
			);
			expect(used.size).toBeGreaterThanOrEqual(3);
		}
		await page.emulateMedia({ colorScheme: null });
	}

	// The queue page, as the loop left it on the rules page, is set up again.
	await everything(page, './');
	const queue = page.getByRole('table', { name: 'Flagged events' }).locator('tbody tr');
	// The current row says so in words, and no other row does.
	await expect(queue.filter({ hasText: '(current)' })).toHaveCount(1);
	await expect(queue.filter({ hasText: '(current)' })).toHaveAttribute('aria-current', 'true');
	await expect(page.locator('[aria-current]')).toHaveCount(1);
	const statuses = (await rows(page, 'Flagged events')).map((row) => row[3]);
	expect(statuses.slice(0, 2)).toEqual(['pending (current)', 'blocked']);
	for (const status of statuses) expect(status).toMatch(/^(pending|approved|blocked|skipped)/);
	// The altered copy is marked by a paragraph, not by a colour on the row.
	await logButton(page, 'Tamper with an entry (demo)').click();
	await expect(page.getByText(/^Demo: entry 2 below was altered on this page\./)).toBeVisible();
	const rowColours = await logRows(page).evaluateAll((trs) =>
		trs.map((tr) =>
			[tr, ...tr.querySelectorAll('th, td, code')]
				.map((cell) => getComputedStyle(cell).color + getComputedStyle(cell).backgroundColor)
				.join()
		)
	);
	expect(new Set(rowColours).size).toBe(1);
});

test('has landmarks, one heading and a name for every control', async ({ page }) => {
	const titles: string[] = [];
	for (const path of PAGES) {
		await everything(page, path);
		await expect(page.locator('html')).toHaveAttribute('lang', 'en');
		titles.push(await page.title());
		await expect(page.locator('main')).toHaveCount(1);
		await expect(page.locator('nav')).toHaveCount(1);
		await expect(page.getByRole('navigation', { name: 'Pages' })).toHaveCount(1);
		await expect(page.locator('#main')).toHaveCount(1);
		await expect(page.locator('h1')).toHaveCount(1);
		const found = await page.evaluate(() => ({
			firstFocusable: document
				.querySelector('a[href], button, input, select, summary, [tabindex="0"]')
				?.getAttribute('href'),
			levels: [...document.querySelectorAll('h1, h2, h3, h4, h5, h6')].map((heading) =>
				Number(heading.tagName.slice(1))
			),
			controls: document.querySelectorAll('button, input, select, a, summary, [tabindex="0"]').length,
			unnamed: [...document.querySelectorAll('button, input, select, a, summary, [tabindex="0"]')]
				.filter((element) => {
					const labels =
						'labels' in element
							? [...((element as HTMLInputElement).labels ?? [])]
									.map((label) => label.textContent)
									.join(' ')
							: '';
					const name = element.getAttribute('aria-label') ?? (labels.trim() || element.textContent);
					return (name ?? '').trim() === '';
				})
				.map((element) => element.outerHTML.slice(0, 80)),
			// A form control is named by a visible label, not only by a hidden attribute.
			unlabelled: [...document.querySelectorAll('input, select')]
				.filter((element) => ((element as HTMLInputElement).labels ?? []).length !== 1)
				.map((element) => element.outerHTML.slice(0, 80))
		}));
		expect(found.firstFocusable).toBe('#main');
		expect(found.controls).toBeGreaterThanOrEqual(5);
		expect(found.unnamed).toEqual([]);
		expect(found.unlabelled).toEqual([]);
		expect(found.levels[0]).toBe(1);
		found.levels.forEach((level, index) => {
			if (index > 0) expect(level).toBeLessThanOrEqual(found.levels[index - 1] + 1);
		});
	}
	expect(titles.every((title) => title.trim() !== '')).toBe(true);
	expect(new Set(titles).size).toBe(PAGES.length);
});

test('every table has real headers', async ({ page }) => {
	const counts: number[] = [];
	for (const path of PAGES) {
		await everything(page, path);
		const tables = await page.locator('table').evaluateAll((all) =>
			all.map((table) => ({
				name: table.querySelector('caption')?.textContent?.trim() ?? '',
				captions: table.querySelectorAll('caption').length,
				columns: table.querySelectorAll('thead th').length,
				scoped: table.querySelectorAll('thead th[scope="col"]').length,
				plainHead: table.querySelectorAll('thead td').length,
				// Rows that do not start with a row header. A row that is one cell across every
				// column (an empty list) has none.
				headless: [...table.querySelectorAll('tbody tr, tfoot tr')].filter(
					(row) =>
						!row.firstElementChild?.matches('th[scope="row"]') &&
						!(row.children.length === 1 && row.firstElementChild?.hasAttribute('colspan'))
				).length,
				ragged: [...table.querySelectorAll('tbody tr, tfoot tr')].filter(
					(row) =>
						row.children.length !== table.querySelectorAll('thead th').length &&
						!row.firstElementChild?.hasAttribute('colspan')
				).length,
				roles: table.parentElement!.querySelectorAll('table[role], tr[role], th[role], td[role]')
					.length
			}))
		);
		counts.push(tables.length);
		for (const table of tables) {
			expect(table.name).not.toBe('');
			expect(table, table.name).toMatchObject({
				captions: 1,
				plainHead: 0,
				headless: 0,
				ragged: 0,
				roles: 0
			});
			expect(table.columns).toBeGreaterThanOrEqual(2);
			expect(table.scoped).toBe(table.columns);
		}
		expect(new Set(tables.map((table) => table.name)).size).toBe(tables.length);
	}
	// Rules that fired, flagged events and the log; the two results, the chosen threshold and the two lists.
	expect(counts).toEqual([3, 5]);
});

// Presses Tab from the top of the page until the last control, and says what took focus.
async function tabStops(page: Page) {
	const total = await page.evaluate(
		() =>
			[
				...document.querySelectorAll('a[href], button, input, select, summary, [tabindex="0"]')
			].filter((element) => element.checkVisibility()).length
	);
	const stops: { name: string; position: number; outline: string }[] = [];
	for (let press = 0; press < total; press++) {
		await page.keyboard.press('Tab');
		stops.push(
			await page.evaluate(() => {
				const element = document.activeElement!;
				const labels =
					'labels' in element
						? [...((element as HTMLInputElement).labels ?? [])].map((label) => label.textContent).join(' ')
						: '';
				return {
					name: (element.getAttribute('aria-label') ?? (labels.trim() || element.textContent) ?? '').trim(),
					position: [...document.querySelectorAll('*')].indexOf(element),
					outline: getComputedStyle(element).outlineStyle
				};
			})
		);
	}
	return stops;
}

// The stops whose names are listed, in the order they were reached.
function among(stops: { name: string }[], names: string[]): string[] {
	return stops.map((stop) => stop.name).filter((name) => names.includes(name));
}

test('focus order follows the page', async ({ page }) => {
	const start = ['Skip to main content', 'Review queue', 'Rule performance'];

	// The queue page as loaded, then with a decided item, an Undo button and the log table.
	for (const decided of [false, true]) {
		await ready(page);
		if (decided) {
			await page.getByRole('button', { name: 'Skip (S)' }).click();
			await expect(logRows(page)).toHaveCount(1);
			// A visit to the other page and back keeps the decision and puts focus back at the top.
			await page.getByRole('link', { name: 'Rule performance' }).click();
			await expect(page.locator('h1')).toHaveText('Rule performance');
			await page.getByRole('link', { name: 'Review queue' }).click();
			await expect(page.locator('h1')).toHaveText('Review queue');
			await page.locator('section[data-ready]').waitFor();
			await expect(logRows(page)).toHaveCount(1);
		}
		const first = (await rows(page, 'Flagged events'))[0][0];
		const stops = await tabStops(page);
		expect(stops.slice(0, 3).map((stop) => stop.name)).toEqual(start);
		for (const [index, stop] of stops.entries()) {
			expect(stop.outline, stop.name).not.toBe('none');
			expect(stop.position, stop.name).toBeGreaterThanOrEqual(0);
			if (index > 0) expect(stop.position, stop.name).toBeGreaterThan(stops[index - 1].position);
		}
		const order = [
			'Event type',
			'Decision status',
			'Rules that fired table',
			'Reason for a block',
			'Approve (A)',
			'Block (B)',
			'Skip (S)',
			'Flagged events table',
			...(decided ? [`Undo ${first}`] : []),
			'Verify log',
			'Export log as JSON',
			'Tamper with an entry (demo)',
			'Reset the demo',
			...(decided ? ['Decision log table'] : [])
		];
		expect(stops.slice(3).map((stop) => stop.name)).toEqual(order);
	}

	await readyRules(page);
	const stops = await tabStops(page);
	expect(stops.slice(0, 3).map((stop) => stop.name)).toEqual(start);
	for (const [index, stop] of stops.entries()) {
		expect(stop.outline, stop.name).not.toBe('none');
		if (index > 0) expect(stop.position, stop.name).toBeGreaterThan(stops[index - 1].position);
	}
	expect(among(stops, ['What these numbers mean', 'Flag threshold', 'Reset to default (40)'])).toEqual([
		'What these numbers mean',
		'Flag threshold',
		'Reset to default (40)'
	]);
	expect(stops.at(-1)?.name).toMatch(/^Legitimate events the rules flagged/);
});

test('reflows at 320 pixels and keeps controls at least 24 pixels tall', async ({ page }) => {
	await page.setViewportSize({ width: 320, height: 800 });
	for (const path of PAGES) {
		await everything(page, path);
		const found = await page.evaluate(() => ({
			width: document.documentElement.scrollWidth,
			controls: document.querySelectorAll('button, select, input, summary, nav a').length,
			short: [...document.querySelectorAll('button, select, input, summary, nav a')]
				.filter((element) => element.checkVisibility())
				.map((element) => ({ element, box: element.getBoundingClientRect() }))
				.filter(({ box }) => box.height < 24)
				.map(({ element, box }) => `${element.outerHTML.slice(0, 60)} ${box.width}x${box.height}`),
			// A box that scrolls sideways must be reachable and named, or its content is lost to
			// a keyboard user at this width.
			boxes: [...document.querySelectorAll('main *')]
				.filter((element) => element.scrollWidth > element.clientWidth + 1 && element.clientWidth > 0)
				.filter((element) => getComputedStyle(element).display !== 'inline')
				.map((element) => ({
					what: element.outerHTML.slice(0, 60),
					overflow: getComputedStyle(element).overflowX,
					reachable:
						element.getAttribute('tabindex') === '0' &&
						element.getAttribute('role') === 'region' &&
						(element.getAttribute('aria-label') ?? '') !== ''
				}))
		}));
		expect(found.width).toBeLessThanOrEqual(320);
		expect(found.controls).toBeGreaterThanOrEqual(5);
		expect(found.short).toEqual([]);
		expect(found.boxes.filter((box) => box.overflow !== 'auto' || !box.reachable)).toEqual([]);
		// The hashes are wider than the screen, so on the queue page at least the log scrolls.
		if (path === './') expect(found.boxes.length).toBeGreaterThanOrEqual(1);
	}
});
