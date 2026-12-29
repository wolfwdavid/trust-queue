<script lang="ts">
	import { resolve } from '$app/paths';
	import favicon from '#lib/assets/favicon.svg';
	import { status } from '#lib/ui/status.svelte.ts';
	import '#lib/ui/theme.css';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
</svelte:head>

<a href="#main">Skip to main content</a>

<nav aria-label="Pages">
	<a href={resolve('/')}>Review queue</a>
	<a href={resolve('/rules')}>Rule performance</a>
</nav>

<main id="main" tabindex="-1">
	{@render children()}
</main>

<!-- The one status region of the app: every dynamic update is announced here. -->
<p role="status">{status.text}</p>
