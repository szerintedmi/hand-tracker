import { expect, test } from 'bun:test';
import { poseHand, type Posed } from '../src/lib/sculpt/demo.ts';
import { len } from '../src/lib/sculpt/math.ts';
import { Sculptor, type MouseInput, type SculptEvent } from '../src/lib/sculpt/sculptor.ts';
import { CELL, HALF, N } from '../src/lib/sculpt/volume.ts';

const ASPECT = 1.6;

function studio(press?: (x: number, y: number) => boolean) {
	const events = new Set<SculptEvent>();
	const sculptor = new Sculptor((event) => events.add(event), press);
	const fresh = sculptor.volume.save();
	/** Moves hands from one pose to another. Numbers in between are blended. */
	const act = (seconds: number, from: Posed[], to: Posed[] = from) => {
		const frames = Math.round(seconds * 60);
		for (let i = 1; i <= frames; i++) {
			const t = i / frames;
			const mix = (a = 0, b = a) => a + (b - a) * t;
			const hands = from.map((a, k) =>
				poseHand({ ...a, id: k, x: mix(a.x, to[k].x), y: mix(a.y, to[k].y), angle: mix(a.angle, to[k].angle), size: mix(a.size ?? 0.2, to[k].size ?? a.size ?? 0.2) })
			);
			sculptor.update(hands, [], 1 / 60, ASPECT);
		}
	};
	const mouse = (seconds: number, mice: MouseInput[]) => {
		for (let i = 0; i < seconds * 60; i++) sculptor.update([], mice, 1 / 60, ASPECT);
	};
	const changed = () => sculptor.volume.save().some((d, i) => Math.abs(d - fresh[i]) > 600);
	/** How far the clay reaches to the right. */
	const right = () => {
		const cell = sculptor.volume.field.reduce((most, d, i) => (d < 0 ? Math.max(most, i % N) : most), 0);
		return (cell + 1) * CELL - HALF;
	};
	return { sculptor, events, act, mouse, changed, right };
}

/** Fingers pointing left, towards the clay. */
const FROM_RIGHT = 1.4;

test('an open hand pushes the side of the clay in', () => {
	const { act, events, sculptor } = studio();
	// Where the middle finger lands.
	const right = () => sculptor.volume.look({ x: 3, y: 0, z: 0 }, { x: -1, y: 0, z: 0 }).at.x;
	const before = right();
	act(0.5, [{ x: 0.6, y: 0, angle: FROM_RIGHT }]);
	act(1, [{ x: 0.6, y: 0, angle: FROM_RIGHT }], [{ x: 0.3, y: 0, angle: FROM_RIGHT }]);
	act(0.5, [{ x: 0.3, y: 0, angle: FROM_RIGHT }]);
	expect(events.has('pressed')).toBe(true);
	expect(right()).toBeLessThan(before - 0.05);
	sculptor.undo();
	expect(right()).toBeCloseTo(before, 2);
});

test('reaching towards the screen pushes the front in, from any distance to the camera', () => {
	for (const size of [0.1, 0.3]) {
		const { act, sculptor } = studio();
		const front = () => sculptor.volume.look({ x: 0, y: 0, z: 3 }, { x: 0, y: 0, z: -1 }).at.z;
		const before = front();
		// Appears in front of the clay, waits, then reaches forward.
		act(0.6, [{ x: 0, y: -0.05, size }]);
		const waited = front();
		act(0.5, [{ x: 0, y: -0.05, size }], [{ x: 0, y: -0.05, size: size * 1.2 }]);
		act(0.6, [{ x: 0, y: -0.05, size: size * 1.2 }]);
		expect(waited).toBeCloseTo(before, 2);
		expect(front()).toBeLessThan(waited - 0.04);
	}
});

test('a pinch on the clay pulls it out', () => {
	const { act, right, events } = studio();
	const before = right();
	// The fingertips of this hand meet a little to the left of its knuckles.
	act(0.3, [{ x: 0.62, y: 0.2 }]);
	act(0.3, [{ x: 0.33, y: -0.03, shape: 'pinch' }]);
	act(0.8, [{ x: 0.33, y: -0.03, shape: 'pinch' }], [{ x: 0.52, y: -0.03, shape: 'pinch' }]);
	expect(events.has('pulled')).toBe(true);
	expect(events.has('added')).toBe(false);
	expect(right()).toBeGreaterThan(before + 0.2);
});

test('a pinch in the air grows new clay, which flies on when let go', () => {
	const { act, sculptor, events } = studio();
	const before = sculptor.volume.amount();
	act(0.3, [{ x: 0.7, y: 0.2 }]);
	act(1.5, [{ x: 0.7, y: 0.2, shape: 'pinch' }]);
	expect(sculptor.lumps).toHaveLength(1);
	expect(sculptor.lumps[0].radius).toBeGreaterThan(0.2);
	act(1.5, [{ x: 0.7, y: 0.2 }]);
	expect(sculptor.lumps).toHaveLength(0);
	expect(events.has('added')).toBe(true);
	expect(sculptor.volume.amount()).toBeGreaterThan(before * 1.03);
});

test('a brief pinch in the air makes nothing', () => {
	const { act, sculptor, events } = studio();
	act(0.3, [{ x: 0.7, y: 0.2 }]);
	act(0.25, [{ x: 0.7, y: 0.2, shape: 'pinch' }]);
	act(1, [{ x: 0.7, y: 0.2 }]);
	expect(events.has('added')).toBe(false);
	expect(sculptor.lumps).toHaveLength(0);
});

test('one fist turns the clay without marking it', () => {
	const { act, sculptor, changed } = studio();
	act(0.3, [{ x: 0.7, y: 0 }]);
	act(0.6, [{ x: 0.7, y: 0, shape: 'fist' }], [{ x: 0.9, y: 0, shape: 'fist' }]);
	expect(sculptor.turned.y).toBeGreaterThan(0.15);
	expect(len(sculptor.position)).toBe(0);
	expect(changed()).toBe(false);
});

test('two fists carry and resize it', () => {
	const { act, sculptor, events, changed } = studio();
	act(0.3, [{ x: -0.6, y: 0 }, { x: 0.6, y: 0 }]);
	act(1, [{ x: -0.6, y: 0, shape: 'fist' }, { x: 0.6, y: 0, shape: 'fist' }], [{ x: -0.7, y: 0.1, shape: 'fist' }, { x: 0.8, y: 0.1, shape: 'fist' }]);
	expect(sculptor.scale).toBeGreaterThan(1.1);
	expect(sculptor.position.y).toBeGreaterThan(0.15);
	expect(events.has('lifted')).toBe(true);
	expect(changed()).toBe(false);
});

test('a hand that arrives pinched does nothing until it opens', () => {
	const { act, sculptor, changed } = studio();
	act(1, [{ x: 0.7, y: 0.2, shape: 'pinch' }]);
	expect(sculptor.waiting).toBe(true);
	expect(sculptor.lumps).toHaveLength(0);
	expect(changed()).toBe(false);
});

test('nothing moves while a hand is lost', () => {
	const { act, sculptor, changed } = studio();
	act(0.3, [{ x: 0.7, y: 0 }]);
	act(0.5, [{ x: 0.7, y: 0, steady: false }], [{ x: 0.2, y: 0, steady: false }]);
	expect(changed()).toBe(false);
	expect(sculptor.hands[0].shown).toBeLessThan(0.6);
});

test('a pinch on a button is used up by it', () => {
	let presses = 0;
	const { act, sculptor } = studio(() => ++presses > 0);
	act(0.3, [{ x: 0.7, y: 0.2 }]);
	act(1, [{ x: 0.7, y: 0.2, shape: 'pinch' }]);
	expect(presses).toBe(1);
	expect(sculptor.lumps).toHaveLength(0);
});

test('a turning lump is shaped evenly all the way round', () => {
	const { act, sculptor } = studio();
	sculptor.spinning = true;
	act(0.5, [{ x: 0.6, y: 0, angle: FROM_RIGHT }]);
	act(1, [{ x: 0.6, y: 0, angle: FROM_RIGHT }], [{ x: 0.33, y: 0, angle: FROM_RIGHT }]);
	act(6, [{ x: 0.33, y: 0, angle: FROM_RIGHT }]);
	const reach = [0, 1, 2, 3, 4, 5].map((i) => {
		const [x, z] = [Math.cos(i), Math.sin(i)];
		const { at } = sculptor.volume.look({ x: x * 3, y: 0.08, z: z * 3 }, { x: -x, y: 0, z: -z });
		return Math.hypot(at.x, at.z);
	});
	expect(Math.max(...reach)).toBeLessThan(0.66);
	expect(Math.max(...reach) - Math.min(...reach)).toBeLessThan(0.08);
});

test('works with a mouse', () => {
	const { mouse, sculptor, events, right } = studio();
	mouse(0.1, [{ id: 1, x: 0.6, y: 0, button: 'main' }]);
	mouse(0.2, [{ id: 1, x: 0.7, y: 0, button: 'main' }]);
	mouse(0.1, []);
	expect(sculptor.turned.y).toBeGreaterThan(0.1);
	expect(sculptor.canUndo).toBe(false);
	sculptor.open(null);
	const before = right();
	mouse(0.1, [{ id: 1, x: 0.21, y: 0, button: 'main' }]);
	mouse(0.6, [{ id: 1, x: 0.38, y: 0, button: 'main' }]);
	mouse(1, []);
	expect(right()).toBeGreaterThan(before + 0.15);
	expect(events.has('pulled')).toBe(true);
	mouse(0.5, [{ id: 1, x: 0, y: 0, button: 'press' }]);
	expect(events.has('pressed')).toBe(true);
});
