import type { Point } from './types.ts';

export interface SmoothingOptions {
  /** Lower is steadier at rest, but slower to start moving. Hz. */
  minCutoff: number;
  /** Higher follows fast movement more closely. */
  beta: number;
}

const alpha = (cutoff: number, dt: number) => 1 / (1 + 1 / (2 * Math.PI * cutoff * dt));

/**
 * One Euro filter over a set of joints: heavy smoothing when still, almost none when moving fast.
 * Speed is measured in hand sizes per second, so near and distant hands feel the same.
 */
export class JointFilter {
  private value: Point[] | null = null;
  private speed: Point[] = [];

  update(input: Point[], dt: number, handSize: number, { minCutoff, beta }: SmoothingOptions): Point[] {
    const previous = this.value;
    if (!previous || dt <= 0) {
      this.value ??= input.map((p) => ({ ...p }));
      this.speed = input.map(() => ({ x: 0, y: 0, z: 0 }));
      return this.value;
    }
    const speedAlpha = alpha(1, dt);
    const axis = (now: number, before: number, joint: Point, key: keyof Point) => {
      joint[key] += speedAlpha * ((now - before) / dt - joint[key]);
      const cutoff = minCutoff + beta * (Math.abs(joint[key]) / Math.max(handSize, 1e-6));
      return before + alpha(cutoff, dt) * (now - before);
    };
    this.value = input.map((p, i) => ({
      x: axis(p.x, previous[i].x, this.speed[i], 'x'),
      y: axis(p.y, previous[i].y, this.speed[i], 'y'),
      z: axis(p.z, previous[i].z, this.speed[i], 'z'),
    }));
    return this.value;
  }
}
