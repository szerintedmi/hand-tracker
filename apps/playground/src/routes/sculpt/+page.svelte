<script lang="ts">
	import type { Attachment } from 'svelte/attachments';
	import { PROBLEMS } from '#lib/problems.ts';
	import { session } from '#lib/session.svelte.ts';
	import { DEMO_SECONDS, demoHand } from '#lib/sculpt/demo.ts';
	import { handInputs } from '#lib/sculpt/input.ts';
	import { MATERIALS, type Material } from '#lib/sculpt/materials.ts';
	import { viewHeight } from '#lib/sculpt/math.ts';
	import { Renderer } from '#lib/sculpt/renderer.ts';
	import { Sculptor, USUAL, type HandInput, type MouseInput, type SculptEvent } from '#lib/sculpt/sculptor.ts';
	import { Sound } from '#lib/sculpt/sound.ts';
	import { loadSculpture, saveSculpture } from '#lib/sculpt/store.ts';

	const MATERIAL_KEY = 'hand-tracker:sculpt-material';
	const LEARNT_KEY = 'hand-tracker:sculpt-learnt';
	const FEEL_KEY = 'hand-tracker:sculpt-feel';

	/** 1 is the usual amount of each. */
	const FEEL = { ...USUAL, picture: 1 };
	const SLIDERS = [
		{ id: 'softness', name: 'Softness', low: 'Firm', high: 'Soft', least: 0.3, most: 3 },
		{ id: 'reach', name: 'Reaching towards the screen', low: 'Counts less', high: 'Counts more', least: 0.3, most: 2 },
		{ id: 'steadiness', name: 'Hand movement', low: 'Quick', high: 'Steady', least: 0.2, most: 5 },
		{ id: 'hand', name: 'Hand size', low: 'Small', high: 'Large', least: 0.6, most: 1.6 },
		{ id: 'pinch', name: 'Pinch', low: 'Fine', high: 'Broad', least: 0.5, most: 2 },
		{ id: 'picture', name: 'Camera picture', low: 'Hidden', high: 'Clear', least: 0, most: 2.4 }
	] as const;

	/** Shown one at a time. Each goes away once you've done it, in whatever order you do them. */
	const LESSONS = [
		{ id: 'pressed', hands: 'Push into the clay with an open hand. Come in from the side, or reach towards the screen.', mouse: 'Hold Shift and press on the clay to push it in.' },
		{ id: 'pulled', hands: 'Pinch the clay and pull to draw it out.', mouse: 'Drag the clay to pull it out.' },
		{ id: 'turned', hands: 'Close your fist and swing it to turn the clay. Open it mid-swing to leave the clay spinning.', mouse: 'Drag beside the clay to turn it. Let go mid-drag to leave it spinning.' },
		{ id: 'added', hands: 'Pinch the air beside the clay and hold. New clay grows. Let go and it flies on.', mouse: 'Double-click the clay to add more.' },
		{ id: 'lifted', hands: 'Close both fists to carry the clay, tilt it, and stretch it bigger.', mouse: null },
		{ id: 'spun', hands: 'Pinch the Spin button, then hold a hand against the clay like a potter.', mouse: 'Turn on Spin, then hold Shift and press on the clay like a potter.' }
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
			// Storage is full or turned off. It only means starting from the first tip next time.
		}
	};

	function readFeel() {
		const feel = { ...FEEL };
		try {
			const kept = JSON.parse(read(FEEL_KEY) ?? '{}');
			for (const { id, least, most } of SLIDERS) {
				if (Number.isFinite(kept[id])) feel[id] = Math.min(most, Math.max(least, kept[id]));
			}
		} catch {
			// Not something this page wrote.
		}
		return feel;
	}

	let root: HTMLElement;
	const feel = $state(readFeel());
	let tuning = $state(false);
	let begun = $state(false);
	let withMouse = $state(false);
	let material = $state.raw<Material>(MATERIALS.find((m) => m.id === read(MATERIAL_KEY)) ?? MATERIALS[0]);
	let spinning = $state(false);
	let audible = $state(true);
	let canUndo = $state(false);
	let handless = $state(false);
	/** The only hands in view haven't been seen open yet, so nothing they do counts. */
	let closed = $state(false);
	let failed = $state(false);
	let learnt = $state.raw<Lesson[]>((read(LEARNT_KEY) ?? '').split(',').filter(Boolean) as Lesson[]);
	const lesson = $derived(LESSONS.find((l) => !learnt.includes(l.id) && (withMouse ? l.mouse : l.hands)));

	let aspect = innerWidth / innerHeight;
	let renderer: Renderer | null = null;
	let demoTime = 0;
	let sinceHand = 0;
	let sinceReady = 0;
	let saving: ReturnType<typeof setTimeout> | undefined;

	const sculptor = new Sculptor(onEvent, press);
	const sound = new Sound();
	const saved = loadSculpture();

	function learn(id: Lesson) {
		if (!begun || learnt.includes(id)) return;
		learnt = [...learnt, id];
		write(LEARNT_KEY, learnt.join());
	}

	function save() {
		clearTimeout(saving);
		saving = undefined;
		void saveSculpture(sculptor.volume.save());
	}

	function onEvent(event: SculptEvent) {
		if (!begun) return;
		if (event === 'changed') {
			clearTimeout(saving);
			// Long enough for liquid metal to settle.
			saving = setTimeout(save, 1500);
		} else if (event !== 'torn') {
			learn(event);
			if (event === 'pressed' && spinning) learn('spun');
		}
		if (event === 'added') sound.plop(material.pitch);
	}

	/** The button at a spot in the window, or just beside it. Measured in window heights from the middle, y up. */
	function buttonAt(x: number, y: number) {
		const box = root.getBoundingClientRect();
		const [px, py] = [box.left + box.width / 2 + x * box.height, box.top + box.height / 2 - y * box.height];
		return [...root.querySelectorAll<HTMLButtonElement>('[data-pinch]')].find((button) => {
			const { left, right, top, bottom } = button.getBoundingClientRect();
			return px > left - 8 && px < right + 8 && py > top - 8 && py < bottom + 8;
		});
	}

	/** Lets a pinch use the buttons. */
	function press(x: number, y: number) {
		const button = begun && buttonAt(x, y);
		if (!button) return false;
		if (!button.disabled) button.click();
		return true;
	}

	/** Lights up the buttons that a pinch would press. */
	function aim(hands: HandInput[]) {
		const aimed = new Set(hands.map(({ pinch }) => buttonAt(pinch.x, pinch.y)));
		for (const button of root.querySelectorAll<HTMLButtonElement>('[data-pinch]')) button.toggleAttribute('data-aimed', aimed.has(button));
	}

	$effect(() => {
		const { picture: _, ...rest } = feel;
		sculptor.feel = rest;
		write(FEEL_KEY, JSON.stringify(feel));
	});

	function choose(next: Material) {
		material = sculptor.material = next;
		write(MATERIAL_KEY, next.id);
		sound.plop(next.pitch);
		onEvent('changed');
	}

	function toggleSpin() {
		spinning = sculptor.spinning = !spinning;
	}

	function toggleSound() {
		audible = !audible;
		sound.set(audible);
	}

	function skipLessons() {
		learnt = LESSONS.map((l) => l.id);
		write(LEARNT_KEY, learnt.join());
	}

	function showLessons() {
		learnt = [];
		write(LEARNT_KEY, '');
	}

	async function begin(mouse: boolean) {
		withMouse = mouse;
		void sound.unlock();
		if (begun) return;
		const sculpture = await saved;
		if (begun) return;
		sculptor.open(sculpture);
		sculptor.material = material;
		sculptor.spinning = false;
		mice.clear();
		begun = true;
	}

	async function startCamera() {
		// The sound has to be unlocked by the click itself, before waiting for the camera.
		void sound.unlock();
		await session.start();
		if (session.status === 'running') await begin(false);
	}

	$effect(() => {
		// The camera was unplugged or stopped working. The mouse still does.
		if (begun && session.status === 'idle') withMouse = true;
	});

	const mice = new Map<number, MouseInput>();

	/** Browsers slow down or pause a video that isn't in the page, so it sits here, out of sight. The backdrop shows it, and metal reflects it. */
	const video: Attachment = (node) => {
		node.append(session.video);
		if (session.video.srcObject) void session.video.play();
	};

	const stage: Attachment<HTMLCanvasElement> = (canvas) => {
		const place = (event: MouseEvent) => {
			const box = canvas.getBoundingClientRect();
			return { x: (event.clientX - box.left - box.width / 2) / box.height, y: 0.5 - (event.clientY - box.top) / box.height };
		};
		const abort = new AbortController();
		const on = <K extends keyof HTMLElementEventMap>(type: K, listener: (event: HTMLElementEventMap[K]) => void) =>
			canvas.addEventListener(type, listener, { signal: abort.signal, passive: false });
		on('pointerdown', (event) => {
			if (!begun || event.button === 1) return;
			canvas.setPointerCapture(event.pointerId);
			mice.set(event.pointerId, { id: event.pointerId, ...place(event), button: event.button === 2 || event.shiftKey ? 'press' : 'main' });
		});
		on('pointermove', (event) => {
			const mouse = mice.get(event.pointerId);
			if (mouse) Object.assign(mouse, place(event));
		});
		for (const type of ['pointerup', 'pointercancel'] as const) on(type, (event) => mice.delete(event.pointerId));
		on('contextmenu', (event) => event.preventDefault());
		on('dblclick', (event) => {
			const { x, y } = place(event);
			if (begun) sculptor.toss(x, y);
		});
		on('wheel', (event) => {
			if (!begun) return;
			event.preventDefault();
			sculptor.resize(Math.exp(-event.deltaY * 0.0015));
		});

		try {
			renderer = new Renderer(canvas);
		} catch (error) {
			console.error(error);
			failed = true;
			return () => abort.abort();
		}
		const observer = new ResizeObserver(([entry]) => {
			const { width, height } = entry.contentRect;
			if (!width || !height) return;
			aspect = width / height;
			const ratio = Math.min(2, devicePixelRatio);
			canvas.width = Math.round(width * ratio);
			canvas.height = Math.round(height * ratio);
		});
		observer.observe(canvas);
		const calm = matchMedia('(prefers-reduced-motion: reduce)');

		let previous = performance.now();
		let request = requestAnimationFrame(function loop(now) {
			request = requestAnimationFrame(loop);
			const dt = Math.max(0, now - previous) / 1000;
			previous = now;
			tick(Math.min(0.05, dt), calm.matches);
			renderer!.draw(
				sculptor,
				{ aspect, mirror: session.mirror, videoAspect: session.aspect, ghost: feel.picture * 0.42, still: calm.matches, video: session.status === 'running' ? session.video : null },
				dt
			);
		});
		return () => {
			abort.abort();
			observer.disconnect();
			cancelAnimationFrame(request);
			renderer?.dispose();
			renderer = null;
		};
	};

	function tick(dt: number, calm: boolean) {
		if (begun) {
			const hands = session.tracker && !withMouse ? handInputs(session.tracker.frame, aspect) : [];
			sculptor.update(hands, [...mice.values()], dt, aspect);
			aim(hands);
			sinceHand = hands.length ? 0 : sinceHand + dt;
			handless = !withMouse && sinceHand > 2.5;
			sinceReady = sculptor.waiting ? sinceReady + dt : 0;
			closed = sinceReady > 1.2;
			canUndo = sculptor.canUndo;
			sound.follow(sculptor.work, material.pitch);
			return;
		}
		// Behind the welcome screen, the clay shapes itself. Beside the words if there is room, otherwise above them.
		const wide = aspect > 1.1;
		const x = wide ? aspect * 0.23 : 0;
		const before = demoTime % DEMO_SECONDS;
		demoTime += dt;
		if (demoTime % DEMO_SECONDS < before) sculptor.open(null);
		sculptor.material = material;
		sculptor.spinning = !calm;
		const height = viewHeight(aspect);
		sculptor.position = { x: x * height, y: wide ? 0 : height * 0.2, z: 0 };
		const hand = wide && !calm ? demoHand(demoTime, x) : null;
		sculptor.update(hand ? [hand] : [], [], dt, aspect);
	}

	function onKey(event: KeyboardEvent) {
		if (!begun || event.altKey) return;
		const key = event.key.toLowerCase();
		if (key === 'z' && !event.shiftKey) {
			event.preventDefault();
			sculptor.undo();
		} else if (event.metaKey || event.ctrlKey) return;
		else if (key === ' ' && !(event.target instanceof HTMLButtonElement || event.target instanceof HTMLAnchorElement)) {
			event.preventDefault();
			toggleSpin();
		}
	}

	$effect(() => () => {
		if (saving) save();
		sound.dispose();
	});

	// Coming from another page with the camera already on. Last, because it needs everything above.
	if (session.status === 'running' && navigator.userActivation?.hasBeenActive) void begin(false);
</script>

<svelte:head><title>Sculpt: shape clay with your hands</title></svelte:head>
<svelte:window onkeydown={onKey} />

<main bind:this={root} style:--dark={material.backdrop[1]}>
	<div class="video" {@attach video}></div>
	<canvas {@attach stage}></canvas>

	{#if failed}
		<div class="welcome">
			<h1>This browser can’t draw the clay</h1>
			<p role="alert">Sculpting needs WebGL 2. Turn on hardware acceleration in the browser’s settings, or try another browser.</p>
		</div>
	{:else if begun}
		<div class="materials" role="group" aria-label="Material">
			{#each MATERIALS as option (option.id)}
				<button data-pinch aria-pressed={material === option} onclick={() => choose(option)}>
					<span class="swatch" style:background={option.swatch}></span>{option.name}
				</button>
			{/each}
		</div>
		<section class="tuning" id="tuning" aria-label="Adjust the feel" hidden={!tuning}>
			{#each SLIDERS as { id, name, low, high, least, most } (id)}
				<label>
					{name}
					<!-- Evenly spaced by ratio, except the picture, which goes down to nothing. -->
					<input
						type="range" min={id === 'picture' ? 0 : Math.log(least)} max={id === 'picture' ? most : Math.log(most)} step="0.01"
						bind:value={() => (id === 'picture' ? feel[id] : Math.log(feel[id])), (v) => (feel[id] = id === 'picture' ? v : Math.exp(v))}
					/>
					<span class="ends"><span>{low}</span><span>{high}</span></span>
				</label>
			{/each}
			<button onclick={() => Object.assign(feel, FEEL)}>Back to usual</button>
		</section>
		<div class="bar">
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
				{#if withMouse}<button onclick={startCamera} disabled={session.status === 'starting'}>
						{session.status === 'starting' ? 'Starting camera' : 'Use my hands'}
					</button>{/if}
				<button data-pinch aria-pressed={spinning} onclick={toggleSpin}>Spin</button>
				<button data-pinch onclick={() => sculptor.undo()} disabled={!canUndo}>Undo</button>
				<button data-pinch onclick={() => sculptor.fresh()}>New lump</button>
				<button data-pinch aria-expanded={tuning} aria-controls="tuning" onclick={() => (tuning = !tuning)}>Adjust</button>
				<button data-pinch aria-pressed={audible} onclick={toggleSound}>Sound</button>
				{#if lesson}<button data-pinch onclick={skipLessons}>Skip tips</button>
				{:else}<button data-pinch onclick={showLessons}>Show tips</button>{/if}
			</div>
			{#if withMouse && session.problem}<p role="alert">{PROBLEMS[session.problem]}</p>{/if}
		</div>
	{:else}
		<div class="welcome">
			<h1>Shape clay with your bare hands</h1>
			{#if session.status === 'starting'}
				<p role="status">Loading hand tracking. The first time downloads about 12 MB.</p>
			{:else}
				<p role={session.problem ? 'alert' : undefined}>
					{session.problem ? PROBLEMS[session.problem] : 'Push it, pinch it, pull it out, and add more. It gives way like the real thing.'}
				</p>
				<div class="starts">
					{#if session.status === 'running'}
						<button class="primary" onclick={() => begin(false)}>Begin</button>
					{:else}
						<button class="primary" onclick={startCamera}>Sculpt with my hands</button>
					{/if}
					<button class="quiet" onclick={() => begin(true)}>Use the mouse</button>
				</div>
				<p class="small">Video is processed on this computer and never uploaded.</p>
			{/if}
		</div>
	{/if}
</main>

<style>
	main {
		position: fixed;
		inset: 0;
		overflow: hidden;
		color: #fff;
		background: var(--dark);
		user-select: none;
		-webkit-user-select: none;
	}
	canvas {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		touch-action: none;
		cursor: grab;
	}
	canvas:active {
		cursor: grabbing;
	}
	.video {
		position: absolute;
		width: 2px;
		height: 2px;
		overflow: hidden;
		opacity: 0.01;
	}

	button {
		color: #fff;
		background: none;
		border-color: transparent;
		text-shadow: 0 1px 4px rgb(0 0 0 / 0.55);
	}
	button:hover:not(:disabled),
	button:global([data-aimed]):not(:disabled) {
		background: rgb(255 255 255 / 0.18);
	}

	.materials {
		position: absolute;
		top: 50%;
		left: clamp(0.5rem, 1.6vw, 2rem);
		translate: 0 -50%;
		display: grid;
		gap: clamp(0.2rem, 1.2vh, 0.9rem);
	}
	.materials button {
		display: grid;
		justify-items: center;
		gap: 0.6rem;
		width: clamp(5rem, 12vh, 7rem);
		padding: clamp(0.4rem, 1.2vh, 0.8rem) 0;
		border-radius: 1.2rem;
		font-size: 0.95rem;
		line-height: 1.1;
	}
	.swatch {
		width: clamp(2.2rem, 7vh, 4rem);
		aspect-ratio: 1;
		border-radius: 50%;
		box-shadow: 0 0.3rem 0.8rem rgb(0 0 0 / 0.35);
		transition: box-shadow 0.2s, scale 0.2s;
	}
	[aria-pressed='true'] .swatch {
		scale: 1.12;
		box-shadow: 0 0 0 3px var(--dark), 0 0 0 6px #fff;
	}

	.tuning {
		position: absolute;
		top: 50%;
		right: clamp(0.5rem, 1.6vw, 2rem);
		translate: 0 -50%;
		display: grid;
		gap: 0.9rem;
		width: min(16rem, 60vw);
		max-height: 70vh;
		overflow-y: auto;
		padding: 1.1rem;
		border-radius: 1.2rem;
		background: rgb(0 0 0 / 0.38);
	}
	.tuning[hidden] {
		display: none;
	}
	.tuning label {
		display: grid;
		font-weight: 600;
	}
	.tuning input {
		width: 100%;
		min-height: 1.8rem;
		padding: 0;
		accent-color: var(--sun);
	}
	.ends {
		display: flex;
		justify-content: space-between;
		font-size: 0.85rem;
		font-weight: 400;
	}
	.tuning button {
		border-color: rgb(255 255 255 / 0.6);
	}
	.tools [aria-expanded='true'] {
		border-color: rgb(255 255 255 / 0.75);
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
		max-width: 46rem;
		text-align: center;
		text-wrap: balance;
		text-shadow: 0 1px 8px rgb(0 0 0 / 0.6);
	}
	.bar .lesson {
		font-size: clamp(1.15rem, 3vh, 1.7rem);
		font-weight: 600;
		line-height: 1.25;
	}
	.tools {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: 0.4rem;
		pointer-events: auto;
	}
	.tools [aria-pressed='true'] {
		border-color: rgb(255 255 255 / 0.75);
	}

	.welcome {
		position: absolute;
		inset: 0;
		display: grid;
		align-content: center;
		justify-items: start;
		gap: 1.25rem;
		width: fit-content;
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
	.starts .quiet {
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
