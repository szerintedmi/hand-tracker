import { FINGERS, type Frame } from '@hand-tracker/core';
import { coverScale } from '#lib/pond/input.ts';
import type { HandInput } from './sculptor.ts';

/** Describes tracked hands the way the sculptor wants them. `window` is its width divided by its height. */
export function handInputs(frame: Frame, window: number): HandInput[] {
	const cover = coverScale(window, frame.aspect);
	const across = cover.x * window;
	const place = (p: { x: number; y: number }) => ({ x: (p.x - 0.5) * across, y: (0.5 - p.y) * cover.y });
	return frame.hands.map((hand) => {
		// Nearer the camera is deeper into the scene, because you reach towards the screen.
		const joints = hand.landmarks.map((p) => ({ ...place(p), z: p.z * across }));
		const [wrist, knuckle] = [joints[0], joints[9]];
		return {
			id: hand.id,
			joints,
			pinch: place(hand.pinch),
			size: hand.size,
			pinching: hand.pinch.active,
			closeness: hand.pinch.strength,
			fist: hand.gesture === 'Closed_Fist',
			straight: FINGERS.map((finger) => hand.fingers[finger]),
			roll: Math.atan2(knuckle.y - wrist.y, knuckle.x - wrist.x),
			steady: hand.visible && (!hand.pinch.active || hand.pinch.touching)
		};
	});
}
