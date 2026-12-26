import { clamp, type V3 } from './math.ts';

/** Cells along each side of the block of space that holds the clay. */
export const N = 128;
/** Half the width of that block. */
export const HALF = 1.25;
export const CELL = (2 * HALF) / N;
/** Distances are only kept up to this far from the surface. */
export const BAND = Math.fround(0.16);
/** Cells along each side of the coarser grid that remembers where the clay was worked. */
export const WARM_N = 32;
const WARM_CELL = (2 * HALF) / WARM_N;

/** A range of cells: first, and one past the last. */
export interface Box {
	x0: number;
	y0: number;
	z0: number;
	x1: number;
	y1: number;
	z1: number;
}

const WHOLE: Box = { x0: 0, y0: 0, z0: 0, x1: N, y1: N, z1: N };
const ROW = N;
const SLICE = N * N;

/** How far into a cell the clay reaches, 0–1. */
const filled = (d: number) => (d >= CELL / 2 ? 0 : d <= -CELL / 2 ? 1 : 0.5 - d / CELL);
/** Joins two distances with a rounded seam of width `k`. The shader does the same, so nothing jumps when a lump sticks. */
const blend = (a: number, b: number, k: number) => {
	const h = Math.max(0, k - Math.abs(a - b)) / k;
	return Math.min(a, b) - h * h * k * 0.25;
};
export const SEAM = 0.16;

/**
 * Regularized Kelvinlets (de Goes and James, 2017): how a soft solid that keeps its volume moves when one spot of it
 * is dragged. Three sizes are combined so that it fades quickly with distance. Tabulated by distance in grab sizes:
 * `along` moves with the drag, `out` moves along the line from the grabbed spot.
 */
const REACH = 2.4;
const TABLE = 256;
const KELVIN = (() => {
	const sizes = [1, 1.1, 1.21];
	const [a, b, c] = sizes.map((s) => s * s);
	const weights = [1, -(c - a) / (c - b), (b - a) / (c - b)];
	const at = (r: number) => {
		let along = 0;
		let out = 0;
		sizes.forEach((size, i) => {
			const e = Math.hypot(r, size);
			along += weights[i] * (0.5 / e + (0.5 * size * size) / e ** 3);
			out += (weights[i] * 0.5) / e ** 3;
		});
		return { along, out };
	};
	const peak = at(0).along;
	const along = new Float32Array(TABLE + 2);
	const out = new Float32Array(TABLE + 2);
	for (let i = 0; i <= TABLE; i++) {
		const r = (i / TABLE) * REACH;
		const fade = clamp((REACH - r) / (REACH * 0.4), 0, 1);
		const window = (fade * fade * (3 - 2 * fade)) / peak;
		const value = at(r);
		along[i] = value.along * window;
		out[i] = value.out * window;
	}
	return { along, out };
})();

/** Cells along each wall of the block that stay empty. */
const FENCE = 7;

/**
 * The clay: for every cell of a block of space, how far it is from the surface. Negative is inside.
 * Unlike a mesh, this lets clay join, tear and be pulled any distance.
 */
export class Volume {
	readonly field = new Float32Array(N ** 3).fill(BAND);
	/** 1 where the clay was just worked, fading to 0. */
	readonly warm = new Float32Array(WARM_N ** 3);
	/** Whether any of it is above 0. */
	isWarm = false;
	/** Cells changed since the renderer last looked. */
	dirty: Box[] = [];
	private scratch = new Float32Array(N ** 3);

	sample({ x, y, z }: V3): number {
		return this.read(this.field, (x + HALF) / CELL - 0.5, (y + HALF) / CELL - 0.5, (z + HALF) / CELL - 0.5);
	}

	/** The direction out of the clay. Not unit length: longer or shorter where the field is stretched. */
	slope(p: V3, step = CELL): V3 {
		const { x, y, z } = p;
		return {
			x: (this.sample({ x: x + step, y, z }) - this.sample({ x: x - step, y, z })) / (2 * step),
			y: (this.sample({ x, y: y + step, z }) - this.sample({ x, y: y - step, z })) / (2 * step),
			z: (this.sample({ x, y, z: z + step }) - this.sample({ x, y, z: z - step })) / (2 * step)
		};
	}

	/** Follows a line of sight. `near` is how close it came to the clay, at `at`; 0 or less is a hit. */
	look(from: V3, along: V3): { hit: boolean; at: V3; near: number } {
		// Only the part of the line inside the block matters.
		let [start, end] = [0, Infinity];
		for (const axis of ['x', 'y', 'z'] as const) {
			const speed = Math.abs(along[axis]) < 1e-9 ? 1e-9 : along[axis];
			const [a, b] = [(-HALF - from[axis]) / speed, (HALF - from[axis]) / speed];
			start = Math.max(start, Math.min(a, b));
			end = Math.min(end, Math.max(a, b));
		}
		let best = { hit: false, at: from, near: Infinity };
		for (let t = start; t <= end; ) {
			const at = { x: from.x + along.x * t, y: from.y + along.y * t, z: from.z + along.z * t };
			const near = this.sample(at);
			if (near < best.near) best = { hit: near < 0.004, at, near };
			if (best.hit) break;
			t += Math.max(near * 0.85, 0.006);
		}
		return best;
	}

	amount(): number {
		let sum = 0;
		for (let i = 0; i < this.field.length; i++) sum += filled(this.field[i]);
		return sum * CELL ** 3;
	}

	/** Starts over with a fresh, slightly uneven lump. */
	reset(radius = 0.68) {
		this.each(WHOLE, (i, x, y, z) => {
			const uneven = 0.035 * Math.sin(3.1 * x + 1.3) * Math.sin(2.7 * y + 0.4) + 0.025 * Math.sin(4.3 * z + 2 * x);
			this.field[i] = clamp(Math.hypot(x, y * 1.08, z) - radius - uneven, -BAND, BAND);
		});
		this.warm.fill(0);
		this.isWarm = true;
		this.mass = null;
		this.dirty = [WHOLE];
	}

	/** Evens out the surface around a spot. `amount` is 0–1. */
	smooth(centre: V3, radius: number, amount: number) {
		const box = this.around(centre, radius);
		const { field } = this;
		this.each(box, (i, x, y, z) => {
			const d = ((x - centre.x) ** 2 + (y - centre.y) ** 2 + (z - centre.z) ** 2) / (radius * radius);
			if (d >= 1) return;
			const near = (field[i - 1] + field[i + 1] + field[i - ROW] + field[i + ROW] + field[i - SLICE] + field[i + SLICE]) / 6;
			field[i] += (near - field[i]) * amount * (1 - d);
		});
		this.dirty.push(box);
	}

	/** Moves the clay around `to` by `by`: pulled out or pushed in, it keeps its volume. `size` is roughly that of the fingers. */
	move(to: V3, by: V3, size: number) {
		const reach = size * REACH;
		const box = this.around(to, reach);
		const { field, scratch } = this;
		const spare = Math.ceil(Math.hypot(by.x, by.y, by.z) / CELL) + 2;
		const from: Box = {
			x0: Math.max(0, box.x0 - spare), y0: Math.max(0, box.y0 - spare), z0: Math.max(0, box.z0 - spare),
			x1: Math.min(N, box.x1 + spare), y1: Math.min(N, box.y1 + spare), z1: Math.min(N, box.z1 + spare)
		};
		for (let z = from.z0; z < from.z1; z++) {
			for (let y = from.y0; y < from.y1; y++) {
				const row = z * SLICE + y * ROW;
				scratch.set(field.subarray(row + from.x0, row + from.x1), row + from.x0);
			}
		}
		const scale = TABLE / reach;
		this.each(box, (i, x, y, z) => {
			// Far from the surface, inside or out, there is nothing to see move.
			if (field[i] === BAND || field[i] === -BAND) return;
			const dx = x - to.x;
			const dy = y - to.y;
			const dz = z - to.z;
			const entry = Math.sqrt(dx * dx + dy * dy + dz * dz) * scale;
			if (entry >= TABLE) return;
			const k = entry | 0;
			const f = entry - k;
			const along = KELVIN.along[k] * (1 - f) + KELVIN.along[k + 1] * f;
			const out = ((KELVIN.out[k] * (1 - f) + KELVIN.out[k + 1] * f) * (dx * by.x + dy * by.y + dz * by.z)) / (size * size);
			field[i] = this.read(
				scratch,
				(x - by.x * along - dx * out + HALF) / CELL - 0.5,
				(y - by.y * along - dy * out + HALF) / CELL - 0.5,
				(z - by.z * along - dz * out + HALF) / CELL - 0.5
			);
		});
		this.repair(box);
		this.fence(box);
		this.dirty.push(box);
	}

	/** Joins a ball of new clay on. */
	stick(centre: V3, radius: number) {
		this.mass = null;
		const box = this.around(centre, radius + BAND + CELL);
		this.each(box, (i, x, y, z) => {
			const ball = Math.hypot(x - centre.x, y - centre.y, z - centre.z) - radius;
			this.field[i] = clamp(blend(this.field[i], ball, SEAM), -BAND, BAND);
		});
		this.repair(box);
		this.fence(box);
		this.dirty.push(box);
	}

	/** Brings the field back towards true distances, which working the clay slowly distorts. Leaves the surface where it is. */
	repair({ x0, y0, z0, x1, y1, z1 }: Box) {
		const { field } = this;
		for (let z = z0; z < z1; z++) {
			for (let y = y0; y < y1; y++) {
				let i = z * SLICE + y * ROW + x0;
				for (let x = x0; x < x1; x++, i++) {
					const d = field[i];
					const l = field[i - 1];
					const r = field[i + 1];
					const b = field[i - ROW];
					const t = field[i + ROW];
					const n = field[i - SLICE];
					const f = field[i + SLICE];
					// Most cells are far from the surface, and so are all their neighbours.
					if (d === BAND && l === BAND && r === BAND && b === BAND && t === BAND && n === BAND && f === BAND) continue;
					if (d === -BAND && l === -BAND && r === -BAND && b === -BAND && t === -BAND && n === -BAND && f === -BAND) continue;
					if (d < CELL * 3 && d > -CELL * 3) {
						// Near the surface, rescale by the slope. It is even in every direction, so it leaves no ripples, and it
						// keeps the sign, so the surface can't cross a cell.
						const steep = Math.sqrt((r - l) ** 2 + (t - b) ** 2 + (f - n) ** 2) / (2 * CELL);
						// Correcting small errors would do more harm than good: it roughens the surface. In a crease or on a ridge
						// the slope means nothing.
						if (steep > 1.35 || (steep > 0.35 && steep < 0.72)) field[i] = d * (0.85 + 0.15 / Math.min(steep, 2));
						continue;
					}
					const inside = d < 0;
					// Everywhere else, a cell should be one step further out than its nearest neighbours.
					const side = inside ? -1 : 1;
					const a = Math.min(l * side, r * side);
					const c = Math.min(b * side, t * side);
					const e = Math.min(n * side, f * side);
					const low = Math.min(a, c, e);
					const high = Math.max(a, c, e);
					const middle = a + c + e - low - high;
					let wanted = low + CELL;
					if (wanted > middle) wanted = (low + middle + Math.sqrt(Math.max(0, 2 * CELL * CELL - (low - middle) ** 2))) / 2;
					if (wanted > high) {
						const sum = low + middle + high;
						wanted = (sum + Math.sqrt(Math.max(0, sum * sum - 3 * (low * low + middle * middle + high * high - CELL * CELL)))) / 3;
					}
					if (Math.abs(wanted - d * side) > CELL * 0.3) field[i] = side * clamp((d * side + wanted) / 2, 0, BAND);
				}
			}
		}
	}

	/**
	 * Keeps clay off the walls of the block. The outermost cells always say "far away", and next to clay that jump
	 * would look like a surface to `repair`, and soon to the viewer.
	 */
	private fence({ x0, y0, z0, x1, y1, z1 }: Box) {
		const { field } = this;
		const past = (c: number) => Math.max(FENCE - c, c - (N - 1 - FENCE));
		for (let z = z0; z < z1; z++) {
			for (let y = y0; y < y1; y++) {
				const beside = Math.max(past(z), past(y));
				for (let x = x0; x < x1; x++) {
					const out = Math.max(beside, past(x));
					if (out < -1) {
						// Nothing to do until the far side.
						x = Math.max(x, Math.min(x1, N - 2 - FENCE) - 1);
						continue;
					}
					const i = z * SLICE + y * ROW + x;
					field[i] = Math.max(field[i], Math.min(BAND, (out + 0.5) * CELL));
				}
			}
		}
	}

	/** Removes clay that has come off, keeping the largest piece. Returns whether there was any. */
	tidy(): boolean {
		// Pieces are found on every other cell, which is plenty.
		const M = N / 2;
		const { field } = this;
		const piece = new Uint8Array(M ** 3);
		const solid = (k: number) => {
			const [x, y, z] = [k % M, ((k / M) | 0) % M, (k / (M * M)) | 0];
			const i = 2 * (z * SLICE + y * ROW + x);
			for (const j of [i, i + ROW, i + SLICE, i + ROW + SLICE]) if (field[j] < 0 || field[j + 1] < 0) return true;
			return false;
		};
		const sizes = [0];
		const queue = new Int32Array(M ** 3);
		for (let seed = 0; seed < piece.length; seed++) {
			if (piece[seed] || !solid(seed) || sizes.length > 254) continue;
			const id = sizes.length;
			let [head, tail] = [0, 0];
			queue[tail++] = seed;
			piece[seed] = id;
			while (head < tail) {
				const k = queue[head++];
				// The outermost cells never hold clay, so a neighbour can't wrap around.
				for (const next of [k - 1, k + 1, k - M, k + M, k - M * M, k + M * M]) {
					if (piece[next] !== 0 || !solid(next)) continue;
					piece[next] = id;
					queue[tail++] = next;
				}
			}
			sizes.push(tail);
		}
		if (sizes.length <= 2) return false;
		this.mass = null;
		const keep = sizes.indexOf(Math.max(...sizes));
		this.each(WHOLE, (i, _x, _y, _z, cx, cy, cz) => {
			const id = piece[(cz >> 1) * M * M + (cy >> 1) * M + (cx >> 1)];
			if (id && id !== keep) field[i] = Math.max(field[i], CELL);
		});
		this.dirty.push(WHOLE);
		return true;
	}

	/** Marks a spot as just worked. */
	heat(centre: V3, radius: number, amount: number) {
		const low = (v: number) => clamp(Math.floor((v - radius + HALF) / WARM_CELL), 0, WARM_N);
		const high = (v: number) => clamp(Math.ceil((v + radius + HALF) / WARM_CELL), 0, WARM_N);
		for (let z = low(centre.z); z < high(centre.z); z++) {
			for (let y = low(centre.y); y < high(centre.y); y++) {
				for (let x = low(centre.x); x < high(centre.x); x++) {
					const at = (c: number) => (c + 0.5) * WARM_CELL - HALF;
					const d = Math.hypot(at(x) - centre.x, at(y) - centre.y, at(z) - centre.z) / radius;
					const i = (z * WARM_N + y) * WARM_N + x;
					if (d < 1) this.warm[i] = Math.min(1, this.warm[i] + amount * (1 - d * d));
				}
			}
		}
		this.isWarm = true;
	}

	/** Lets worked clay cool, taking about `seconds`. */
	cool(dt: number, seconds: number) {
		if (!this.isWarm) return;
		const keep = Math.exp(-dt / seconds);
		let most = 0;
		for (let i = 0; i < this.warm.length; i++) {
			const value = this.warm[i] * keep;
			this.warm[i] = value < 0.004 ? 0 : value;
			if (value > most) most = value;
		}
		this.isWarm = most >= 0.004;
	}

	private part = 0;

	/** How warm it is between the centres of the coarse grid. */
	private warmth(x: number, y: number, z: number): number {
		const last = WARM_N - 1.001;
		x = clamp(x, 0, last);
		y = clamp(y, 0, last);
		z = clamp(z, 0, last);
		const [cx, cy, cz] = [x | 0, y | 0, z | 0];
		const { warm } = this;
		let sum = 0;
		for (let k = 0; k < 8; k++) {
			const [ox, oy, oz] = [k & 1, (k >> 1) & 1, k >> 2];
			const share = (ox ? x - cx : 1 - x + cx) * (oy ? y - cy : 1 - y + cy) * (oz ? z - cz : 1 - z + cz);
			sum += share * warm[((cz + oz) * WARM_N + cy + oy) * WARM_N + cx + ox];
		}
		return sum;
	}

	/** Filled cells, so that flowing doesn't lose any. Null until next measured. */
	private mass: number | null = null;
	private count = { filled: 0, surface: 0 };
	/** How far the warm surface has to rise to make up for what was lost. */
	private rise = 0;

	/**
	 * Lets clay that is still warm flow, evening itself out like a liquid. `sag` is where it sinks, in cells at a time;
	 * the middle holds on, so the rest hangs from it. Does a slice of the block each time.
	 */
	flow(amount: number, sag: V3) {
		if (!this.isWarm) {
			this.mass = null;
			this.rise = this.part = this.count.filled = this.count.surface = 0;
			return;
		}
		const sagging = sag.x !== 0 || sag.y !== 0 || sag.z !== 0;
		const parts = 8;
		const deep = N / parts;
		const { field, warm, rise, count } = this;
		const ratio = N / WARM_N;
		let changed: Box | null = null;
		const z0 = this.part * deep;
		for (let bz = z0 / ratio; bz < (z0 + deep) / ratio; bz++) {
			for (let by = 0; by < WARM_N; by++) {
				for (let bx = 0; bx < WARM_N; bx++) {
					const heat = warm[(bz * WARM_N + by) * WARM_N + bx];
					if (heat < 0.02) continue;
					const box = {
						x0: Math.max(2, bx * ratio), y0: Math.max(2, by * ratio), z0: Math.max(2, bz * ratio),
						x1: Math.min(N - 2, (bx + 1) * ratio), y1: Math.min(N - 2, (by + 1) * ratio), z1: Math.min(N - 2, (bz + 1) * ratio)
					};
					const share = Math.min(0.9, amount * heat);
					for (let z = box.z0; z < box.z1; z++) {
						for (let y = box.y0; y < box.y1; y++) {
							for (let i = z * SLICE + y * ROW + box.x0, end = i + box.x1 - box.x0; i < end; i++) {
								const d = field[i];
								const l = field[i - 1];
								const r = field[i + 1];
								const b = field[i - ROW];
								const t = field[i + ROW];
								const n = field[i - SLICE];
								const f = field[i + SLICE];
								let next = d + ((l + r + b + t + n + f) / 6 - d) * share;
								if (sagging && d < BAND && d > -BAND) {
									// Blended between blocks, or their edges would show. Takes the value from upstream.
									const x = i - z * SLICE - y * ROW;
									const far = Math.sqrt((x - N / 2) ** 2 + (y - N / 2) ** 2 + (z - N / 2) ** 2) * CELL;
									const hang = this.warmth(x / ratio - 0.375, y / ratio - 0.375, z / ratio - 0.375) * clamp((far - 0.3) / 0.5, 0, 1);
									const sx = sag.x * hang;
									const sy = sag.y * hang;
									const sz = sag.z * hang;
									next -= sx * (sx > 0 ? d - l : r - d) + sy * (sy > 0 ? d - b : t - d) + sz * (sz > 0 ? d - n : f - d);
								}
								if (next < CELL * 3 && next > -CELL * 3) next -= rise;
								field[i] = clamp(next, -BAND, BAND);
								if (next < CELL && next > -CELL) count.surface++;
							}
						}
					}
					changed = changed
						? {
								x0: Math.min(changed.x0, box.x0), y0: Math.min(changed.y0, box.y0), z0: Math.min(changed.z0, box.z0),
								x1: Math.max(changed.x1, box.x1), y1: Math.max(changed.y1, box.y1), z1: Math.max(changed.z1, box.z1)
							}
						: box;
				}
			}
		}
		if (changed) this.dirty.push(changed);

		for (let i = z0 * SLICE, end = (z0 + deep) * SLICE; i < end; i++) count.filled += filled(field[i]);
		this.part = (this.part + 1) % parts;
		if (this.part) return;
		this.mass ??= count.filled;
		// The surface is two cells thick here.
		this.rise = clamp(((this.mass - count.filled) * 2 * CELL) / Math.max(200, count.surface), -CELL * 0.15, CELL * 0.15);
		count.filled = count.surface = 0;
	}

	/** A compact copy, for undoing and saving. */
	save(): Int16Array {
		const copy = new Int16Array(this.field.length);
		for (let i = 0; i < copy.length; i++) copy[i] = (this.field[i] / BAND) * 32767;
		return copy;
	}

	load(copy: Int16Array) {
		this.mass = null;
		for (let i = 0; i < copy.length; i++) this.field[i] = (copy[i] / 32767) * BAND;
		this.dirty = [WHOLE];
		this.fence(WHOLE);
	}

	/** Cells within reach of a spot. The outermost cells stay empty, so the clay always has a surface. */
	around({ x, y, z }: V3, reach: number): Box {
		const low = (v: number) => clamp(Math.floor((v - reach + HALF) / CELL), 2, N - 2);
		const high = (v: number) => clamp(Math.ceil((v + reach + HALF) / CELL), 2, N - 2);
		return { x0: low(x), y0: low(y), z0: low(z), x1: high(x), y1: high(y), z1: high(z) };
	}

	private each(box: Box, visit: (i: number, x: number, y: number, z: number, cx: number, cy: number, cz: number) => void) {
		for (let cz = box.z0; cz < box.z1; cz++) {
			const z = (cz + 0.5) * CELL - HALF;
			for (let cy = box.y0; cy < box.y1; cy++) {
				const y = (cy + 0.5) * CELL - HALF;
				let i = cz * SLICE + cy * ROW + box.x0;
				for (let cx = box.x0; cx < box.x1; cx++, i++) visit(i, (cx + 0.5) * CELL - HALF, y, z, cx, cy, cz);
			}
		}
	}

	/** Reads between cells. */
	private read(from: Float32Array, x: number, y: number, z: number): number {
		x = x < 0 ? 0 : x > N - 1.001 ? N - 1.001 : x;
		y = y < 0 ? 0 : y > N - 1.001 ? N - 1.001 : y;
		z = z < 0 ? 0 : z > N - 1.001 ? N - 1.001 : z;
		const cx = x | 0;
		const cy = y | 0;
		const cz = z | 0;
		const fx = x - cx;
		const fy = y - cy;
		const fz = z - cz;
		const i = cz * SLICE + cy * ROW + cx;
		const a = from[i] + (from[i + 1] - from[i]) * fx;
		const b = from[i + ROW] + (from[i + ROW + 1] - from[i + ROW]) * fx;
		const c = from[i + SLICE] + (from[i + SLICE + 1] - from[i + SLICE]) * fx;
		const d = from[i + SLICE + ROW] + (from[i + SLICE + ROW + 1] - from[i + SLICE + ROW]) * fx;
		const near = a + (b - a) * fy;
		return near + (c + (d - c) * fy - near) * fz;
	}
}
