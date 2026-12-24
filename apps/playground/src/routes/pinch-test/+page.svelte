<script lang="ts">
	import { onDestroy } from 'svelte';
	import { replayPinches, type PinchRecording, type PinchStepResult } from '@hand-tracker/core';
	import { drawHand } from '#lib/draw-hand.ts';
	import { session } from '#lib/session.svelte.ts';
	import Settings from '#lib/Settings.svelte';
	import type { Scene } from '#lib/Stage.svelte';
	import Workspace from '#lib/Workspace.svelte';

	const STEPS = [
		{ instruction: 'Hold your hand open', pinching: false },
		{ instruction: 'Pinch and keep still', pinching: true },
		{ instruction: 'Pinch and draw slow circles', pinching: true },
		{ instruction: 'Open your hand and wave it around', pinching: false },
		{ instruction: 'Pinch and draw fast zigzags', pinching: true },
		{ instruction: 'Make a fist', pinching: false },
		{ instruction: 'Pinch and tilt your hand side to side', pinching: true },
		{ instruction: 'Pinch and point your fingers at the camera', pinching: true }
	];
	const READY_MS = 2500;
	const RECORD_MS = 5000;

	let prompt = $state<{ step: number; recording: boolean } | null>(null);
	let recording = $state.raw<PinchRecording | null>(null);
	let results = $state.raw<PinchStepResult[]>([]);
	let left = false;
	onDestroy(() => (left = true));

	const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

	async function run() {
		const { tracker } = session;
		if (!tracker) return;
		results = [];
		const next: PinchRecording = { version: 1, range: session.range, steps: [], frames: [] };
		const stopListening = tracker.on('detection', (d) => next.frames.push(d));
		for (const [step, { instruction, pinching }] of STEPS.entries()) {
			prompt = { step, recording: false };
			await wait(READY_MS);
			prompt = { step, recording: true };
			const start = performance.now();
			await wait(RECORD_MS);
			next.steps.push({ instruction, pinching, start, end: performance.now() });
			// Leaving the page or restarting the camera abandons the test.
			if (left || session.tracker !== tracker) break;
		}
		stopListening();
		prompt = null;
		if (next.steps.length < STEPS.length) return;
		recording = next;
		results = replayPinches(next, tracker.options);
	}

	function download() {
		const url = URL.createObjectURL(new Blob([JSON.stringify(recording)], { type: 'application/json' }));
		const link = document.createElement('a');
		link.href = url;
		link.download = `pinch-${new Date().toISOString().slice(0, 19).replaceAll(':', '-')}.json`;
		link.click();
		URL.revokeObjectURL(url);
	}

	function verdict({ pinching, seen, correct, slips }: PinchStepResult) {
		if (correct > 0.97 && slips === 0) return 'Good';
		if (seen < 0.9) return `Hand lost ${Math.round((1 - seen) * 100)}% of the time`;
		const wrong = Math.round((1 - correct) * 100);
		return pinching ? `Pinch missed ${wrong}% of the time, ${slips} breaks` : `False pinch ${wrong}% of the time`;
	}

	function draw({ ctx, frame, width, height }: Scene) {
		for (const hand of frame.hands) drawHand(ctx, hand, width, height);
		if (!prompt) return;
		const size = Math.max(18, height * 0.055);
		ctx.font = `600 ${size}px "Familjen Grotesk Variable", sans-serif`;
		ctx.textAlign = 'center';
		ctx.textBaseline = 'middle';
		ctx.fillStyle = prompt.recording ? '#ffb21a' : '#fff';
		ctx.fillRect(0, 0, width, size * 2.2);
		ctx.fillStyle = '#17332f';
		const lead = prompt.recording ? 'Keep going: ' : 'Get ready: ';
		ctx.fillText(lead + STEPS[prompt.step].instruction.toLowerCase(), width / 2, size * 1.1, width * 0.95);
	}
</script>

<svelte:head><title>Pinch test</title></svelte:head>

<Workspace {draw}>
	{#snippet panel()}
		<section>
			<h2>Pinch test</h2>
			<p class="hint">
				Follow the instructions over the picture with one hand, and keep other hands out of view. It takes about a
				minute. White means get ready; yellow means it’s recording.
			</p>
			<button onclick={run} disabled={session.status !== 'running' || !!prompt}>Start test</button>
			<p class="hint" role="status">{prompt ? `Step ${prompt.step + 1} of ${STEPS.length}` : ''}</p>
			{#if results.length}
				<ul>
					{#each results as result (result.instruction)}
						<li>{result.instruction}<strong>{verdict(result)}</strong></li>
					{/each}
				</ul>
				<button onclick={download}>Download recording</button>
				<p class="hint">The recording holds joint positions only, no video.</p>
			{/if}
		</section>
		<Settings />
	{/snippet}
</Workspace>

<style>
	ul {
		margin: 0 0 1rem;
		padding: 0;
		list-style: none;
	}
	li {
		padding-block: 0.4rem;
	}
	strong {
		display: block;
	}
</style>
