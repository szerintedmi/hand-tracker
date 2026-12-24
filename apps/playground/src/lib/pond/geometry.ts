/**
 * Turns a shaky freehand stroke into a clean shape with corners.
 *
 * Units throughout the pond: y runs 0 (top) to 1 (bottom), and x uses the same scale with 0 in the middle,
 * so distances are in picture heights and nothing stretches when the window changes shape.
 */
export interface Vec {
	x: number;
	y: number;
}

/** Points in every finished outline. Fixed, so the raw stroke can glide into the clean one. */
export const SAMPLES = 96;
/** A turn sharper than this, in radians, counts as a corner. */
const CORNER = 0.85;
/** How many samples each side of a point are compared to measure its turn. */
const REACH = 5;

export interface Outline {
	closed: boolean;
	/** The stroke as drawn, evenly spaced. Matches `points` one to one. */
	raw: Vec[];
	points: Vec[];
	/** Where the corners are, 0–1 along the outline. A closed outline with corners starts on one. */
	corners: number[];
}

export const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);
export const mix = (a: Vec, b: Vec, t: number): Vec => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

export function pathLength(points: Vec[], closed = false): number {
	let total = closed && points.length ? dist(points[points.length - 1], points[0]) : 0;
	for (let i = 1; i < points.length; i++) total += dist(points[i - 1], points[i]);
	return total;
}

/** `count` evenly spaced points. A closed path omits the repeated start; an open one includes both ends. */
export function resample(points: Vec[], count: number, closed: boolean): Vec[] {
	const path = closed ? [...points, points[0]] : points;
	const gap = pathLength(path) / (closed ? count : count - 1);
	const result: Vec[] = [];
	let segment = 1;
	let walked = 0;
	for (let i = 0; i < count; i++) {
		const target = i * gap;
		while (segment < path.length - 1 && walked + dist(path[segment - 1], path[segment]) < target) {
			walked += dist(path[segment - 1], path[segment]);
			segment++;
		}
		const [a, b] = [path[segment - 1], path[segment] ?? path[segment - 1]];
		result.push(mix(a, b, Math.min(1, (target - walked) / (dist(a, b) || 1))));
	}
	return result;
}

/** The point `u` (0–1) of the way along an evenly spaced outline. */
export function pointAt(points: Vec[], u: number, closed: boolean): Vec {
	if (points.length === 1) return points[0];
	const n = points.length;
	const at = closed ? (((u % 1) + 1) % 1) * n : Math.min(1, Math.max(0, u)) * (n - 1);
	const i = Math.floor(at);
	return mix(points[i % n], points[closed ? (i + 1) % n : Math.min(n - 1, i + 1)], at - i);
}

/** Closest place on an outline to `p`. */
export function nearest(points: Vec[], p: Vec, closed: boolean): { distance: number; u: number } {
	let best = { distance: dist(points[0], p), u: 0 };
	const n = points.length;
	const segments = closed ? n : n - 1;
	for (let i = 0; i < segments; i++) {
		const [a, b] = [points[i], points[(i + 1) % n]];
		const [dx, dy] = [b.x - a.x, b.y - a.y];
		const t = Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
		const distance = dist(p, { x: a.x + dx * t, y: a.y + dy * t });
		if (distance < best.distance) best = { distance, u: (i + t) / segments };
	}
	return best;
}

/** Where the movement from `a` to `b` first cuts through an outline, 0–1 along it, or null. */
export function crossing(points: Vec[], a: Vec, b: Vec, closed: boolean): number | null {
	const n = points.length;
	const segments = closed ? n : n - 1;
	const [rx, ry] = [b.x - a.x, b.y - a.y];
	let first = Infinity;
	let u: number | null = null;
	for (let i = 0; i < segments; i++) {
		const [c, d] = [points[i], points[(i + 1) % n]];
		const [sx, sy] = [d.x - c.x, d.y - c.y];
		const cross = rx * sy - ry * sx;
		if (!cross) continue;
		const t = ((c.x - a.x) * sy - (c.y - a.y) * sx) / cross;
		const s = ((c.x - a.x) * ry - (c.y - a.y) * rx) / cross;
		if (t >= 0 && t <= 1 && s >= 0 && s <= 1 && t < first) {
			first = t;
			u = (i + s) / segments;
		}
	}
	return u;
}

export function centre(points: Vec[]): Vec {
	const sum = points.reduce((s, p) => ({ x: s.x + p.x, y: s.y + p.y }), { x: 0, y: 0 });
	return { x: sum.x / points.length, y: sum.y / points.length };
}

/** People rarely stop exactly where they began: they fall short, or run past. Finds the best place to join. */
function joinEnds(points: Vec[]): Vec[] | null {
	const even = resample(points, SAMPLES, false);
	const length = pathLength(even);
	const quarter = SAMPLES / 4;
	let best = { gap: Infinity, from: 0, to: SAMPLES - 1 };
	for (let from = 0; from < quarter; from++) {
		for (let to = SAMPLES - quarter; to < SAMPLES; to++) {
			// Trimming is discouraged a little, so a clean loop keeps everything that was drawn.
			const trimmed = ((from + SAMPLES - 1 - to) / SAMPLES) * length;
			const gap = dist(even[from], even[to]) + trimmed * 0.15;
			if (gap < best.gap) best = { gap, from, to };
		}
	}
	return best.gap < Math.min(0.14, length * 0.17) ? even.slice(best.from, best.to + 1) : null;
}

function soften(points: Vec[], closed: boolean, rounds: number): Vec[] {
	const n = points.length;
	let current = points;
	for (let round = 0; round < rounds; round++) {
		current = current.map((p, i) => {
			if (!closed && (i === 0 || i === n - 1)) return p;
			const [a, b] = [current[(i + n - 1) % n], current[(i + 1) % n]];
			return { x: (a.x + 2 * p.x + b.x) / 4, y: (a.y + 2 * p.y + b.y) / 4 };
		});
	}
	return current;
}

function findCorners(points: Vec[], closed: boolean): number[] {
	const n = points.length;
	const turn = points.map((p, i) => {
		if (!closed && (i < REACH || i >= n - REACH)) return 0;
		const [a, b] = [points[(i + n - REACH) % n], points[(i + REACH) % n]];
		const angle = Math.atan2(b.y - p.y, b.x - p.x) - Math.atan2(p.y - a.y, p.x - a.x);
		return Math.abs(Math.atan2(Math.sin(angle), Math.cos(angle)));
	});
	const corners: number[] = [];
	for (const i of turn.map((_, i) => i).sort((a, b) => turn[b] - turn[a])) {
		if (turn[i] < CORNER) break;
		const apart = (j: number) => (closed ? Math.min(Math.abs(i - j), n - Math.abs(i - j)) : Math.abs(i - j));
		if (corners.every((j) => apart(j) > REACH)) corners.push(i);
	}
	return corners.sort((a, b) => a - b);
}

/** Keeps only the slowest wobbles of a closed curve, which turns a shaky circle into a graceful one. */
function harmonics(points: Vec[], keep: number): Vec[] {
	const n = points.length;
	const result = points.map(() => ({ x: 0, y: 0 }));
	for (let k = -keep; k <= keep; k++) {
		let [re, im] = [0, 0];
		points.forEach((p, i) => {
			const angle = (-2 * Math.PI * k * i) / n;
			re += p.x * Math.cos(angle) - p.y * Math.sin(angle);
			im += p.x * Math.sin(angle) + p.y * Math.cos(angle);
		});
		result.forEach((q, i) => {
			const angle = (2 * Math.PI * k * i) / n;
			q.x += (re * Math.cos(angle) - im * Math.sin(angle)) / n;
			q.y += (re * Math.sin(angle) + im * Math.cos(angle)) / n;
		});
	}
	return result;
}

/** Between corners, a side that is nearly straight becomes straight. A curved one is only smoothed. */
function tidySide(side: Vec[]): Vec[] {
	const [a, b] = [side[0], side[side.length - 1]];
	const chord = dist(a, b);
	const bow = Math.max(
		...side.map((p) => Math.abs((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / (chord || 1))
	);
	const smooth = soften(side, false, 24);
	if (bow > chord * 0.13) return smooth;
	return smooth.map((p, i) => mix(p, mix(a, b, i / (side.length - 1)), 0.85));
}

/** Returns null for a stroke too short to be anything but a tap. */
export function outline(stroke: Vec[], shortest = 0.06): Outline | null {
	if (stroke.length < 3 || pathLength(stroke) < shortest) return null;
	const joined = pathLength(stroke) > 0.2 ? joinEnds(stroke) : null;
	const closed = joined !== null;
	let raw = resample(joined ?? stroke, SAMPLES, closed);
	let base = soften(raw, closed, 2);
	let corners = findCorners(base, closed);

	if (closed && corners.length < 2) return { closed, raw, points: harmonics(base, 5), corners: [] };
	if (closed) {
		const shift = corners[0];
		const turnTo = (points: Vec[]) => [...points.slice(shift), ...points.slice(0, shift)];
		[raw, base, corners] = [turnTo(raw), turnTo(base), corners.map((c) => c - shift)];
	}

	const stops = closed ? [...corners, SAMPLES] : [0, ...corners, SAMPLES - 1];
	const ring = closed ? [...base, base[0]] : base;
	const points: Vec[] = [];
	for (let i = 1; i < stops.length; i++) points.push(...tidySide(ring.slice(stops[i - 1], stops[i] + 1)).slice(0, -1));
	if (!closed) points.push(base[SAMPLES - 1]);
	return { closed, raw, points, corners: corners.map((c) => c / (closed ? SAMPLES : SAMPLES - 1)) };
}
