import { mix, pointAt, type Vec } from './geometry.ts';
import { beadAt, inkColour, type InkId } from './music.ts';
import {
	FADE_SECONDS, middleOf, type Pointer, type Pond, type Shape
} from './pond.ts';

/** How long a struck line keeps shivering, in seconds. */
const SHIVER = 1.5;

/** Widths and strengths that add up to a soft edge. Far cheaper than blurring. */
const HALO = Array.from({ length: 10 }, (_, i) => [1 - i * 0.08, 0.012 + i * 0.0042] as const);

/** Draws the ink floating on the water, and the hands above it. One unit is the height of the picture. */
export class Painter {
	/** Shapes being drawn into the bin: how far, 0–1, and to where. */
	private binned = new WeakMap<Shape, { amount: number; at: Vec }>();
	private labels: { text: string; at: Vec; born: number }[] = [];

	constructor(private ctx: CanvasRenderingContext2D) {}

	/** Shows a word beside a shape for a moment. */
	label(text: string, at: Vec, now: number) {
		this.labels = [{ text, at, born: now }];
	}

	draw(pond: Pond, pointers: Pointer[], step: number, width: number, height: number, still: boolean) {
		const { ctx } = this;
		ctx.save();
		ctx.translate(width / 2, 0);
		ctx.scale(height, height);
		ctx.lineCap = ctx.lineJoin = 'round';

		const hovered = new Set(
			pointers.filter((p) => !p.down && p.steady && pond.isReady(p)).map((p) => pond.under(p)).filter((s) => s !== null)
		);
		for (const shape of pond.fading) this.shape(pond, shape, step, false, still);
		for (const shape of pond.shapes) this.gather(pond, shape);
		for (const shape of pond.shapes) this.shape(pond, shape, step, hovered.has(shape) || pond.isHeld(shape), still);
		for (const { stroke, ink } of pond.strokes) this.wet(stroke, inkColour[ink]);
		for (const pointer of pointers) this.hand(pond, pointer);
		this.drawLabels(pond.time);
		ctx.restore();
	}

	/** A line still being drawn. */
	private wet(stroke: Vec[], colour: string) {
		const { ctx } = this;
		ctx.beginPath();
		ctx.moveTo(stroke[0].x, stroke[0].y);
		for (let i = 1; i < stroke.length; i++) {
			const middle = mix(stroke[i - 1], stroke[i], 0.5);
			ctx.quadraticCurveTo(stroke[i - 1].x, stroke[i - 1].y, middle.x, middle.y);
		}
		const end = stroke[stroke.length - 1];
		ctx.lineTo(end.x, end.y);
		for (const [width, alpha] of HALO) this.stroke(colour, 0.05 * width, alpha * 0.8);
		this.stroke(colour, 0.011, 1);
	}

	private stroke(colour: string, width: number, alpha: number) {
		const { ctx } = this;
		ctx.globalAlpha = alpha;
		ctx.strokeStyle = colour;
		ctx.lineWidth = width;
		ctx.stroke();
	}

	/** A shape's outline, gathered in towards the hand while it is over the bin. */
	private place(pond: Pond, shape: Shape): Vec[] {
		const outline = pond.settled(shape);
		const bin = this.binned.get(shape);
		return bin ? outline.map((p) => mix(p, bin.at, bin.amount * 0.84)) : outline;
	}

	private gather(pond: Pond, shape: Shape) {
		const at = pond.overBin(shape);
		const bin = this.binned.get(shape);
		if (!at && !bin) return;
		const amount = (bin?.amount ?? 0) + ((at ? 1 : 0) - (bin?.amount ?? 0)) * 0.2;
		if (!at && amount < 0.01) this.binned.delete(shape);
		else this.binned.set(shape, { amount, at: at ?? bin!.at });
	}

	private shape(pond: Pond, shape: Shape, step: number, bright: boolean, still: boolean) {
		const { ctx } = this;
		const now = pond.time;
		const colour = inkColour[shape.ink];
		const leaving = shape.gone === null ? 0 : (now - shape.gone) / FADE_SECONDS;
		const alpha = 1 - leaving;
		shape.hits = shape.hits.filter((hit) => now - hit.at < SHIVER);
		const glow = Math.min(1, shape.hits.reduce((sum, hit) => sum + hit.strength * Math.exp(-(now - hit.at) * 5), 0));

		if (shape.kind === 'drop') this.pebble(shape, colour, alpha, glow, leaving, bright);
		else {
			let outline = this.place(pond, shape);
			if (!still) outline = this.shiver(outline, shape, now);
			if (leaving) {
				const middle = this.binned.get(shape)?.at ?? middleOf(shape);
				outline = outline.map((p) => mix(p, middle, leaving ** 2 * 0.9));
			}
			this.ribbon(outline, shape, colour, alpha, glow, bright);
		}
		if (leaving) return;

		const local = step - shape.offset;
		const outline = this.place(pond, shape);
		const closed = shape.kind === 'loop';
		if (shape.kind !== 'drop') {
			for (const note of shape.notes) {
				const at = pointAt(outline, note.u, closed);
				ctx.globalAlpha = 1;
				ctx.fillStyle = 'rgb(255 255 255 / 0.95)';
				this.dot(at, 0.0058);
			}
			this.bead(outline, shape, local, closed);
		}
		for (const hit of shape.hits) {
			const age = now - hit.at;
			if (age > 0.6) continue;
			ctx.globalAlpha = (1 - age / 0.6) ** 2 * (0.4 + 0.6 * hit.strength);
			ctx.strokeStyle = '#fff';
			ctx.lineWidth = 0.003;
			ctx.beginPath();
			const at = shape.kind === 'drop' ? shape.points[0] : pointAt(outline, hit.u, closed);
			ctx.arc(at.x, at.y, 0.01 + 0.055 * (1 - (1 - age / 0.6) ** 3), 0, Math.PI * 2);
			ctx.stroke();
		}
		ctx.globalAlpha = 1;
	}

	/** Soft tones look like broad, faint watercolour. Bright ones look like a fine, crisp line. */
	private ribbon(outline: Vec[], shape: Shape, colour: string, alpha: number, glow: number, bright: boolean) {
		const { ctx } = this;
		const closed = shape.kind === 'loop';
		const path = new Path2D();
		outline.forEach((p, i) => (i ? path.lineTo(p.x, p.y) : path.moveTo(p.x, p.y)));
		if (closed) path.closePath();
		const line = (style: string, width: number, opacity: number) => {
			ctx.globalAlpha = opacity * alpha;
			ctx.strokeStyle = style;
			ctx.lineWidth = width;
			ctx.stroke(path);
		};
		if (closed) {
			ctx.fillStyle = colour;
			ctx.globalAlpha = (0.13 + 0.16 * glow + (bright ? 0.07 : 0)) * alpha;
			ctx.fill(path);
		}
		ctx.save();
		ctx.translate(0.003, 0.016);
		line('#04121c', 0.03, 0.07);
		line('#04121c', 0.019, 0.1);
		line('#04121c', 0.01, 0.12);
		ctx.restore();
		const spread = 0.045 + 0.05 * (1 - shape.tone) + 0.03 * glow;
		for (const [width, strength] of HALO) line(colour, spread * width, strength * (0.75 + 0.5 * (1 - shape.tone) + 1.3 * glow));
		if (bright) line('#fff', 0.02, 0.55);

		// The width breathes along its length, like a brush does.
		const n = outline.length;
		const base = 0.0085 - 0.0042 * shape.tone;
		// Fills the pinholes that the brush shape leaves at sharp corners.
		line(colour, base * 1.36, 1);
		const [left, right]: Vec[][] = [[], []];
		outline.forEach((p, i) => {
			const u = i / (closed ? n : n - 1);
			const taper = closed ? 1 : 0.4 + 0.6 * Math.min(1, Math.min(u, 1 - u) * 7);
			const half = base * taper * (1 + 0.32 * Math.sin(u * Math.PI * 4 + shape.id * 1.7));
			const { x, y } = normal(outline, i, closed);
			left.push({ x: p.x + x * half, y: p.y + y * half });
			right.push({ x: p.x - x * half, y: p.y - y * half });
		});
		const brush = new Path2D();
		const edge = (points: Vec[]) => points.forEach((p, i) => (i ? brush.lineTo(p.x, p.y) : brush.moveTo(p.x, p.y)));
		if (closed) {
			edge(left);
			brush.closePath();
			edge(right.reverse());
		} else edge([...left, ...right.reverse()]);
		brush.closePath();
		ctx.globalAlpha = alpha;
		ctx.fillStyle = ctx.strokeStyle = colour;
		ctx.fill(brush, closed ? 'evenodd' : 'nonzero');
		// Rounds off the corners and ends.
		ctx.lineWidth = 0.003;
		ctx.stroke(brush);
		if (shape.tone > 0.5 || glow > 0.05) line('#fff', 0.0026, Math.min(0.9, (shape.tone - 0.5) * 1.5 + glow * 0.6));
	}

	private pebble(shape: Shape, colour: string, alpha: number, glow: number, leaving: number, bright: boolean) {
		const { ctx } = this;
		const [at] = shape.points;
		const size = 0.017 * (1 - leaving * 0.8) * (1 + glow * 0.35);
		ctx.globalAlpha = 0.22 * alpha;
		ctx.fillStyle = '#04121c';
		this.dot({ x: at.x + 0.002, y: at.y + 0.011 }, size * 1.1);
		ctx.fillStyle = colour;
		ctx.globalAlpha = (0.16 + 0.12 * (1 - shape.tone) + 0.25 * glow) * alpha;
		this.dot(at, size * 2.3);
		ctx.globalAlpha = alpha;
		this.dot(at, size);
		ctx.globalAlpha = (0.35 + 0.6 * shape.tone) * alpha;
		ctx.fillStyle = '#fff';
		this.dot({ x: at.x - size * 0.3, y: at.y - size * 0.35 }, size * 0.26);
		// One mark for each time it sounds in a bar.
		ctx.strokeStyle = bright ? '#fff' : colour;
		ctx.lineWidth = 0.004;
		ctx.globalAlpha = 0.9 * alpha;
		for (const { step } of shape.notes) {
			const angle = (step / shape.steps) * Math.PI * 2 - Math.PI / 2;
			ctx.beginPath();
			ctx.arc(at.x, at.y, 0.031, angle - 0.22, angle + 0.22);
			ctx.stroke();
		}
	}

	/** The drop of light that runs along a line and sounds its notes. */
	private bead(outline: Vec[], shape: Shape, step: number, closed: boolean) {
		const { ctx } = this;
		const position = ((step % shape.steps) + shape.steps) % shape.steps;
		// On an open line it fades out at the end, and in again at the start.
		const edge = closed ? 1 : Math.min(1, position / 0.6, (shape.steps - position) / 0.8);
		ctx.fillStyle = '#fff';
		for (let i = 9; i >= 1; i--) {
			const back = position - i * 0.13;
			if (!closed && back < 0) continue;
			ctx.globalAlpha = 0.32 * (1 - i / 10) * edge;
			this.dot(pointAt(outline, beadAt(shape.notes, back, shape.steps), closed), 0.0105 * (1 - i / 13));
		}
		const at = pointAt(outline, beadAt(shape.notes, position, shape.steps), closed);
		ctx.globalAlpha = 0.25 * edge;
		this.dot(at, 0.021);
		ctx.globalAlpha = edge;
		this.dot(at, 0.0115);
	}

	/** Bends an outline as if it were a string: each note sends a wave both ways from where it was struck. */
	private shiver(outline: Vec[], shape: Shape, now: number): Vec[] {
		if (!shape.hits.length) return outline;
		const n = outline.length;
		const closed = shape.kind === 'loop';
		return outline.map((p, i) => {
			const u = i / n;
			let push = 0;
			for (const hit of shape.hits) {
				const age = now - hit.at;
				const apart = Math.abs(u - hit.u);
				const away = closed ? Math.min(apart, 1 - apart) : apart;
				const front = Math.exp(-(((away - age * 0.55) / 0.1) ** 2));
				push += hit.strength * 0.011 * Math.exp(-age * 3.4) * front * Math.sin(age * 46 - away * 22);
			}
			if (!closed) push *= Math.min(1, i / 6, (n - 1 - i) / 6);
			const { x, y } = normal(outline, i, closed);
			return { x: p.x + x * push, y: p.y + y * push };
		});
	}

	private hand(pond: Pond, pointer: Pointer) {
		const { ctx } = this;
		const colour = inkColour[pond.ink as InkId];
		const held = pond.heldBy(pointer.id);
		const at = { x: pointer.x, y: pointer.y };
		if (!pond.isReady(pointer)) {
			// Seen, but not listened to yet.
			ctx.globalAlpha = 0.4;
			ctx.strokeStyle = '#fff';
			ctx.lineWidth = 0.0025;
			ctx.beginPath();
			ctx.arc(at.x, at.y, 0.014, 0, Math.PI * 2);
			ctx.stroke();
			return;
		}
		ctx.globalAlpha = 1;
		if (pointer.fist && !held && !pond.isDrawing(pointer.id)) return;
		if (held && pointer.fist) {
			// A closed hand holds with its middle, so mark that instead of the fingertips.
			at.x = pointer.palm.x;
			at.y = pointer.palm.y;
		}
		for (const tip of pointer.tips) {
			if (!tip || pointer.down) continue;
			ctx.fillStyle = '#fff';
			ctx.globalAlpha = 0.22;
			this.dot(tip, 0.013);
			ctx.globalAlpha = 0.95;
			this.dot(tip, 0.0048);
		}
		// A ring that closes as the pinch does, and fills with ink when it draws.
		ctx.globalAlpha = 1;
		ctx.lineWidth = 0.0035;
		ctx.strokeStyle = held ? inkColour[held.ink] : colour;
		ctx.beginPath();
		ctx.arc(at.x, at.y, pointer.down ? 0.014 : 0.02, 0, Math.PI * 2);
		ctx.stroke();
		if (pointer.down || held) {
			ctx.fillStyle = held ? '#fff' : colour;
			this.dot(at, 0.008);
		}
		if (held) {
			// How bright the held shape's tone is, as a dial around the pinch.
			const [from, sweep] = [Math.PI * 0.75, Math.PI * 1.5];
			ctx.lineWidth = 0.005;
			ctx.globalAlpha = 0.3;
			ctx.strokeStyle = '#fff';
			ctx.beginPath();
			ctx.arc(at.x, at.y, 0.045, from, from + sweep);
			ctx.stroke();
			ctx.globalAlpha = 1;
			ctx.beginPath();
			ctx.arc(at.x, at.y, 0.045, from, from + sweep * Math.max(0.01, held.tone));
			ctx.stroke();
		}
	}

	private drawLabels(now: number) {
		const { ctx } = this;
		this.labels = this.labels.filter((label) => now - label.born < 1.3);
		for (const { text, at, born } of this.labels) {
			ctx.save();
			ctx.globalAlpha = Math.min(1, (1.3 - (now - born)) * 3);
			// Text is laid out at a normal size and shrunk, because browsers round tiny font sizes.
			ctx.translate(at.x, at.y);
			ctx.scale(0.001, 0.001);
			ctx.font = '600 30px "Familjen Grotesk Variable", sans-serif';
			ctx.textAlign = 'center';
			ctx.textBaseline = 'middle';
			ctx.lineWidth = 7;
			ctx.strokeStyle = 'rgb(4 18 28 / 0.55)';
			ctx.strokeText(text, 0, 0);
			ctx.fillStyle = '#fff';
			ctx.fillText(text, 0, 0);
			ctx.restore();
		}
	}

	private dot(at: Vec, radius: number) {
		this.ctx.beginPath();
		this.ctx.arc(at.x, at.y, radius, 0, Math.PI * 2);
		this.ctx.fill();
	}
}

/** Which way is sideways at a point of an outline. */
function normal(outline: Vec[], i: number, closed: boolean): Vec {
	const n = outline.length;
	const a = outline[closed ? (i + n - 1) % n : Math.max(0, i - 1)];
	const b = outline[closed ? (i + 1) % n : Math.min(n - 1, i + 1)];
	const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
	return { x: -(b.y - a.y) / length, y: (b.x - a.x) / length };
}
