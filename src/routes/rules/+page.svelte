<script lang="ts">
	import { ratioText } from '#lib/ui/ratio.ts';
	import Scroll from '#lib/ui/Scroll.svelte';
	import { service } from '#lib/ui/session.ts';
	import { announce } from '#lib/ui/status.svelte.ts';

	// Measured once by the service; nothing on this page changes it.
	const response = service.request({ op: 'metrics' });
	const results = response.ok ? response.results : undefined;

	// The slider only picks one of the entries already measured: it asks the service for nothing.
	const sweep = results?.sweep ?? [];
	const first = sweep[0]?.threshold ?? 0;
	const last = sweep[sweep.length - 1]?.threshold ?? 0;
	const step = (sweep[1]?.threshold ?? first + 1) - first;
	const standard = results?.threshold ?? 0;
	let chosen = $state(standard);
	const entry = $derived(sweep.find((candidate) => candidate.threshold === chosen));
	const chosenText = $derived(
		chosen === standard
			? `Threshold ${chosen} (default)`
			: `Threshold ${chosen}. The default is ${standard}.`
	);

	const wrong = results
		? [
				{ title: 'Abusive events the rules missed', list: results.missed },
				{ title: 'Legitimate events the rules flagged', list: results.falseAlarms }
			]
		: [];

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

		<Scroll label="Queue at the default threshold of {results.threshold} table">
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
		</Scroll>

		<Scroll label="Each rule on its own table">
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
		</Scroll>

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

		<h2>Move the threshold</h2>
		<p>
			<label for="threshold">Flag threshold</label>
			<input
				id="threshold"
				type="range"
				min={first}
				max={last}
				{step}
				bind:value={chosen}
				aria-valuetext={chosenText}
			/>
			<button type="button" onclick={() => (chosen = standard)}>Reset to default ({standard})</button>
		</p>
		<p id="threshold-value">{chosenText}</p>

		{#if entry}
			<Scroll label="At the chosen threshold table">
				<table>
					<caption>At the chosen threshold</caption>
					<thead>
						<tr>
							<th scope="col">Metric</th>
							<th scope="col">Result</th>
						</tr>
					</thead>
					<tbody>
						<tr>
							<th scope="row">Flagged</th>
							<td>{entry.precision.of} of {results.totals.events}</td>
						</tr>
						<tr>
							<th scope="row">Precision</th>
							<td>{ratioText(entry.precision)}</td>
						</tr>
						<tr>
							<th scope="row">Recall</th>
							<td>{ratioText(entry.recall)}</td>
						</tr>
						<tr>
							<th scope="row">False positives</th>
							<td>{ratioText(entry.falsePositives)}</td>
						</tr>
					</tbody>
				</table>
			</Scroll>
		{/if}
		<p>
			Moving the slider changes only this table. The queue and the numbers above always use the
			default threshold.
		</p>

		<h2>What the rules get wrong at the default threshold</h2>
		<p>
			The generator makes some abusive events look clean and some legitimate events look suspicious,
			and the values on the two sides overlap around every rule's cut-off. No set of cut-offs
			separates them fully, so some abusive events score too low to be flagged and some legitimate
			events are flagged.
		</p>

		{#each wrong as { title, list } (title)}
			<Scroll label="{title} table">
				<table>
					<caption>{title} ({list.length})</caption>
					<thead>
						<tr>
							<th scope="col">Event</th>
							<th scope="col">Type</th>
							<th scope="col">Score</th>
						</tr>
					</thead>
					<tbody>
						{#each list as item (item.id)}
							<tr>
								<th scope="row">{item.id}</th>
								<td>{item.type}</td>
								<td>{item.score}</td>
							</tr>
						{:else}
							<tr>
								<td colspan="3">None.</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</Scroll>
		{/each}
	</section>
{/if}

<style>
	dt {
		font-weight: bold;
	}
</style>
