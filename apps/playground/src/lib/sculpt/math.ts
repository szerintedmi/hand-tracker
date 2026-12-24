import type { Point } from '@hand-tracker/core';

export type V3 = Point;
/** A rotation. */
export interface Quat extends V3 {
	w: number;
}

export const v3 = (x = 0, y = 0, z = 0): V3 => ({ x, y, z });
export const add = (a: V3, b: V3, scale = 1): V3 => ({ x: a.x + b.x * scale, y: a.y + b.y * scale, z: a.z + b.z * scale });
export const sub = (a: V3, b: V3): V3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
export const times = (a: V3, s: number): V3 => ({ x: a.x * s, y: a.y * s, z: a.z * s });
export const dot = (a: V3, b: V3) => a.x * b.x + a.y * b.y + a.z * b.z;
export const len = (a: V3) => Math.hypot(a.x, a.y, a.z);
export const gap = (a: V3, b: V3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
export const unit = (a: V3): V3 => times(a, 1 / (len(a) || 1));
export const clamp = (v: number, low: number, high: number) => Math.min(high, Math.max(low, v));
/** Shortens a vector to at most `most`. */
export const limit = (a: V3, most: number): V3 => {
	const l = len(a);
	return l > most ? times(a, most / l) : a;
};
/** Share of the way to cover this frame, to arrive in about `seconds` whatever the frame rate. */
export const ease = (dt: number, seconds: number) => 1 - Math.exp(-dt / seconds);

/** A rotation about `turn`, by its length in radians. */
export function quat(turn: V3): Quat {
	const angle = len(turn);
	const s = angle > 1e-9 ? Math.sin(angle / 2) / angle : 0.5;
	return { x: turn.x * s, y: turn.y * s, z: turn.z * s, w: Math.cos(angle / 2) };
}

/** Rotates by `b`, then by `a`. */
export function multiply(a: Quat, b: Quat): Quat {
	const x = a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y;
	const y = a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x;
	const z = a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w;
	const w = a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z;
	const l = Math.hypot(x, y, z, w) || 1;
	return { x: x / l, y: y / l, z: z / l, w: w / l };
}

export function rotate(q: Quat, p: V3): V3 {
	const tx = 2 * (q.y * p.z - q.z * p.y);
	const ty = 2 * (q.z * p.x - q.x * p.z);
	const tz = 2 * (q.x * p.y - q.y * p.x);
	return {
		x: p.x + q.w * tx + q.y * tz - q.z * ty,
		y: p.y + q.w * ty + q.z * tx - q.x * tz,
		z: p.z + q.w * tz + q.x * ty - q.y * tx
	};
}

export const inverse = (q: Quat): Quat => ({ x: -q.x, y: -q.y, z: -q.z, w: q.w });

/** Distance from the viewer's eye to the middle of the scene. The viewer looks along -z, and y points up. */
export const EYE = 6;
/** Height of the scene, at its middle, that fits in the window. Narrow windows see more, so the clay still fits. */
export const viewHeight = (aspect: number) => Math.max(3, 2.5 / aspect);

/** The place at depth `z` that appears at a spot in the window. The spot is measured in window heights, from the middle, y up. */
export function placeAt(x: number, y: number, z: number, height: number): V3 {
	const spread = (height * (EYE - z)) / EYE;
	return { x: x * spread, y: y * spread, z };
}

/** The opposite of `placeAt`. */
export function spotOf(p: V3, height: number) {
	const spread = (height * (EYE - p.z)) / EYE;
	return { x: p.x / spread, y: p.y / spread };
}
