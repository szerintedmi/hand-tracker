import { expect, test } from 'bun:test';
import { PoseLibrary } from '@hand-tracker/core';
import { HandSet } from '../../../packages/core/src/hands.ts';
import { DEFAULT_PINCH } from '../../../packages/core/src/pinch.ts';
import { rawHand } from '../../../packages/core/test/hand.ts';
import { handInputs } from '../src/lib/sculpt/input.ts';

/** What the sculptor gets for a hand seen by the camera, in a square picture and window. */
function seen(x: number, y: number, over: Parameters<typeof rawHand>[2] = {}) {
	const set = new HandSet({ mirror: true, smoothing: { minCutoff: 1, beta: 0 }, holdMs: 200, gestureMs: 0, poses: new PoseLibrary(), pinch: DEFAULT_PINCH });
	for (let i = 0; i < 4; i++) set.update([rawHand(x, y, over)], i * 33, 1);
	return handInputs({ timestamp: 0, hands: set.hands, bodies: [], aspect: 1 }, 1)[0];
}

test('places a hand as in a mirror, with y up', () => {
	const hand = seen(0.2, 0.3);
	expect(hand.joints[0].x).toBeGreaterThan(0.25);
	expect(hand.joints[0].y).toBeGreaterThan(0.15);
	// The fingers point up, and so does the wrist.
	expect(hand.joints[12].y).toBeGreaterThan(hand.joints[0].y);
	expect(hand.roll).toBeCloseTo(Math.PI / 2, 1);
	expect(hand.straight.slice(1).every((s) => s > 0.9)).toBe(true);
});

test('recognises a pinch and a fist', () => {
	const pinch = seen(0.5, 0.5, { shape: 'pinch' });
	expect(pinch.pinching).toBe(true);
	expect(pinch.pinch.x).toBeCloseTo(pinch.joints[8].x, 3);
	const fist = seen(0.5, 0.5, { shape: 'fist', gesture: 'Closed_Fist' });
	expect(fist.fist).toBe(true);
	// Curled fingers come towards the camera, which is deeper into the scene.
	expect(fist.joints[10].z).toBeLessThan(fist.joints[9].z);
});
