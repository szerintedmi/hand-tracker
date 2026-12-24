<script lang="ts" module>
	import type { Frame } from '@hand-tracker/core';

	export interface Scene {
		ctx: CanvasRenderingContext2D;
		/** Latest tracking results. Positions are 0–1, so multiply by width and height to draw. */
		frame: Frame;
		width: number;
		height: number;
		/** Seconds since the previous draw. */
		dt: number;
	}
</script>

<script lang="ts">
	import type { Attachment } from 'svelte/attachments';
	import { session } from '#lib/session.svelte.ts';

	/** `draw` runs once per screen refresh, on a cleared canvas laid exactly over the video. */
	let { draw }: { draw: (scene: Scene) => void } = $props();

	const PROBLEMS = {
		denied: 'The browser blocked the camera. Allow it from the icon in the address bar, then start again.',
		missing: 'No camera found. Connect one, then start again.',
		busy: 'Another app is using the camera. Close it, then start again.',
		insecure: 'Browsers only allow camera access on https or localhost. Open this page from one of those.',
		tracking: 'Hand tracking stopped working. Start again. If it keeps happening, turn on hardware acceleration in the browser’s settings.',
		unknown: 'The camera didn’t start. Check that it’s connected, then start again.'
	};

	const video: Attachment = (node) => {
		node.append(session.video);
		// Moving a video in the page pauses it.
		if (session.video.srcObject) void session.video.play();
	};

	const canvas: Attachment<HTMLCanvasElement> = (node) => {
		const ctx = node.getContext('2d')!;
		let width = 0;
		let height = 0;
		const observer = new ResizeObserver(([entry]) => {
			({ width, height } = entry.contentRect);
			node.width = Math.round(width * devicePixelRatio);
			node.height = Math.round(height * devicePixelRatio);
		});
		observer.observe(node);

		let previous = performance.now();
		let request = requestAnimationFrame(function loop(now) {
			request = requestAnimationFrame(loop);
			const dt = Math.min(0.1, Math.max(0, now - previous) / 1000);
			previous = now;
			ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
			ctx.clearRect(0, 0, width, height);
			if (session.tracker && width) draw({ ctx, frame: session.tracker.frame, width, height, dt });
		});
		return () => {
			observer.disconnect();
			cancelAnimationFrame(request);
		};
	};
</script>

<div class="fit">
	<div class="stage" style:--aspect={session.aspect}>
		<div class={['video', { mirrored: session.mirror, hidden: session.status === 'idle' }]} {@attach video}></div>
		<canvas {@attach canvas}></canvas>

		{#if session.status !== 'running'}
			<div class={['cover', { opaque: session.status === 'idle' }]}>
				{#if session.status === 'starting'}
					<p role="status">Loading hand tracking. The first time downloads about 12 MB.</p>
				{:else}
					<p role={session.problem ? 'alert' : undefined}>
						{session.problem
							? PROBLEMS[session.problem]
							: 'Hold your hands up to the camera to see every finger tracked. Up to five people at once.'}
					</p>
					<button class="primary" onclick={session.start}>Start camera</button>
					<p class="small">Video is processed on this computer and never uploaded.</p>
				{/if}
			</div>
		{/if}
	</div>
</div>

<style>
	.fit {
		container-type: size;
		display: grid;
		place-items: center;
		width: 100%;
		height: 100%;
	}
	.stage {
		position: relative;
		width: min(100cqw, 100cqh * var(--aspect));
		aspect-ratio: var(--aspect);
		overflow: hidden;
		border-radius: 14px;
		background: var(--pine-deep);
	}
	.video,
	canvas,
	.cover {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
	}
	.video :global(video) {
		display: block;
		width: 100%;
		height: 100%;
	}
	.mirrored {
		transform: scaleX(-1);
	}
	.hidden {
		visibility: hidden;
	}
	.cover {
		display: grid;
		align-content: center;
		justify-items: start;
		gap: 1.25rem;
		padding: clamp(1.25rem, 7cqw, 5rem);
		color: #fff;
		background: rgb(10 38 34 / 0.6);
	}
	.cover.opaque {
		background: var(--pine-deep);
	}
	.cover p {
		margin: 0;
		max-width: 24ch;
		font-size: clamp(1.2rem, 3.4cqw, 2.25rem);
		line-height: 1.2;
		text-wrap: pretty;
	}
	.cover .small {
		max-width: none;
		font-size: 0.95rem;
	}
</style>
