<script lang="ts">
	import { drawHand, drawHandNumber } from '#lib/draw-hand.ts';
	import HandList from '#lib/HandList.svelte';
	import PoseTeacher from '#lib/PoseTeacher.svelte';
	import Settings from '#lib/Settings.svelte';
	import type { Scene } from '#lib/Stage.svelte';
	import Workspace from '#lib/Workspace.svelte';

	function draw({ ctx, frame, width, height }: Scene) {
		for (const hand of frame.hands) {
			drawHand(ctx, hand, width, height);
			drawHandNumber(ctx, hand, width, height);
		}
	}
</script>

<svelte:head><title>Hand tracker</title></svelte:head>

<Workspace {draw}>
	{#snippet panel()}
		<Settings />
		<PoseTeacher />
		<!-- Last, because it grows and shrinks. -->
		<HandList />
	{/snippet}
</Workspace>
