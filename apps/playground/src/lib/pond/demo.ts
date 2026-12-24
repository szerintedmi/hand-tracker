import { mix, type Vec } from './geometry.ts';
import type { InkId } from './music.ts';
import type { Pointer } from './pond.ts';

interface Move {
	/** Seconds after the demo begins. */
	start: number;
	seconds: number;
	ink: InkId;
	path: (t: number) => Vec;
}

const polygon = (corners: Vec[]) => (t: number) => {
	const at = t * corners.length;
	const i = Math.min(corners.length - 1, Math.floor(at));
	return mix(corners[i], corners[(i + 1) % corners.length], at - i);
};

const star = (x: number, y: number, radius: number) =>
	polygon(
		Array.from({ length: 10 }, (_, i) => {
			const angle = (i / 10) * Math.PI * 2 - Math.PI / 2;
			const r = i % 2 ? radius * 0.45 : radius;
			return { x: x + r * Math.cos(angle), y: y + r * Math.sin(angle) };
		})
	);

const still = (x: number, y: number) => () => ({ x, y });

/** Draws a few shapes behind the welcome screen, the way a person would. The middle of the group is at (0, 0). */
const MOVES: Move[] = [
	{
		start: 0.7, seconds: 1.7, ink: 'bell',
		path: (t) => ({ x: -0.13 + 0.17 * Math.sin(t * 6.2), y: -0.13 - 0.16 * Math.cos(t * 6.2) })
	},
	{ start: 3, seconds: 1.5, ink: 'wood', path: polygon([{ x: 0.24, y: -0.12 }, { x: 0.38, y: 0.15 }, { x: 0.09, y: 0.13 }]) },
	{ start: 5, seconds: 1.4, ink: 'string', path: (t) => ({ x: -0.36 + 0.68 * t, y: 0.29 + 0.055 * Math.sin(t * 9.4) }) },
	{ start: 6.9, seconds: 0.14, ink: 'drum', path: still(-0.36, 0.1) },
	{ start: 7.6, seconds: 0.14, ink: 'drum', path: still(0.08, -0.3) },
	{ start: 8.6, seconds: 2.2, ink: 'breath', path: star(0.34, -0.27, 0.1) }
];

export function demoHand(time: number, middle: Vec, scale: number): { ink: InkId; pointer: Pointer } | null {
	const place = (p: Vec) => ({ x: middle.x + p.x * scale, y: middle.y + p.y * scale });
	const index = MOVES.findLastIndex((move) => time >= move.start - 0.5);
	const move = MOVES[index];
	if (!move || (index === MOVES.length - 1 && time > move.start + move.seconds + 0.4)) return null;
	const t = (time - move.start) / move.seconds;
	let at = move.path(Math.min(1, Math.max(0, t)) * 0.999);
	const previous = MOVES[index - 1];
	if (t < 0 && previous) at = mix(previous.path(0.999), at, 1 - (move.start - time) / 0.5);
	const point = place(at);
	return {
		ink: move.ink,
		pointer: { id: 0, ...point, down: t >= 0 && t < 1, firmness: 1, speed: 0, certain: true, view: 'whole', steady: true, tips: [], roll: 0, fist: false, palm: point }
	};
}
