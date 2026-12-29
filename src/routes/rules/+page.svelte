<script lang="ts">
	import { ratioText } from '#lib/ui/ratio.ts';
	import { service } from '#lib/ui/session.ts';
	import { announce } from '#lib/ui/status.svelte.ts';

	// Measured once by the service; nothing on this page changes it.
	const response = service.request({ op: 'metrics' });
	const results = response.ok ? response.results : undefined;

	let section: HTMLElement | undefined = $state();

	// Marks the page once it is live, so a test does not act on it before hydration.
	$effect(() => {
		section?.setAttribute('data-ready', '');
	});

	$effect(() => {
		if (!response.ok) void announce(response.error.message);
	});
</script>

<svelte:head>
	<title>Rule performance - trust-queue</title>
</svelte:head>

<h1>Rule performance</h1>

<p>All data on this page is invented.</p>

{#if !response.ok}
	<p>{response.error.message}</p>
{:else if results}
	<p>
		Each of the {results.totals.events} events carries a hidden class, abusive or legitimate, set by the generator:
		{results.totals.abusive} are abusive and {results.totals.legitimate} are legitimate. The rules never read it. This
		page compares what the rules did with it. {results.totals.flagged} events reach the default threshold of
		{results.threshold}.
	</p>

	<section aria-labelledby="measured-heading" bind:this={section}>
		<h2 id="measured-heading">Measured results</h2>

		<div class="scroll">
			<table>
				<caption>Queue at the default threshold of {results.threshold}</caption>
				<thead>
					<tr>
						<th scope="col">Metric</th>
						<th scope="col">Result</th>
					</tr>
				</thead>
				<tbody>
					<tr>
						<th scope="row">Precision</th>
						<td>{ratioText(results.overall.precision)}</td>
					</tr>
					<tr>
						<th scope="row">Recall</th>
						<td>{ratioText(results.overall.recall)}</td>
					</tr>
					<tr>
						<th scope="row">False positives</th>
						<td>{ratioText(results.overall.falsePositives)}</td>
					</tr>
				</tbody>
			</table>
		</div>

		<div class="scroll">
			<table>
				<caption>Each rule on its own</caption>
				<thead>
					<tr>
						<th scope="col">Rule</th>
						<th scope="col">Precision</th>
						<th scope="col">Recall</th>
						<th scope="col">False positives</th>
					</tr>
				</thead>
				<tbody>
					{#each results.rules as rule (rule.ruleId)}
						<tr>
							<th scope="row">{rule.name}</th>
							<td>{ratioText(rule.precision)}</td>
							<td>{ratioText(rule.recall)}</td>
							<td>{ratioText(rule.falsePositives)}</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</div>

		<details>
			<summary>What these numbers mean</summary>
			<dl>
				<dt>Flagged</dt>
				<dd>
					An event whose score is at or above the threshold. A rule fires on an event when the event
					meets the rule's condition; the score is the sum of the weights of the rules that fired.
				</dd>
				<dt>Precision</dt>
				<dd>
					Of the events flagged (or, for one rule, of the events that rule fired on), how many are
					abusive.
				</dd>
				<dt>Recall</dt>
				<dd>
					Of all abusive events in the set, how many were flagged (or fired on). The denominator is
					every abusive event, for every rule. A rule that reads a field only one event type has cannot
					fire on the other two types, so its recall is limited by that.
				</dd>
				<dt>False positives</dt>
				<dd>Legitimate events flagged (or fired on), out of all legitimate events.</dd>
			</dl>
			<p>
				Every number is a count over its denominator; the percentage beside it is rounded. A number
				whose denominator is zero reads "not defined".
			</p>
		</details>
	</section>
{/if}

<style>
	dt {
		font-weight: bold;
	}
</style>
