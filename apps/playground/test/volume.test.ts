import { expect, test } from 'bun:test';
import { CELL, N, Volume } from '../src/lib/sculpt/volume.ts';

const lump = () => {
	const volume = new Volume();
	volume.reset();
	return volume;
};
/** Distance from the middle to the surface along +x. */
const edge = (volume: Volume, y = 0) => volume.look({ x: 3, y, z: 0 }, { x: -1, y: 0, z: 0 }).at.x;

/** Moves the clay under a spot on its right side, a little at a time. */
function push(volume: Volume, by: number, size = 0.1) {
	const at = { x: edge(volume), y: 0, z: 0 };
	for (let i = 0; i < 20; i++) {
		at.x += by / 20;
		volume.move(at, { x: by / 20, y: 0, z: 0 }, size);
	}
}

test('pushing in leaves a dent, and the clay comes up around it', () => {
	const volume = lump();
	const [before, x, beside] = [volume.amount(), edge(volume), edge(volume, 0.2)];
	push(volume, -0.15);
	expect(edge(volume)).toBeLessThan(x - 0.1);
	expect(edge(volume, 0.2)).toBeGreaterThan(beside);
	expect(Math.abs(volume.amount() / before - 1)).toBeLessThan(0.01);
});

test('pulling draws the clay out and keeps its amount', () => {
	const volume = lump();
	const before = volume.amount();
	const x = edge(volume);
	push(volume, 0.4, 0.15);
	expect(edge(volume)).toBeGreaterThan(x + 0.25);
	expect(Math.abs(volume.amount() / before - 1)).toBeLessThan(0.03);
	// The far side doesn't notice.
	expect(volume.sample({ x: -x, y: 0, z: 0 })).toBeCloseTo(lump().sample({ x: -x, y: 0, z: 0 }), 3);
});

test('a ball of new clay joins on', () => {
	const volume = lump();
	const before = volume.amount();
	volume.stick({ x: 0.8, y: 0, z: 0 }, 0.2);
	expect(edge(volume)).toBeCloseTo(1, 1);
	expect(volume.amount()).toBeGreaterThan(before);
	expect(volume.tidy()).toBe(false);
});

test('repairing leaves the surface where it is', () => {
	const volume = lump();
	const [x, amount] = [edge(volume), volume.amount()];
	const box = volume.around({ x: 0, y: 0, z: 0 }, 2);
	for (let i = 0; i < 30; i++) volume.repair(box);
	expect(Math.abs(edge(volume) - x)).toBeLessThan(CELL * 0.3);
	expect(Math.abs(volume.amount() / amount - 1)).toBeLessThan(0.01);
});

test('working the clay leaves the surface around it smooth', () => {
	const volume = lump();
	for (let i = 0; i < 60; i++) {
		volume.move({ x: 0.68 - i * 0.004, y: 0, z: 0 }, { x: -0.004, y: 0, z: 0 }, 0.3);
		volume.move({ x: -0.68 + i * 0.004, y: 0, z: 0 }, { x: 0.004, y: 0, z: 0 }, 0.3);
	}
	const across = Array.from({ length: 21 }, (_, i) => {
		const { at, near } = volume.look({ x: i * 0.02 - 0.2, y: 0, z: 3 }, { x: 0, y: 0, z: -1 });
		return at.z - near;
	});
	for (let i = 1; i < across.length - 1; i++) expect(Math.abs(across[i - 1] + across[i + 1] - 2 * across[i])).toBeLessThan(CELL * 0.15);
});

test('loose pieces are removed and the largest is kept', () => {
	const volume = new Volume();
	volume.stick({ x: -0.4, y: 0, z: 0 }, 0.5);
	const before = volume.amount();
	volume.stick({ x: 0.8, y: 0, z: 0 }, 0.15);
	expect(volume.tidy()).toBe(true);
	expect(volume.amount()).toBeCloseTo(before, 3);
	expect(volume.sample({ x: 0.8, y: 0, z: 0 })).toBeGreaterThan(0);
});

test('saving and loading gives the same clay', () => {
	const volume = lump();
	push(volume, -0.2);
	const copy = new Volume();
	copy.load(volume.save());
	expect(copy.amount()).toBeCloseTo(volume.amount(), 3);
});

test('clay worked right at the edge of its space leaves nothing floating there', () => {
	const volume = new Volume();
	volume.stick({ x: 0.8, y: 0, z: 0 }, 0.42);
	for (let i = 0; i < 40; i++) volume.move({ x: 1, y: 0, z: 0 }, { x: 0.01, y: 0.02 * Math.sin(i), z: 0 }, 0.3);
	// By the walls, every cell should be clear of the surface.
	for (let z = 0; z < N; z++) {
		for (let y = 0; y < N; y++) for (const x of [N - 4, N - 3]) if (volume.field[(z * N + y) * N + x] < CELL * 2) throw new Error(`near the surface at ${x}, ${y}, ${z}`);
	}
});
