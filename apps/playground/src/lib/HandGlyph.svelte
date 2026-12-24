<script lang="ts">
	import { FINGERS, type Hand } from '@hand-tracker/core';
	import { FINGER_COLOURS } from './draw-hand.ts';

	/** A small diagram of the hand whose fingers fill as they straighten. */
	let { hand }: { hand: Hand } = $props();

	// Base position, length and lean of each finger, for a right hand seen from the back.
	const SHAPE = {
		thumb: { x: 13, y: 47, length: 17, angle: -48 },
		index: { x: 18, y: 34, length: 23, angle: -8 },
		middle: { x: 28, y: 32, length: 26, angle: 0 },
		ring: { x: 38, y: 33, length: 23, angle: 7 },
		pinky: { x: 47, y: 37, length: 18, angle: 16 }
	};
</script>

<svg viewBox="0 0 64 64" width="64" height="64" aria-hidden="true">
	<g transform={hand.side === 'left' ? 'translate(64 0) scale(-1 1)' : undefined}>
		<rect x="14" y="38" width="36" height="24" rx="9" class="palm" />
		{#each FINGERS as finger (finger)}
			{const { x, y, length, angle } = $derived(SHAPE[finger])}
			<g transform="translate({x} {y}) rotate({angle})" stroke-width="7" stroke-linecap="round">
				<line y2={-length} class="track" />
				<line y2={-length * hand.fingers[finger]} stroke={FINGER_COLOURS[finger]} />
			</g>
		{/each}
	</g>
</svg>

<style>
	svg {
		flex: none;
	}
	.palm {
		fill: var(--mist);
	}
	.track {
		stroke: var(--mist);
	}
</style>
