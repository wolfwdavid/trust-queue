<script lang="ts">
	import { tick } from 'svelte';
	import type { Decision, LogEntry, QueueItem } from '#lib/core/service.ts';
	import Scroll from '#lib/ui/Scroll.svelte';
	import { service } from '#lib/ui/session.ts';
	import { announce } from '#lib/ui/status.svelte.ts';

	const TYPES = ['signup', 'payment', 'message'] satisfies QueueItem['type'][];
	const STATUSES = ['pending', 'approved', 'blocked', 'skipped'] satisfies QueueItem['status'][];

	// The two filters; empty means all.
	let type: QueueItem['type'] | '' = $state('');
	let status: QueueItem['status'] | '' = $state('');

	// The flagged events that match the filters, as the service lists them.
	function readQueue() {
		return service.request({ op: 'queue', ...(type ? { type } : {}), ...(status ? { status } : {}) });
	}

	let queue = $state.raw(readQueue());
	let log = $state.raw(service.request({ op: 'log' }));
	let reason = $state('');
	// The tamper demonstration: an altered copy of the entries, held by this page only, and the
	// number of the entry altered. The service has no operation that could alter its own log.
	let demo: { seq: number; entries: LogEntry[] } | undefined = $state.raw();
	let verified = $state('');

	const items = $derived(queue.ok ? queue.items : []);
	const entries = $derived(log.ok ? log.entries : []);
	const shown = $derived(demo ? demo.entries : entries);
	const current = $derived(items.find((item) => item.status === 'pending'));
	const noneLeft = $derived(
		type || status ? 'No pending items match the filters' : 'No items left to review'
	);
	const failure = $derived(!queue.ok ? queue.error.message : !log.ok ? log.error.message : '');

	const KEYS: Record<string, Decision> = { a: 'approve', b: 'block', s: 'skip' };
	const DONE = { approve: 'Approved', block: 'Blocked', skip: 'Skipped' } as const;

	let section: HTMLElement | undefined = $state();
	let reasonInput: HTMLInputElement | undefined = $state();

	// Marks the queue once the page is live, so a test does not act on it before hydration.
	$effect(() => {
		section?.setAttribute('data-ready', '');
	});

	$effect(() => {
		if (failure) void announce(failure);
	});

	// One write at a time: each step starts after the one before it has finished, so a fast run
	// of key presses acts on one item each. A step returns what to announce.
	let last = Promise.resolve();
	function inTurn(step: () => Promise<string | undefined>) {
		last = last.then(step).then((text) => {
			if (text) void announce(text);
		});
	}

	// Reads the queue and the log from the service again. That ends the demonstration, and a
	// verification result is never left beside a log it was not made for.
	function reread() {
		queue = readQueue();
		log = service.request({ op: 'log' });
		demo = undefined;
		verified = '';
	}

	async function decide(decision: Decision): Promise<string | undefined> {
		if (!current) return;
		const id = current.id;
		const response = await service.request({
			op: 'decide',
			eventId: id,
			decision,
			...(decision === 'block' ? { reason } : {})
		});
		if (!response.ok) {
			if (response.error.code === 'reason_required') reasonInput?.focus();
			return response.error.message;
		}
		reread();
		reason = '';
		await tick();
		// Focus stays in the queue: on the heading of the next item, or of the empty state.
		section?.querySelector('h3')?.focus();
		return `${DONE[decision]} ${id}.${current ? ` Next: ${current.id}.` : ` ${noneLeft}.`}`;
	}

	async function undo(id: string): Promise<string> {
		const response = await service.request({ op: 'undo', eventId: id });
		if (!response.ok) return response.error.message;
		reread();
		await tick();
		section?.querySelector('h3')?.focus();
		return `Undid the decision on ${id}. It is pending again.`;
	}

	// Verifies the entries on screen, so an altered copy fails.
	async function verify() {
		const response = await service.request({ op: 'verify', entries: shown });
		verified = !response.ok
			? response.error.message
			: response.intact
				? `Log verified: all ${response.count} entries are intact.`
				: `Verification failed: entry ${response.firstBad} is the first that does not match.`;
		await announce(verified);
	}

	// Alters the reason of the middle entry in a copy. Its hashes are left as they were.
	function tamper() {
		if (entries.length === 0) {
			return announce('There is no entry to alter yet. Decide an item first.');
		}
		const seq = Math.ceil(entries.length / 2);
		demo = {
			seq,
			entries: entries.map((entry) =>
				entry.seq === seq ? { ...entry, reason: `${entry.reason} (altered)` } : entry
			)
		};
		verified = '';
		return announce(
			`Demo: entry ${seq} was altered on this page only. Verify the log to see the check fail.`
		);
	}

	function reset() {
		reread();
		return announce('Demo reset. The log shown is the one kept by the service.');
	}

	// Always the service's log, never the altered copy.
	function exportLog() {
		const response = service.request({ op: 'log' });
		if (!response.ok) return announce(response.error.message);
		const file = new Blob([JSON.stringify({ entries: response.entries }, null, '	')], {
			type: 'application/json'
		});
		const link = document.createElement('a');
		link.href = URL.createObjectURL(file);
		link.download = 'trust-queue-log.json';
		link.click();
		URL.revokeObjectURL(link.href);
		return announce(`Exported ${response.entries.length} entries.`);
	}

	// On the queue itself, not the window: a key pressed with focus elsewhere does nothing.
	function shortcut(event: KeyboardEvent) {
		const decision = Object.hasOwn(KEYS, event.key.toLowerCase())
			? KEYS[event.key.toLowerCase()]
			: undefined;
		if (!decision || event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
		const target = event.target;
		if (
			target instanceof HTMLInputElement ||
			target instanceof HTMLTextAreaElement ||
			target instanceof HTMLSelectElement ||
			(target instanceof HTMLElement && target.isContentEditable)
		) {
			return;
		}
		event.preventDefault();
		inTurn(() => decide(decision));
	}
</script>

<svelte:head>
	<title>Review queue - trust-queue</title>
</svelte:head>

<h1>Review queue</h1>

{#if failure}
	<p>All data on this page is invented.</p>
	<p>{failure}</p>
{:else}
	<p>
		All data on this page is invented. Events with a score of {queue.ok ? queue.threshold : ''} or more
		are listed, highest score first.
	</p>

	<h2 id="shortcuts-heading">Keyboard shortcuts</h2>
	<ul aria-labelledby="shortcuts-heading">
		<li><kbd>A</kbd> approve</li>
		<li><kbd>B</kbd> block (needs a reason)</li>
		<li><kbd>S</kbd> skip</li>
	</ul>
	<p>
		Shortcuts work while focus is inside the review queue and never while you are typing a reason.
	</p>

	<!-- The shortcuts must act only while focus is inside the queue, so the group listens for the
	     keys and not the window. Every action also has a button. -->
	<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
	<section role="group" aria-labelledby="queue-heading" bind:this={section} onkeydown={shortcut}>
		<h2 id="queue-heading">Queue</h2>

		<p class="row">
			<label for="filter-type">Event type</label>
			<select
				id="filter-type"
				value={type}
				onchange={(event) => {
					type = event.currentTarget.value as typeof type;
					queue = readQueue();
				}}
			>
				<option value="">All types</option>
				{#each TYPES as name (name)}
					<option>{name}</option>
				{/each}
			</select>
			<label for="filter-status">Decision status</label>
			<select
				id="filter-status"
				value={status}
				onchange={(event) => {
					status = event.currentTarget.value as typeof status;
					queue = readQueue();
				}}
			>
				<option value="">All statuses</option>
				{#each STATUSES as name (name)}
					<option>{name}</option>
				{/each}
			</select>
		</p>
		<p data-testid="match-count">
			Showing {items.length} of {queue.ok ? queue.total : 0} flagged events.
		</p>

		{#if current}
			<h3 tabindex="-1">Current item: {current.id}, {current.type}</h3>

			<dl>
				{#each Object.entries(current.fields) as [name, value] (name)}
					<div>
						<dt>{name}</dt>
						<dd>{value}</dd>
					</div>
				{/each}
			</dl>

			<Scroll label="Rules that fired table">
				<table>
					<caption>Rules that fired</caption>
					<thead>
						<tr>
							<th scope="col">Rule</th>
							<th scope="col">Weight</th>
						</tr>
					</thead>
					<tbody>
						{#each current.fired as rule (rule.ruleId)}
							<tr>
								<th scope="row">{rule.name}</th>
								<td>{rule.weight}</td>
							</tr>
						{/each}
					</tbody>
					<tfoot>
						<tr>
							<th scope="row">Total score</th>
							<td data-testid="total-score">{current.score}</td>
						</tr>
					</tfoot>
				</table>
			</Scroll>

			<form
				onsubmit={(event) => {
					event.preventDefault();
					inTurn(() => decide('block'));
				}}
			>
				<label for="reason">Reason for a block</label>
				<input
					id="reason"
					type="text"
					maxlength="200"
					autocomplete="off"
					bind:value={reason}
					bind:this={reasonInput}
				/>
				<button type="button" onclick={() => inTurn(() => decide('approve'))}>Approve (A)</button>
				<button type="submit">Block (B)</button>
				<button type="button" onclick={() => inTurn(() => decide('skip'))}>Skip (S)</button>
			</form>
		{:else}
			<h3 tabindex="-1">{noneLeft}</h3>
		{/if}

		<Scroll label="Flagged events table">
			<table>
				<caption>Flagged events</caption>
				<thead>
					<tr>
						<th scope="col">Event</th>
						<th scope="col">Type</th>
						<th scope="col">Score</th>
						<th scope="col">Status</th>
					</tr>
				</thead>
				<tbody>
					{#each items as item (item.id)}
						<tr aria-current={item.id === current?.id ? 'true' : undefined}>
							<th scope="row">{item.id}</th>
							<td>{item.type}</td>
							<td>{item.score}</td>
							<td>
								{item.status}{item.id === current?.id ? ' (current)' : ''}
								{#if item.status !== 'pending'}
									<button
										type="button"
										aria-label="Undo {item.id}"
										onclick={() => inTurn(() => undo(item.id))}>Undo</button
									>
								{/if}
							</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</Scroll>
	</section>

	<h2>Decision log</h2>
	<p>
		Every decision is added to the end of this log. Entries are not edited or removed: undoing a
		decision adds a new entry. Each entry carries a SHA-256 hash of its own content and of the hash
		of the entry before it, so a change to any entry can be found by checking the chain.
	</p>
	<p>The log is held in memory and is lost when the page is reloaded. Export it to keep a copy.</p>
	<p class="row">
		<button type="button" onclick={verify}>Verify log</button>
		<button type="button" onclick={exportLog}>Export log as JSON</button>
		<button type="button" onclick={tamper}>Tamper with an entry (demo)</button>
		<button type="button" onclick={reset}>Reset the demo</button>
	</p>
	{#if verified}
		<p data-testid="verify-result">{verified}</p>
	{/if}
	{#if demo}
		<p>
			Demo: entry {demo.seq} below was altered on this page. The log kept by the service is unchanged.
		</p>
	{/if}
	{#if shown.length === 0}
		<p>No decisions yet.</p>
	{:else}
		<Scroll label="Decision log table">
			<table>
				<caption>Decision log</caption>
				<thead>
					<tr>
						<th scope="col">Sequence</th>
						<th scope="col">Event</th>
						<th scope="col">Decision</th>
						<th scope="col">Reason</th>
						<th scope="col">Undoes</th>
						<th scope="col">Previous hash</th>
						<th scope="col">Hash</th>
					</tr>
				</thead>
				<tbody>
					{#each shown as entry (entry.seq)}
						<tr>
							<th scope="row">{entry.seq}</th>
							<td>{entry.eventId}</td>
							<td>{entry.decision}</td>
							<td>{entry.reason}</td>
							<td>{entry.undoes ?? ''}</td>
							<td><code>{entry.prevHash}</code></td>
							<td><code>{entry.hash}</code></td>
						</tr>
					{/each}
				</tbody>
			</table>
		</Scroll>
	{/if}
{/if}

<style>
	dl div {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}

	dt {
		font-weight: bold;
	}

	dd {
		margin: 0;
	}

	form,
	.row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem;
	}

	/* A heading focused by script shows the same indicator as a control reached with Tab. */
	h3:focus {
		outline: 3px solid var(--focus);
		outline-offset: 2px;
	}
</style>
