import type { Mood } from './music.ts';

/** Size of the grid the ripples are worked out on. Small, because water is smooth. */
const GRID_HEIGHT = 200;
const STEP_SECONDS = 1 / 120;
const MOST_DROPS = 24;

const VERTEX = `#version 300 es
in vec2 corner;
out vec2 uv;
void main() {
	uv = corner * 0.5 + 0.5;
	gl_Position = vec4(corner, 0.0, 1.0);
}`;

/** The wave equation: each spot is pulled towards the average of its neighbours, and overshoots. */
const RIPPLE = `#version 300 es
precision highp float;
uniform sampler2D water;
uniform vec2 texel;
uniform float aspect;
uniform int count;
uniform vec4 drops[${MOST_DROPS}];
in vec2 uv;
out vec4 result;
void main() {
	vec2 state = texture(water, uv).rg;
	float around = 0.25 * (
		texture(water, uv + vec2(texel.x, 0.0)).r + texture(water, uv - vec2(texel.x, 0.0)).r +
		texture(water, uv + vec2(0.0, texel.y)).r + texture(water, uv - vec2(0.0, texel.y)).r);
	float speed = (state.g + (around - state.r) * 0.62) * 0.988;
	float height = (state.r + speed) * 0.9985;
	for (int i = 0; i < count; i++) {
		vec2 away = (uv - drops[i].xy) * vec2(aspect, 1.0);
		height -= drops[i].w * exp(-dot(away, away) / (drops[i].z * drops[i].z));
	}
	result = vec4(clamp(height, -1.0, 1.0), clamp(speed, -1.0, 1.0), 0.0, 1.0);
}`;

/** Your reflection, bent by the ripples and dyed the colour of the water. */
const SURFACE = `#version 300 es
precision highp float;
uniform sampler2D water;
uniform sampler2D video;
uniform vec2 texel;
uniform vec2 cover;
uniform float aspect;
uniform float mirror;
uniform float reflection;
uniform float time;
uniform float swell;
uniform vec3 deep;
uniform vec3 body;
uniform vec3 light;
in vec2 uv;
out vec4 colour;

float waves(vec2 p) {
	float h = sin(p.x * 3.1 + time * 0.37) + sin(p.y * 4.3 - time * 0.29 + p.x * 1.7);
	h += 0.6 * sin((p.x + p.y) * 7.3 + time * 0.53) + 0.4 * sin((p.x * 0.8 - p.y) * 11.0 - time * 0.71);
	return h;
}

/** Light on the bed of a pool: two sets of wandering ridges, brightest where they cross. */
float threads(vec2 p) {
	float t = time * 0.22;
	p += 0.55 * vec2(sin(p.y * 1.3 + t), cos(p.x * 1.1 - t * 0.8));
	p += 0.3 * vec2(sin(p.y * 2.9 - t * 1.3), cos(p.x * 2.6 + t));
	float a = 1.0 - abs(sin(p.x * 1.5 + 0.8 * sin(p.y * 1.2 + t)));
	float b = 1.0 - abs(sin(p.y * 1.7 - 0.8 * sin(p.x * 1.4 - t)));
	return pow(max(a, b), 7.0) * 0.55 + pow(a * b, 2.0);
}

void main() {
	vec2 p = (uv - 0.5) * vec2(aspect, 1.0);
	float left = texture(water, uv - vec2(texel.x, 0.0)).r;
	float right = texture(water, uv + vec2(texel.x, 0.0)).r;
	float below = texture(water, uv - vec2(0.0, texel.y)).r;
	float above = texture(water, uv + vec2(0.0, texel.y)).r;
	vec2 slope = vec2(right - left, above - below);
	vec2 e = vec2(0.01, 0.0);
	vec2 drift = vec2(waves(p + e.xy) - waves(p - e.xy), waves(p + e.yx) - waves(p - e.yx)) * swell;
	vec2 bend = slope * 0.55 + drift * 0.035;

	vec2 at = (uv - 0.5 + bend) / cover;
	at.x *= mirror;
	float seen = dot(textureLod(video, vec2(at.x + 0.5, 0.5 - at.y), 1.5).rgb, vec3(0.3, 0.59, 0.11));
	seen = smoothstep(0.04, 0.95, seen);

	// Light falls in from the upper right.
	float calm = 0.12 + 0.42 * smoothstep(1.25, 0.0, distance(p, vec2(aspect * 0.28, 0.5)));
	float shade = mix(calm, 0.06 + calm * 0.22 + seen * 0.52, reflection);
	shade += threads(p * 5.0 + bend * 30.0 + 9.0) * mix(0.17, 0.05, reflection) * swell;
	shade *= 1.0 - 0.3 * dot(p, p) / (aspect * aspect * 0.25 + 0.25);

	float glint = dot(slope, normalize(vec2(0.5, 0.85)));
	shade = clamp(shade + glint * 5.0, 0.0, 1.0);
	colour = vec4(mix(mix(deep, body, smoothstep(0.0, 0.5, shade)), light, smoothstep(0.4, 1.0, shade)), 1.0);
	colour.rgb += light * min(pow(max(glint * 11.0, 0.0), 2.0) * 0.5, 0.6);
	colour.rgb *= 1.0 - clamp(-glint * 4.0, 0.0, 0.45);
	// Hides the bands that slow gradients show on screens with 256 levels.
	colour.rgb += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
}`;

export interface Drop {
	/** Pond units. */
	x: number;
	y: number;
	radius: number;
	depth: number;
}

export interface WaterView {
	mood: Mood;
	/** Width divided by height. */
	aspect: number;
	/** The camera picture, or null to show only water. */
	video: HTMLVideoElement | null;
	mirror: boolean;
	/** How large the picture is, relative to the view, so that it fills it. */
	cover: { x: number; y: number };
	/** Less movement, for people who asked their computer for that. */
	still: boolean;
}

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);

/** The surface of the pond, on the graphics card. */
export class Water {
	private gl: WebGL2RenderingContext;
	private ripple: WebGLProgram;
	private surface: WebGLProgram;
	private grids: { texture: WebGLTexture; target: WebGLFramebuffer }[] = [];
	private grid = { width: 0, height: GRID_HEIGHT };
	private video: WebGLTexture;
	private drops: Drop[] = [];
	private behind = 0;
	private time = 0;
	private reflection = 0;
	private lastPicture = -1;
	private colours: { deep: number[]; body: number[]; light: number[] } | null = null;

	/** Throws if the browser can't do it. */
	constructor(private canvas: HTMLCanvasElement) {
		const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' });
		if (!gl) throw new Error('WebGL 2 is unavailable');
		if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) {
			throw new Error('This graphics card can’t draw to the texture format the ripples need');
		}
		this.gl = gl;
		this.ripple = this.program(RIPPLE);
		this.surface = this.program(SURFACE);
		gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
		gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
		gl.enableVertexAttribArray(0);
		gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
		this.video = this.texture(gl.LINEAR_MIPMAP_LINEAR);
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
		gl.generateMipmap(gl.TEXTURE_2D);
	}

	drop(drop: Drop) {
		if (this.drops.length < MOST_DROPS) this.drops.push(drop);
	}

	draw(view: WaterView, dt: number) {
		const { gl, canvas } = this;
		const { aspect } = view;
		this.resize(aspect);
		this.time += dt;
		this.behind = Math.min(this.behind + dt, STEP_SECONDS * 6);
		while (this.behind >= STEP_SECONDS) {
			this.behind -= STEP_SECONDS;
			this.advance(aspect, view.still ? 0.3 : 1);
		}

		gl.bindFramebuffer(gl.FRAMEBUFFER, null);
		gl.viewport(0, 0, canvas.width, canvas.height);
		gl.useProgram(this.surface);
		const at = (name: string) => gl.getUniformLocation(this.surface, name);
		gl.activeTexture(gl.TEXTURE0);
		gl.bindTexture(gl.TEXTURE_2D, this.grids[0].texture);
		gl.activeTexture(gl.TEXTURE1);
		gl.bindTexture(gl.TEXTURE_2D, this.video);
		const { video } = view;
		const ready = video !== null && video.readyState >= 2 && video.videoWidth > 0;
		if (ready && video.currentTime !== this.lastPicture) {
			this.lastPicture = video.currentTime;
			gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
			gl.generateMipmap(gl.TEXTURE_2D);
		}
		// The reflection surfaces slowly, and the water changes colour slowly.
		this.reflection += ((ready ? 1 : 0) - this.reflection) * Math.min(1, dt * 1.8);
		const wanted = { deep: rgb(view.mood.deep), body: rgb(view.mood.body), light: rgb(view.mood.light) };
		this.colours ??= wanted;
		for (const key of ['deep', 'body', 'light'] as const) {
			this.colours[key] = this.colours[key].map((c, i) => c + (wanted[key][i] - c) * Math.min(1, dt * 2.2));
		}
		gl.uniform1i(at('water'), 0);
		gl.uniform1i(at('video'), 1);
		gl.uniform2f(at('texel'), 1 / this.grid.width, 1 / this.grid.height);
		gl.uniform2f(at('cover'), view.cover.x, view.cover.y);
		gl.uniform1f(at('aspect'), aspect);
		gl.uniform1f(at('mirror'), view.mirror ? -1 : 1);
		gl.uniform1f(at('reflection'), this.reflection);
		gl.uniform1f(at('time'), view.still ? 0 : this.time);
		gl.uniform1f(at('swell'), view.still ? 0.4 : 1);
		gl.uniform3fv(at('deep'), this.colours.deep);
		gl.uniform3fv(at('body'), this.colours.body);
		gl.uniform3fv(at('light'), this.colours.light);
		gl.drawArrays(gl.TRIANGLES, 0, 3);
	}

	private advance(aspect: number, amount: number) {
		const { gl } = this;
		const [from, to] = this.grids;
		gl.bindFramebuffer(gl.FRAMEBUFFER, to.target);
		gl.viewport(0, 0, this.grid.width, this.grid.height);
		gl.useProgram(this.ripple);
		const at = (name: string) => gl.getUniformLocation(this.ripple, name);
		gl.activeTexture(gl.TEXTURE0);
		gl.bindTexture(gl.TEXTURE_2D, from.texture);
		gl.uniform1i(at('water'), 0);
		gl.uniform2f(at('texel'), 1 / this.grid.width, 1 / this.grid.height);
		gl.uniform1f(at('aspect'), aspect);
		gl.uniform1i(at('count'), this.drops.length);
		if (this.drops.length) {
			gl.uniform4fv(
				at('drops'),
				this.drops.flatMap((d) => [d.x / aspect + 0.5, 1 - d.y, d.radius, d.depth * amount])
			);
		}
		this.drops = [];
		gl.drawArrays(gl.TRIANGLES, 0, 3);
		this.grids.reverse();
	}

	private resize(aspect: number) {
		const { gl } = this;
		const width = Math.min(640, Math.round(GRID_HEIGHT * aspect));
		if (width === this.grid.width) return;
		this.grid.width = width;
		for (const { texture, target } of this.grids) {
			gl.deleteTexture(texture);
			gl.deleteFramebuffer(target);
		}
		gl.activeTexture(gl.TEXTURE0);
		this.grids = [0, 1].map(() => {
			const texture = this.texture(gl.LINEAR);
			gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, GRID_HEIGHT, 0, gl.RGBA, gl.HALF_FLOAT, null);
			const target = gl.createFramebuffer();
			gl.bindFramebuffer(gl.FRAMEBUFFER, target);
			gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
			gl.clearColor(0, 0, 0, 1);
			gl.clear(gl.COLOR_BUFFER_BIT);
			return { texture, target };
		});
	}

	private texture(shrink: number): WebGLTexture {
		const { gl } = this;
		const texture = gl.createTexture();
		gl.bindTexture(gl.TEXTURE_2D, texture);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, shrink);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
		return texture;
	}

	private program(fragment: string): WebGLProgram {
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
		return program;
	}

	dispose() {
		this.gl.getExtension('WEBGL_lose_context')?.loseContext();
	}
}
