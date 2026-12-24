import type { Finger } from './types.ts';

/** Joint indices, from wrist outwards, in MediaPipe order. */
export const WRIST = 0;

export const JOINTS: Record<Finger, readonly [number, number, number, number]> = {
  thumb: [1, 2, 3, 4],
  index: [5, 6, 7, 8],
  middle: [9, 10, 11, 12],
  ring: [13, 14, 15, 16],
  pinky: [17, 18, 19, 20],
};

export const TIPS: Record<Finger, number> = { thumb: 4, index: 8, middle: 12, ring: 16, pinky: 20 };

/** Outline of the palm, in drawing order. */
export const PALM = [0, 1, 5, 9, 13, 17] as const;
