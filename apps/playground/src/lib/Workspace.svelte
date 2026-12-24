<script lang="ts">
	import type { Snippet } from 'svelte';
	import Stage, { type Scene } from './Stage.svelte';

	/** Page layout: the live picture with a side panel. */
	let { draw, panel }: { draw: (scene: Scene) => void; panel: Snippet } = $props();
</script>

<main>
	<div class="picture"><Stage {draw} /></div>
	<aside>{@render panel()}</aside>
</main>

<style>
	main {
		display: grid;
		grid-template-columns: minmax(0, 1fr) 20rem;
		gap: 1.25rem;
		min-height: 0;
		padding: 0.9rem 1.25rem 1.25rem;
	}
	.picture {
		min-height: 0;
	}
	aside {
		display: grid;
		align-content: start;
		gap: 2rem;
		overflow-y: auto;
		padding: 1.25rem;
		border-radius: 14px;
		background: #fff;
	}
	@media (max-width: 60rem) {
		main {
			grid-template-columns: minmax(0, 1fr);
			grid-template-rows: minmax(16rem, 55dvh) auto;
			overflow-y: auto;
		}
		aside {
			overflow: visible;
		}
	}
</style>
