import { chordAt, pitchAt, STEPS_PER_BAR, type InkId, type Mood } from './music.ts';
import { placeOf, type Pond, type Shape } from './pond.ts';
import { Synth } from './synth.ts';

/** How far ahead notes are handed to the audio clock, in seconds. Long enough to ride out a slow frame. */
const AHEAD = 0.13;
const TICK_MS = 25;

interface Due {
	shape: Shape;
	u: number;
	time: number;
	strength: number;
}

/** Keeps time, and plays the pond's shapes. Runs silently until `unlock`, so the pond can move before there is sound. */
export class Band {
	playing = true;
	private ctx: AudioContext | null = null;
	private synth: Synth | null = null;
	private anchor = { time: this.now, step: 0 };
	private next = 0;
	private due: Due[] = [];
	private timer: ReturnType<typeof setInterval>;

	constructor(
		private pond: Pond,
		private mood: Mood
	) {
		this.timer = setInterval(() => this.schedule(), TICK_MS);
	}

	/** Browsers only allow sound after a click, tap or key press, so call this from one. */
	async unlock() {
		if (!this.ctx) {
			const step = this.step;
			this.ctx = new AudioContext({ latencyHint: 'interactive' });
			this.synth = new Synth(this.ctx);
			this.synth.setTempo(this.mood.bpm);
			this.restart(step);
		}
		if (this.playing) await this.ctx.resume();
	}

	private get now() {
		return this.ctx ? this.ctx.currentTime : performance.now() / 1000;
	}

	private get stepSeconds() {
		return 60 / this.mood.bpm / 4;
	}

	/** Where the music is, in steps. */
	get step() {
		return this.anchor.step + (this.playing ? (this.now - this.anchor.time) / this.stepSeconds : 0);
	}

	/** The step being heard right now, which trails `step` by the time sound takes to reach the speakers. */
	get heard() {
		return this.playing ? this.step - this.lag / this.stepSeconds : this.step;
	}

	private get lag() {
		// Safari has no outputLatency. Wireless headphones can report a quarter of a second or more.
		return Math.min(0.5, this.ctx?.outputLatency || 0);
	}

	private restart(step: number) {
		this.anchor = { time: this.now, step };
		this.next = Math.ceil(step);
		this.due = [];
	}

	setMood(mood: Mood) {
		const step = this.step;
		this.mood = mood;
		// Notes already handed over still play, so carry on after them.
		this.anchor = { time: this.now, step };
		this.synth?.setTempo(mood.bpm);
		this.updatePad(step, this.now);
	}

	setPlaying(playing: boolean) {
		if (playing === this.playing) return;
		const step = this.step;
		this.playing = playing;
		this.restart(step);
		this.synth?.setLevel(playing ? 1 : 0);
		if (playing) {
			void this.ctx?.resume();
			this.updatePad(step, this.now);
		}
	}

	/** Notes reaching the listener's ears since the last call. */
	arrivals(): Due[] {
		const now = this.now - this.lag;
		const arrived = this.due.filter((d) => d.time <= now);
		if (arrived.length) this.due = this.due.filter((d) => d.time > now);
		return arrived;
	}

	/** Plays one note right away, for a finger on a string. */
	touch(ink: InkId, x: number, y: number, tone: number, strength: number) {
		if (!this.ctx || !this.playing) return;
		this.synth?.play({
			ink, strength, tone, pitch: pitchAt(y, chordAt(this.mood, this.step)), time: this.now, pan: x * 0.9, length: 0.5
		});
	}

	private schedule() {
		if (!this.playing) return;
		const { now, stepSeconds } = this;
		const time = (step: number) => this.anchor.time + (step - this.anchor.step) * stepSeconds;
		// After a long stall, such as a sleeping laptop, skip what was missed instead of playing it all at once.
		if (time(this.next) < now - 0.1) this.next = Math.ceil(this.step);
		for (; time(this.next) < now + AHEAD; this.next++) this.playStep(this.next, time(this.next));
	}

	private playStep(step: number, time: number) {
		if (step % STEPS_PER_BAR === 0) this.updatePad(step, time);
		const chord = chordAt(this.mood, step);
		const accent = step % 8 === 0 ? 1 : step % 4 === 0 ? 0.88 : step % 2 === 0 ? 0.76 : 0.64;
		// Many shapes at once each play a little quieter.
		const crowd = 1 / Math.max(1, this.pond.shapes.length / 5) ** 0.35;
		for (const shape of this.pond.shapes) {
			const local = (((step - shape.offset) % shape.steps) + shape.steps) % shape.steps;
			const index = shape.notes.findIndex((note) => note.step === local);
			if (index < 0) continue;
			const { u } = shape.notes[index];
			const after = shape.notes[index + 1]?.step ?? shape.steps + shape.notes[0].step;
			const { x, y } = placeOf(shape, u);
			const strength = accent * (0.92 + Math.random() * 0.08) * crowd;
			this.synth?.play({
				ink: shape.ink, tone: shape.tone, pitch: pitchAt(y, chord), pan: x * 0.9,
				time: Math.max(time, this.now), strength, length: (after - local) * this.stepSeconds
			});
			this.due.push({ shape, u, time, strength });
		}
	}

	private updatePad(step: number, time: number) {
		const melodic = this.pond.shapes.filter((s) => s.ink !== 'drum').length;
		this.synth?.setPad(chordAt(this.mood, step), Math.min(1, melodic / 3), Math.max(time, this.now));
	}

	dispose() {
		clearInterval(this.timer);
		void this.ctx?.close();
	}
}
