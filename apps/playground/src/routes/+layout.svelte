<script lang="ts">
	import '@fontsource-variable/familjen-grotesk';
	import '../app.css';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();

	/** Add a line here for each new game or experiment. */
	const PAGES = [
		{ path: '/', label: 'Tracker' },
		{ path: '/draw', label: 'Draw' },
		{ path: '/pond', label: 'Pond' },
		{ path: '/sculpt', label: 'Sculpt' },
		{ path: '/pinch-test', label: 'Pinch test' }
	] as const;
</script>

<div class="app">
	<nav aria-label="Experiments">
		{#each PAGES as { path, label } (path)}
			<a href={resolve(path)} aria-current={page.route.id === path ? 'page' : undefined}>{label}</a>
		{/each}
	</nav>
	{@render children()}
</div>

<style>
	.app {
		display: grid;
		grid-template-rows: auto 1fr;
		height: 100dvh;
	}
	nav {
		/* Above pages that fill the window. */
		position: relative;
		z-index: 1;
		justify-self: start;
		display: flex;
		gap: 1.5rem;
		padding: 0.9rem 1.25rem 0;
	}
	a {
		padding-block: 0.2rem;
		color: #fff;
		font-size: 1.1rem;
		text-decoration: none;
		border-bottom: 3px solid transparent;
	}
	a:hover {
		border-color: rgb(255 255 255 / 0.4);
	}
	a[aria-current] {
		font-weight: 600;
		border-color: var(--sun);
	}
</style>
