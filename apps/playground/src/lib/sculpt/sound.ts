/** The sound of working clay: soft, wet noise that follows your hands. Made from scratch, with nothing to download. */
export class Sound {
	private ctx: AudioContext | null = null;
	private master!: GainNode;
	private squish!: GainNode;
	private tone!: BiquadFilterNode;
	private noise!: AudioBuffer;
	on = true;

	/** Browsers only allow sound after a click. */
	async unlock() {
		if (!this.ctx) this.build((this.ctx = new AudioContext({ latencyHint: 'interactive' })));
		await this.ctx.resume();
	}

	private build(ctx: AudioContext) {
		this.master = new GainNode(ctx, { gain: this.on ? 0.7 : 0 });
		this.master.connect(ctx.destination);
		this.noise = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate);
		const samples = this.noise.getChannelData(0);
		let low = 0;
		for (let i = 0; i < samples.length; i++) {
			// Crackles now and then, like something sticky.
			low = low * 0.96 + (Math.random() * 2 - 1) * 0.12;
			samples[i] = low * (0.5 + 0.5 * Math.sin(i / 900 + 3 * Math.sin(i / 5200))) + (Math.random() < 0.0012 ? Math.random() * 0.6 : 0);
		}
		const source = new AudioBufferSourceNode(ctx, { buffer: this.noise, loop: true });
		this.tone = new BiquadFilterNode(ctx, { type: 'bandpass', frequency: 400, Q: 1.1 });
		this.squish = new GainNode(ctx, { gain: 0 });
		source.connect(this.tone).connect(this.squish).connect(this.master);
		source.start();
	}

	/** `work` is how hard the clay is being worked, 0–1. */
	follow(work: number, pitch: number) {
		if (!this.ctx) return;
		const now = this.ctx.currentTime;
		this.squish.gain.setTargetAtTime(Math.min(1, work) ** 1.3 * 1.6, now, 0.04);
		this.tone.frequency.setTargetAtTime(pitch * (0.7 + work * 1.3), now, 0.06);
	}

	/** A lump landing. */
	plop(pitch: number) {
		if (!this.ctx) return;
		const now = this.ctx.currentTime;
		const voice = new OscillatorNode(this.ctx, { frequency: pitch * 0.6 });
		voice.frequency.exponentialRampToValueAtTime(pitch * 0.2, now + 0.16);
		const gain = new GainNode(this.ctx, { gain: 0 });
		gain.gain.setValueAtTime(0, now);
		gain.gain.linearRampToValueAtTime(0.5, now + 0.008);
		gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
		voice.connect(gain).connect(this.master);
		voice.start(now);
		voice.stop(now + 0.3);
	}

	set(on: boolean) {
		this.on = on;
		if (this.ctx) this.master.gain.setTargetAtTime(on ? 0.7 : 0, this.ctx.currentTime, 0.03);
	}

	dispose() {
		void this.ctx?.close();
	}
}
