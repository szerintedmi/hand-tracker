<script lang="ts">
	import type { Hand } from '@hand-tracker/core';
	import { FINGER_COLOURS } from '#lib/draw-hand.ts';
	import Settings from '#lib/Settings.svelte';
	import type { Scene } from '#lib/Stage.svelte';
	import Workspace from '#lib/Workspace.svelte';

	// The smallest useful experiment: pinch to paint. Copy this file to start a new one.

	interface Stroke {
		colour: string;
		points: { x: number; y: number }[];
	}

	const COLOURS = Object.values(FINGER_COLOURS);
	/** How long an open palm must be held still to clear, in seconds. Long enough not to happen by accident. */
	const CLEAR_SECONDS = 1.2;
	/** Fastest a palm can move and still count as held still, in picture heights per second. */
	const STILL = 0.35;

	let strokes = $state.raw<Stroke[]>([]);
	let cleared = $state.raw<Stroke[]>([]);
	/** The stroke each pinching hand is currently drawing. */
	const active = new Map<number, Stroke>();
	/** Seconds each hand has held an open palm. Infinity once it has cleared, until the palm closes. */
	const holding = new Map<number, number>();

	function draw({ ctx, frame, width, height, dt }: Scene) {
		for (const id of [...active.keys(), ...holding.keys()]) {
			if (!frame.hands.some((hand) => hand.id === id)) {
				active.delete(id);
				holding.delete(id);
			}
		}
		for (const hand of frame.hands) {
			paint(hand);
			drawCursor(ctx, hand, width, height);
		}

		ctx.lineCap = ctx.lineJoin = 'round';
		ctx.lineWidth = height * 0.014;
		for (const { colour, points } of strokes) {
			if (!points.length) continue;
			// Curving through the midpoints rounds off the corners between tracking results.
			ctx.beginPath();
			ctx.moveTo(points[0].x * width, points[0].y * height);
			for (let i = 1; i < points.length; i++) {
				const [a, b] = [points[i - 1], points[i]];
				ctx.quadraticCurveTo(a.x * width, a.y * height, ((a.x + b.x) / 2) * width, ((a.y + b.y) / 2) * height);
			}
			const end = points[points.length - 1];
			ctx.lineTo(end.x * width, end.y * height);
			ctx.strokeStyle = colour;
			ctx.stroke();
		}

		for (const hand of frame.hands) holdToClear(ctx, hand, frame.aspect, width, height, dt);
	}

	function paint({ id, pinch, visible }: Hand) {
		if (!pinch.active) {
			active.delete(id);
			return;
		}
		// Fingers apart but not yet counted as released: a noisy frame, or the hand letting go. Either
		// way the position is off the line, so wait to see which.
		if (!visible || !pinch.touching) return;
		let stroke = active.get(id);
		if (!stroke) {
			stroke = { colour: COLOURS[id % COLOURS.length], points: [] };
			active.set(id, stroke);
			strokes = [...strokes, stroke];
		}
		const last = stroke.points.at(-1);
		if (last?.x !== pinch.x || last?.y !== pinch.y) stroke.points.push({ x: pinch.x, y: pinch.y });
	}

	/** A ring that closes in as the fingers do, and fills while painting. */
	function drawCursor(ctx: CanvasRenderingContext2D, { id, pinch }: Hand, width: number, height: number) {
		ctx.beginPath();
		ctx.arc(pinch.x * width, pinch.y * height, 6 + 22 * (1 - pinch.strength), 0, Math.PI * 2);
		ctx.lineWidth = 4;
		ctx.strokeStyle = ctx.fillStyle = COLOURS[id % COLOURS.length];
		ctx.stroke();
		if (pinch.active) ctx.fill();
	}

	function holdToClear(
		ctx: CanvasRenderingContext2D,
		hand: Hand,
		aspect: number,
		width: number,
		height: number,
		dt: number
	) {
		const { id, gesture, palm, velocity, visible, pinch } = hand;
		if (gesture !== 'Open_Palm' || pinch.active) {
			holding.delete(id);
			return;
		}
		if (!visible || !strokes.length) return;
		const held = holding.get(id) ?? 0;
		if (held === Infinity) return;
		const still = Math.hypot(velocity.x * aspect, velocity.y) < STILL;
		const now = still ? held + dt : 0;
		holding.set(id, now);
		if (now >= CLEAR_SECONDS) {
			clear();
			holding.set(id, Infinity);
			return;
		}
		// Stay quiet at first, so passing through an open hand shows nothing.
		if (now < 0.25) return;
		const radius = Math.max(24, hand.size * height * 0.6);
		ctx.beginPath();
		ctx.arc(palm.x * width, palm.y * height, radius, -Math.PI / 2, -Math.PI / 2 + (now / CLEAR_SECONDS) * Math.PI * 2);
		ctx.lineWidth = 10;
		ctx.strokeStyle = '#fff';
		ctx.stroke();
	}

	function clear() {
		if (!strokes.length) return;
		cleared = strokes;
		strokes = [];
		active.clear();
	}

	function restore() {
		strokes = [...cleared, ...strokes];
		cleared = [];
	}
</script>

<svelte:head><title>Draw with your hands</title></svelte:head>

<Workspace {draw}>
	{#snippet panel()}
		<section>
			<h2>Draw</h2>
			<p class="hint">Pinch your thumb and index finger together to paint, and let go to stop. Everyone in view can draw at once.</p>
			<p class="hint">To clear the drawing, hold an open palm still until the white ring closes.</p>
			<button onclick={clear} disabled={!strokes.length}>Clear drawing</button>
			<button onclick={restore} disabled={!cleared.length}>Bring it back</button>
		</section>
		<Settings />
	{/snippet}
</Workspace>
