<script lang="ts">
	import { createService } from '#lib/core/service.ts';

	const response = createService().request({ op: 'queue' });
	const current = response.ok ? response.items[0] : undefined;

	// Marks the queue once the page is live, so a test does not act on it before hydration.
	let section: HTMLElement | undefined = $state();
	$effect(() => {
		section?.setAttribute('data-ready', '');
	});
</script>

<svelte:head>
	<title>Review queue - trust-queue</title>
</svelte:head>

<h1>Review queue</h1>

{#if response.ok}
	<p>
		All data on this page is invented. Events with a score of {response.threshold} or more are listed,
		highest score first.
	</p>

	<section aria-labelledby="queue-heading" bind:this={section}>
		<h2 id="queue-heading">Queue</h2>

		{#if current}
			<h3>Current item: {current.id}, {current.type}</h3>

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
		{/if}

		<div class="scroll">
			<table>
				<caption>Flagged events</caption>
				<thead>
					<tr>
						<th scope="col">Event</th>
						<th scope="col">Type</th>
						<th scope="col">Score</th>
					</tr>
				</thead>
				<tbody>
					{#each response.items as item (item.id)}
						<tr>
							<th scope="row">{item.id}</th>
							<td>{item.type}</td>
							<td>{item.score}</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	</section>
{:else}
	<p>All data on this page is invented.</p>
	<p>{response.error.message}</p>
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
</style>
