import { clamp01, screenSize } from './geometry.ts';
import type { Point } from './types.ts';

/** Gaps are between the thumb and index fingertips, in palm lengths. */
export interface PinchOptions {
  /** A pinch starts when the gap on screen is smaller than this. */
  closeGap: number;
  /** It may end once the gap on screen is larger than this. */
  openGap: number;
  /** How long the gap must stay open before the pinch ends, so a noisy frame doesn't break it. ms. */
  releaseMs: number;
}

/** Chosen by replaying recordings from the Pinch test page. Use `bun run pinch-report` to check any change. */
export const DEFAULT_PINCH: PinchOptions = { closeGap: 0.22, openGap: 0.35, releaseMs: 150 };

/**
 * Goes by the gap on screen, because the model's 3D gap can't be trusted for this: in test recordings
 * it read anywhere from 0.1 to 0.8 during real pinches, overlapping with fists.
 */
export class PinchDetector {
  active = false;
  /** Whether the tips are together right now, ignoring the grace period before a pinch ends. */
  touching = false;
  strength = 0;
  private openSince: number | null = null;

  update(landmarks: Point[], aspect: number, now: number, options: PinchOptions) {
    const [thumb, index] = [landmarks[4], landmarks[8]];
    const gap = Math.hypot((thumb.x - index.x) * aspect, thumb.y - index.y) / (screenSize(landmarks, aspect) || 1);
    this.strength = clamp01(1 - (gap - 0.1) / 0.8);
    if (!this.active) {
      this.active = gap < options.closeGap;
      this.openSince = null;
    } else if (gap <= options.openGap) {
      this.openSince = null;
    } else {
      this.openSince ??= now;
      if (now - this.openSince >= options.releaseMs) this.active = false;
    }
    this.touching = this.active && gap <= options.openGap;
  }
}
