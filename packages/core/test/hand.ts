import type { Point, RawHand, Side } from '../src/index.ts';

/** Flat, open right hand seen from the back, wrist at the origin, in metres. y points down. */
const OPEN: [number, number][] = [
  [0, 0],
  [-0.03, -0.02], [-0.05, -0.04], [-0.065, -0.06], [-0.08, -0.08],
  [-0.025, -0.09], [-0.028, -0.125], [-0.03, -0.147], [-0.031, -0.168],
  [0, -0.093], [0, -0.133], [0, -0.158], [0, -0.18],
  [0.02, -0.087], [0.023, -0.123], [0.025, -0.147], [0.026, -0.168],
  [0.038, -0.076], [0.046, -0.1], [0.05, -0.117], [0.054, -0.134],
];

export function joints(shape: 'open' | 'fist' | 'pinch' = 'open', side: Side = 'right'): Point[] {
  const points = OPEN.map(([x, y]) => ({ x, y, z: 0 }));
  if (shape === 'fist') {
    for (const base of [5, 9, 13, 17]) {
      const k = points[base];
      points[base + 1] = { x: k.x, y: k.y - 0.01, z: -0.03 };
      points[base + 2] = { x: k.x, y: k.y + 0.02, z: -0.035 };
      points[base + 3] = { x: k.x, y: k.y + 0.035, z: -0.02 };
    }
  }
  if (shape === 'pinch') points[4] = { ...points[8] };
  return side === 'left' ? points.map((p) => ({ ...p, x: -p.x })) : points;
}

/** A detected hand with its wrist at (x, y) in a square picture. */
export function rawHand(x: number, y: number, over: Partial<RawHand> & { shape?: 'open' | 'fist' | 'pinch' } = {}): RawHand {
  const { shape, ...rest } = over;
  const world = joints(shape, over.side);
  return {
    world,
    landmarks: world.map((p) => ({ x: x + p.x, y: y + p.y, z: p.z })),
    side: 'right',
    sideScore: 0.95,
    gesture: null,
    ...rest,
  };
}
