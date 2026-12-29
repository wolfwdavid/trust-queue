<script lang="ts">
	import type { Snippet } from 'svelte';

	let { label, children }: { label: string; children: Snippet } = $props();
</script>

<!-- A table wider than the screen scrolls inside this box, not the page. The box takes keyboard
     focus so the arrow keys can scroll it, and has a name so that focus says where it is. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div class="scroll" role="region" aria-label={label} tabindex="0">
	{@render children()}
</div>
