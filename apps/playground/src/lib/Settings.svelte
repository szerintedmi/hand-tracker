<script lang="ts">
	import { session } from './session.svelte.ts';

	const restart = () => {
		if (session.status !== 'idle') void session.start();
	};
</script>

<section>
	<h2>Camera</h2>
	{#if session.cameras.length > 1}
		<label for="camera">Camera</label>
		<select id="camera" bind:value={session.cameraId} onchange={restart}>
			{#each session.cameras as camera, i (camera.deviceId)}
				<option value={camera.deviceId}>{camera.label || `Camera ${i + 1}`}</option>
			{/each}
		</select>
	{/if}

	<label for="range">Where people stand</label>
	<select id="range" bind:value={session.range} onchange={restart}>
		<option value="near">At a laptop (fastest)</option>
		<option value="far">In a group or across a room</option>
	</select>

	<label class="check">
		<input type="checkbox" checked={session.mirror} onchange={(e) => session.setMirror(e.currentTarget.checked)} />
		Mirror the picture
	</label>

	{#if session.status === 'running'}
		<p class="hint">
			{Math.round(session.stats.fps)} updates a second, {Math.round(session.stats.latency)} ms each, on the
			{session.stats.delegate === 'CPU' ? 'processor (no graphics acceleration)' : 'graphics chip'}.
		</p>
		<button onclick={session.stop}>Stop camera</button>
	{/if}
</section>

<style>
	select {
		width: 100%;
		margin-block: 0.25rem 0.85rem;
	}
	.check {
		display: flex;
		gap: 0.5rem;
		align-items: center;
	}
</style>
