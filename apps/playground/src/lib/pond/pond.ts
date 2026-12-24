import {
	centre, crossing, dist, mix, nearest, outline, pathLength, pointAt, SAMPLES, type Vec
} from './geometry.ts';
import { cycleSteps, INKS, patternNotes, PATTERNS, type InkId, type Kind, type Note } from './music.ts';

/** A hand or a mouse, in pond units (see geometry.ts). */
export interface Pointer {
	id: number;
	x: number;
	y: number;
	/** Pinching, or the mouse button is held. */
	down: boolean;
	/** How firmly the fingers are pressed together, 0–1. */
	firmness: number;
	/** In picture heights per second. */
	speed: number;
	/** A mouse button is always meant. A pinch might be fingers passing close together, so it has to prove itself. */
	certain: boolean;
	/** How much of the hand the camera sees. The rest is guesswork: `edge` means even the knuckles are out of view. */
	view: 'whole' | 'part' | 'edge';
	/** False while the position can't be trusted. Nothing moves until it can. */
	steady: boolean;
	/** Tips of the straight fingers, which pluck whatever they sweep through. Null for a curled finger. */
	tips: (Vec | null)[];
	/** Angle of the wrist, in radians. */
	roll: number;
	/** The whole hand is closed, which grabs. */
	fist: boolean;
	/** Middle of the hand. */
	palm: Vec;
}

export interface Shape {
	id: number;
	kind: Kind;
	points: Vec[];
	corners: number[];
	ink: InkId;
	/** 0 soft to 1 bright. */
	tone: number;
	pattern: number;
	/** For drops: the step of the bar it was tapped on, so it repeats in the rhythm you gave it. */
	offset: number;
	steps: number;
	notes: Note[];
	/** The shaky original, while the outline is still settling. */
	raw: Vec[] | null;
	/** Pond time at which it was drawn. */
	born: number;
	/** Recent notes, for making the line shiver. */
	hits: { u: number; at: number; strength: number }[];
	/** Pond time at which it was removed. */
	gone: number | null;
}

export type SavedShape = Pick<Shape, 'kind' | 'points' | 'corners' | 'ink' | 'tone' | 'pattern' | 'offset'>;

export type PondEvent =
	/** `swept` when a finger went through the line, rather than picking it up. */
	| { type: 'pluck'; shape: Shape; u: number; strength: number; swept: boolean }
	| { type: 'trace'; at: Vec; ink: InkId }
	| { type: 'drawn' | 'moved' | 'stretched' | 'toned' | 'dipped' | 'repatterned' | 'removed'; shape: Shape }
	| { type: 'cleared' };

/** What a carried shape is above. Letting go over the bin removes it. */
export type Over = 'bin' | 'button' | null;

type Action =
	| { type: 'draw'; stroke: Vec[]; ink: InkId; traced: Vec; since: number; step: number }
	/** A pinch that may yet turn out to be an accident. */
	| { type: 'maybe'; trail: Vec[]; since: number; proof: number; firm: number; step: number }
	| { type: 'hold'; grip: 'pinch' | 'fist'; shape: Shape; from: Vec; last: Vec; since: number; roll: number; tone: number; moved: boolean; toned: boolean; before: SavedShape; over: Over; lastGrip: number }
	/** Waiting for the hand to open: it was used up on a button, or closed on nothing. */
	| { type: 'spent' };

export const SETTLE_SECONDS = 0.45;
export const FADE_SECONDS = 0.7;
/**
 * What makes a pinch deliberate. Chosen from recordings of the Pinch test: real pinches press to a firmness of
 * 0.94 or more and last, while accidental ones stay looser and are over in a quarter of a second.
 */
const FIRM = 0.93;
const PROOF_SECONDS = 0.12;
/** A hand moving faster than this is probably on its way somewhere, so its pinch has to last longer to count. */
const START_SPEED = 0.7;
const MOVING_PROOF_SECONDS = 0.3;
/** Fast movement blurs the fingers, so a pinch that was firm even briefly also counts once it has lasted this long. */
const LASTING_SECONDS = 0.4;
/** The same for a hand that is partly out of view, whose fingers are less certain. */
const PART_PROOF_SECONDS = 0.35;
/**
 * A hand coming into view often looks pinched until all of it is there. So each hand has to be seen open, looser
 * than `OPEN` for this long, before it can do anything.
 */
const OPEN = 0.65;
const OPEN_SECONDS = 0.15;
/** A hand that turns up this soon and this near to where one was lost is the same hand, and needn't open again. */
const LOST_SECONDS = 0.8;
const LOST_DISTANCE = 0.3;
/** Tracking flickers, so a fist may open for a moment without dropping what it holds. */
const FIST_GRACE = 0.15;
const MOST_SHAPES = 24;
/** How close a pinch must be to pick up a line instead of starting a new one. */
export const GRAB = 0.045;
/** The same for a whole hand, which is a blunter tool. */
const FIST_GRAB = 0.1;
const TAP_SECONDS = 0.5;
const TAP_TRAVEL = 0.025;
/** Wrists turn a little whenever an arm moves, so small turns don't count. Radians. */
const ROLL_SLACK = 0.26;
const ROLL_RANGE = 1.5;
/** Slowest finger that plucks, in picture heights per second. */
const PLUCK_SPEED = 0.25;
const PLUCK_GAP = 0.09;

const clamp = (v: number, low: number, high: number) => Math.min(high, Math.max(low, v));

/** The pond and everything floating on it. Knows nothing about cameras, sound or drawing. */
export class Pond {
	shapes: Shape[] = [];
	/** Removed shapes, kept for a moment while they fade. */
	fading: Shape[] = [];
	ink: InkId = INKS[0].id;
	time = 0;
	private actions = new Map<number, Action>();
	/** Seconds each hand has been seen open, by pointer. */
	private opened = new Map<number, number>();
	private seen = new Map<number, Pointer>();
	private lost: { at: Vec; time: number }[] = [];
	private tips = new Map<string, { at: Vec; time: number }>();
	private plucked = new Map<string, number>();
	private past: SavedShape[][] = [];
	private lastToned: { shape: Shape | null; at: number } = { shape: null, at: 0 };
	private nextId = 1;

	/** `press` handles pinches on buttons, returning true if it used one up. */
	constructor(
		private emit: (event: PondEvent) => void = () => {},
		private press: (at: Vec) => boolean = () => false,
		/** Tells what is under a carried shape, and may dip it in a colour. */
		private over: (at: Vec, held: Shape) => Over = () => null
	) {}

	get canUndo() {
		return this.past.length > 0;
	}

	/** Lines being drawn right now. */
	get strokes(): { stroke: Vec[]; ink: InkId }[] {
		return [...this.actions.values()].flatMap((a) => (a.type === 'draw' ? [a] : []));
	}

	/** Whether a hand has been seen open since it came into view. Until then it is ignored. */
	isReady(pointer: Pointer): boolean {
		return pointer.certain || (this.opened.get(pointer.id) ?? 0) >= OPEN_SECONDS;
	}

	heldBy(id: number): Shape | null {
		const action = this.actions.get(id);
		return action?.type === 'hold' ? action.shape : null;
	}

	isHeld(shape: Shape): boolean {
		return [...this.actions.values()].some((a) => a.type === 'hold' && a.shape === shape);
	}

	/** Where a shape is held above the bin, or null if letting go wouldn't remove it. */
	overBin(shape: Shape): Vec | null {
		return this.holders(shape).find(({ action }) => action.over === 'bin')?.action.last ?? null;
	}

	/** Whether a shape is being carried, and not just touched. */
	get carrying(): boolean {
		return [...this.actions.values()].some((a) => a.type === 'hold' && a.moved);
	}

	isDrawing(id: number): boolean {
		return this.actions.get(id)?.type === 'draw';
	}

	/** The shape a pinch at `at` would pick up. */
	under(at: Vec, reach = GRAB): Shape | null {
		let best: Shape | null = null;
		let closest = reach;
		for (const shape of this.shapes) {
			const { distance } = nearest(shape.points, at, shape.kind === 'loop');
			if (distance < closest) [best, closest] = [shape, distance];
		}
		return best;
	}

	/** `step` is where the music is, for shapes that remember when they were made. */
	update(pointers: Pointer[], dt: number, step: number) {
		this.time += dt;
		this.watch(pointers, dt);
		for (const [id] of this.actions) if (!pointers.some((p) => p.id === id)) this.release(id);
		for (const key of this.tips.keys()) if (!pointers.some((p) => key.startsWith(`${p.id}:`))) this.tips.delete(key);

		for (const pointer of pointers) {
			if (!this.isReady(pointer)) continue;
			this.pluck(pointer);
			const action = this.actions.get(pointer.id);
			if (action?.type === 'hold') {
				const gripping = action.grip === 'fist' ? pointer.fist : pointer.down;
				if (gripping) action.lastGrip = this.time;
				// Closing or opening the other fingers while holding on changes the grip, but doesn't let go.
				else if (action.grip === 'pinch' ? pointer.fist : pointer.down) this.regrip(pointer, action);
				else if (action.grip === 'pinch' || this.time - action.lastGrip > FIST_GRACE) {
					this.release(pointer.id);
					continue;
				} else continue;
				if (pointer.steady || action.grip === 'fist') this.proceed(pointer, dt);
			} else if (pointer.fist && action?.type !== 'draw') {
				if (action?.type !== 'spent') this.grab(pointer);
			} else if (!pointer.down) this.release(pointer.id);
			else if (pointer.steady) {
				if (!action) this.begin(pointer, step);
				else this.proceed(pointer, dt);
			}
		}
		this.stretch(pointers);
		this.fading = this.fading.filter((shape) => this.time - shape.gone! < FADE_SECONDS);
	}

	/** What's drawn right now, as the outline glides from the raw stroke to the clean one. */
	settled(shape: Shape): Vec[] {
		if (!shape.raw) return shape.points;
		const t = (this.time - shape.born) / SETTLE_SECONDS;
		if (t >= 1) {
			shape.raw = null;
			return shape.points;
		}
		const eased = 1 - (1 - t) ** 3;
		return shape.points.map((p, i) => mix(shape.raw![i], p, eased));
	}

	/** Keeps track of which hands have been seen open. */
	private watch(pointers: Pointer[], dt: number) {
		this.lost = this.lost.filter(({ time }) => this.time - time < LOST_SECONDS);
		for (const [id, last] of this.seen) {
			if (pointers.some((p) => p.id === id)) continue;
			// A hand that left past the edge is a new arrival when it returns, unless it was cut off in the middle of something.
			if (this.isReady(last) && (last.view === 'whole' || this.actions.has(id))) this.lost.push({ at: last.palm, time: this.time });
			this.seen.delete(id);
			this.opened.delete(id);
		}
		for (const pointer of pointers) {
			const { id, palm, view, down, fist, steady, firmness } = pointer;
			if (!this.seen.has(id)) {
				const same = this.lost.findIndex(({ at }) => dist(at, palm) < LOST_DISTANCE);
				if (same >= 0) {
					this.lost.splice(same, 1);
					this.opened.set(id, OPEN_SECONDS);
				}
			}
			this.seen.set(id, pointer);
			if (view === 'edge' && !this.actions.has(id)) this.opened.delete(id);
			else if (!this.isReady(pointer) && steady && !down && !fist && firmness < OPEN) {
				this.opened.set(id, (this.opened.get(id) ?? 0) + dt);
			}
		}
	}

	private begin(pointer: Pointer, step: number) {
		const at = { x: pointer.x, y: pointer.y };
		if (pointer.certain) this.pinch(pointer, [at], this.time, step);
		else {
			const proof =
				pointer.view !== 'whole' ? PART_PROOF_SECONDS : pointer.speed < START_SPEED ? PROOF_SECONDS : MOVING_PROOF_SECONDS;
			this.actions.set(pointer.id, { type: 'maybe', trail: [at], since: this.time, proof, firm: 0, step });
		}
	}

	/** A pinch that is meant. `trail` is where it has been since the fingers met, so no part of a line is lost. */
	private pinch(pointer: Pointer, trail: Vec[], since: number, step: number) {
		const [at] = trail;
		if (this.press(at)) {
			this.actions.set(pointer.id, { type: 'spent' });
			return;
		}
		const shape = this.joining(at) ?? this.under(at);
		if (shape) this.hold(pointer, shape, at, 'pinch', since);
		else {
			this.actions.set(pointer.id, { type: 'draw', stroke: [...trail], ink: this.ink, traced: at, since, step });
			this.emit({ type: 'trace', at, ink: this.ink });
		}
	}

	/** Closing the whole hand picks up a shape by its line or from inside. On open water it does nothing. */
	private grab(pointer: Pointer) {
		const shape = this.joining(pointer.palm) ?? this.within(pointer.palm);
		if (shape) this.hold(pointer, shape, pointer.palm, 'fist', this.time);
		else this.actions.set(pointer.id, { type: 'spent' });
	}

	/** A second hand joins a held shape from anywhere near it, to stretch it. */
	private joining(at: Vec): Shape | undefined {
		return this.shapes.find((s) => s.kind !== 'drop' && this.holders(s).length === 1 && this.around(s, at));
	}

	private hold(pointer: Pointer, shape: Shape, at: Vec, grip: 'pinch' | 'fist', since: number) {
		// Two hands on one shape are one change, so they share where it began.
		const [other] = this.holders(shape);
		this.actions.set(pointer.id, {
			type: 'hold', grip, shape, from: at, last: at, since, roll: pointer.roll, tone: shape.tone,
			moved: false, toned: false, over: null, lastGrip: this.time, before: other?.action.before ?? saved(shape)
		});
		if (!other) this.emit({ type: 'pluck', shape, u: nearest(shape.points, at, shape.kind === 'loop').u, strength: 0.6, swept: false });
	}

	private regrip(pointer: Pointer, action: Extract<Action, { type: 'hold' }>) {
		action.grip = action.grip === 'fist' ? 'pinch' : 'fist';
		action.lastGrip = this.time;
		const at = grip(pointer, action);
		// The middle of the hand isn't where the fingers meet, so carry on from here instead of jumping.
		action.from = { x: action.from.x + at.x - action.last.x, y: action.from.y + at.y - action.last.y };
		action.last = at;
	}

	private around(shape: Shape, at: Vec): boolean {
		const margin = 0.12;
		const [xs, ys] = [shape.points.map((p) => p.x), shape.points.map((p) => p.y)];
		return (
			at.x > Math.min(...xs) - margin && at.x < Math.max(...xs) + margin &&
			at.y > Math.min(...ys) - margin && at.y < Math.max(...ys) + margin
		);
	}

	private proceed(pointer: Pointer, dt: number) {
		const action = this.actions.get(pointer.id)!;
		if (action.type === 'spent') return;
		if (action.type === 'maybe') {
			action.trail.push({ x: pointer.x, y: pointer.y });
			if (pointer.firmness >= FIRM) action.firm += dt;
			const lasting = pointer.view === 'whole' && action.firm > 0 && this.time - action.since >= LASTING_SECONDS;
			if (lasting || action.firm >= action.proof) this.pinch(pointer, action.trail, action.since, action.step);
			return;
		}
		if (action.type === 'draw') {
			const at = { x: pointer.x, y: pointer.y };
			if (dist(action.stroke[action.stroke.length - 1], at) > 0.002) action.stroke.push(at);
			if (dist(action.traced, at) > 0.055) {
				action.traced = at;
				this.emit({ type: 'trace', at, ink: action.ink });
			}
			return;
		}
		const at = grip(pointer, action);
		const { shape } = action;
		if (!this.shapes.includes(shape)) {
			this.actions.set(pointer.id, { type: 'spent' });
			return;
		}
		if (this.holders(shape).length > 1) return;
		if (!action.moved && dist(action.from, at) > TAP_TRAVEL) action.moved = true;
		if (action.moved) {
			const [dx, dy] = [at.x - action.last.x, at.y - action.last.y];
			for (const p of shape.points) {
				p.x += dx;
				p.y += dy;
			}
			action.last = at;
		}
		const turned = Math.atan2(Math.sin(pointer.roll - action.roll), Math.cos(pointer.roll - action.roll));
		if (Math.abs(turned) > ROLL_SLACK || action.toned) {
			const beyond = Math.sign(turned) * Math.max(0, Math.abs(turned) - ROLL_SLACK);
			shape.tone = clamp(action.tone + beyond / ROLL_RANGE, 0, 1);
			action.toned = true;
		}
		action.over = action.moved ? this.over(at, shape) : null;
	}

	private holders(shape: Shape) {
		return [...this.actions].flatMap(([id, a]) => (a.type === 'hold' && a.shape === shape ? [{ id, action: a }] : []));
	}

	/** Two hands on one shape move, turn and resize it together. */
	private stretch(pointers: Pointer[]) {
		for (const shape of this.shapes) {
			const [a, b] = this.holders(shape);
			if (!b) continue;
			const [pa, pb] = [a, b].map(({ id, action }) => {
				const pointer = pointers.find((p) => p.id === id)!;
				return { ...grip(pointer, action), roll: pointer.roll, steady: pointer.steady || action.grip === 'fist' };
			});
			if (!pa.steady || !pb.steady) continue;
			const [a0, b0] = [a.action.last, b.action.last];
			const before = { x: b0.x - a0.x, y: b0.y - a0.y };
			const after = { x: pb.x - pa.x, y: pb.y - pa.y };
			const size = pathLength(shape.points, shape.kind === 'loop');
			const wanted = Math.hypot(after.x, after.y) / Math.max(0.03, Math.hypot(before.x, before.y));
			const scale = clamp(size * wanted, 0.15, 6) / size;
			const turn = Math.atan2(after.y, after.x) - Math.atan2(before.y, before.x);
			const [cos, sin] = [Math.cos(turn) * scale, Math.sin(turn) * scale];
			const [from, to] = [mix(a0, b0, 0.5), mix(pa, pb, 0.5)];
			for (const p of shape.points) {
				const [x, y] = [p.x - from.x, p.y - from.y];
				p.x = to.x + x * cos - y * sin;
				p.y = to.y + x * sin + y * cos;
			}
			for (const [{ action }, p] of [[a, pa], [b, pb]] as const) {
				action.last = { x: p.x, y: p.y };
				action.moved = true;
				action.over = null;
				// When one hand lets go, the other carries on from here.
				action.roll = p.roll;
				action.tone = shape.tone;
			}
			this.retime(shape);
		}
	}

	private release(id: number) {
		const action = this.actions.get(id);
		if (!action) return;
		this.actions.delete(id);
		if (action.type === 'draw') {
			const quick = this.time - action.since < 1.2;
			const drawn = outline(action.stroke);
			if (drawn) this.add(drawn.closed ? 'loop' : 'line', drawn.points, drawn.corners, 0, action.ink, drawn.raw);
			else if (quick) this.add('drop', [action.stroke[0]], [], ((Math.round(action.step) % 16) + 16) % 16, action.ink, null);
		} else if (action.type === 'hold') {
			const { shape, moved, toned, since, before, over, grip } = action;
			if (!this.shapes.includes(shape)) return;
			const stretching = this.holders(shape).length > 0;
			if (over === 'bin' && !stretching) {
				// Undo puts it back where it was picked up, not in the bin.
				this.remember(this.with(shape, before));
				this.fade(shape);
				this.emit({ type: 'removed', shape });
			} else if (moved || toned) {
				// Left over a button it could never be picked up again, so it floats back.
				if (!stretching && over) shape.points = before.points.map((p) => ({ ...p }));
				if (!stretching) this.remember(this.with(shape, before));
				this.emit({ type: stretching ? 'stretched' : toned ? 'toned' : 'moved', shape });
			} else if (!stretching && grip === 'pinch' && this.time - since < TAP_SECONDS) {
				this.repattern(shape);
			}
		}
	}

	/** Everything as it is, except one shape as it was. */
	private with(shape: Shape, before: SavedShape): SavedShape[] {
		return this.shapes.map((s) => (s === shape ? before : saved(s)));
	}

	repattern(shape: Shape) {
		this.remember();
		shape.pattern = (shape.pattern + 1) % PATTERNS.length;
		this.retime(shape);
		this.emit({ type: 'repatterned', shape });
	}

	setInk(shape: Shape, ink: InkId): boolean {
		if (shape.ink === ink) return false;
		shape.ink = ink;
		this.emit({ type: 'dipped', shape });
		return true;
	}

	/** Many small changes in a row, as from a scroll wheel, are undone together. */
	setTone(shape: Shape, tone: number) {
		if (this.lastToned.shape !== shape || this.time - this.lastToned.at > 0.8) this.remember();
		this.lastToned = { shape, at: this.time };
		shape.tone = clamp(tone, 0, 1);
		this.emit({ type: 'toned', shape });
	}

	private retime(shape: Shape) {
		const { kind, pattern, corners, points } = shape;
		shape.steps = cycleSteps(kind, pathLength(points, kind === 'loop'));
		shape.notes = patternNotes(kind, pattern, corners, shape.steps);
	}

	private add(kind: Kind, points: Vec[], corners: number[], offset: number, ink: InkId, raw: Vec[] | null) {
		this.remember();
		if (this.shapes.length >= MOST_SHAPES) this.fade(this.shapes[0]);
		const shape = this.restore({ kind, points, corners, ink, tone: 0.5, pattern: 0, offset });
		shape.raw = raw;
		shape.born = this.time;
		this.shapes.push(shape);
		this.emit({ type: 'drawn', shape });
	}

	private pluck(pointer: Pointer) {
		pointer.tips.forEach((tip, i) => {
			const key = `${pointer.id}:${i}`;
			const last = this.tips.get(key);
			if (!tip || pointer.down) {
				this.tips.delete(key);
				return;
			}
			if (!last) {
				this.tips.set(key, { at: { ...tip }, time: this.time });
				return;
			}
			const before = last.at;
			const travel = dist(before, tip);
			// Tracking is slower than the screen, so the same position repeats between results.
			if (travel < 0.0005) return;
			this.tips.set(key, { at: { ...tip }, time: this.time });
			const speed = travel / Math.max(this.time - last.time, 1 / 60);
			// A jump this big is the tracker changing its mind, not a finger.
			if (speed < PLUCK_SPEED || travel > 0.35) return;
			for (const shape of this.shapes) {
				let u: number | null;
				if (shape.kind === 'drop') {
					const { distance } = nearest([before, tip], shape.points[0], false);
					u = distance < 0.025 ? 0 : null;
				} else {
					u = crossing(shape.points, before, tip, shape.kind === 'loop');
				}
				if (u === null) continue;
				const pair = `${key}:${shape.id}`;
				if (this.time - (this.plucked.get(pair) ?? -1) < PLUCK_GAP) continue;
				this.plucked.set(pair, this.time);
				this.emit({ type: 'pluck', shape, u, strength: clamp(0.35 + speed * 0.2, 0.35, 1), swept: true });
			}
		});
	}

	/** The shape a fist is on: a line under it, or else the smallest loop around it. */
	private within(at: Vec): Shape | null {
		const touching = this.under(at, FIST_GRAB);
		if (touching) return touching;
		const around = this.shapes.filter((s) => s.kind === 'loop' && inside(s.points, at));
		return around.sort((a, b) => pathLength(a.points) - pathLength(b.points))[0] ?? null;
	}

	private fade(shape: Shape) {
		this.shapes = this.shapes.filter((s) => s !== shape);
		shape.gone = this.time;
		this.fading.push(shape);
	}

	remove(shape: Shape) {
		if (!this.shapes.includes(shape)) return;
		this.remember();
		this.fade(shape);
		this.emit({ type: 'removed', shape });
	}

	clear() {
		if (!this.shapes.length) return;
		this.remember();
		for (const shape of this.shapes) this.fade(shape);
		this.emit({ type: 'cleared' });
	}

	private remember(state = this.save()) {
		this.past.push(state);
		if (this.past.length > 40) this.past.shift();
	}

	undo() {
		this.lastToned.shape = null;
		const state = this.past.pop();
		if (state) this.load(state);
	}

	save(): SavedShape[] {
		return this.shapes.map(saved);
	}

	load(shapes: SavedShape[]) {
		for (const id of this.actions.keys()) this.actions.set(id, { type: 'spent' });
		this.shapes = shapes.map((s) => this.restore(s));
	}

	/** Starts over with these shapes, forgetting everything before. */
	reset(shapes: SavedShape[]) {
		this.load(shapes);
		this.past = [];
		this.fading = [];
	}

	/** Brings back anything whose middle is out of view, so nothing is lost where it can't be reached. */
	fit(aspect: number) {
		const edge = 0.04;
		for (const { points } of this.shapes) {
			const middle = centre(points);
			const dx = clamp(middle.x, edge - aspect / 2, aspect / 2 - edge) - middle.x;
			const dy = clamp(middle.y, edge, 1 - edge) - middle.y;
			if (!dx && !dy) continue;
			for (const p of points) {
				p.x += dx;
				p.y += dy;
			}
		}
	}

	private restore(from: SavedShape): Shape {
		const shape: Shape = {
			...from, id: this.nextId++, steps: 16, notes: [], raw: null, born: this.time, hits: [], gone: null
		};
		this.retime(shape);
		return shape;
	}
}

/** The point of a hand that carries things: its fingertips, or its middle when closed. */
const grip = (pointer: Pointer, { grip }: { grip: 'pinch' | 'fist' }): Vec =>
	grip === 'fist' ? { x: pointer.palm.x, y: pointer.palm.y } : { x: pointer.x, y: pointer.y };

const saved = ({ kind, points, corners, ink, tone, pattern, offset }: Shape): SavedShape => ({
	kind, points: points.map((p) => ({ ...p })), corners, ink, tone, pattern, offset
});

function inside(points: Vec[], at: Vec): boolean {
	let result = false;
	for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
		const [a, b] = [points[i], points[j]];
		if (a.y > at.y !== b.y > at.y && at.x < ((b.x - a.x) * (at.y - a.y)) / (b.y - a.y) + a.x) result = !result;
	}
	return result;
}

/** Rejects anything saved by an older version or damaged. */
export function readSaved(json: string | null): SavedShape[] {
	try {
		const saved = JSON.parse(json ?? '[]') as SavedShape[];
		return saved.filter(
			(s) =>
				['loop', 'line', 'drop'].includes(s.kind) &&
				s.points.length === (s.kind === 'drop' ? 1 : SAMPLES) &&
				s.points.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)) &&
				Array.isArray(s.corners) &&
				INKS.some((ink) => ink.id === s.ink) &&
				s.pattern in PATTERNS &&
				Number.isFinite(s.tone) && Number.isFinite(s.offset)
		);
	} catch {
		return [];
	}
}

export const placeOf = (shape: Shape, u: number): Vec => pointAt(shape.points, u, shape.kind === 'loop');
export const middleOf = (shape: Shape): Vec => centre(shape.points);
