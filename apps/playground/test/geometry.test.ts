import { describe, expect, test } from 'bun:test';
import { crossing, dist, nearest, outline, pathLength, pointAt, SAMPLES, type Vec } from '../src/lib/pond/geometry.ts';

/** Repeatable shakiness, about as unsteady as a hand in the air. */
const shake = (i: number, amount = 0.003) => ({ x: Math.sin(i * 12.9) * amount, y: Math.sin(i * 78.2) * amount });
const wobbly = (points: Vec[]) => points.map((p, i) => ({ x: p.x + shake(i).x, y: p.y + shake(i).y }));

function polygon(corners: Vec[], perSide = 20): Vec[] {
	return corners.flatMap((a, i) => {
		const b = corners[(i + 1) % corners.length];
		return Array.from({ length: perSide }, (_, j) => ({ x: a.x + ((b.x - a.x) * j) / perSide, y: a.y + ((b.y - a.y) * j) / perSide }));
	});
}
const circle = (r: number, turn = 1, from = 0) =>
	Array.from({ length: 70 }, (_, i) => {
		const a = from + (i / 69) * Math.PI * 2 * turn;
		return { x: r * Math.cos(a), y: 0.5 + r * Math.sin(a) };
	});
const regular = (n: number, r = 0.15) =>
	Array.from({ length: n }, (_, i) => ({ x: r * Math.sin((i / n) * 2 * Math.PI), y: 0.5 - r * Math.cos((i / n) * 2 * Math.PI) }));

describe('outline', () => {
	test('a tap is not a shape', () => {
		expect(outline([{ x: 0, y: 0.5 }])).toBeNull();
		expect(outline(Array.from({ length: 30 }, (_, i) => ({ x: i * 0.001, y: 0.5 })))).toBeNull();
	});

	test.each([3, 4, 5])('a shaky polygon keeps its %i corners', (n) => {
		const shape = outline(wobbly(polygon(regular(n))))!;
		expect(shape.closed).toBe(true);
		expect(shape.corners).toHaveLength(n);
		expect(shape.corners[0]).toBe(0);
		for (const corner of regular(n)) expect(nearest(shape.points, corner, true).distance).toBeLessThan(0.025);
	});

	test('a star has ten corners', () => {
		const star = regular(10).map((p, i) => (i % 2 ? { x: p.x * 0.45, y: 0.5 + (p.y - 0.5) * 0.45 } : p));
		expect(outline(polygon(star, 10))!.corners).toHaveLength(10);
	});

	test('a shaky circle becomes smooth, and has no corners', () => {
		const shape = outline(wobbly(circle(0.15)))!;
		expect(shape.closed).toBe(true);
		expect(shape.corners).toEqual([]);
		for (const p of shape.points) expect(dist(p, { x: 0, y: 0.5 })).toBeCloseTo(0.15, 1.7);
	});

	test.each([0.93, 1.08])('a circle drawn %f of the way round still closes', (turn) => {
		const shape = outline(circle(0.15, turn))!;
		expect(shape.closed).toBe(true);
		expect(shape.corners.length).toBeLessThan(2);
	});

	test('an arc and a line stay open', () => {
		expect(outline(circle(0.15, 0.7))!.closed).toBe(false);
		const line = outline(wobbly(Array.from({ length: 40 }, (_, i) => ({ x: i * 0.01, y: 0.5 }))))!;
		expect(line.closed).toBe(false);
		expect(line.corners).toEqual([]);
	});

	test('always has the same number of points, evenly matched to the stroke', () => {
		for (const stroke of [polygon(regular(3)), circle(0.1), circle(0.3, 0.5), polygon(regular(5), 3)]) {
			const { points, raw } = outline(stroke)!;
			expect(points).toHaveLength(SAMPLES);
			expect(raw).toHaveLength(SAMPLES);
			points.forEach((p, i) => expect(dist(p, raw[i])).toBeLessThan(0.05));
		}
	});
});

test('crossing finds where a finger cuts a line', () => {
	const line = Array.from({ length: SAMPLES }, (_, i) => ({ x: i / (SAMPLES - 1), y: 0.5 }));
	expect(crossing(line, { x: 0.25, y: 0.4 }, { x: 0.25, y: 0.6 }, false)).toBeCloseTo(0.25);
	expect(crossing(line, { x: 0.25, y: 0.4 }, { x: 0.25, y: 0.45 }, false)).toBeNull();
});

test('pointAt wraps round closed outlines', () => {
	const square = regular(4);
	expect(pointAt(square, 1, true)).toEqual(square[0]);
	expect(pathLength(square, true)).toBeCloseTo(4 * dist(square[0], square[1]));
});
