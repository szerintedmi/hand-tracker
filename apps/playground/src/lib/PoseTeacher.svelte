<script lang="ts">
	import { session } from './session.svelte.ts';

	let name = $state('');
	let step = $state<{ stage: 'countdown'; seconds: number } | { stage: 'recording' } | null>(null);
	let message = $state('');

	const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

	async function teach(event: SubmitEvent) {
		event.preventDefault();
		const pose = name.trim();
		if (!pose || step) return;
		message = '';
		for (let seconds = 3; seconds > 0; seconds--) {
			step = { stage: 'countdown', seconds };
			await wait(1000);
		}
		step = { stage: 'recording' };
		let samples = 0;
		for (let i = 0; i < 12; i++) {
			// The largest hand is the one nearest the camera.
			const [hand] = (session.tracker?.frame.hands ?? []).filter((h) => h.visible).sort((a, b) => b.size - a.size);
			if (hand) {
				session.poses.addSample(pose, hand);
				samples++;
			}
			await wait(100);
		}
		step = null;
		if (samples === 0) {
			message = 'No hand was in view. Hold the pose up to the camera and try again.';
			return;
		}
		session.savePoses();
		message = `Saved “${pose}”. Record it again from other angles to make it more reliable.`;
	}

	function remove(pose: string) {
		session.poses.remove(pose);
		session.savePoses();
		message = '';
	}
</script>

<section>
	<h2>Your own poses</h2>
	<form onsubmit={teach}>
		<label for="pose-name">Pose name</label>
		<div class="row">
			<input id="pose-name" bind:value={name} maxlength="30" autocomplete="off" />
			<button disabled={!name.trim() || !!step || session.status !== 'running'}>Record pose</button>
		</div>
	</form>
	<p class="hint" role="status">
		{#if step?.stage === 'countdown'}
			Hold the pose. Recording in {step.seconds}.
		{:else if step}
			Recording. Tilt your hand slightly.
		{:else}
			{message || 'Name a pose, then hold it up while it records.'}
		{/if}
	</p>
	<ul>
		{#each session.poseNames as pose (pose)}
			<li>
				{pose}
				<button onclick={() => remove(pose)} aria-label="Delete {pose}">Delete</button>
			</li>
		{/each}
	</ul>
</section>

<style>
	.row {
		display: flex;
		gap: 0.5rem;
		margin-top: 0.25rem;
	}
	input {
		flex: 1;
		min-width: 0;
	}
	ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding-block: 0.25rem;
	}
</style>
