<script lang="ts">
	import { tick } from 'svelte';
	import { createService, type Decision } from '#lib/core/service.ts';
	import { announce } from '#lib/ui/status.svelte.ts';

	const service = createService();
	let queue = $state.raw(service.request({ op: 'queue' }));
	let log = $state.raw(service.request({ op: 'log' }));
	let reason = $state('');

	const items = $derived(queue.ok ? queue.items : []);
	const entries = $derived(log.ok ? log.entries : []);
	const current = $derived(items.find((item) => item.status === 'pending'));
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

	async function decide(decision: Decision) {
		if (!current) return;
		const id = current.id;
		const response = service.request({
			op: 'decide',
			eventId: id,
			decision,
			...(decision === 'block' ? { reason } : {})
		});
		if (!response.ok) {
			if (response.error.code === 'reason_required') reasonInput?.focus();
			await announce(response.error.message);
			return;
		}
		queue = service.request({ op: 'queue' });
		log = service.request({ op: 'log' });
		reason = '';
		await tick();
		// Focus stays in the queue: on the heading of the next item, or of the empty state.
		section?.querySelector('h3')?.focus();
		await announce(
			`${DONE[decision]} ${id}.${current ? ` Next: ${current.id}.` : ' No items left to review.'}`
		);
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
		void decide(decision);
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

			<div class="scroll">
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
			</div>

			<form
				onsubmit={(event) => {
					event.preventDefault();
					void decide('block');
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
				<button type="button" onclick={() => decide('approve')}>Approve (A)</button>
				<button type="submit">Block (B)</button>
				<button type="button" onclick={() => decide('skip')}>Skip (S)</button>
			</form>
		{:else}
			<h3 tabindex="-1">No items left to review</h3>
		{/if}

		<div class="scroll">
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
							<td>{item.status}{item.id === current?.id ? ' (current)' : ''}</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	</section>

	<h2>Decision log</h2>
	<p>Every decision is added to the end of this log. Entries are not edited or removed.</p>
	{#if entries.length === 0}
		<p>No decisions yet.</p>
	{:else}
		<div class="scroll">
			<table>
				<caption>Decision log</caption>
				<thead>
					<tr>
						<th scope="col">Sequence</th>
						<th scope="col">Event</th>
						<th scope="col">Decision</th>
						<th scope="col">Reason</th>
					</tr>
				</thead>
				<tbody>
					{#each entries as entry (entry.seq)}
						<tr>
							<th scope="row">{entry.seq}</th>
							<td>{entry.eventId}</td>
							<td>{entry.decision}</td>
							<td>{entry.reason}</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	{/if}
{/if}

<style>
	/* A wide table scrolls inside its own box, not the page. */
	.scroll {
		overflow-x: auto;
		margin-block: 1rem;
	}

	table {
		border-collapse: collapse;
	}

	caption {
		text-align: start;
		font-weight: bold;
		padding-block: 0.25rem;
	}

	th,
	td {
		border: 1px solid var(--border);
		padding: 0.25rem 0.5rem;
		text-align: start;
	}

	td {
		font-variant-numeric: tabular-nums;
	}

	thead th,
	tfoot th,
	tfoot td {
		background: var(--surface);
	}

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

	form {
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
