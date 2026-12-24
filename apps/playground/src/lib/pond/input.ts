import { TIPS, type Frame, type Hand, type Point } from '@hand-tracker/core';
import type { Pointer } from './pond.ts';

/** The camera picture is enlarged a little past the window, so hands can reach the edges without leaving its view. */
const REACH = 1.12;

/** Size of the camera picture relative to the window, so that it fills it. 1 is an exact fit. */
export function coverScale(window: number, video: number) {
	const height = REACH * Math.max(1, window / video);
	return { x: (height * video) / window, y: height };
}

const FINGERTIPS = ['index', 'middle', 'ring', 'pinky'] as const;
/** How straight a finger must be to pluck. */
const STRAIGHT = 0.6;

const KNUCKLES = [5, 9, 13, 17];

/** Joints outside the camera's picture are the model's guess. */
function viewOf(landmarks: Point[]): Pointer['view'] {
	const inside = ({ x, y }: Point) => x > 0.01 && x < 0.99 && y > 0.01 && y < 0.99;
	if (!KNUCKLES.every((joint) => inside(landmarks[joint]))) return 'edge';
	return landmarks.every(inside) ? 'whole' : 'part';
}

/** Describes hands in the pond's units. `window` is its width divided by its height. */
export function handPointers(frame: Frame, window: number): Pointer[] {
	const cover = coverScale(window, frame.aspect);
	const place = (p: { x: number; y: number }) => ({
		x: (p.x - 0.5) * cover.x * window,
		y: 0.5 + (p.y - 0.5) * cover.y
	});
	return frame.hands.map((hand: Hand) => {
		const { landmarks, pinch, fingers, gesture, visible } = hand;
		const [wrist, knuckle] = [landmarks[0], landmarks[9]];
		// With the fingertips nearly together, the hand is about to pinch, not to pluck.
		const reaching = visible && pinch.strength < 0.75;
		// Between the wrist and the knuckles, which is where a closed hand appears to hold things.
		const middle = (axis: 'x' | 'y') => [0, 5, 9, 13, 17].reduce((sum, joint) => sum + landmarks[joint][axis], 0) / 5;
		return {
			id: hand.id,
			...place(pinch),
			down: pinch.active,
			firmness: pinch.strength,
			speed: Math.hypot(hand.velocity.x * cover.x * window, hand.velocity.y * cover.y),
			certain: false,
			view: viewOf(landmarks),
			steady: visible && (!pinch.active || pinch.touching),
			tips: FINGERTIPS.map((finger) => (reaching && fingers[finger] > STRAIGHT ? place(landmarks[TIPS[finger]]) : null)),
			roll: Math.atan2(knuckle.y - wrist.y, (knuckle.x - wrist.x) * frame.aspect),
			// Stays true while a hand that dropped out is waited for, so a missed frame doesn't end it.
			fist: gesture === 'Closed_Fist',
			palm: place({ x: middle('x'), y: middle('y') })
		};
	});
}
