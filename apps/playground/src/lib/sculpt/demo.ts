import { clamp, type V3 } from './math.ts';
import type { HandInput } from './sculptor.ts';

/** An open right hand seen from the back, fingers up, with the wrist at the origin. In palm lengths. */
const OPEN: [number, number, number][] = [
	[0, 0, 0],
	[-0.3, 0.2, 0.05], [-0.52, 0.42, 0.08], [-0.68, 0.64, 0.1], [-0.82, 0.84, 0.1],
	[-0.26, 0.96, 0], [-0.31, 1.36, 0], [-0.33, 1.6, 0], [-0.34, 1.82, 0],
	[0, 1, 0], [0, 1.44, 0], [0, 1.72, 0], [0, 1.95, 0],
	[0.22, 0.94, 0], [0.26, 1.34, 0], [0.28, 1.6, 0], [0.29, 1.82, 0],
	[0.41, 0.82, 0], [0.5, 1.1, 0], [0.55, 1.28, 0], [0.59, 1.46, 0]
];

export interface Posed {
	/** Place of the knuckles, in window heights from the middle. */
	x: number;
	y: number;
	/** 0 has the fingers up. Counterclockwise, in radians. */
	angle?: number;
	shape?: 'open' | 'pinch' | 'fist';
	size?: number;
	id?: number;
	steady?: boolean;
}

/** Makes up a hand, for the welcome screen and for tests. */
export function poseHand({ x, y, angle = 0, shape = 'open', size = 0.2, id = 0, steady = true }: Posed): HandInput {
	const points = OPEN.map(([px, py, pz]) => ({ x: px, y: py, z: pz }));
	if (shape === 'fist') {
		for (const base of [5, 9, 13, 17]) {
			const k = points[base];
			points[base + 1] = { x: k.x, y: k.y + 0.12, z: -0.32 };
			points[base + 2] = { x: k.x, y: k.y - 0.22, z: -0.42 };
			points[base + 3] = { x: k.x, y: k.y - 0.36, z: -0.2 };
		}
		points[4] = { x: -0.1, y: 0.72, z: -0.5 };
	}
	if (shape === 'pinch') {
		points[6] = { x: -0.42, y: 1.28, z: -0.12 };
		points[7] = { x: -0.56, y: 1.32, z: -0.32 };
		points[8] = { x: -0.66, y: 1.2, z: -0.44 };
		points[3] = { x: -0.62, y: 0.84, z: -0.2 };
		points[4] = { x: -0.67, y: 1.12, z: -0.42 };
	}
	const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
	const joints: V3[] = points.map((p) => {
		const [dx, dy] = [p.x * size, (p.y - 1) * size];
		return { x: x + dx * cos - dy * sin, y: y + dx * sin + dy * cos, z: p.z * size };
	});
	const folded = shape === 'fist' ? 0 : 1;
	return {
		id, joints, size, steady,
		pinch: { x: (joints[4].x + joints[8].x) / 2, y: (joints[4].y + joints[8].y) / 2 },
		pinching: shape === 'pinch',
		closeness: shape === 'pinch' ? 1 : 0.1,
		fist: shape === 'fist',
		straight: [1, folded, folded, folded, folded],
		roll: angle + Math.PI / 2
	};
}

/** Seconds before the welcome screen starts over with a new lump. */
export const DEMO_SECONDS = 15;

/** Shapes the turning clay like a potter, behind the welcome screen. `x` is where the middle of the clay is. */
export function demoHand(time: number, x: number): HandInput | null {
	const t = time % DEMO_SECONDS;
	if (t < 0.8 || t > 13.5) return null;
	const smooth = (a: number, b: number) => {
		const s = clamp((t - a) / (b - a), 0, 1);
		return s * s * (3 - 2 * s);
	};
	// In to the waist, slowly up and out along the neck, then away.
	const reach = 0.62 - 0.33 * smooth(1.2, 4) + 0.03 * smooth(5, 9) + 0.36 * smooth(11.5, 13.2);
	const rise = -0.02 + 0.13 * smooth(4.5, 10);
	return poseHand({ x: x + reach, y: rise, angle: 1.3 });
}
