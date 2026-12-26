import { coverScale } from '#lib/pond/input.ts';
import { EYE, rotate, viewHeight } from './math.ts';
import { MATERIALS } from './materials.ts';
import { padPlace, PADS, PALM, type Sculptor } from './sculptor.ts';
import { FINISH, HAND, MOST_LUMPS, MOST_SHADES, SCENE, VERTEX } from './shaders.ts';
import { N, WARM_N, type Box } from './volume.ts';

const FINGER = 0.1 * PALM;
/** How thick a hand is at each joint. */
const THICK = [1.75, 1.6, 1.35, 1.15, 0.95, 1.5, 1.15, 1, 0.85, 1.5, 1.2, 1.05, 0.88, 1.45, 1.12, 1, 0.84, 1.35, 0.98, 0.88, 0.75].map((r) => r * FINGER);
/** Enough places on a hand for a soft shadow. */
const SHADE_PADS = PADS.filter(({ finger, share }) => (finger < 0 ? share === 0.3 : share === 0));
/** Pixels worth drawing at most. The scale drops further on computers that can't keep up. */
const MOST_PIXELS = 1_900_000;
const [SMALLEST_SCALE, HAND_SCALE] = [0.4, 0.75];

const linear = (hex: string) => [1, 3, 5].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255) ** 2.2);

interface Target {
	texture: WebGLTexture;
	buffer: WebGLFramebuffer;
	depth: WebGLRenderbuffer | null;
	width: number;
	height: number;
}

interface Program {
	program: WebGLProgram;
	at: (name: string) => WebGLUniformLocation | null;
}

export interface View {
	aspect: number;
	/** The camera picture, for the reflection in metal. Null when there is none. */
	video: HTMLVideoElement | null;
	mirror: boolean;
	/** Width of the camera picture divided by its height. */
	videoAspect: number;
	/** How strongly the camera picture shows behind the clay, 0–1. */
	ghost: number;
	/** Less movement, for people who asked their computer for that. */
	still: boolean;
}

/** Draws the clay straight from its volume, without turning it into triangles first. */
export class Renderer {
	private gl: WebGL2RenderingContext;
	private sceneProgram: Program;
	private handProgram: Program;
	private finishProgram: Program;
	private clay: WebGLTexture;
	private warm: WebGLTexture;
	private video: WebGLTexture;
	private scene: Target;
	private hands: Target;
	private time = 0;
	private seen = 0;
	private lastPicture = -1;
	private wasWarm = true;
	private look = MATERIALS.map(() => 0);
	private backdrop: number[][] | null = null;
	private quality = 1;
	private pace = 1 / 60;
	private sinceChange = 0;
	private patience = 4;

	/** Throws if the browser can't do it. */
	constructor(private canvas: HTMLCanvasElement) {
		const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' });
		if (!gl) throw new Error('WebGL 2 is unavailable');
		if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) {
			throw new Error('This graphics card can’t draw to the texture format the clay needs');
		}
		this.gl = gl;
		this.sceneProgram = this.program(SCENE);
		this.handProgram = this.program(HAND);
		this.finishProgram = this.program(FINISH);
		gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
		gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
		gl.enableVertexAttribArray(0);
		gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

		this.clay = this.texture(gl.TEXTURE_3D, gl.LINEAR_MIPMAP_LINEAR);
		gl.texStorage3D(gl.TEXTURE_3D, 1 + Math.log2(N), gl.R16F, N, N, N);
		this.warm = this.texture(gl.TEXTURE_3D, gl.LINEAR);
		gl.texStorage3D(gl.TEXTURE_3D, 1, gl.R16F, WARM_N, WARM_N, WARM_N);
		this.video = this.texture(gl.TEXTURE_2D, gl.LINEAR_MIPMAP_LINEAR);
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
		gl.generateMipmap(gl.TEXTURE_2D);
		this.scene = this.target(1, 1, false);
		this.hands = this.target(1, 1, true);
	}

	draw(sculptor: Sculptor, view: View, dt: number) {
		const { gl, canvas } = this;
		this.time += view.still ? 0 : dt;
		this.adapt(dt);
		this.resize();
		this.upload(sculptor);
		this.reflect(view, dt);
		this.fade(sculptor, dt);

		const height = viewHeight(view.aspect);
		this.drawScene(sculptor, view, height);
		this.drawHands(sculptor, view, height);

		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
		gl.viewport(0, 0, canvas.width, canvas.height);
		const { program, at } = this.finishProgram;
		gl.useProgram(program);
		this.bind(0, gl.TEXTURE_2D, this.scene.texture);
		this.bind(1, gl.TEXTURE_2D, this.hands.texture);
		gl.uniform1i(at('scene'), 0);
		gl.uniform1i(at('hands'), 1);
		gl.uniform1f(at('aspect'), view.aspect);
		gl.uniform1f(at('height'), height);
		gl.uniform3f(at('tint'), 0.86, 0.93, 0.95);
		gl.drawArrays(gl.TRIANGLES, 0, 3);
	}

	private drawScene(sculptor: Sculptor, view: View, height: number) {
		const { gl, scene } = this;
		const { program, at } = this.sceneProgram;
		const { place, turned, scale } = sculptor;
		gl.bindFramebuffer(gl.FRAMEBUFFER, scene.buffer);
		gl.viewport(0, 0, scene.width, scene.height);
		gl.useProgram(program);
		this.bind(0, gl.TEXTURE_3D, this.clay);
		this.bind(1, gl.TEXTURE_3D, this.warm);
		this.bind(2, gl.TEXTURE_2D, this.video);
		gl.uniform1i(at('clay'), 0);
		gl.uniform1i(at('warm'), 1);
		gl.uniform1i(at('video'), 2);
		gl.uniform1f(at('seen'), this.seen);
		gl.uniform1f(at('mirror'), view.mirror ? 1 : -1);
		gl.uniform1f(at('aspect'), view.aspect);
		gl.uniform1f(at('height'), height);
		gl.uniform1f(at('pixel'), height / EYE / scene.height);
		gl.uniform1f(at('time'), this.time);
		gl.uniform1f(at('size'), scale);
		gl.uniform3f(at('place'), place.x, place.y, place.z);
		const axes = [{ x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: 1 }].map((axis) => rotate(turned, axis));
		gl.uniformMatrix3fv(at('turned'), false, axes.flatMap(({ x, y, z }) => [x, y, z]));
		gl.uniform3fv(at('lit'), this.backdrop![0]);
		gl.uniform3fv(at('dark'), this.backdrop![1]);
		gl.uniform4fv(at('look'), this.look.slice(0, 4));
		gl.uniform1f(at('slime'), this.look[4]);
		const cover = coverScale(view.aspect, view.videoAspect);
		gl.uniform2f(at('cover'), cover.x, cover.y);
		gl.uniform1f(at('ghost'), view.ghost);
		const lumps = sculptor.lumps.filter((l) => l.radius > 0.005).slice(0, MOST_LUMPS);
		gl.uniform1i(at('lumps'), lumps.length);
		if (lumps.length) {
			gl.uniform4fv(at('lump'), lumps.flatMap((l) => {
				const { x, y, z } = sculptor.toLocal(l.at);
				return [x, y, z, l.radius / scale];
			}));
		}
		const shades: number[] = [];
		for (const { joints, shown } of sculptor.hands) {
			if (!joints.length) continue;
			for (const pad of SHADE_PADS) {
				const { x, y, z } = padPlace(joints, pad);
				if (shades.length < MOST_SHADES * 4) shades.push(x, y, z, THICK[pad.from] * shown * sculptor.feel.hand);
			}
		}
		gl.uniform1i(at('shades'), shades.length / 4);
		if (shades.length) gl.uniform4fv(at('shade'), shades);
		gl.drawArrays(gl.TRIANGLES, 0, 3);
	}

	private drawHands(sculptor: Sculptor, view: View, height: number) {
		const { gl, hands } = this;
		gl.bindFramebuffer(gl.FRAMEBUFFER, hands.buffer);
		gl.viewport(0, 0, hands.width, hands.height);
		gl.clearColor(0, 0, 0, 0);
		gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
		const { program, at } = this.handProgram;
		gl.useProgram(program);
		gl.uniform1f(at('aspect'), view.aspect);
		gl.uniform1f(at('height'), height);
		gl.uniform1f(at('pixel'), height / EYE / hands.height);
		gl.enable(gl.DEPTH_TEST);
		gl.enable(gl.SCISSOR_TEST);
		for (const { joints, shown } of sculptor.hands) {
			if (!joints.length || shown < 0.05) continue;
			// Only the part of the window the hand is in.
			const spots = joints.map((p) => {
				const spread = (height * (EYE - p.z)) / EYE;
				return { x: (p.x / spread / view.aspect + 0.5) * hands.width, y: (p.y / spread + 0.5) * hands.height };
			});
			const margin = 0.06 * hands.height * sculptor.feel.hand;
			const [left, right] = [Math.min(...spots.map((s) => s.x)) - margin, Math.max(...spots.map((s) => s.x)) + margin];
			const [bottom, top] = [Math.min(...spots.map((s) => s.y)) - margin, Math.max(...spots.map((s) => s.y)) + margin];
			gl.scissor(Math.floor(left), Math.floor(bottom), Math.ceil(right - left), Math.ceil(top - bottom));
			gl.uniform4fv(at('joint'), joints.flatMap(({ x, y, z }, i) => [x, y, z, THICK[i] * (0.4 + 0.6 * shown) * sculptor.feel.hand]));
			gl.drawArrays(gl.TRIANGLES, 0, 3);
		}
		gl.disable(gl.SCISSOR_TEST);
		gl.disable(gl.DEPTH_TEST);
	}

	/** Sends the parts of the clay that changed. */
	private upload({ volume }: Sculptor) {
		const { gl } = this;
		const boxes = merge(volume.dirty);
		volume.dirty = [];
		if (boxes.length) {
			this.bind(0, gl.TEXTURE_3D, this.clay);
			gl.pixelStorei(gl.UNPACK_ROW_LENGTH, N);
			gl.pixelStorei(gl.UNPACK_IMAGE_HEIGHT, N);
			for (const { x0, y0, z0, x1, y1, z1 } of boxes) {
				if (x1 <= x0 || y1 <= y0 || z1 <= z0) continue;
				gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, x0);
				gl.pixelStorei(gl.UNPACK_SKIP_ROWS, y0);
				gl.pixelStorei(gl.UNPACK_SKIP_IMAGES, z0);
				gl.texSubImage3D(gl.TEXTURE_3D, 0, x0, y0, z0, x1 - x0, y1 - y0, z1 - z0, gl.RED, gl.FLOAT, volume.field);
			}
			for (const name of ['ROW_LENGTH', 'IMAGE_HEIGHT', 'SKIP_PIXELS', 'SKIP_ROWS', 'SKIP_IMAGES'] as const) gl.pixelStorei(gl[`UNPACK_${name}`], 0);
			gl.generateMipmap(gl.TEXTURE_3D);
		}
		if (volume.isWarm || this.wasWarm) {
			this.bind(1, gl.TEXTURE_3D, this.warm);
			gl.texSubImage3D(gl.TEXTURE_3D, 0, 0, 0, 0, WARM_N, WARM_N, WARM_N, gl.RED, gl.FLOAT, volume.warm);
		}
		this.wasWarm = volume.isWarm;
	}

	private reflect({ video }: View, dt: number) {
		const { gl } = this;
		const ready = video !== null && video.readyState >= 2 && video.videoWidth > 0;
		this.seen += ((ready ? 1 : 0) - this.seen) * Math.min(1, dt * 2);
		if (!ready || video.currentTime === this.lastPicture) return;
		this.lastPicture = video.currentTime;
		this.bind(2, gl.TEXTURE_2D, this.video);
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
		gl.generateMipmap(gl.TEXTURE_2D);
	}

	/** Changing material takes a moment, as if it spread through the clay. */
	private fade({ material }: Sculptor, dt: number) {
		const first = !this.backdrop;
		const share = first ? 1 : 1 - Math.exp(-dt / 0.22);
		const colours = material.backdrop.map(linear);
		this.backdrop ??= colours;
		this.backdrop = this.backdrop.map((colour, i) => colour.map((c, j) => c + (colours[i][j] - c) * share));
		this.look = this.look.map((value, i) => {
			const wanted = MATERIALS[i].id === material.id ? 1 : 0;
			const next = value + (wanted - value) * share;
			return Math.abs(next - wanted) < 0.004 ? wanted : next;
		});
	}

	/** Draws fewer pixels when frames take too long, and tries more again later. */
	private adapt(dt: number) {
		if (dt <= 0 || dt > 0.09) return;
		this.pace += (dt - this.pace) * 0.05;
		this.sinceChange += dt;
		if (this.pace > 1 / 45 && this.sinceChange > 1 && this.quality > SMALLEST_SCALE) {
			this.quality = Math.max(SMALLEST_SCALE, this.quality * 0.85);
			this.sinceChange = 0;
			// Each time it turns out to be too much, wait longer before trying again.
			this.patience = Math.min(60, this.patience * 2);
		} else if (this.pace < 1 / 57 && this.sinceChange > this.patience && this.quality < 1) {
			this.quality = Math.min(1, this.quality / 0.85);
			this.sinceChange = 0;
		}
	}

	private resize() {
		const { canvas } = this;
		const fit = Math.min(1, Math.sqrt(MOST_PIXELS / (canvas.width * canvas.height))) * this.quality;
		const [width, height] = [canvas.width, canvas.height].map((n) => Math.max(1, Math.round(n * fit)));
		if (this.scene.width === width && this.scene.height === height) return;
		for (const { texture, buffer, depth } of [this.scene, this.hands]) {
			this.gl.deleteTexture(texture);
			this.gl.deleteFramebuffer(buffer);
			this.gl.deleteRenderbuffer(depth);
		}
		this.scene = this.target(width, height, false);
		this.hands = this.target(Math.ceil(width * HAND_SCALE), Math.ceil(height * HAND_SCALE), true);
	}

	private target(width: number, height: number, deep: boolean): Target {
		const { gl } = this;
		const texture = this.texture(gl.TEXTURE_2D, gl.LINEAR);
		gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, width, height);
		const buffer = gl.createFramebuffer();
		gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
		gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
		let depth: WebGLRenderbuffer | null = null;
		if (deep) {
			depth = gl.createRenderbuffer();
			gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
			gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, width, height);
			gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
		}
		return { texture, buffer, depth, width, height };
	}

	private bind(slot: number, kind: number, texture: WebGLTexture) {
		this.gl.activeTexture(this.gl.TEXTURE0 + slot);
		this.gl.bindTexture(kind, texture);
	}

	private texture(kind: number, shrink: number): WebGLTexture {
		const { gl } = this;
		const texture = gl.createTexture();
		this.bind(3, kind, texture);
		gl.texParameteri(kind, gl.TEXTURE_MIN_FILTER, shrink);
		gl.texParameteri(kind, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
		for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(kind, side, gl.CLAMP_TO_EDGE);
		return texture;
	}

	private program(fragment: string): Program {
		const { gl } = this;
		const program = gl.createProgram();
		for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, fragment]] as const) {
			const shader = gl.createShader(type)!;
			gl.shaderSource(shader, source);
			gl.compileShader(shader);
			if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? 'Shader failed');
			gl.attachShader(program, shader);
		}
		gl.bindAttribLocation(program, 0, 'corner');
		gl.linkProgram(program);
		if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? 'Shader failed');
		const places = new Map<string, WebGLUniformLocation | null>();
		return {
			program,
			at: (name) => {
				if (!places.has(name)) places.set(name, gl.getUniformLocation(program, name));
				return places.get(name)!;
			}
		};
	}

	dispose() {
		this.gl.getExtension('WEBGL_lose_context')?.loseContext();
	}
}

/** Joins boxes that overlap, so cells aren't sent twice. */
function merge(boxes: Box[]): Box[] {
	const result: Box[] = [];
	for (let box of boxes) {
		for (let i = result.length - 1; i >= 0; i--) {
			const other = result[i];
			const apart = box.x0 > other.x1 || other.x0 > box.x1 || box.y0 > other.y1 || other.y0 > box.y1 || box.z0 > other.z1 || other.z0 > box.z1;
			if (apart) continue;
			box = {
				x0: Math.min(box.x0, other.x0), y0: Math.min(box.y0, other.y0), z0: Math.min(box.z0, other.z0),
				x1: Math.max(box.x1, other.x1), y1: Math.max(box.y1, other.y1), z1: Math.max(box.z1, other.z1)
			};
			result.splice(i, 1);
		}
		result.push(box);
	}
	return result;
}
