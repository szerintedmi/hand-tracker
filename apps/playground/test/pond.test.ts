import { beforeEach, describe, expect, test } from 'bun:test';
import type { Vec } from '../src/lib/pond/geometry.ts';
import { middleOf, Pond, readSaved, type Pointer, type PondEvent } from '../src/lib/pond/pond.ts';

const DT = 1 / 60;
let events: PondEvent[];
let pond: Pond;
beforeEach(() => {
	events = [];
	pond = new Pond((event) => events.push(event));
});
const types = () => events.map((e) => e.type).filter((t) => t !== 'trace');

const hand = (at: Vec, over: Partial<Pointer> = {}): Pointer => ({
	id: 1, ...at, down: false, firmness: 1, speed: 0, certain: true, view: 'whole', steady: true, tips: [], roll: 0, fist: false, palm: at, ...over
});
const wait = (seconds: number, ...pointers: Pointer[]) => {
	for (let t = 0; t < seconds; t += DT) pond.update(pointers, DT, 0);
};
/** Shows an open hand for long enough to be listened to. */
const arrive = (at: Vec, id = 1) => wait(0.2, hand(at, { id, certain: false, firmness: 0.2 }));
function drag(points: Vec[], over: Partial<Pointer> = {}) {
	for (const p of points) pond.update([hand(p, { down: true, ...over })], DT, 5);
	pond.update([hand(points[points.length - 1], over)], DT, 5);
}
const circle = (r = 0.15) =>
	Array.from({ length: 60 }, (_, i) => ({ x: r * Math.sin((i / 59) * 6.28), y: 0.5 - r * Math.cos((i / 59) * 6.28) }));
const top = { x: 0, y: 0.35 };

test('drawing a circle adds a loop, and a tap adds a drop that remembers its beat', () => {
	drag(circle());
	expect(pond.shapes[0].kind).toBe('loop');
	drag([{ x: 0.5, y: 0.5 }, { x: 0.5, y: 0.5 }]);
	expect(pond.shapes[1]).toMatchObject({ kind: 'drop', offset: 5 });
});

test('drawing inside a loop starts a new shape instead of picking it up', () => {
	drag(circle(0.3));
	drag(circle(0.1));
	expect(pond.shapes).toHaveLength(2);
});

test('a position that can’t be trusted is left out of the line', () => {
	const stroke = circle();
	for (const [i, p] of stroke.entries()) {
		pond.update([hand(i === 30 ? { x: 3, y: 3 } : p, { down: true, steady: i !== 30 })], DT, 0);
	}
	pond.update([], DT, 0);
	expect(Math.max(...pond.shapes[0].points.map((p) => p.x))).toBeLessThan(0.2);
});

describe('with a loop', () => {
	beforeEach(() => {
		drag(circle());
		events = [];
	});
	const [loop] = [() => pond.shapes[0]];

	test('a tap on it changes the pattern', () => {
		drag([top, top, top]);
		expect(loop().pattern).toBe(1);
		expect(types()).toEqual(['pluck', 'repatterned']);
	});

	test('carrying moves it by exactly as much as the hand, once past the slack', () => {
		drag([top, { x: 0.1, y: 0.35 }, { x: 0.2, y: 0.45 }]);
		expect(middleOf(loop()).x).toBeCloseTo(0.2, 1);
		expect(middleOf(loop()).y).toBeCloseTo(0.6, 1);
		expect(types()).toEqual(['pluck', 'moved']);
		pond.undo();
		expect(middleOf(loop()).x).toBeCloseTo(0, 1);
	});

	test('a small turn of the wrist is ignored, and a large one changes the tone', () => {
		pond.update([hand(top, { down: true })], DT, 0);
		pond.update([hand(top, { down: true, roll: 0.2 })], DT, 0);
		expect(loop().tone).toBe(0.5);
		pond.update([hand(top, { down: true, roll: 0.8 })], DT, 0);
		expect(loop().tone).toBeGreaterThan(0.7);
		pond.update([hand(top, { roll: 0.8 })], DT, 0);
		expect(loop().pattern).toBe(0);
	});

	test('two hands stretch it, and one letting go doesn’t disturb it', () => {
		const [left, right] = [{ x: -0.15, y: 0.5 }, { x: 0.15, y: 0.5 }];
		pond.update([hand(left, { down: true })], DT, 0);
		pond.update([hand(left, { down: true }), hand(right, { id: 2, down: true })], DT, 0);
		const wide = [hand({ x: -0.3, y: 0.5 }, { down: true }), hand({ x: 0.3, y: 0.5 }, { id: 2, down: true })];
		pond.update(wide, DT, 0);
		expect(Math.max(...loop().points.map((p) => p.x))).toBeCloseTo(0.3, 1);
		pond.update([wide[0]], DT, 0);
		expect(Math.max(...loop().points.map((p) => p.x))).toBeCloseTo(0.3, 1);
		pond.update([], DT, 0);
		expect(loop().pattern).toBe(0);
		expect(types()).toEqual(['pluck', 'stretched', 'moved']);
	});

	test('a finger sweeping through plucks it, but a slow or jumping one doesn’t', () => {
		const sweep = (gap: number) => {
			events = [];
			for (let y = 0.35 - gap * 2.5; y < 0.35 + gap * 2.5; y += gap) pond.update([hand(top, { tips: [{ x: 0, y }] })], DT, 0);
			pond.update([], DT, 0);
			return types();
		};
		expect(sweep(0.02)).toEqual(['pluck']);
		expect(sweep(0.002)).toEqual([]);
		expect(sweep(0.5)).toEqual([]);
	});


	test('clearing while a hand holds a shape is safe', () => {
		pond.update([hand(top, { down: true })], DT, 0);
		pond.clear();
		wait(0.1, hand({ x: 0.3, y: 0.3 }, { down: true }));
		wait(1, hand({ x: 0.3, y: 0.3 }));
		expect(pond.shapes).toHaveLength(0);
		expect(pond.fading).toHaveLength(0);
	});

	test('survives saving, and rejects damaged saves', () => {
		const saved = JSON.stringify(pond.save());
		pond.reset(readSaved(saved));
		expect(pond.shapes).toHaveLength(1);
		expect(readSaved('{')).toEqual([]);
		expect(readSaved('{"a":1}')).toEqual([]);
		expect(readSaved('[{"kind":"loop"}, null]')).toEqual([]);
		expect(readSaved(saved.replace('"wood"', '"x"').replace('"bell"', '"x"'))).toEqual([]);
	});

	test('fit brings a lost shape back', () => {
		for (const p of loop().points) p.x += 5;
		pond.fit(1.5);
		expect(middleOf(loop()).x).toBeLessThan(0.75);
	});


	test('undoing a move keeps what the other hand drew meanwhile', () => {
		const held = hand(top, { down: true });
		pond.update([held], DT, 0);
		const line = Array.from({ length: 20 }, (_, i) => ({ x: 0.5, y: 0.3 + i * 0.02 }));
		for (const p of line) pond.update([held, hand(p, { id: 2, down: true })], DT, 0);
		pond.update([held], DT, 0);
		pond.update([hand({ x: 0.2, y: 0.35 }, { down: true })], DT, 0);
		pond.update([], DT, 0);
		pond.undo();
		expect(pond.shapes).toHaveLength(2);
		expect(middleOf(loop()).x).toBeCloseTo(0, 1);
	});

	test('one undo takes back a whole stretch', () => {
		const at = (x: number, id: number) => hand({ x, y: 0.5 }, { id, down: true });
		pond.update([at(-0.15, 1)], DT, 0);
		pond.update([at(-0.15, 1), at(0.15, 2)], DT, 0);
		pond.update([at(-0.3, 1), at(0.3, 2)], DT, 0);
		pond.update([at(0.3, 2)], DT, 0);
		pond.update([], DT, 0);
		pond.undo();
		expect(Math.max(...loop().points.map((p) => p.x))).toBeCloseTo(0.15, 1);
	});


	test('scrolling through tones is one undo', () => {
		for (const tone of [0.6, 0.7, 0.8]) pond.setTone(loop(), tone);
		pond.undo();
		expect(loop().tone).toBe(0.5);
	});


	test('a hand closing inside it grabs it, a flicker doesn’t drop it, and opening lets go', () => {
		const at = (x: number, fist = true) => hand({ x, y: 0.5 }, { certain: false, fist });
		arrive({ x: 0, y: 0.5 });
		pond.update([at(0)], DT, 0);
		pond.update([at(0.2)], DT, 0);
		wait(0.1, at(0.2, false));
		pond.update([at(0.3)], DT, 0);
		expect(middleOf(loop()).x).toBeCloseTo(0.3, 1);
		wait(0.3, at(0.3, false));
		pond.update([at(0.6, false)], DT, 0);
		expect(middleOf(loop()).x).toBeCloseTo(0.3, 1);
		expect(loop().pattern).toBe(0);
		expect(types()).toEqual(['pluck', 'moved']);
	});

	test('a pinch that turns into a fist keeps hold without a jump', () => {
		const palm = { x: 0, y: 0.55 };
		pond.update([hand(top, { down: true, palm })], DT, 0);
		pond.update([hand({ x: 0.1, y: 0.35 }, { down: true, palm: { x: 0.1, y: 0.55 } })], DT, 0);
		pond.update([hand({ x: 0.1, y: 0.35 }, { fist: true, palm: { x: 0.1, y: 0.55 } })], DT, 0);
		expect(middleOf(loop()).x).toBeCloseTo(0.1, 1);
		pond.update([hand({ x: 0.2, y: 0.35 }, { fist: true, palm: { x: 0.2, y: 0.55 } })], DT, 0);
		expect(middleOf(loop()).x).toBeCloseTo(0.2, 1);
	});

	test('a fist closed on open water does nothing, even when it passes over a shape', () => {
		arrive({ x: 0.7, y: 0.5 });
		wait(0.2, hand({ x: 0.7, y: 0.5 }, { fist: true, down: true, certain: false }));
		wait(0.5, hand({ x: 0, y: 0.5 }, { fist: true, down: true, certain: false }));
		wait(0.2, hand({ x: 0, y: 0.5 }));
		expect(types()).toEqual([]);
	});

	describe('with a bin and colours', () => {
		beforeEach(() => {
			pond = new Pond(
				(e) => events.push(e),
				() => false,
				(at, held) => (at.y > 0.9 ? 'bin' : at.x < -0.6 ? (pond.setInk(held, 'drum'), 'button') : null)
			);
			drag(circle());
			events = [];
		});

		test('dropped in the bin it is gone, and undo puts it back where it was', () => {
			drag([top, { x: 0, y: 0.6 }, { x: 0, y: 0.95 }]);
			expect(pond.shapes).toHaveLength(0);
			expect(types()).toEqual(['pluck', 'removed']);
			pond.undo();
			expect(middleOf(loop()).y).toBeCloseTo(0.5, 1);
		});

		test('carried over the bin and away again, it stays', () => {
			drag([top, { x: 0, y: 0.95 }, { x: 0, y: 0.5 }]);
			expect(pond.shapes).toHaveLength(1);
		});

		test('dipped in a colour and let go there, it changes colour and floats back', () => {
			drag([top, { x: -0.3, y: 0.4 }, { x: -0.7, y: 0.5 }]);
			expect(loop().ink).toBe('drum');
			expect(middleOf(loop()).x).toBeCloseTo(0, 1);
			pond.undo();
			expect(loop().ink).toBe('bell');
		});
	});
});

describe('a pinch that isn’t certain', () => {
	const pinch = (at: Vec, over: Partial<Pointer> = {}) => hand(at, { down: true, certain: false, ...over });
	const spot = { x: 0.6, y: 0.5 };
	beforeEach(() => arrive(spot));

	test('leaves nothing when it is loose, brief, or made while sweeping past', () => {
		wait(1, pinch(spot, { firmness: 0.88 }));
		wait(0.1, hand(spot));
		wait(0.08, pinch(spot));
		wait(0.1, hand(spot));
		for (let x = -0.2; x < 0.2; x += 0.03) pond.update([pinch({ x, y: 0.5 }, { speed: 1.8 })], DT, 0);
		pond.update([hand(spot)], DT, 0);
		expect(events).toEqual([]);
		expect(pond.shapes).toHaveLength(0);
	});

	test('once proven, draws from where the fingers first met', () => {
		for (let i = 0; i < 40; i++) pond.update([pinch({ x: i * 0.01, y: 0.5 }, { speed: i < 2 ? 0.3 : 2, firmness: i < 20 ? 0.95 : 0.6 })], DT, 0);
		pond.update([hand(spot)], DT, 0);
		expect(pond.shapes[0].points[0].x).toBeCloseTo(0, 2);
		expect(pond.shapes[0].points.at(-1)!.x).toBeCloseTo(0.39, 2);
	});

	test('a firm tap still adds a drop', () => {
		wait(0.25, pinch(spot));
		pond.update([hand(spot)], DT, 0);
		expect(pond.shapes[0].kind).toBe('drop');
	});
});

describe('a hand coming into view', () => {
	const low = { x: 0, y: 0.8 };
	const seen = (over: Partial<Pointer> = {}, at = low) => hand(at, { certain: false, ...over });

	test('is ignored while it looks pinched or closed, until it has been open', () => {
		drag(circle());
		events = [];
		wait(1, seen({ down: true, view: 'part' }));
		wait(1, seen({ fist: true, view: 'part' }, { x: 0, y: 0.5 }));
		expect(types()).toEqual([]);
		arrive(low);
		wait(0.5, seen({ down: true }));
		wait(0.1, seen({ firmness: 0.2 }));
		expect(types()).toEqual(['drawn']);
	});

	test('doesn’t count as open while its knuckles are still out of view', () => {
		wait(1, seen({ firmness: 0.1, view: 'edge' }));
		wait(1, seen({ down: true }));
		expect(pond.strokes).toHaveLength(0);
	});

	test('has to open again after leaving past the edge', () => {
		arrive(low);
		wait(0.2, seen({ firmness: 0.2, view: 'edge' }));
		wait(1, seen({ down: true }));
		expect(pond.strokes).toHaveLength(0);
		arrive(low);
		wait(0.1, seen({ firmness: 0.2, view: 'edge' }));
		wait(0.1);
		wait(1, seen({ down: true, id: 2 }));
		expect(pond.strokes).toHaveLength(0);
	});

	test('carries on at once if it was only lost for a moment', () => {
		arrive(low);
		wait(0.5, seen({ down: true }));
		wait(0.2);
		wait(0.3, seen({ down: true, id: 2 }, { x: 0.15, y: 0.8 }));
		expect(pond.strokes).toHaveLength(1);
	});

	test('needs a longer pinch while partly out of view', () => {
		arrive(low);
		wait(0.25, seen({ down: true, view: 'part' }));
		expect(pond.strokes).toHaveLength(0);
		wait(0.2, seen({ down: true, view: 'part' }));
		expect(pond.strokes).toHaveLength(1);
	});
});
