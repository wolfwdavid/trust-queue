<script lang="ts">
	import favicon from '#lib/assets/favicon.svg';
	import '#lib/ui/theme.css';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
</svelte:head>

<a href="#main">Skip to main content</a>

<main id="main" tabindex="-1">
	{@render children()}
</main>
