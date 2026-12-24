<script lang="ts">
	import HandGlyph from './HandGlyph.svelte';
	import { GESTURE_LABELS } from './labels.ts';
	import { session } from './session.svelte.ts';
</script>

<section>
	<h2>Hands in view</h2>
	{#if session.hands.length === 0}
		<p class="hint">
			{session.status === 'running'
				? 'None yet. Show a palm to the camera to get picked up.'
				: 'Start the camera to see them here.'}
		</p>
	{/if}
	<ul>
		{#each session.hands as hand (hand.id)}
			<li class={{ fading: !hand.visible }}>
				<HandGlyph {hand} />
				<div>
					<h3>{hand.id}. {hand.side === 'left' ? 'Left' : 'Right'} hand</h3>
					<p>{hand.pose ?? (hand.gesture ? GESTURE_LABELS[hand.gesture] : 'No gesture')}</p>
					<label>
						Pinch
						<meter min="0" max="1" value={hand.pinch.strength}></meter>
					</label>
				</div>
			</li>
		{/each}
	</ul>
</section>

<style>
	ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li {
		display: flex;
		gap: 1rem;
		align-items: center;
		padding-block: 0.35rem;
	}
	.fading {
		opacity: 0.4;
	}
	h3,
	li p {
		margin: 0;
	}
	h3 {
		font-size: 1rem;
	}
	label {
		display: flex;
		gap: 0.5rem;
		align-items: center;
		font-size: 0.875rem;
	}
	meter {
		width: 6rem;
	}
</style>
