import { FINGERS, JOINTS, PALM, type Finger, type Hand } from '@hand-tracker/core';

export const FINGER_COLOURS: Record<Finger, string> = {
	thumb: '#ffb21a',
	index: '#ff5f7e',
	middle: '#2fcfb4',
	ring: '#58a6ff',
	pinky: '#c78bff'
};

/** Draws one hand's skeleton, scaled to how large the hand appears. */
export function drawHand(ctx: CanvasRenderingContext2D, hand: Hand, width: number, height: number) {
	const at = (joint: number) => [hand.landmarks[joint].x * width, hand.landmarks[joint].y * height] as const;
	const unit = Math.max(1.5, hand.size * height * 0.06);

	ctx.save();
	ctx.globalAlpha = hand.visible ? 1 : 0.35;
	ctx.lineCap = ctx.lineJoin = 'round';

	ctx.beginPath();
	for (const joint of PALM) ctx.lineTo(...at(joint));
	ctx.closePath();
	ctx.fillStyle = 'rgb(255 255 255 / 0.22)';
	ctx.strokeStyle = '#fff';
	ctx.lineWidth = unit * 0.7;
	ctx.fill();
	ctx.stroke();

	for (const finger of FINGERS) {
		ctx.beginPath();
		for (const joint of JOINTS[finger]) ctx.lineTo(...at(joint));
		ctx.strokeStyle = FINGER_COLOURS[finger];
		ctx.lineWidth = unit * 1.6;
		ctx.stroke();
		ctx.fillStyle = '#fff';
		for (const joint of JOINTS[finger]) {
			ctx.beginPath();
			ctx.arc(...at(joint), unit * 0.5, 0, Math.PI * 2);
			ctx.fill();
		}
	}

	if (hand.pinch.active) {
		ctx.beginPath();
		ctx.arc(hand.pinch.x * width, hand.pinch.y * height, unit * 3, 0, Math.PI * 2);
		ctx.strokeStyle = '#fff';
		ctx.lineWidth = unit * 0.7;
		ctx.stroke();
	}
	ctx.restore();
}

/** Labels a hand, just below the wrist, with the number the side panel uses for it. */
export function drawHandNumber(ctx: CanvasRenderingContext2D, hand: Hand, width: number, height: number) {
	const [wrist, knuckle] = [hand.landmarks[0], hand.landmarks[9]];
	const radius = Math.min(14, Math.max(9, hand.size * height * 0.25));
	const dx = (wrist.x - knuckle.x) * width;
	const dy = (wrist.y - knuckle.y) * height;
	const away = (radius * 1.6) / (Math.hypot(dx, dy) || 1);
	const x = wrist.x * width + dx * away;
	const y = wrist.y * height + dy * away;
	ctx.beginPath();
	ctx.arc(x, y, radius, 0, Math.PI * 2);
	ctx.fillStyle = '#fff';
	ctx.fill();
	ctx.fillStyle = '#17332f';
	ctx.font = `600 ${radius * 1.1}px "Familjen Grotesk Variable", sans-serif`;
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	ctx.fillText(String(hand.id), x, y + 1);
}
