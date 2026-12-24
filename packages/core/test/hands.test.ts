import { describe, expect, test } from 'bun:test';
import { HandSet, dropDuplicates, type HandSetOptions } from '../src/hands.ts';
import { DEFAULT_PINCH } from '../src/pinch.ts';
import { replayPinches, PoseLibrary } from '../src/index.ts';
import { rawHand } from './hand.ts';

const make = (over: Partial<HandSetOptions> = {}) =>
  new HandSet({
    mirror: false,
    smoothing: { minCutoff: 1.5, beta: 1.2 },
    holdMs: 200,
    gestureMs: 80,
    poses: new PoseLibrary(),
    pinch: DEFAULT_PINCH,
    ...over,
  });

const types = (changes: { type: string }[]) => changes.map((c) => c.type);

describe('identity', () => {
  test('ids follow hands, whatever order they are detected in', () => {
    const set = make();
    for (let i = 0; i < 30; i++) {
      const a = rawHand(0.2 + i * 0.005, 0.5);
      const b = rawHand(0.8 - i * 0.005, 0.5, { side: 'left' });
      set.update(i % 2 ? [a, b] : [b, a], 1000 + i * 33, 1);
      if (i === 0) expect(set.hands).toHaveLength(2);
    }
    expect(set.hands.map((h) => h.id).sort()).toEqual([1, 2]);
    expect(set.hands.find((h) => h.side === 'right')!.palm.x).toBeLessThan(0.5);
  });

  test('ten hands stay ten hands', () => {
    const set = make();
    const row = (t: number) => Array.from({ length: 10 }, (_, i) => rawHand(0.2 + (i % 5) * 0.4 + t, i < 5 ? 0.4 : 0.9));
    for (let i = 0; i < 10; i++) set.update(row(i * 0.01), i * 33, 1);
    expect(set.hands.map((h) => h.id).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  test('a brief miss keeps the hand, a long one ends it', () => {
    const set = make();
    expect(types(set.update([rawHand(0.5, 0.5)], 0, 1))).toEqual(['handenter']);
    expect(set.update([], 100, 1)).toEqual([]);
    expect(set.hands[0].visible).toBe(false);
    set.update([rawHand(0.5, 0.5)], 150, 1);
    expect(set.hands[0]).toMatchObject({ id: 1, visible: true });
    expect(types(set.update([], 400, 1))).toEqual(['handleave']);
    expect(set.hands).toEqual([]);
  });

  test('one stray left/right mistake does not flip the hand', () => {
    const set = make();
    for (let i = 0; i < 5; i++) set.update([rawHand(0.5, 0.5)], i * 33, 1);
    set.update([rawHand(0.5, 0.5, { side: 'left' })], 200, 1);
    expect(set.hands[0].side).toBe('right');
  });

  test('duplicates of one hand are dropped, neighbours are kept', () => {
    const kept = dropDuplicates([rawHand(0.5, 0.5), rawHand(0.505, 0.5), rawHand(0.7, 0.5)], 1);
    expect(kept).toHaveLength(2);
  });
});

describe('meaning', () => {
  test('pinch starts, survives a small wobble, and ends', () => {
    const set = make();
    set.update([rawHand(0.5, 0.5)], 0, 1);
    const seen: string[] = [];
    for (let i = 1; i < 15; i++) seen.push(...types(set.update([rawHand(0.5, 0.5, { shape: 'pinch' })], i * 33, 1)));
    for (let i = 15; i < 40; i++) seen.push(...types(set.update([rawHand(0.5, 0.5)], i * 33, 1)));
    expect(seen).toEqual(['pinchstart', 'pinchend']);
  });

  test('a pinch survives depth noise and a bad frame', () => {
    const set = make();
    const pinch = () => rawHand(0.5, 0.5, { shape: 'pinch' });
    const seen: string[] = [];
    for (let i = 0; i < 60; i++) {
      const hand = i % 10 === 5 ? rawHand(0.5, 0.5) : pinch();
      if (i % 3 === 0) hand.world[4] = { ...hand.world[4], z: hand.world[4].z + 0.05 };
      seen.push(...types(set.update([hand], i * 33, 1)));
    }
    expect(seen).toEqual(['handenter', 'pinchstart']);
  });

  test('a pinch starts even when the model gets its depth badly wrong', () => {
    const set = make();
    const hand = rawHand(0.5, 0.5, { shape: 'pinch' });
    hand.world[4] = { ...hand.world[4], z: 0.06 };
    set.update([hand], 0, 1);
    expect(set.hands[0].pinch.active).toBe(true);
  });

  test('replay tells a lost hand from a misread pinch', () => {
    const frames = Array.from({ length: 60 }, (_, i) => ({
      timestamp: i * 33,
      aspect: 1,
      hands: i >= 30 && i < 45 ? [] : [rawHand(0.5, 0.5, { shape: 'pinch' })],
    }));
    const steps = [{ instruction: 'Pinch', pinching: true, start: 0, end: 60 * 33 }];
    const [result] = replayPinches({ version: 1, range: 'near', steps, frames }, {
      mirror: false, smoothing: { minCutoff: 1.5, beta: 1.2 }, holdMs: 300, gestureMs: 80, poses: new PoseLibrary(), pinch: DEFAULT_PINCH,
    });
    expect(result.seen).toBeCloseTo(0.5, 1);
    expect(result.slips).toBe(1);
  });

  test('a hand that vanishes mid-pinch ends the pinch first', () => {
    const set = make();
    set.update([rawHand(0.5, 0.5, { shape: 'pinch' })], 0, 1);
    expect(types(set.update([], 500, 1))).toEqual(['pinchend', 'handleave']);
  });

  test('a gesture is reported only once held', () => {
    const set = make();
    const fist = () => rawHand(0.5, 0.5, { shape: 'fist', gesture: 'Closed_Fist' });
    set.update([rawHand(0.5, 0.5)], 0, 1);
    expect(set.update([fist()], 33, 1)).toEqual([]);
    expect(set.update([rawHand(0.5, 0.5)], 66, 1)).toEqual([]);
    set.update([fist()], 100, 1);
    expect(types(set.update([fist()], 200, 1))).toEqual(['gesture']);
    expect(set.hands[0].gesture).toBe('Closed_Fist');
  });

  test('fingers read straight when open and curled in a fist', () => {
    const set = make();
    set.update([rawHand(0.3, 0.5), rawHand(0.8, 0.5, { shape: 'fist' })], 0, 1);
    const [open, fist] = set.hands;
    for (const finger of ['index', 'middle', 'ring', 'pinky'] as const) {
      expect(open.fingers[finger]).toBeGreaterThan(0.9);
      expect(fist.fingers[finger]).toBeLessThan(0.1);
    }
  });

  test('mirroring flips position but not which hand it is', () => {
    const set = make({ mirror: true });
    set.update([rawHand(0.2, 0.5)], 0, 1);
    expect(set.hands[0].side).toBe('right');
    expect(set.hands[0].landmarks[0].x).toBeCloseTo(0.8);
  });
});

test('smoothing steadies a still hand but keeps up with a fast one', () => {
  const still = make();
  const xs: number[] = [];
  for (let i = 0; i < 60; i++) {
    still.update([rawHand(0.5 + (i % 2 ? 0.002 : -0.002), 0.5)], i * 33, 1);
    if (i > 30) xs.push(still.hands[0].landmarks[8].x);
  }
  expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(0.002);

  const fast = make();
  for (let i = 0; i < 20; i++) fast.update([rawHand(0.1 + i * 0.04, 0.5)], i * 33, 1);
  expect(Math.abs(fast.hands[0].landmarks[0].x - (0.1 + 19 * 0.04))).toBeLessThan(0.02);
});
