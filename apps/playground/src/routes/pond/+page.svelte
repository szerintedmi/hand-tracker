<script lang="ts">
	import { untrack } from 'svelte';
	import type { Attachment } from 'svelte/attachments';
	import { PROBLEMS } from '#lib/problems.ts';
	import { session } from '#lib/session.svelte.ts';
	import { Band } from '#lib/pond/band.ts';
	import { demoHand } from '#lib/pond/demo.ts';
	import type { Vec } from '#lib/pond/geometry.ts';
	import { coverScale, handPointers } from '#lib/pond/input.ts';
	import { INKS, MOODS, PATTERNS, type InkId } from '#lib/pond/music.ts';
	import { Painter } from '#lib/pond/paint.ts';
	import { middleOf, placeOf, Pond, readSaved, type Over, type Pointer, type PondEvent, type Shape } from '#lib/pond/pond.ts';
	import { Water } from '#lib/pond/water.ts';

	const SAVED_KEY = 'hand-tracker:pond';
	const MOOD_KEY = 'hand-tracker:pond-mood';
	const LEARNT_KEY = 'hand-tracker:pond-learnt';

	/** Shown one at a time. Each goes away once you've done it, in whatever order you do them. */
	const LESSONS = [
		{ id: 'draw', hands: 'Pinch your thumb and index finger together, and draw a circle.', mouse: 'Press and draw a circle.' },
		{ id: 'corner', hands: 'Now draw a triangle. Every corner is a note, and higher up sounds higher.', mouse: 'Now draw a triangle. Every corner is a note, and higher up sounds higher.' },
		{ id: 'pluck', hands: 'Point a finger and sweep it through a line to pluck it.', mouse: 'Sweep the pointer through a line to pluck it.' },
		{ id: 'ink', hands: 'Pinch a colour on the left to change instrument.', mouse: 'Pick a colour on the left to change instrument.' },
		{ id: 'drop', hands: 'Tap thumb and finger together on open water. It repeats in the rhythm you tap.', mouse: 'Click open water. It repeats in the rhythm you click.' },
		{ id: 'pattern', hands: 'Tap a line to give it another rhythm.', mouse: 'Click a line to give it another rhythm.' },
		{ id: 'move', hands: 'Close your hand on a shape to pick it up, and carry it somewhere else.', mouse: 'Drag a line somewhere else.' },
		{ id: 'tone', hands: 'Hold a shape and twist your wrist to make it softer or brighter.', mouse: 'Scroll over a line to make it softer or brighter.' },
		{ id: 'stretch', hands: 'Hold a shape with both hands to stretch and turn it.', mouse: null },
		{ id: 'remove', hands: 'Carry a shape down to the bin to remove it.', mouse: 'Drag a line down to the bin to remove it.' }
	] as const;
	type Lesson = (typeof LESSONS)[number]['id'];

	const read = (key: string) => {
		try {
			return localStorage.getItem(key);
		} catch {
			return null;
		}
	};
	const write = (key: string, value: string) => {
		try {
			localStorage.setItem(key, value);
		} catch {
			// Storage is full or turned off. The pond still works, it just won't be here next time.
		}
	};

	let root: HTMLElement;
	let begun = $state(false);
	let withMouse = $state(false);
	let ink = $state<InkId>(INKS[0].id);
	let mood = $state.raw(MOODS.find((m) => m.id === read(MOOD_KEY)) ?? MOODS[0]);
	let playing = $state(true);
	let count = $state(0);
	let canUndo = $state(false);
	let handless = $state(false);
	/** The only hands in view haven't been seen open yet, so nothing they do counts. */
	let closed = $state(false);
	let carrying = $state(false);
	let binning = $state(false);
	let waterFailed = $state(false);
	let learnt = $state.raw<Lesson[]>((read(LEARNT_KEY) ?? '').split(',').filter(Boolean) as Lesson[]);
	const lesson = $derived(LESSONS.find((l) => !learnt.includes(l.id) && (withMouse ? l.mouse : l.hands)));

	let aspect = innerWidth / innerHeight;
	let water: Water | null = null;
	let painter: Painter | null = null;
	let demoTime = 0;
	let sinceHand = 0;
	let sinceReady = 0;

	const pond = new Pond(onEvent, press, over);
	const band = new Band(pond, untrack(() => mood));

	function learn(id: Lesson) {
		if (!begun || learnt.includes(id)) return;
		learnt = [...learnt, id];
		write(LEARNT_KEY, learnt.join());
	}

	function refresh() {
		count = pond.shapes.length;
		canUndo = pond.canUndo;
		if (begun) write(SAVED_KEY, JSON.stringify(pond.save()));
	}

	function splash(at: Vec, depth: number, radius = 0.02) {
		water?.drop({ x: at.x, y: at.y, radius, depth: depth * 2.2 });
	}

	function onEvent(event: PondEvent) {
		if (event.type === 'trace') {
			band.touch(event.ink, event.at.x, event.at.y, 0.4, 0.42);
			splash(event.at, 0.07, 0.014);
			return;
		}
		if (event.type === 'pluck') {
			const { shape, u, strength } = event;
			const at = placeOf(shape, u);
			band.touch(shape.ink, at.x, at.y, shape.tone, strength);
			shape.hits.push({ u, at: pond.time, strength });
			splash(at, 0.12 * strength);
			if (event.swept) learn('pluck');
			return;
		}
		if (event.type === 'cleared') splash({ x: 0, y: 0.5 }, 0.5, 0.12);
		else {
			const { shape, type } = event;
			if (type === 'drawn') {
				learn(shape.kind === 'drop' ? 'drop' : 'draw');
				if (shape.corners.length > 1) learn('corner');
			} else if (type === 'repatterned') {
				learn('pattern');
				painter?.label(PATTERNS[shape.pattern], labelPlace(middleOf(shape), shape.kind === 'drop'), pond.time);
			} else if (type === 'removed') {
				learn('remove');
				splash(middleOf(shape), 0.3, 0.05);
			} else if (type !== 'dipped') {
				learn(type === 'toned' ? 'tone' : type === 'stretched' ? 'stretch' : 'move');
				pond.fit(aspect);
			}
		}
		refresh();
	}

	const labelPlace = (at: Vec, below: boolean) => (below ? { x: at.x, y: at.y + (at.y > 0.88 ? -0.07 : 0.07) } : at);

	/** Finds the first of some elements that is at a place in the pond, or within `slack` pixels of it. */
	function elementAt<T extends HTMLElement>(selector: string, at: Vec, slack: number): T | undefined {
		const box = root.getBoundingClientRect();
		const x = box.left + box.width / 2 + at.x * box.height;
		const y = box.top + at.y * box.height;
		return [...root.querySelectorAll<T>(selector)].find((element) => {
			const { left, right, top, bottom } = element.getBoundingClientRect();
			return x > left - slack && x < right + slack && y > top - slack && y < bottom + slack;
		});
	}

	/** Lets a pinch use the buttons. */
	function press(at: Vec): boolean {
		const button = begun && elementAt<HTMLButtonElement>('[data-pinch]', at, 6);
		if (!button) return false;
		if (!button.disabled) button.click();
		return true;
	}

	/** Lets a carried shape be dipped in a colour, or dropped in the bin. */
	function over(at: Vec, held: Shape): Over {
		if (elementAt('.bin', at, 30)) return 'bin';
		const button = elementAt('[data-pinch]', at, 6);
		if (!button) return null;
		if (button.dataset.ink && pond.setInk(held, button.dataset.ink as InkId)) band.touch(held.ink, at.x, at.y, held.tone, 0.7);
		return 'button';
	}

	function chooseInk(id: InkId) {
		ink = pond.ink = id;
		learn('ink');
		band.touch(id, -0.4, id === 'drum' ? 0.9 : 0.45, 0.5, 0.7);
	}

	function chooseMood(next: (typeof MOODS)[number]) {
		mood = next;
		band.setMood(next);
		write(MOOD_KEY, next.id);
		splash({ x: aspect / 2, y: 0.5 }, 0.5, 0.1);
	}

	function togglePlaying() {
		playing = !playing;
		band.setPlaying(playing);
	}

	function undo() {
		pond.undo();
		pond.fit(aspect);
		refresh();
	}

	function skipLessons() {
		learnt = LESSONS.map((l) => l.id);
		write(LEARNT_KEY, learnt.join());
	}

	function showLessons() {
		learnt = [];
		write(LEARNT_KEY, '');
	}

	function begin(mouse: boolean) {
		withMouse = mouse;
		void band.unlock();
		if (begun) return;
		pond.ink = ink;
		pond.reset(readSaved(read(SAVED_KEY)));
		pond.fit(aspect);
		mice.clear();
		begun = true;
		refresh();
	}

	async function startCamera() {
		// The sound has to be unlocked by the click itself, before waiting for the camera.
		void band.unlock();
		await session.start();
		if (session.status === 'running') begin(false);
	}

	$effect(() => {
		// The camera was unplugged or stopped working. The mouse still does.
		if (begun && session.status === 'idle') withMouse = true;
	});

	// Mouse, pen and touch. Each works like a hand: pressing is pinching, and moving sweeps a fingertip along.
	interface Mouse extends Vec {
		down: boolean;
		/** Let go since the last screen refresh. Kept for one more, or a quick click would be missed. */
		released: boolean;
		touch: boolean;
	}
	const mice = new Map<number, Mouse>();

	function mousePointers(): Pointer[] {
		return [...mice].map(([id, { x, y, down, touch }]) => ({
			id: -1 - id, x, y, down, firmness: 1, speed: 0, certain: true, view: 'whole', steady: true, tips: touch ? [] : [{ x, y }], roll: 0, fist: false, palm: { x, y }
		}));
	}

	function settleMice() {
		for (const [id, mouse] of mice) {
			if (!mouse.released) continue;
			mouse.down = mouse.released = false;
			if (mouse.touch) mice.delete(id);
		}
	}

	/** Browsers slow down or pause a video that isn't in the page, so it sits here, out of sight. The water shows it. */
	const video: Attachment = (node) => {
		node.append(session.video);
		if (session.video.srcObject) void session.video.play();
	};

	const surface: Attachment<HTMLCanvasElement> = (canvas) => {
		const place = (event: MouseEvent) => {
			const box = canvas.getBoundingClientRect();
			return { x: (event.clientX - box.left - box.width / 2) / box.height, y: (event.clientY - box.top) / box.height };
		};
		const abort = new AbortController();
		const on = <K extends keyof HTMLElementEventMap>(type: K, listener: (event: HTMLElementEventMap[K]) => void) =>
			canvas.addEventListener(type, listener, { signal: abort.signal, passive: false });
		on('pointerdown', (event) => {
			if (!begun || event.button !== 0) return;
			canvas.setPointerCapture(event.pointerId);
			mice.set(event.pointerId, { ...place(event), down: true, released: false, touch: event.pointerType === 'touch' });
		});
		on('pointermove', (event) => {
			if (!begun) return;
			const mouse = mice.get(event.pointerId);
			if (mouse) Object.assign(mouse, place(event));
			else if (event.pointerType !== 'touch') {
				mice.set(event.pointerId, { ...place(event), down: false, released: false, touch: false });
			}
		});
		for (const type of ['pointerup', 'pointercancel'] as const) {
			on(type, (event) => {
				const mouse = mice.get(event.pointerId);
				if (mouse?.down) mouse.released = true;
			});
		}
		on('pointerleave', (event) => {
			const mouse = mice.get(event.pointerId);
			if (mouse && !mouse.down) mice.delete(event.pointerId);
		});
		on('contextmenu', (event) => {
			event.preventDefault();
			const shape = begun && pond.under(place(event));
			if (shape) pond.remove(shape);
		});
		on('wheel', (event) => {
			const shape = begun && pond.under(place(event));
			if (!shape) return;
			event.preventDefault();
			pond.setTone(shape, shape.tone - event.deltaY * 0.0015);
		});

		try {
			water = new Water(canvas);
		} catch (error) {
			console.error(error);
			waterFailed = true;
		}
		const observer = new ResizeObserver(([entry]) => {
			const { width, height } = entry.contentRect;
			if (!width || !height) return;
			aspect = width / height;
			// The water is soft, so drawing it at more than about full HD would be wasted.
			const scale = Math.min(devicePixelRatio, Math.sqrt(2_100_000 / (width * height)));
			canvas.width = Math.round(width * scale);
			canvas.height = Math.round(height * scale);
			if (begun) pond.fit(aspect);
		});
		observer.observe(canvas);
		return () => {
			abort.abort();
			observer.disconnect();
			water?.dispose();
			water = null;
		};
	};

	const ink2d: Attachment<HTMLCanvasElement> = (canvas) => {
		const ctx = canvas.getContext('2d')!;
		painter = new Painter(ctx);
		let [width, height] = [0, 0];
		const observer = new ResizeObserver(([entry]) => {
			({ width, height } = entry.contentRect);
			const ratio = Math.min(2, devicePixelRatio);
			canvas.width = Math.round(width * ratio);
			canvas.height = Math.round(height * ratio);
		});
		observer.observe(canvas);
		const calm = matchMedia('(prefers-reduced-motion: reduce)');

		let previous = performance.now();
		let request = requestAnimationFrame(function loop(now) {
			request = requestAnimationFrame(loop);
			const dt = Math.min(0.1, Math.max(0, now - previous) / 1000);
			previous = now;
			if (!width || !height) return;
			tick(dt);
			const ratio = canvas.width / width;
			ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
			ctx.clearRect(0, 0, width, height);
			painter!.draw(pond, pointers, band.heard, width, height, calm.matches);
			water?.draw(
				{
					mood, aspect, mirror: session.mirror, still: calm.matches,
					video: session.status === 'running' ? session.video : null,
					cover: coverScale(aspect, session.aspect)
				},
				dt
			);
		});
		return () => {
			observer.disconnect();
			cancelAnimationFrame(request);
		};
	};

	let pointers: Pointer[] = [];
	const wakes = new Map<number, Vec>();

	function tick(dt: number) {
		if (begun) {
			const hands = session.tracker ? handPointers(session.tracker.frame, aspect) : [];
			sinceHand = hands.length ? 0 : sinceHand + dt;
			handless = !withMouse && sinceHand > 2.5;
			sinceReady = !hands.length || hands.some((hand) => pond.isReady(hand)) ? 0 : sinceReady + dt;
			closed = sinceReady > 1.2;
			pointers = [...hands, ...mousePointers()];
		} else {
			demoTime += dt;
			const wide = aspect > 1.1;
			const demo = demoHand(demoTime, wide ? { x: aspect * 0.22, y: 0.52 } : { x: 0, y: 0.3 }, wide ? Math.min(1, aspect * 0.62) : aspect);
			if (demo) pond.ink = demo.ink;
			pointers = demo ? [demo.pointer] : [];
		}
		pond.update(pointers, dt, band.step);
		settleMice();
		carrying = begun && pond.carrying;
		binning = pond.shapes.some((shape) => pond.overBin(shape));

		for (const pointer of pointers) {
			// Moving a hand drags a wake through the water.
			const last = wakes.get(pointer.id);
			const moved = last ? Math.hypot(pointer.x - last.x, pointer.y - last.y) : 0;
			if (moved > 0.012 && moved < 0.3) splash(pointer, Math.min(0.03, moved * 0.5), 0.016);
			if (!last || moved > 0.012) wakes.set(pointer.id, { x: pointer.x, y: pointer.y });
		}
		for (const id of wakes.keys()) if (!pointers.some((p) => p.id === id)) wakes.delete(id);

		for (const { shape, u, strength } of band.arrivals()) {
			if (shape.gone !== null) continue;
			shape.hits.push({ u, at: pond.time, strength });
			splash(placeOf(shape, u), 0.16 * strength, shape.ink === 'drum' ? 0.034 : 0.02);
		}
	}

	function onKey(event: KeyboardEvent) {
		if (!begun || event.altKey) return;
		const key = event.key.toLowerCase();
		if (key === 'z' && !event.shiftKey) {
			event.preventDefault();
			undo();
		} else if (event.metaKey || event.ctrlKey) return;
		else if (key === ' ' && !(event.target instanceof HTMLButtonElement || event.target instanceof HTMLAnchorElement)) {
			event.preventDefault();
			togglePlaying();
		} else if (key === 'delete' || key === 'backspace') {
			const mouse = [...mice.values()][0];
			const shape = mouse && pond.under(mouse);
			if (shape) pond.remove(shape);
		}
	}

	// A hidden page can't keep time, and nobody wants a tab they can't find to sing.
	function onVisibility() {
		band.setPlaying(!document.hidden && playing);
	}

	$effect(() => () => band.dispose());

	// Coming from another page with the camera already on. Last, because it needs everything above.
	if (session.status === 'running' && navigator.userActivation?.hasBeenActive) begin(false);
</script>

<svelte:head><title>Pond: draw music on water</title></svelte:head>
<svelte:window onkeydown={onKey} />
<svelte:document onvisibilitychange={onVisibility} />

<main bind:this={root} class={{ failed: waterFailed }} style:--deep={mood.deep}>
	<div class="video" {@attach video}></div>
	<canvas class="water" {@attach surface}></canvas>

	{#if begun}
		<div class="wells inks" role="group" aria-label="Instrument">
			{#each INKS as { id, name, colour } (id)}
				<button data-pinch data-ink={id} aria-pressed={ink === id} onclick={() => chooseInk(id)}>
					<span class="well" style:background={colour}></span>{name}
				</button>
			{/each}
		</div>
		<div class="wells moods" role="group" aria-label="Water">
			{#each MOODS as option (option.id)}
				<button data-pinch aria-pressed={mood === option} onclick={() => chooseMood(option)}>
					<span class="well" style:background="linear-gradient(160deg, {option.light}, {option.deep} 85%)"></span>{option.name}
				</button>
			{/each}
		</div>
		<div class={['bin', { shown: carrying, open: binning }]} aria-hidden="true">
			<svg viewBox="0 0 24 24">
				<path class="lid" d="M4 6.5h16M9.5 6.5V4.3h5v2.2" />
				<path d="M6 6.5l1 13.2h10l1-13.2M10.2 10.2v6M13.8 10.2v6" />
			</svg>
			{binning ? 'Let go to remove' : 'Remove'}
		</div>
		<div class={['bar', { away: carrying }]}>
			<p class="lesson" role="status">
				{#if handless}
					Hold up a hand where the camera can see it.
				{:else if closed}
					Open your hand wide to begin.
				{:else if lesson}
					{withMouse ? lesson.mouse : lesson.hands}
				{/if}
			</p>
			<div class="tools">
				{#if lesson}<button data-pinch onclick={skipLessons}>Skip tips</button>
				{:else}<button data-pinch onclick={showLessons}>Show tips</button>{/if}
				{#if withMouse}<button onclick={startCamera} disabled={session.status === 'starting'}>
						{session.status === 'starting' ? 'Starting camera' : 'Use my hands'}
					</button>{/if}
				<button data-pinch onclick={togglePlaying}>{playing ? 'Pause' : 'Play'}</button>
				<button data-pinch onclick={undo} disabled={!canUndo}>Undo</button>
				<button data-pinch onclick={() => pond.clear()} disabled={!count}>Clear</button>
			</div>
			{#if withMouse && session.problem}<p class="problem" role="alert">{PROBLEMS[session.problem]}</p>{/if}
		</div>
	{:else}
		<div class="welcome">
			<h1>Draw on the water and it plays</h1>
			{#if session.status === 'starting'}
				<p role="status">Loading hand tracking. The first time downloads about 12 MB.</p>
			{:else}
				<p role={session.problem ? 'alert' : undefined}>
					{session.problem
						? PROBLEMS[session.problem]
						: 'Every shape becomes a loop. Its corners set the rhythm and its height sets the notes.'}
				</p>
				<div class="starts">
					{#if session.status === 'running'}
						<button class="primary" onclick={() => begin(false)}>Begin</button>
					{:else}
						<button class="primary" onclick={startCamera}>Play with my hands</button>
					{/if}
					<button class="quiet" onclick={() => begin(true)}>Use the mouse</button>
				</div>
				<p class="small">Turn your sound on. Video is processed on this computer and never uploaded.</p>
			{/if}
		</div>
	{/if}

	<!-- Above the buttons, so a hand reaching for one stays visible. -->
	<canvas class="ink" {@attach ink2d}></canvas>
</main>

<style>
	main {
		position: fixed;
		inset: 0;
		overflow: hidden;
		color: #fff;
		background: var(--deep);
		user-select: none;
		-webkit-user-select: none;
	}
	canvas {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
	}
	.video {
		position: absolute;
		width: 2px;
		height: 2px;
		overflow: hidden;
		opacity: 0.01;
	}
	.water {
		touch-action: none;
		cursor: crosshair;
	}
	.failed .water {
		opacity: 0;
	}
	.ink {
		pointer-events: none;
	}

	button {
		color: #fff;
		background: none;
		border-color: transparent;
		text-shadow: 0 1px 4px rgb(4 18 28 / 0.7);
	}
	button:hover:not(:disabled) {
		background: rgb(255 255 255 / 0.16);
	}

	.wells {
		position: absolute;
		top: 50%;
		translate: 0 -50%;
		display: grid;
		gap: clamp(0.1rem, 1vh, 0.7rem);
	}
	.inks {
		left: clamp(0.5rem, 1.6vw, 2rem);
	}
	.moods {
		right: clamp(0.5rem, 1.6vw, 2rem);
	}
	.wells button {
		display: grid;
		justify-items: center;
		gap: 0.6rem;
		width: clamp(4.4rem, 11vh, 6.5rem);
		padding: clamp(0.3rem, 1vh, 0.6rem) 0;
		border-radius: 1.2rem;
		font-size: 0.95rem;
		line-height: 1.1;
	}
	.well {
		width: clamp(1.9rem, 6vh, 3.4rem);
		aspect-ratio: 1;
		border-radius: 50%;
		box-shadow: 0 0.3rem 0.7rem rgb(4 18 28 / 0.35);
		transition: box-shadow 0.2s, scale 0.2s;
	}
	[aria-pressed='true'] .well {
		scale: 1.12;
		box-shadow: 0 0 0 3px var(--deep), 0 0 0 6px #fff;
	}

	.bar {
		position: absolute;
		inset: auto 0 0;
		display: grid;
		justify-items: center;
		gap: 0.5rem;
		padding: 0 1rem 1rem;
		pointer-events: none;
	}
	.bar p {
		margin: 0;
		max-width: 44rem;
		text-align: center;
		text-wrap: balance;
		text-shadow: 0 1px 8px rgb(4 18 28 / 0.8);
	}
	.bar {
		transition: opacity 0.2s;
	}
	/* Makes room for the bin. Clicks can't reach it then, because the pointer is busy carrying. */
	.bar.away {
		opacity: 0;
	}
	.bin {
		position: absolute;
		bottom: 3.5vh;
		left: 50%;
		display: grid;
		justify-items: center;
		align-content: center;
		gap: 0.2rem;
		width: clamp(8.5rem, 21vh, 13rem);
		aspect-ratio: 1.25;
		border-radius: 2rem;
		font-weight: 600;
		text-shadow: 0 1px 4px rgb(4 18 28 / 0.7);
		background: rgb(4 18 28 / 0.42);
		opacity: 0;
		pointer-events: none;
		transform: translateX(-50%);
		transition: opacity 0.2s, transform 0.25s, background 0.2s, color 0.2s;
	}
	.bin.shown {
		opacity: 1;
	}
	.bin.open {
		color: var(--ink);
		background: #fff;
		text-shadow: none;
		@media (prefers-reduced-motion: no-preference) {
			transform: translateX(-50%) scale(1.1);
		}
	}
	.bin svg {
		width: 42%;
		fill: none;
		stroke: currentColor;
		stroke-width: 1.6;
		stroke-linecap: round;
		stroke-linejoin: round;
		overflow: visible;
	}
	.lid {
		transform-origin: 4px 6.5px;
		transition: transform 0.2s;
	}
	.open .lid {
		transform: rotate(-16deg);
	}
	.lesson {
		font-size: clamp(1.15rem, 3.2vh, 1.8rem);
		font-weight: 600;
		line-height: 1.25;
	}
	.tools {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: 0.25rem;
		pointer-events: auto;
	}

	.welcome {
		position: absolute;
		inset: 0;
		display: grid;
		align-content: center;
		justify-items: start;
		gap: 1.25rem;
		max-width: 38rem;
		padding: clamp(1.25rem, 6vw, 6rem);
	}
	h1 {
		margin: 0;
		font-size: clamp(2.6rem, 6.4vw, 5.5rem);
		font-weight: 600;
		line-height: 0.98;
		letter-spacing: -0.03em;
		text-wrap: balance;
	}
	.welcome p {
		margin: 0;
		max-width: 34ch;
		font-size: 1.25rem;
		text-wrap: pretty;
	}
	.welcome .small {
		font-size: 0.95rem;
	}
	.starts {
		display: flex;
		flex-wrap: wrap;
		gap: 0.75rem;
	}
	.starts button {
		min-height: 3rem;
		padding-inline: 1.5rem;
		font-size: 1.1rem;
	}
	.starts .primary {
		color: var(--ink);
		background: var(--sun);
		text-shadow: none;
	}
	.starts .primary:hover {
		background: #ffc655;
	}
	.quiet {
		border-color: rgb(255 255 255 / 0.6);
	}

	@media (max-width: 30rem) {
		.tools button {
			padding-inline: 0.5rem;
		}
	}
	@media (max-aspect-ratio: 11/10) {
		.welcome {
			align-content: end;
			max-width: none;
		}
	}
</style>
