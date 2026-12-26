import {
	add, clamp, dot, ease, EYE, gap, inverse, len, limit, multiply, placeAt, quat, rotate, spotOf, sub, times, unit, v3, viewHeight, type Quat, type V3
} from './math.ts';
import { MATERIALS, type Material } from './materials.ts';
import { CELL, HALF, Volume } from './volume.ts';

/** A hand. Places are in window heights from the middle of the window, x to the right, y up and z towards the viewer. */
export interface HandInput {
	id: number;
	/** 21 joints. Depth is relative to the wrist. */
	joints: V3[];
	/** Where the thumb and index finger meet. */
	pinch: { x: number; y: number };
	/** Size of the hand in the camera picture. Only changes in it matter. */
	size: number;
	/** Thumb and index finger are together. */
	pinching: boolean;
	/** How close they are, 0–1. */
	closeness: number;
	fist: boolean;
	/** How straight each finger is, thumb first, 0–1. */
	straight: number[];
	/** Angle of the wrist, radians, counterclockwise. */
	roll: number;
	/** False while the hand is lost and its position can't be trusted. */
	steady: boolean;
}

/** A mouse, pen or finger on the screen. */
export interface MouseInput {
	id: number;
	x: number;
	y: number;
	/** `press` is the other mouse button, or Shift. */
	button: 'main' | 'press' | null;
}

export type SculptEvent = 'pressed' | 'pulled' | 'added' | 'torn' | 'turned' | 'lifted' | 'changed';

type Mode = 'free' | 'pinch' | 'pull' | 'lump' | 'turn' | 'spent';

interface Contact {
	at: V3 | null;
	touching: boolean;
	/** Push that is still too small to be worth moving clay for. */
	due: number;
	normal: V3;
}

/** What the renderer needs to draw a hand. */
export interface ShownHand {
	id: number;
	joints: V3[];
	mode: Mode;
	/** 0–1. Hands fade in, and fade while the camera has lost them. */
	shown: number;
}

interface Grip extends ShownHand {
	/** Seconds in this mode. */
	since: number;
	input: HandInput;
	/** Seconds it has been seen open. */
	opened: number;
	ready: boolean;
	size: number;
	/** The size it has at the depth of the clay's middle. */
	usual: number;
	/** Depth added to keep the hand near the surface below it. */
	lift: number;
	/** How far the clay in front of the hand would hide it. */
	hidden: number;
	/** How far the drawn hand is brought forward to stay in sight. */
	ahead: number;
	over: boolean;
	/** On its way up to the surface, touching nothing. */
	rising: boolean;
	contacts: Contact[];
	offsets: V3[];
	lastTouch: number;
	/** For pulling: the grabbed spot, in the clay's own space. */
	held: V3;
	/** Whether the clay was copied, for undoing, before this changed it. */
	kept: boolean;
	/** Depth of whatever is held. */
	depth: number;
	depthFrom: number;
	palm: V3;
	roll: number;
	/** In window heights per second. */
	speed: number;
}

interface Drag {
	mode: 'pull' | 'press' | 'turn';
	held: V3;
	kept: boolean;
	depth: number;
	last: { x: number; y: number };
	contact: Contact;
}

/** New clay, not yet stuck on. */
export interface Lump {
	at: V3;
	radius: number;
	/** The hand making it, or null once it is let go. */
	owner: number | null;
	speed: number;
}

/** Wrist to middle knuckle of every hand in the scene. Hands are all drawn the same size, however near the camera they are. */
export const PALM = 0.46;
const FINGER = 0.115 * PALM;
/** Places on a hand that touch the clay: a share of the way from one joint to another. `finger` is the one that must be straight. */
export const PADS: { from: number; to: number; share: number; finger: number; radius: number }[] = [
	{ from: 4, to: 3, share: 0, finger: 0, radius: 1.05 }, { from: 4, to: 3, share: 0.5, finger: 0, radius: 1.1 }, { from: 3, to: 2, share: 0, finger: 0, radius: 1.15 }
];
for (const [finger, base] of [[1, 5], [2, 9], [3, 13], [4, 17]] as const) {
	const slim = finger === 4 ? 0.85 : 1;
	for (const joint of [base + 3, base + 2, base + 1]) {
		PADS.push({ from: joint, to: joint - 1, share: 0, finger, radius: slim }, { from: joint, to: joint - 1, share: 0.5, finger, radius: slim * 1.1 });
	}
	for (const share of [0, 0.3, 0.65]) PADS.push({ from: base, to: 0, share, finger: -1, radius: 1.5 });
}
export const padPlace = (joints: V3[], { from, to, share }: (typeof PADS)[number]) => add(joints[from], sub(joints[to], joints[from]), share);

/** How far a hand moves in depth as its picture grows. */
const DEPTH_GAIN = 3.2;
/** A hand can be this far past the surface before it slips over the clay instead of pushing in. */
const SLIP = 0.5;
/** Clay can close over a finger. Deeper than this, it is inside rather than against the surface. */
const BURIED = CELL * 4;
/** Joints that are checked for clay in front of them. */
const SEEN = [0, 4, 5, 8, 9, 12, 16, 17, 20];
/** How deep a hand can dig into the side of the clay before it starts to work its way round to the front. */
const DIG = 0.45;
/** Hands above the clay stay between these distances from it, so a small push always reaches it. */
const DEEPEST = -0.18;
const HIGHEST = 0.2;
const HOVER = 0.1;
/** Must be looser than this, for this long, before a new hand can do anything: hands coming into view often look pinched. */
const OPEN = 0.65;
const OPEN_SECONDS = 0.15;
/** A pinch or fist has to last this long. Passing ones are usually accidents. */
const PROOF_SECONDS = 0.12;
/** Size of a pinch in the clay. */
const PINCH = 0.2;
const LUMP_RADIUS = 0.36;
const LUMP_SECONDS = 1.1;
/** A lump let go sooner than this wasn't meant. */
const LUMP_PROOF = 0.35;
const LOST_SECONDS = 0.8;
const LOST_DISTANCE = 0.25;
const MOST_UNDO = 12;
const SPIN = 2.6;
const [SMALLEST, LARGEST] = [0.55, 1.9];

/** Slower than this, a turning hand is placing the clay. Faster, it is flinging it. Radians per second. */
const FLING = 1.2;
const FASTEST = 11;
/** How far back a fling looks for its speed, because a hand slows down as it opens. */
const FLING_SECONDS = 0.25;
/** How much of a fist's movement the clay follows, and how far. */
const TUG = 0.5;
const TUG_MOST = 0.55;
/** Hands moving faster than this, in window heights per second, are on their way somewhere and press more and more lightly. */
const SWIPE = 1;

/** Adjustments to how it all feels. 1 is the usual amount of each. */
export interface Feel {
	/** How easily the clay gives way. */
	softness: number;
	/** How much reaching towards the screen counts. */
	reach: number;
	/** Size of the hands in the scene. */
	hand: number;
	/** How much clay a pinch takes hold of. */
	pinch: number;
	/** Steadier hands follow yours a little later. */
	steadiness: number;
}
export const USUAL: Readonly<Feel> = { softness: 1, reach: 1, hand: 1, pinch: 1, steadiness: 1 };

export class Sculptor {
	feel: Feel = { ...USUAL };
	readonly volume = new Volume();
	private made: Material = MATERIALS[0];
	lumps: Lump[] = [];
	position = v3();
	turned: Quat = { x: 0, y: 0, z: 0, w: 1 };
	scale = 1;
	/** Turns by itself, like a potter's wheel. */
	spinning = false;
	/** How hard the clay is being worked right now, 0–1. For the sound. */
	work = 0;
	/** Extra movement that dies away: the clay gives a little when touched. */
	sway = v3();
	private swayRate = v3();
	/** How far a fist is pulling the clay out of its place. It glides back when let go. */
	private tug = v3();
	private turning = false;
	private recent: { time: number; momentum: V3 }[] = [];
	private wheel = 0;
	private momentum = v3();
	private grips = new Map<number, Grip>();
	private drags = new Map<number, Drag>();
	private lost: { at: V3; time: number; usual: number }[] = [];
	private past: Int16Array[] = [];
	private time = 0;
	private height = 3;
	private aspect = 1.6;
	private lastPress = -10;
	private untidy = false;
	private evenFrame = false;

	/** `press` handles pinches on buttons, returning true if it used one up. */
	constructor(
		private emit: (event: SculptEvent) => void = () => {},
		private press: (x: number, y: number) => boolean = () => false
	) {
		this.volume.reset();
	}

	get hands(): ShownHand[] {
		return [...this.grips.values()];
	}

	get material() {
		return this.made;
	}

	/** New material starts out warm all over, so it melts into place. */
	set material(material: Material) {
		if (material === this.made) return;
		this.made = material;
		this.volume.warm.fill(0.6);
		this.volume.isWarm = true;
	}

	get canUndo() {
		return this.past.length > 0;
	}

	/** Every hand in view is still waiting to be seen open. */
	get waiting() {
		return this.grips.size > 0 && [...this.grips.values()].every((grip) => !grip.ready);
	}

	/** Where the middle of the clay is right now. */
	get place(): V3 {
		return add(add(this.position, this.sway), this.tug);
	}

	toLocal(p: V3): V3 {
		return times(rotate(inverse(this.turned), sub(p, this.place)), 1 / this.scale);
	}

	toWorld(p: V3): V3 {
		return add(rotate(this.turned, times(p, this.scale)), this.place);
	}

	update(hands: HandInput[], mice: MouseInput[], dt: number, aspect: number) {
		this.time += dt;
		this.aspect = aspect;
		this.height = viewHeight(aspect);
		this.work *= Math.exp(-dt / 0.09);
		this.evenFrame = !this.evenFrame;
		if (dt > 0) {
			this.updateGrips(hands, dt);
			this.updateMice(mice, dt);
			this.updateLumps(dt);
			this.move(dt);
			this.volume.cool(dt, this.material.warmth);
			const { flow, sag } = this.material;
			if (flow) this.volume.flow(flow, rotate(inverse(this.turned), v3(0, -sag, 0)));
		}
		if (this.untidy && this.time - this.lastPress > 0.35 && ![...this.grips.values(), ...this.drags.values()].some((g) => g.mode === 'pull')) {
			this.untidy = false;
			if (this.volume.tidy()) this.emit('torn');
			this.emit('changed');
		}
	}

	undo() {
		const copy = this.past.pop();
		if (!copy) return;
		this.volume.load(copy);
		this.letGo();
		this.emit('changed');
	}

	/** Opens a saved sculpture, or a fresh lump, with nothing to undo. */
	open(copy: Int16Array | null) {
		if (copy?.length === this.volume.field.length) this.volume.load(copy);
		else this.volume.reset();
		this.volume.warm.fill(0);
		this.letGo();
		this.home();
		this.past = [];
	}

	/** Starts again with a fresh lump. */
	fresh() {
		this.remember();
		this.volume.reset();
		this.letGo();
		this.home();
		this.emit('changed');
	}

	/** Puts the clay back in the middle, facing the front. */
	home() {
		this.position = v3();
		this.turned = { x: 0, y: 0, z: 0, w: 1 };
		this.scale = 1;
		this.momentum = v3();
		this.tug = v3();
	}

	turn(by: V3) {
		this.turned = multiply(quat(by), this.turned);
	}

	resize(by: number) {
		this.scale = clamp(this.scale * by, SMALLEST, LARGEST);
	}

	/** Adds a lump that flies onto the clay from a spot in the window. */
	toss(x: number, y: number, radius = 0.2) {
		this.lumps.push({ at: placeAt(x, y, 1.2, this.height), radius, owner: null, speed: 1 });
	}

	private remember() {
		this.past.push(this.volume.save());
		if (this.past.length > MOST_UNDO) this.past.shift();
	}

	private keep(hold: { kept: boolean }) {
		if (!hold.kept) this.remember();
		hold.kept = true;
	}

	private letGo() {
		for (const grip of this.grips.values()) if (grip.mode !== 'free') this.enter(grip, 'spent');
		this.drags.clear();
		this.lumps = [];
	}

	private enter(grip: Grip, mode: Mode) {
		grip.mode = mode;
		grip.since = 0;
		grip.contacts = PADS.map(() => ({ at: null, touching: false, due: 0, normal: v3() }));
	}

	/** Looks from the viewer's eye through a spot in the window. `at` is in the clay's own space. */
	private look(x: number, y: number) {
		const eye = v3(0, 0, EYE);
		const along = unit(sub(placeAt(x, y, 0, this.height), eye));
		const from = this.toLocal(eye);
		return this.volume.look(from, rotate(inverse(this.turned), along));
	}

	private updateGrips(hands: HandInput[], dt: number) {
		this.lost = this.lost.filter((l) => this.time - l.time < LOST_SECONDS);
		for (const [id, grip] of this.grips) {
			if (hands.some((hand) => hand.id === id)) continue;
			this.release(grip);
			if (grip.ready) this.lost.push({ at: grip.palm, time: this.time, usual: grip.usual });
			this.grips.delete(id);
		}
		for (const input of hands) {
			const palm = palmOf(input);
			let grip = this.grips.get(input.id);
			if (!grip) {
				// A hand that turns up where one was just lost is the same hand, and needn't open again.
				const same = this.lost.findIndex((l) => Math.hypot(l.at.x - palm.x, l.at.y - palm.y) < LOST_DISTANCE);
				const [before] = same < 0 ? [] : this.lost.splice(same, 1);
				grip = {
					id: input.id, joints: [], mode: 'free', shown: 0, since: 0, input, opened: 0, ready: !!before,
					size: input.size, usual: before?.usual ?? input.size, lift: 0, hidden: 0, ahead: 0, over: false, rising: false,
					contacts: PADS.map(() => ({ at: null, touching: false, due: 0, normal: v3() })), offsets: PADS.map(() => v3()),
					lastTouch: -10, held: v3(), kept: false, depth: 0, depthFrom: 0, palm, roll: input.roll, speed: 0
				};
				this.grips.set(input.id, grip);
			}
			this.updateGrip(grip, input, palm, dt);
		}
		this.turnByHand(dt);
	}

	private updateGrip(grip: Grip, raw: HandInput, palm: V3, dt: number) {
		grip.since += dt;
		grip.shown += ((raw.steady ? (grip.ready ? 1 : 0.4) : 0.3) - grip.shown) * ease(dt, 0.12);
		if (!raw.steady) return;
		const { steadiness, reach } = this.feel;
		const share = ease(dt, 0.025 * steadiness);
		const before = palmOf(grip.input);
		const input: HandInput = {
			...raw,
			joints: raw.joints.map((joint, i) => add(grip.input.joints[i], sub(joint, grip.input.joints[i]), share)),
			pinch: {
				x: grip.input.pinch.x + (raw.pinch.x - grip.input.pinch.x) * share,
				y: grip.input.pinch.y + (raw.pinch.y - grip.input.pinch.y) * share
			}
		};
		grip.input = input;
		const now = palmOf(input);
		grip.speed += (Math.hypot(now.x - before.x, now.y - before.y) / dt - grip.speed) * ease(dt, 0.06);
		grip.size += (input.size - grip.size) * ease(dt, 0.09 * steadiness);
		const forward = -DEPTH_GAIN * reach * Math.log(grip.size / grip.usual);

		if (!grip.ready) {
			const open = input.closeness < OPEN && !input.fist;
			grip.opened = open ? grip.opened + dt : 0;
			grip.ready = grip.opened >= OPEN_SECONDS;
		}

		const { mode } = grip;
		if (grip.ready) {
			// A fist often starts out looking like a pinch, so it can still take over for a moment.
			const holding = mode === 'turn' || (mode === 'pull' || mode === 'lump' ? grip.since > 0.3 : false);
			if (mode === 'turn' ? !input.fist : mode === 'spent' ? !input.fist && !input.pinching : false) this.enter(grip, 'free');
			else if (input.fist && !holding && mode !== 'spent') {
				if (mode === 'lump') this.lumps = this.lumps.filter((l) => l.owner !== grip.id);
				this.enter(grip, 'turn');
				grip.palm = palm;
				grip.roll = input.roll;
			} else if (mode === 'free' && input.pinching) this.enter(grip, 'pinch');
			else if ((mode === 'pinch' || mode === 'pull' || mode === 'lump') && !input.pinching) {
				this.release(grip);
				this.enter(grip, 'free');
			} else if (mode === 'pinch' && grip.since >= PROOF_SECONDS) this.beginPinch(grip, forward);
		}

		this.placeDepth(grip, input, forward, dt);
		const depth = grip.mode === 'pull' || grip.mode === 'lump' ? this.holdDepth(grip, forward) : (grip.over ? forward : Math.max(0, forward)) + grip.lift;
		const targets = this.placeHand(input, depth);

		if (grip.mode === 'pull') this.pullTowards(grip, placeAt(input.pinch.x, input.pinch.y, depth, this.height), dt);
		else if (grip.mode === 'lump') this.growLump(grip, input, forward, dt);
		else if (grip.mode === 'free' && grip.ready && !grip.rising) this.touch(grip, targets, forward, dt);
		this.showHand(grip, targets, dt);
	}

	/** Keeps a hand beside the clay level with its middle, and a hand in front of it just above the surface. */
	private placeDepth(grip: Grip, input: HandInput, forward: number, dt: number) {
		if (grip.mode === 'pull' || grip.mode === 'lump' || grip.mode === 'turn') return;
		const flat = this.placeHand(input, 0);
		let nearest = -Infinity;
		for (const joint of [8, 12, 16, 9]) {
			const spot = spotOf(flat[joint], this.height);
			const { hit, at } = this.look(spot.x, spot.y);
			if (hit) nearest = Math.max(nearest, this.toWorld(at).z - flat[joint].z + FINGER);
		}
		const below = nearest > -Infinity;
		// Beside the clay, a hand goes no deeper than its middle. Reaching further would take it round the back.
		const spare = Math.max(0, -forward);
		if (!below) {
			if (grip.over) grip.lift -= spare;
			grip.over = grip.rising = false;
			grip.lift *= 1 - ease(dt, 0.25);
			// Whatever distance people settle at becomes the usual one.
			if (this.time - grip.lastTouch > 0.3) grip.usual += (grip.size - grip.usual) * ease(dt, 2.5);
			return;
		}
		let inside = (grip.over ? forward : Math.max(0, forward)) + grip.lift - nearest;
		// Already in front of the clay, or appeared there. Coming in from the side, it pushes instead, until it slips.
		if (!grip.over && (grip.since < 0.05 || (forward > 0.25 && inside > -0.1) || (grip.lift > 0.15 && this.time - grip.lastTouch > 0.2))) this.slipOver(grip, forward);
		const most = dt * 7;
		if (!grip.over) {
			// Pushing in from the side, it works its way round to the front rather than disappearing into the clay.
			const digging = this.time - grip.lastTouch < 0.2;
			grip.lift += digging ? clamp(grip.hidden - DIG, 0, dt * 1.2) : Math.min(grip.hidden, most);
			return;
		}
		inside = forward + grip.lift - nearest;
		if (grip.rising) {
			grip.lift += clamp(HOVER - inside, 0, most);
			grip.rising = inside < HOVER - 0.02;
		} else if (inside < DEEPEST) grip.lift += Math.min(most, DEEPEST - inside);
		else if (inside > HIGHEST) grip.lift -= Math.min(most, inside - HIGHEST);
	}

	private slipOver(grip: Grip, forward: number) {
		if (!grip.over) grip.lift += Math.max(0, -forward);
		grip.over = grip.rising = true;
	}

	private placeHand(input: HandInput, depth: number): V3[] {
		const { joints, pinch, closeness } = input;
		const [wrist, knuckle] = [joints[0], joints[9]];
		const scale = (PALM * this.feel.hand) / Math.max(0.02, gap(wrist, knuckle));
		// Hands are resized about the knuckles, or about the fingertips when those are together, so a pinch is where it looks.
		const share = clamp((closeness - 0.3) / 0.4, 0, 1);
		const tips = v3(pinch.x, pinch.y, (joints[4].z + joints[8].z) / 2);
		const about = add(knuckle, sub(tips, knuckle), share);
		const middle = placeAt(about.x, about.y, depth, this.height);
		return joints.map((joint) => add(middle, sub(joint, about), scale));
	}

	private touch(grip: Grip, targets: V3[], forward: number, dt: number) {
		const { straight, closeness } = grip.input;
		const openness = (straight[1] + straight[2] + straight[3] + straight[4]) / 4;
		// Fingers closing for a pinch, or just letting go of one, would dent what they are reaching for.
		const pinchy = closeness > 0.55 || grip.since < 0.15;
		const calm = clamp(1.8 - grip.speed / SWIPE, 0, 1);
		let [lag, touches, buried] = [0, 0, 0];
		let shove = v3();
		PADS.forEach((pad, i) => {
			const contact = grip.contacts[i];
			// Half the hand at a time, to leave the computer time to draw.
			if ((i % 2 === 0) !== this.evenFrame) return;
			const wanted = pad.finger < 0 ? openness > 0.5 : straight[pad.finger] > 0.5;
			if (!wanted || pinchy) {
				contact.at = null;
				contact.touching = false;
				contact.due = 0;
				return;
			}
			const target = padPlace(targets, pad);
			const result = this.lean(contact, target, this.padRadius(pad.radius), dt * 2 * calm);
			if (result === 'buried') buried++;
			if (typeof result !== 'number') return;
			touches++;
			lag += result;
			shove = add(shove, sub(target, contact.at!));
		});
		const pressed = grip.contacts
			.map((contact, i) => ({ contact, radius: this.padRadius(PADS[i].radius) }))
			.filter(({ contact }) => contact.touching && contact.due > CELL * 0.25)
			.sort((a, b) => b.contact.due - a.contact.due);
		if (pressed.length) {
			if (this.time - this.lastPress > 0.7) this.remember();
			this.lastPress = this.time;
			this.untidy = true;
			// First the hand as a whole squashes the clay, then the fingers leave their marks. Moving clay is slow and
			// blurs it slightly, so only the spots pressed hardest give way each time. The rest catch up.
			const squashed = pressed.length >= 4 && this.squash(pressed.map(({ contact }) => contact));
			for (const { contact, radius } of pressed.slice(0, squashed ? 1 : 3)) this.yield(contact, radius);
		}
		if (touches) {
			grip.lastTouch = this.time;
			this.swayRate = add(this.swayRate, limit(times(shove, 1 / touches), 0.3), dt * 9);
		}
		if (!grip.rising && (buried > 3 || (!grip.over && lag > SLIP * touches))) {
			// Pushed far past the surface, or in under it: the hand slips round to the front.
			this.slipOver(grip, forward);
			for (const contact of grip.contacts) Object.assign(contact, { at: null, touching: false, due: 0 });
		}
	}

	private padRadius(radius: number) {
		return Math.max(CELL * 2, (FINGER * this.feel.hand * radius) / this.scale);
	}

	/**
	 * Moves a ball towards where it is wanted. The clay stops it, then slowly gives way: the further past the surface
	 * the hand is, the faster. This is what makes it feel like it resists, and hides jitter in the tracking.
	 */
	private lean(contact: Contact, target: V3, radius: number, dt: number) {
		const { volume, scale } = this;
		// Blending between cells makes a small dent seem shallower than it is, which would squeeze the ball back out.
		const probe = radius - CELL * 1.1;
		const to = this.toLocal(target);
		let at = contact.at ? this.toLocal(contact.at) : to;
		if (gap(at, to) > 1.2 / scale) at = to;
		const steps = clamp(Math.ceil(gap(at, to) / (CELL * 1.5)), 1, 40);
		const step = times(sub(to, at), 1 / steps);
		let normal: V3 | null = null;
		for (let i = 0; i < steps; i++) {
			at = add(at, step);
			const depth = probe - volume.sample(at);
			if (depth <= 0) continue;
			const slope = volume.slope(at);
			if (depth > BURIED || len(slope) < 0.2) {
				// Under the surface, there is no telling which side it came from. It touches again once it has been outside.
				Object.assign(contact, { at: null, touching: false, due: 0 });
				return 'buried' as const;
			}
			normal = unit(slope);
			at = add(at, normal, depth);
		}
		contact.touching = normal !== null;
		if (!normal) {
			contact.at = target;
			contact.due = 0;
			return null;
		}
		const behind = sub(to, at);
		const pressure = Math.max(0, -dot(behind, normal));
		const push = Math.min(pressure, 0.35) * Math.min(1, dt * this.material.give * this.feel.softness);
		// Clay beside this spot may have been pushed in meanwhile, and taken this with it.
		contact.due = Math.min(contact.due + push, pressure);
		contact.normal = normal;
		if (contact.at && pressure < CELL * 0.5 && gap(contact.at, target) > 0.004) {
			// Stroking without pushing polishes.
			volume.smooth(at, radius * 2, Math.min(0.5, this.material.polish * dt * 24));
			this.work = Math.min(1, this.work + 0.01);
		}
		contact.at = this.toWorld(at);
		return len(behind) * scale;
	}

	/** Pushes a broad area in with the flat of the hand. Returns whether it was worth doing. */
	private squash(contacts: Contact[]): boolean {
		const share = 1 / contacts.length;
		const push = contacts.reduce((sum, c) => add(sum, c.normal, -c.due * share), v3());
		const distance = len(push);
		if (distance < CELL * 0.25) return false;
		const middle = this.toLocal(contacts.reduce((sum, c) => add(sum, c.at!, share), v3()));
		this.volume.move(add(middle, push), push, clamp(0.32 / this.scale, 0.18, 0.34));
		const way = unit(push);
		for (const contact of contacts) {
			contact.due = Math.max(0, contact.due - Math.max(0, -dot(contact.normal, way)) * distance);
			contact.at = add(contact.at!, rotate(this.turned, push), this.scale * 0.7);
		}
		this.work = Math.min(1, this.work + distance * 8);
		return true;
	}

	/** Presses the clay in under one spot. The clay moves aside, so it comes up around the hand. */
	private yield(contact: Contact, radius: number) {
		const { volume } = this;
		const { due, normal } = contact;
		const at = this.toLocal(contact.at!);
		volume.move(add(at, normal, CELL * 1.1 - radius - due), times(normal, -due), radius * 2.5);
		volume.heat(at, radius * 2.5, Math.min(1, due * 12));
		contact.at = this.toWorld(add(at, normal, -due));
		contact.due = 0;
		this.work = Math.min(1, this.work + due * 6);
		this.emit('pressed');
	}

	private beginPinch(grip: Grip, forward: number) {
		const { x, y } = grip.input.pinch;
		if (this.press(x, y)) return this.enter(grip, 'spent');
		const grabbed = this.grab(x, y);
		grip.depthFrom = forward;
		if (grabbed) {
			grip.kept = false;
			grip.held = grabbed.held;
			grip.depth = grabbed.depth;
			this.enter(grip, 'pull');
		} else {
			grip.depth = 0;
			this.lumps.push({ at: placeAt(x, y, 0, this.height), radius: 0, owner: grip.id, speed: 0 });
			this.enter(grip, 'lump');
		}
	}

	/** Finds clay to take hold of at a spot in the window. */
	private grab(x: number, y: number): { held: V3; depth: number } | null {
		const { near, at } = this.look(x, y);
		if (near > 0.09 / this.scale) return null;
		const slope = this.volume.slope(at);
		// A little below the surface, where there is something to hold.
		const held = add(at, unit(slope), -Math.max(0, near) - 0.05 / this.scale);
		return { held, depth: this.toWorld(held).z };
	}

	private holdDepth(grip: Grip, forward: number) {
		return clamp(grip.depth + (forward - grip.depthFrom) * 0.7, Math.min(grip.depth, 0), 2);
	}

	private pullTowards(grip: Grip, target: V3, dt: number) {
		if (!this.drag(grip, target, dt)) return;
		this.enter(grip, 'spent');
	}

	/** Pulls clay along. Returns true once it has come off. */
	private drag(hold: { held: V3; kept: boolean }, target: V3, dt: number): boolean {
		const { volume, scale } = this;
		const size = clamp(PINCH * this.feel.pinch, 0.1, 0.4) / scale;
		const wanted = this.toLocal(target);
		// Room for the tip itself, clear of the walls.
		const edge = HALF - 0.22;
		const to = v3(clamp(wanted.x, -edge, edge), clamp(wanted.y, -edge, edge), clamp(wanted.z, -edge, edge));
		// Follows a moment behind, like something heavy.
		const by = limit(times(sub(to, hold.held), ease(dt, 0.07)), (4 * dt) / scale);
		const distance = len(by);
		if (distance < CELL * 0.05) return false;
		this.keep(hold);
		const steps = Math.ceil(distance / (size * 0.3));
		for (let i = 0; i < steps; i++) {
			hold.held = add(hold.held, by, 1 / steps);
			volume.move(hold.held, times(by, 1 / steps), size);
		}
		// Fingers round off what they pull. Without this, thin tips crumble.
		volume.smooth(hold.held, size * 0.9, Math.min(0.35, (distance / CELL) * 0.2));
		volume.heat(hold.held, size * 1.8, Math.min(0.5, distance * 5));
		this.untidy = true;
		this.work = Math.min(1, this.work + distance * 2.5);
		this.swayRate = add(this.swayRate, rotate(this.turned, by), scale * 1.5);
		if (distance > CELL * 0.2) this.emit('pulled');
		return volume.sample(hold.held) > size * 0.4;
	}

	private growLump(grip: Grip, input: HandInput, forward: number, dt: number) {
		const lump = this.lumps.find((l) => l.owner === grip.id);
		if (!lump) return this.enter(grip, 'spent');
		lump.radius = LUMP_RADIUS * (1 - Math.exp(-grip.since / LUMP_SECONDS));
		// In front of the clay it rides on the surface, so it is always about to stick.
		const { hit, at } = this.look(input.pinch.x, input.pinch.y);
		const depth = hit ? this.toWorld(at).z + lump.radius * 0.35 : 0;
		grip.depth += (depth - grip.depth) * ease(dt, 0.1);
		if (hit) grip.depthFrom = forward;
		lump.at = placeAt(input.pinch.x, input.pinch.y, this.holdDepth(grip, forward), this.height);
	}

	private release(grip: Grip) {
		const lump = this.lumps.find((l) => l.owner === grip.id);
		if (!lump) return;
		lump.owner = null;
		if (grip.since < LUMP_PROOF) this.lumps = this.lumps.filter((l) => l !== lump);
	}

	private updateLumps(dt: number) {
		for (const lump of this.lumps) {
			if (lump.owner !== null) continue;
			const local = this.toLocal(lump.at);
			const radius = lump.radius / this.scale;
			const inside = Math.max(Math.abs(local.x), Math.abs(local.y), Math.abs(local.z)) + radius < HALF - 0.05;
			const near = this.volume.sample(local);
			if ((inside && near < radius * 0.45) || len(local) < 0.05) {
				this.remember();
				this.volume.stick(local, radius);
				this.volume.heat(local, radius * 1.5, 1);
				this.swayRate = add(this.swayRate, unit(sub(this.position, lump.at)), Math.min(1.6, 0.5 + lump.speed * 0.25));
				lump.radius = 0;
				this.emit('added');
				this.emit('changed');
				continue;
			}
			// Drawn to the clay, faster and faster. Close by, it takes the shortest way.
			const slope = this.volume.slope(local);
			const way = len(slope) > 0.3 ? rotate(this.turned, times(unit(slope), -1)) : unit(sub(this.toWorld(v3()), lump.at));
			lump.speed = Math.min(5, lump.speed + dt * 9);
			lump.at = add(lump.at, way, lump.speed * dt);
		}
		this.lumps = this.lumps.filter((l) => l.radius > 0 || l.owner !== null);
	}

	/** One fist turns the clay under it. Two carry it, resize it and tilt it. */
	private turnByHand(dt: number) {
		const fists = [...this.grips.values()].filter((g) => g.mode === 'turn');
		const moves = fists.map((grip) => {
			const next = grip.input.steady ? palmOf(grip.input) : grip.palm;
			// Smoothed again, because the whole sculpture moves with it.
			const now = add(grip.palm, sub(next, grip.palm), ease(dt, 0.05));
			let twist = grip.input.roll - grip.roll;
			twist = Math.atan2(Math.sin(twist), Math.cos(twist)) * ease(dt, 0.08);
			const before = grip.palm;
			grip.palm = now;
			grip.roll += twist;
			return { before, now, twist };
		});
		for (const grip of this.grips.values()) if (grip.mode !== 'turn') grip.palm = palmOf(grip.input);

		if (moves.length === 1) {
			const [{ before, now, twist }] = moves;
			this.swing((now.x - before.x) * this.height, (now.y - before.y) * this.height, twist, dt);
			if (len(this.momentum) > 0.5) this.emit('turned');
		} else if (moves.length >= 2) {
			const [a, b] = moves;
			const [was, is] = [sub(b.before, a.before), sub(b.now, a.now)];
			const middle = (p: V3, q: V3) => times(add(p, q), 0.5);
			this.position = add(this.position, sub(middle(a.now, b.now), middle(a.before, b.before)), this.height);
			this.resize(Math.hypot(is.x, is.y) / Math.max(0.05, Math.hypot(was.x, was.y)));
			const angle = Math.atan2(is.y, is.x) - Math.atan2(was.y, was.x);
			this.turn(v3(0, 0, Math.atan2(Math.sin(angle), Math.cos(angle))));
			this.momentum = v3();
			if (fists.every((f) => f.since > 0.4)) this.emit('lifted');
		}
	}

	/** Turns the clay with a hand that moved this far, and draws it along a little. */
	private swing(x: number, y: number, twist: number, dt: number) {
		const radius = 0.5 * this.scale;
		const by = v3(-y / radius, x / radius, twist);
		this.turn(by);
		this.tug = limit(add(this.tug, v3(x, y), TUG), TUG_MOST);
		this.momentum = add(this.momentum, sub(times(by, 1 / dt), this.momentum), ease(dt, 0.05));
		this.recent = this.recent.filter(({ time }) => this.time - time < FLING_SECONDS);
		this.recent.push({ time: this.time, momentum: this.momentum });
	}

	/** Lets go of the clay. If the hand was still moving, the clay keeps the best speed it had. */
	private fling() {
		const best = this.recent.reduce((most, { momentum }) => (len(momentum) > len(most) ? momentum : most), v3());
		if (dot(best, this.momentum) > 0.12 * dot(best, best)) this.momentum = limit(best, FASTEST);
		this.recent = [];
	}

	private updateMice(mice: MouseInput[], dt: number) {
		for (const [id, drag] of this.drags) {
			if (mice.some((mouse) => mouse.id === id && mouse.button)) continue;
			this.drags.delete(id);
			if (drag.mode === 'turn') this.emit('changed');
		}
		for (const mouse of mice) {
			const { id, x, y, button } = mouse;
			if (!button) continue;
			let drag = this.drags.get(id);
			if (!drag) {
				const grabbed = this.grab(x, y);
				drag = {
					mode: !grabbed ? 'turn' : button === 'press' ? 'press' : 'pull',
					held: grabbed?.held ?? v3(), kept: false, depth: grabbed?.depth ?? 0, last: { x, y }, contact: { at: null, touching: false, due: 0, normal: v3() }
				};
				this.drags.set(id, drag);
			}
			if (drag.mode === 'turn') {
				this.swing((x - drag.last.x) * this.height, (y - drag.last.y) * this.height, 0, dt);
				if (len(this.momentum) > 0.5) this.emit('turned');
			} else if (drag.mode === 'pull') {
				if (this.drag(drag, placeAt(x, y, drag.depth, this.height), dt)) drag.mode = 'press';
			} else this.pressMouse(drag, x, y, dt);
			drag.last = { x, y };
		}
	}

	/** A thumb-sized dent that keeps deepening while the button is held. */
	private pressMouse(drag: Drag, x: number, y: number, dt: number) {
		const { hit, at } = this.look(x, y);
		if (!hit) return void (drag.contact.at = null);
		const { volume, scale } = this;
		const radius = 0.13 / scale;
		const normal = unit(volume.slope(at));
		const surface = this.toWorld(add(at, normal, radius));
		drag.contact.at = surface;
		const result = this.lean(drag.contact, this.toWorld(add(at, normal, radius - 0.1 / scale)), radius, dt);
		if (typeof result !== 'number' || drag.contact.due < CELL * 0.25) return;
		this.keep(drag);
		this.yield(drag.contact, radius);
		this.lastPress = this.time;
		this.untidy = true;
	}

	private move(dt: number) {
		const held = [...this.grips.values(), ...this.drags.values()].some((g) => g.mode === 'turn');
		const pulling = [...this.grips.values(), ...this.drags.values()].some((g) => g.mode === 'pull');
		if (this.turning && !held) this.fling();
		this.turning = held;
		if (!held) {
			this.turn(times(this.momentum, dt));
			// Flung clay spins for a while, so there is time to shape it. Pinching it brings it to a stop.
			const lasting = clamp((len(this.momentum) - FLING) / FLING, 0, 1);
			this.momentum = times(this.momentum, Math.exp(-dt / (pulling ? 0.08 : 0.3 + lasting * 6)));
			this.tug = times(this.tug, 1 - ease(dt, 0.35));
		}
		this.wheel += ((this.spinning && !held && !pulling ? SPIN : 0) - this.wheel) * ease(dt, 0.35);
		if (this.wheel > 0.001) this.turn(v3(0, this.wheel * dt, 0));
		const [wide, high] = [(this.height * this.aspect) / 2 - 0.4, this.height / 2 - 0.4];
		this.position = v3(clamp(this.position.x, -wide, wide), clamp(this.position.y, -high, high), 0);
		// A stiff spring, in small steps so that slow frames can't make it fly off.
		for (let left = Math.min(dt, 0.1); left > 0; left -= 1 / 120) {
			const step = Math.min(left, 1 / 120);
			const { wobble } = this.material;
			this.swayRate = add(times(this.swayRate, Math.exp((-step * 9) / wobble)), this.sway, (-170 / wobble) * step);
			this.sway = limit(add(this.sway, this.swayRate, step), 0.12 * wobble);
		}
	}

	/** The hand you see rests on the clay, even when yours is past it. */
	private showHand(grip: Grip, targets: V3[], dt: number) {
		const touching = grip.contacts.filter((c) => c.touching).length;
		const offsets = targets.map(() => v3());
		if (touching) {
			let mean = v3();
			const own = new Map<number, V3>();
			PADS.forEach((pad, i) => {
				const { at, touching } = grip.contacts[i];
				if (!at || !touching) return;
				const offset = sub(at, padPlace(targets, pad));
				mean = add(mean, offset, 1 / grip.contacts.filter((c) => c.touching).length);
				if (pad.share === 0) own.set(pad.from, offset);
			});
			targets.forEach((_, i) => (offsets[i] = own.has(i) ? add(times(own.get(i)!, 0.6), mean, 0.4) : mean));
		}
		grip.offsets = targets.map((_, i) => add(grip.offsets[i] ?? v3(), sub(offsets[i], grip.offsets[i] ?? v3()), ease(dt, 0.05)));
		const joints = targets.map((target, i) => add(target, grip.offsets[i]));
		const eye = v3(0, 0, EYE);
		const thick = FINGER * this.feel.hand;
		grip.hidden = 0;
		for (const i of SEEN) {
			const spot = spotOf(joints[i], this.height);
			const { hit, at } = this.look(spot.x, spot.y);
			const before = hit ? this.toWorld(at).z - joints[i].z : 0;
			if (before > thick) grip.hidden = Math.max(grip.hidden, before + thick);
		}
		// Hands never go behind the clay. Moved along the line of sight, they stay where they are in the window.
		grip.ahead += (grip.hidden - grip.ahead) * ease(dt, grip.hidden > grip.ahead ? 0.03 : 0.15);
		grip.joints = joints.map((joint) => add(joint, sub(eye, joint), grip.ahead / EYE));
	}
}

/** Between the wrist and the knuckles, which is where a closed hand appears to hold things. */
function palmOf({ joints }: HandInput): V3 {
	return times([0, 5, 9, 13, 17].reduce((sum, joint) => add(sum, joints[joint]), v3()), 1 / 5);
}
