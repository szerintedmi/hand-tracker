import { screenSize } from '../geometry.ts';
import type { RawHand } from '../types.ts';

/** A part of the frame to look at, as 0–1 fractions. */
export interface Region {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const WHOLE: Region = { x: 0, y: 0, width: 1, height: 1 };

const tile = (x: number, y: number, width: number, height: number): Region => ({ x, y, width, height });

/** Everywhere a new hand might be, at three zoom levels. Tiles overlap so none falls down a seam. */
const SEARCH: Region[] = [
  WHOLE,
  tile(0, 0, 0.4, 0.6),
  tile(0.6, 0.4, 0.4, 0.6),
  tile(0, 0, 0.5625, 1),
  tile(0.3, 0, 0.4, 0.6),
  tile(0, 0.4, 0.4, 0.6),
  tile(0.4375, 0, 0.5625, 1),
  tile(0.6, 0, 0.4, 0.6),
  tile(0.3, 0.4, 0.4, 0.6),
];
const SEARCHES_PER_FRAME = 2;

/** How many frames to keep watching the spot where a hand went missing. */
const PATIENCE = 6;

/** Crop height around a hand, in palm lengths: room for the whole hand plus a frame's movement. */
const CROP = 6;
/** Hands close together share a crop, as long as it stays below this many palm lengths. */
const SHARED_CROP = 9;

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
  palm: number;
}

interface Sighting {
  box: Box;
  misses: number;
}

/**
 * The palm finder shrinks whatever it sees to 192×192, so distant hands vanish in a full frame.
 * This keeps a close-up on every known hand and sweeps the rest of the frame for new ones.
 */
export class RegionPlanner {
  private sightings: Sighting[] = [];
  private handCount = 0;
  private cursor = 0;

  constructor(private maxHands: number) {}

  /** Tells the planner what the last frame contained. */
  observe(hands: RawHand[], aspect: number) {
    const found = hands.map(({ landmarks }): Sighting => {
      // Work in picture heights, so that a square is square.
      const xs = landmarks.map((p) => p.x * aspect);
      const ys = landmarks.map((p) => p.y);
      const palm = screenSize(landmarks, aspect);
      const extent = { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys), palm };
      return { box: around(extent, palm * CROP), misses: 0 };
    });
    const missing = this.sightings
      .filter((old) => old.misses < PATIENCE && !found.some((now) => sameSpot(old.box, now.box)))
      .map((old) => ({ ...old, misses: old.misses + 1 }));
    this.sightings = [...found, ...missing];
    this.handCount = hands.length;
  }

  /** Regions to look at in the next frame. */
  plan(aspect: number): Region[] {
    const regions = shareCrops(this.sightings.map((s) => s.box)).map((box) => {
      const left = Math.max(0, box.left / aspect);
      const top = Math.max(0, box.top);
      return tile(left, top, Math.min(1, box.right / aspect) - left, Math.min(1, box.bottom) - top);
    });
    if (this.handCount < this.maxHands) {
      for (let i = 0; i < SEARCHES_PER_FRAME; i++) regions.push(SEARCH[this.cursor++ % SEARCH.length]);
    }
    return regions;
  }
}

/** True if two boxes are centred within about a palm and a half of each other. */
const sameSpot = (a: Box, b: Box) =>
  Math.hypot(a.left + a.right - b.left - b.right, a.top + a.bottom - b.top - b.bottom) / 2 < Math.max(a.palm, b.palm) * 1.5;

function shareCrops(boxes: Box[]): Box[] {
  const shared: Box[] = [];
  for (const box of boxes) {
    const near = shared.findIndex((other) => {
      const both = union(box, other);
      return Math.max(both.right - both.left, both.bottom - both.top) < both.palm * SHARED_CROP;
    });
    if (near < 0) shared.push(box);
    else shared[near] = union(box, shared[near]);
  }
  return shared;
}

const union = (a: Box, b: Box): Box => ({
  left: Math.min(a.left, b.left),
  top: Math.min(a.top, b.top),
  right: Math.max(a.right, b.right),
  bottom: Math.max(a.bottom, b.bottom),
  palm: Math.min(a.palm, b.palm),
});

const around = (box: Box, side: number): Box => {
  const x = (box.left + box.right) / 2;
  const y = (box.top + box.bottom) / 2;
  return { left: x - side / 2, right: x + side / 2, top: y - side / 2, bottom: y + side / 2, palm: box.palm };
};
