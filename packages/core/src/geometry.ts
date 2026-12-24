import { JOINTS } from './skeleton.ts';
import { FINGERS, type Finger, type Point } from './types.ts';

export const sub = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
export const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y + a.z * b.z;
export const length = (a: Point) => Math.hypot(a.x, a.y, a.z);
export const distance = (a: Point, b: Point) => length(sub(a, b));
export const cross = (a: Point, b: Point): Point => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});
export const normalise = (a: Point): Point => {
  const l = length(a) || 1;
  return { x: a.x / l, y: a.y / l, z: a.z / l };
};
export const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** Wrist to middle knuckle: the most rigid length in the hand, so it makes a good ruler. */
export const palmLength = (joints: Point[]) => distance(joints[0], joints[9]);

export const palmCentre = (joints: Point[]) => ({
  x: (joints[0].x + joints[5].x + joints[17].x) / 3,
  y: (joints[0].y + joints[5].y + joints[17].y) / 3,
});

/** Palm length on screen as a fraction of picture height. Uses depth, so tilting the hand barely changes it. */
export const screenSize = (joints: Point[], aspect: number) => {
  const d = sub(joints[9], joints[0]);
  return Math.hypot(d.x * aspect, d.y, d.z * aspect);
};

/** Mean joint-to-joint distance between two hands, in picture heights. */
export const handDistance = (a: Point[], b: Point[], aspect: number) =>
  a.reduce((sum, p, i) => sum + Math.hypot((p.x - b[i].x) * aspect, p.y - b[i].y), 0) / a.length;

/** 0 curled to 1 straight per finger. */
export function fingerExtension(world: Point[]): Record<Finger, number> {
  const result = {} as Record<Finger, number>;
  for (const finger of FINGERS) {
    const [a, b, c, d] = JOINTS[finger].map((i) => world[i]);
    if (finger === 'thumb') {
      // Straight-line reach over length along the bones.
      const reach = distance(a, d) / (distance(a, b) + distance(b, c) + distance(c, d) || 1);
      result.thumb = clamp01((reach - 0.86) / 0.1);
    } else {
      // A curling fingertip comes back towards the wrist, past the finger's middle joint.
      const reach = distance(world[0], d) / (distance(world[0], b) || 1);
      result[finger] = clamp01((reach - 1) / 0.2);
    }
  }
  return result;
}
