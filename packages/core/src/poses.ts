import { cross, distance, dot, normalise, palmLength, sub } from './geometry.ts';
import type { Hand, Point, Side } from './types.ts';

export interface Pose {
  name: string;
  /** Recorded examples, each a flat list of 21 × (x, y, z) in hand-relative units. */
  samples: number[][];
}

/**
 * Describes the shape of a hand independently of where it is, how big it is, which way it
 * points and whether it is a left or right hand. A thumbs-up and a thumbs-down are therefore
 * the same shape; use the built-in gestures when direction matters.
 */
export function describeShape(world: Point[], side: Side): number[] {
  const up = normalise(sub(world[9], world[0]));
  const towardsPinky = sub(world[17], world[5]);
  const across = normalise(sub(towardsPinky, scale(up, dot(towardsPinky, up))));
  const out = cross(across, up);
  const flip = side === 'left' ? -1 : 1;
  const size = palmLength(world) || 1;
  return world.flatMap((p) => {
    const v = sub(p, world[0]);
    return [dot(v, across) / size, dot(v, up) / size, (flip * dot(v, out)) / size];
  });
}

const scale = (p: Point, k: number): Point => ({ x: p.x * k, y: p.y * k, z: p.z * k });

function shapeDistance(a: number[], b: number[]): number {
  let sum = 0;
  for (let i = 0; i < a.length; i += 3) {
    sum += distance({ x: a[i], y: a[i + 1], z: a[i + 2] }, { x: b[i], y: b[i + 1], z: b[i + 2] });
  }
  return sum / (a.length / 3);
}

/** Custom hand poses, taught by example rather than by training a model. Plain JSON in and out. */
export class PoseLibrary {
  private poses = new Map<string, Pose>();

  /** @param threshold Largest mean joint error that still counts as a match, in palm lengths. */
  constructor(
    poses: Pose[] = [],
    public threshold = 0.18,
  ) {
    for (const pose of poses) this.poses.set(pose.name, structuredClone(pose));
  }

  /** Adds the hand's current shape as an example of `name`, creating the pose if needed. */
  addSample(name: string, hand: Pick<Hand, 'world' | 'side'>) {
    const pose = this.poses.get(name) ?? { name, samples: [] };
    pose.samples.push(describeShape(hand.world, hand.side));
    this.poses.set(name, pose);
  }

  remove(name: string) {
    this.poses.delete(name);
  }

  match(world: Point[], side: Side): string | null {
    if (this.poses.size === 0) return null;
    const shape = describeShape(world, side);
    let best: string | null = null;
    let bestDistance = this.threshold;
    for (const { name, samples } of this.poses.values()) {
      for (const sample of samples) {
        const d = shapeDistance(shape, sample);
        if (d < bestDistance) [best, bestDistance] = [name, d];
      }
    }
    return best;
  }

  toJSON(): Pose[] {
    return [...this.poses.values()];
  }
}
