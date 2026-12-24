import type { InkId } from './music.ts';

export interface Sound {
	ink: InkId;
	/** MIDI number. */
	pitch: number;
	/** On the audio clock. */
	time: number;
	/** 0–1. */
	strength: number;
	/** 0 soft to 1 bright. */
	tone: number;
	/** -1 left to 1 right. */
	pan: number;
	/** Seconds until the shape's next note. Only breath, which can hold a note, uses it. */
	length?: number;
}

/** How much of each voice goes to the echo and the reverb. */
const SPACE: Record<InkId, { gain: number; echo: number; reverb: number }> = {
	bell: { gain: 0.2, echo: 0.3, reverb: 0.55 },
	wood: { gain: 0.42, echo: 0.22, reverb: 0.25 },
	string: { gain: 0.42, echo: 0.25, reverb: 0.35 },
	breath: { gain: 0.2, echo: 0.15, reverb: 0.6 },
	drum: { gain: 0.5, echo: 0.04, reverb: 0.14 }
};
/** Beyond this, the oldest note makes way for the new one, so a busy pond can't overload a slow computer. */
const MOST_NOTES = 64;

const hertz = (pitch: number) => 440 * 2 ** ((pitch - 69) / 12);

/** Five instruments and the room they are in, all made from scratch: there are no samples to download. */
export class Synth {
	private master: GainNode;
	private bus: GainNode;
	private echo: GainNode;
	private echoTime: DelayNode;
	private echoTimeRight: DelayNode;
	private reverb: GainNode;
	private pad: GainNode;
	private padVoices: OscillatorNode[] = [];
	private noise: AudioBuffer;
	private strings = new Map<number, AudioBuffer>();
	/** Notes still sounding, oldest first. */
	private notes: { out: GainNode; side: StereoPannerNode }[] = [];

	constructor(private ctx: BaseAudioContext) {
		this.noise = this.makeNoise(2);
		this.master = this.gain(0.85);
		const limiter = ctx.createDynamicsCompressor();
		limiter.threshold.value = -14;
		limiter.knee.value = 12;
		limiter.ratio.value = 8;
		limiter.attack.value = 0.004;
		limiter.release.value = 0.22;
		this.master.connect(limiter).connect(ctx.destination);

		this.bus = this.gain(1);
		this.bus.connect(this.master);

		this.reverb = this.gain(1);
		const room = ctx.createConvolver();
		room.buffer = this.makeRoom(3.4);
		this.reverb.connect(room).connect(this.gain(0.9)).connect(this.master);

		// Repeats bounce from left to right, each one darker than the last.
		this.echo = this.gain(1);
		this.echoTime = ctx.createDelay(2);
		this.echoTimeRight = ctx.createDelay(2);
		const [left, right] = [ctx.createStereoPanner(), ctx.createStereoPanner()];
		left.pan.value = -0.7;
		right.pan.value = 0.7;
		const dark = this.filter('lowpass', 2400);
		this.echo.connect(this.echoTime).connect(dark);
		dark.connect(left).connect(this.master);
		dark.connect(this.echoTimeRight).connect(right).connect(this.master);
		const again = this.gain(0.36);
		this.echoTimeRight.connect(again).connect(this.echoTime);

		this.pad = this.gain(0);
		const padTone = this.filter('lowpass', 620);
		this.pad.connect(padTone).connect(this.master);
		padTone.connect(this.gain(0.7)).connect(this.reverb);
	}

	/** Fits the echo to the music: three sixteenths. */
	setTempo(bpm: number) {
		const time = (60 / bpm / 4) * 3;
		for (const delay of [this.echoTime, this.echoTimeRight]) delay.delayTime.setTargetAtTime(time, this.ctx.currentTime, 0.2);
	}

	/** Fades everything, including echoes, in or out. */
	setLevel(level: number, seconds = 0.08) {
		this.master.gain.setTargetAtTime(level * 0.85, this.ctx.currentTime, seconds);
	}

	/** A soft chord underneath. Silent when `level` is 0. */
	setPad(chord: number[], level: number, time = this.ctx.currentTime) {
		const root = 36 + chord[0];
		const fifth = chord.find((c) => (c - chord[0] + 12) % 12 === 7) ?? chord[1];
		const above = (pc: number, floor: number) => floor + ((pc - floor) % 12 + 12) % 12;
		const pitches = [root, above(fifth, 48), above(chord[1], 55), above(chord[4], 60)];
		if (!this.padVoices.length && level > 0) {
			this.padVoices = pitches.flatMap((pitch, i) =>
				[-5, 5].map((cents) => {
					const voice = this.oscillator(i ? 'sawtooth' : 'triangle', hertz(pitch), time);
					voice.detune.value = cents;
					voice.connect(this.gain(i ? 0.1 : 0.32)).connect(this.pad);
					return voice;
				})
			);
		}
		// A change of mood can overtake a chord that is already on its way.
		this.padVoices.forEach((voice, i) => {
			voice.frequency.cancelScheduledValues(time);
			voice.frequency.setTargetAtTime(hertz(pitches[i >> 1]), time, 0.09);
		});
		this.pad.gain.setTargetAtTime(level * 0.17, time, 1.1);
	}

	play({ ink, pitch, time, strength, tone, pan, length = 1 }: Sound) {
		if (this.notes.length >= MOST_NOTES) this.hush(this.notes.shift()!);
		const { gain, echo, reverb } = SPACE[ink];
		const out = this.gain(gain * strength ** 1.4);
		const side = this.ctx.createStereoPanner();
		side.pan.value = Math.max(-0.85, Math.min(0.85, pan));
		out.connect(side);
		side.connect(this.bus);
		side.connect(this.gain(echo)).connect(this.echo);
		side.connect(this.gain(reverb)).connect(this.reverb);
		const f = hertz(pitch);
		const last = this[ink](out, f, time, tone, pitch, length);
		const note = { out, side };
		this.notes.push(note);
		last.onended = () => {
			this.notes = this.notes.filter((n) => n !== note);
			side.disconnect();
		};
	}

	private hush({ out, side }: { out: GainNode; side: StereoPannerNode }) {
		out.gain.setTargetAtTime(0, this.ctx.currentTime, 0.02);
		setTimeout(() => side.disconnect(), 150);
	}

	/** Each voice returns whichever source finishes last. */
	private bell(out: AudioNode, f: number, time: number, tone: number): AudioScheduledSourceNode {
		this.partial(out, f * 2.003, time, 0.22, 1.3);
		this.partial(out, f * 2.76, time, 0.08 + 0.3 * tone, 0.9);
		this.partial(out, f * 5.4, time, 0.02 + 0.2 * tone ** 2, 0.4);
		return this.partial(out, f, time, 1, 2.6);
	}

	private wood(out: AudioNode, f: number, time: number, tone: number): AudioScheduledSourceNode {
		this.partial(out, f * 3.93, time, 0.1 + 0.4 * tone, 0.16);
		this.partial(out, f * 9.4, time, 0.02 + 0.16 * tone, 0.05);
		this.hiss(out, time, 0.05 + 0.12 * tone, 0.02, 'bandpass', 1800);
		return this.partial(out, f, time, 1, 0.75);
	}

	private string(out: AudioNode, _f: number, time: number, tone: number, pitch: number): AudioScheduledSourceNode {
		const source = this.ctx.createBufferSource();
		source.buffer = this.pluckedString(pitch);
		const filter = this.filter('lowpass', 700 + 7000 * tone ** 2);
		source.connect(filter).connect(out);
		source.start(time);
		return source;
	}

	private breath(out: AudioNode, f: number, time: number, tone: number, _pitch: number, length: number): AudioScheduledSourceNode {
		const hold = Math.min(2.4, Math.max(0.25, length * 0.9));
		const attack = Math.min(0.14, hold * 0.4);
		const level = this.gain(0);
		level.gain.setValueAtTime(0, time);
		level.gain.linearRampToValueAtTime(1, time + attack);
		level.gain.setTargetAtTime(0, time + hold, 0.18);
		const filter = this.filter('lowpass', Math.min(9000, f * (1.6 + 5 * tone)));
		filter.connect(level).connect(out);

		const end = time + hold + 1.2;
		const wobble = this.oscillator('sine', 4.7, time, end);
		const depth = this.gain(0);
		depth.gain.setValueAtTime(0, time);
		depth.gain.linearRampToValueAtTime(7, time + Math.max(0.4, attack));
		wobble.connect(depth);
		const air = this.ctx.createBufferSource();
		air.buffer = this.noise;
		air.loop = true;
		const airTone = this.filter('bandpass', f * 2);
		airTone.Q.value = 3;
		air.connect(airTone).connect(this.gain(0.12 + 0.2 * tone)).connect(level);
		air.start(time);
		air.stop(end);
		const body = this.oscillator('triangle', f, time, end);
		const edge = this.oscillator('sawtooth', f, time, end);
		for (const voice of [body, edge]) depth.connect(voice.detune);
		body.connect(filter);
		edge.connect(this.gain(0.05 + 0.3 * tone)).connect(filter);
		return body;
	}

	/** Low in the picture is a deep drum, the middle a hand drum, and the top a shaker. */
	private drum(out: AudioNode, f: number, time: number, tone: number, pitch: number): AudioScheduledSourceNode {
		if (pitch >= 74) {
			return this.hiss(out, time, 0.35, 0.04 + 0.12 * tone, 'highpass', 6500);
		}
		const deep = pitch < 60;
		const base = deep ? 50 : f * 0.6;
		const drop = this.oscillator('sine', base, time, time + 0.9);
		drop.frequency.setValueAtTime(base * (deep ? 3 : 1.7), time);
		drop.frequency.exponentialRampToValueAtTime(base, time + (deep ? 0.07 : 0.04));
		drop.connect(this.decay(time, deep ? 1.25 : 0.7, deep ? 0.42 : 0.22)).connect(out);
		this.hiss(out, time, (deep ? 0.06 : 0.12) + 0.25 * tone, 0.03, 'bandpass', deep ? 900 : 2200);
		return drop;
	}

	private partial(out: AudioNode, f: number, time: number, level: number, seconds: number): OscillatorNode {
		// Anything above hearing would only waste effort, or fold back down as a wrong note.
		const voice = this.oscillator('sine', Math.min(f, 16000), time, time + seconds * 2.2);
		voice.connect(this.decay(time, f > 16000 ? 0 : level, seconds)).connect(out);
		return voice;
	}

	private hiss(out: AudioNode, time: number, level: number, seconds: number, type: BiquadFilterType, f: number) {
		const source = this.ctx.createBufferSource();
		source.buffer = this.noise;
		source.connect(this.filter(type, f)).connect(this.decay(time, level, seconds)).connect(out);
		source.start(time, Math.random());
		source.stop(time + seconds * 2.5);
		return source;
	}

	/** Strikes at once and dies away over about `seconds`. */
	private decay(time: number, level: number, seconds: number): GainNode {
		const node = this.gain(0);
		node.gain.setValueAtTime(0, time);
		node.gain.linearRampToValueAtTime(level, time + 0.003);
		node.gain.setTargetAtTime(0, time + 0.003, seconds / 3);
		return node;
	}

	private gain(value: number): GainNode {
		const node = this.ctx.createGain();
		node.gain.value = value;
		return node;
	}

	private filter(type: BiquadFilterType, f: number): BiquadFilterNode {
		const node = this.ctx.createBiquadFilter();
		node.type = type;
		node.frequency.value = Math.min(f, this.ctx.sampleRate * 0.45);
		node.Q.value = 0.6;
		return node;
	}

	private oscillator(type: OscillatorType, f: number, start: number, stop?: number): OscillatorNode {
		const node = this.ctx.createOscillator();
		node.type = type;
		node.frequency.value = f;
		node.start(start);
		if (stop) node.stop(stop);
		return node;
	}

	/** Karplus–Strong: a burst of noise going round a loop that keeps rounding it off, as a real string does. */
	private pluckedString(pitch: number): AudioBuffer {
		const made = this.strings.get(pitch);
		if (made) return made;
		const rate = this.ctx.sampleRate;
		const buffer = this.ctx.createBuffer(1, Math.round(rate * 2.4), rate);
		const data = buffer.getChannelData(0);
		// Averaging two neighbours delays the loop by half a sample. The rest of the fraction is made up below.
		const period = rate / hertz(pitch) - 0.5;
		const whole = Math.floor(period);
		const part = period - whole;
		const keep = 0.5 ** (1 / (hertz(pitch) * 0.55));
		let soft = 0;
		for (let i = 0; i <= whole + 1; i++) {
			soft += 0.55 * (Math.random() * 2 - 1 - soft);
			data[i] = soft;
		}
		for (let i = whole + 2; i < data.length; i++) {
			const at = (back: number) => data[i - back] * (1 - part) + data[i - back - 1] * part;
			data[i] = keep * 0.5 * (at(whole) + (i > whole + 2 ? at(whole + 1) : at(whole)));
		}
		let mean = 0;
		for (const v of data) mean += v / data.length;
		let peak = 0;
		for (let i = 0; i < data.length; i++) {
			const fade = Math.min(1, i / 40, (data.length - i) / (rate * 0.3));
			data[i] = (data[i] - mean) * fade;
			peak = Math.max(peak, Math.abs(data[i]));
		}
		for (let i = 0; i < data.length; i++) data[i] /= peak || 1;
		this.strings.set(pitch, buffer);
		return buffer;
	}

	private makeNoise(seconds: number): AudioBuffer {
		const buffer = this.ctx.createBuffer(1, this.ctx.sampleRate * seconds, this.ctx.sampleRate);
		const data = buffer.getChannelData(0);
		for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
		return buffer;
	}

	/** The echo of an imaginary room: noise that fades, and gets darker as it does. */
	private makeRoom(seconds: number): AudioBuffer {
		const rate = this.ctx.sampleRate;
		const buffer = this.ctx.createBuffer(2, rate * seconds, rate);
		for (let channel = 0; channel < 2; channel++) {
			const data = buffer.getChannelData(channel);
			let soft = 0;
			for (let i = 0; i < data.length; i++) {
				const t = i / data.length;
				soft += (0.6 * (1 - t) ** 2 + 0.05) * (Math.random() * 2 - 1 - soft);
				data[i] = soft * (1 - t) ** 3.2 * Math.min(1, i / (rate * 0.012));
			}
		}
		return buffer;
	}
}
