import { BAND, HALF, N, SEAM } from './volume.ts';
import { EYE } from './math.ts';

const float = (n: number) => n.toFixed(6);

export const MOST_LUMPS = 4;
export const MOST_SHADES = 32;

export const VERTEX = `#version 300 es
in vec2 corner;
out vec2 uv;
void main() {
	uv = corner * 0.5 + 0.5;
	gl_Position = vec4(corner, 0.0, 1.0);
}`;

const SHARED = `#version 300 es
precision highp float;
precision highp sampler3D;
const vec3 EYE = vec3(0.0, 0.0, ${float(EYE)});
/** Where the light comes from: above, to the left and a little in front. */
const vec3 SUN = normalize(vec3(-0.55, 0.85, 0.55));
uniform float aspect;
/** Height of the scene that fits in the window. */
uniform float height;
in vec2 uv;

vec3 sight(vec2 at) {
	return normalize(vec3((at - 0.5) * vec2(aspect, 1.0) * height, 0.0) - EYE);
}
`;

/** The clay, and the room it is in. Leaves the distance from the eye in alpha. */
export const SCENE = `${SHARED}
uniform sampler3D clay;
uniform sampler3D warm;
uniform sampler2D video;
uniform float seen;
uniform float mirror;
uniform vec3 place;
uniform mat3 turned;
uniform float size;
uniform float pixel;
uniform float time;
uniform vec3 lit;
uniform vec3 dark;
/** How much of each material: clay, wax, metal, lava. They fade into each other. */
uniform vec4 look;
uniform float slime;
/** Size of the camera picture relative to the window, and how strongly it shows behind the clay. */
uniform vec2 cover;
uniform float ghost;
uniform int lumps;
uniform vec4 lump[${MOST_LUMPS}];
/** Balls that stand in for the hands when working out their shadows. */
uniform int shades;
uniform vec4 shade[${MOST_SHADES}];
out vec4 colour;

const float HALF = ${float(HALF)};
const float BAND = ${float(BAND)};
const float SEAM = ${float(SEAM)};
const float CELLS = ${float(N)};
const float FLOOR = -1.42;

float blend(float a, float b) {
	float h = max(SEAM - abs(a - b), 0.0) / SEAM;
	return min(a, b) - h * h * SEAM * 0.25;
}
float withLumps(vec3 p, float d) {
	for (int i = 0; i < lumps; i++) d = blend(d, length(p - lump[i].xyz) - lump[i].w);
	return d;
}
float map(vec3 p) {
	return withLumps(p, textureLod(clay, p / (2.0 * HALF) + 0.5, 0.0).r);
}

/** Smoother than the graphics card's own blending between cells, which would show as facets in reflections. */
float cubic(vec3 p) {
	vec3 at = (p / (2.0 * HALF) + 0.5) * CELLS - 0.5;
	vec3 i = floor(at);
	vec3 f = at - i;
	vec3 g = 1.0 - f;
	vec3 w0 = g * g * g / 6.0;
	vec3 w1 = 2.0 / 3.0 - 0.5 * f * f * (2.0 - f);
	vec3 w2 = 2.0 / 3.0 - 0.5 * g * g * (2.0 - g);
	vec3 w3 = f * f * f / 6.0;
	vec3 s0 = w0 + w1;
	vec3 s1 = w2 + w3;
	vec3 a = (i - 0.5 + w1 / s0) / CELLS;
	vec3 b = (i + 1.5 + w3 / s1) / CELLS;
	#define TAP(x, y, z) textureLod(clay, vec3(x, y, z), 0.0).r
	return mix(
		mix(mix(TAP(b.x, b.y, b.z), TAP(a.x, b.y, b.z), s0.x), mix(TAP(b.x, a.y, b.z), TAP(a.x, a.y, b.z), s0.x), s0.y),
		mix(mix(TAP(b.x, b.y, a.z), TAP(a.x, b.y, a.z), s0.x), mix(TAP(b.x, a.y, a.z), TAP(a.x, a.y, a.z), s0.x), s0.y),
		s0.z);
}
vec3 normalAt(vec3 p) {
	const vec2 e = vec2(0.6 * 2.0 * HALF / CELLS, 0.0);
	#define F(q) withLumps(q, cubic(q))
	return normalize(vec3(
		F(p + e.xyy) - F(p - e.xyy),
		F(p + e.yxy) - F(p - e.yxy),
		F(p + e.yyx) - F(p - e.yyx)) + 1e-7);
}
/** How full of clay the neighbourhood of a spot is, 0–1. Higher levels look at a wider one. */
float full(vec3 p, float level) {
	float d = withLumps(p, textureLod(clay, p / (2.0 * HALF) + 0.5, level).r);
	return clamp(0.5 - d / (2.0 * BAND), 0.0, 1.0);
}

float hash(vec3 p) {
	uvec3 q = uvec3(ivec3(p)) * uvec3(1597334673u, 3812015801u, 2798796415u);
	uint h = (q.x ^ q.y ^ q.z) * 1597334673u;
	return float(h ^ (h >> 16)) / 4294967295.0;
}
float noise(vec3 p) {
	vec3 i = floor(p);
	vec3 f = fract(p);
	f = f * f * (3.0 - 2.0 * f);
	return mix(
		mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
		mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y),
		f.z);
}
float layers(vec3 p) {
	return 0.55 * noise(p) + 0.28 * noise(p * 2.1 + 3.7) + 0.17 * noise(p * 4.3 + 9.1);
}

vec3 wall(vec2 at) {
	float glow = smoothstep(1.15, 0.0, distance((at - vec2(0.42, 0.62)) * vec2(aspect * 0.75, 1.0), vec2(0.0)));
	vec3 c = mix(dark, lit, glow * glow * 0.85);
	if (ghost * seen > 0.0) {
		// You, dimly, in the colours of the room.
		vec2 spot = (at - 0.5) / cover;
		spot.x *= -mirror;
		vec3 you = textureLod(video, vec2(spot.x, -spot.y) + 0.5, 1.5).rgb;
		you *= you;
		float grey = dot(you, vec3(0.25, 0.65, 0.1));
		vec3 tinted = mix((lit * 1.5 + 0.08) * grey, you * 0.5, 0.3);
		c = mix(c, c * 0.45 + tinted, min(1.0, ghost * seen));
	}
	return c;
}

/** What a mirror would see: a studio with two soft lamps, and you. */
vec3 room(vec3 r, float rough) {
	vec3 c = mix(dark * 0.5, lit * 1.1, smoothstep(-0.5, 0.9, r.y));
	float soft = 0.06 + rough * 0.6;
	vec2 a = vec2(dot(r, normalize(vec3(0.9, 0.0, 0.75))), r.y - 0.55);
	c += 2.6 * smoothstep(0.42 + soft, 0.42 - soft, abs(a.x + 0.35)) * smoothstep(0.3 + soft, 0.3 - soft, abs(a.y)) * step(-0.4, r.z);
	c += 1.3 * vec3(0.75, 0.88, 1.0) * smoothstep(0.12 + soft, 0.12 - soft, abs(r.x - 0.82)) * smoothstep(0.7 + soft, 0.7 - soft, abs(r.y));
	c *= 1.0 - 0.65 * smoothstep(0.05, -0.12, r.y) * smoothstep(-0.9, -0.1, r.y);
	if (seen > 0.0 && r.z > 0.0) {
		vec2 at = r.xy / (0.55 + r.z) * vec2(0.42, -0.6);
		at.x *= -mirror;
		vec3 you = textureLod(video, at + 0.5, 1.0 + rough * 5.0).rgb;
		you *= you;
		vec2 edge = smoothstep(vec2(0.5), vec2(0.34), abs(at));
		c = mix(c, you * 1.5 + c * 0.3, edge.x * edge.y * seen * 0.8);
	}
	return c;
}

/** Light left after the hands and the clay itself have blocked some. */
float sunlight(vec3 world, vec3 local, vec3 n) {
	vec3 along = SUN * turned;
	float light = 1.0;
	float t = 0.05;
	for (int i = 0; i < 16 && t < 1.7; i++) {
		float d = map(local + along * t);
		light = min(light, 0.5 + 0.5 * d / (0.13 * t));
		if (light < 0.0) break;
		t += clamp(d, 0.04, 0.16);
	}
	light = max(light, 0.0);
	light = light * light * (3.0 - 2.0 * light);
	for (int i = 0; i < shades; i++) {
		vec3 to = shade[i].xyz - world;
		float r = shade[i].w;
		float b = dot(to, SUN);
		if (b < 0.0) continue;
		float miss = sqrt(max(0.0, dot(to, to) - b * b));
		light *= mix(1.0, smoothstep(r * 0.3, r * 1.2 + b * 0.35, miss), 0.8);
	}
	return light;
}
float openness(vec3 world, vec3 local, vec3 nl, vec3 n) {
	float hidden = 0.0;
	hidden += full(local + nl * 0.07, 1.0) * 0.55;
	hidden += full(local + nl * 0.16, 2.0) * 0.8;
	hidden += full(local + nl * 0.34, 3.0) * 0.8;
	float open = clamp(1.15 - hidden, 0.0, 1.0);
	for (int i = 0; i < shades; i++) {
		vec3 to = shade[i].xyz - world;
		float d2 = dot(to, to);
		float r = shade[i].w;
		open *= 1.0 - 0.75 * clamp(dot(n, to) / sqrt(d2), 0.0, 1.0) * min(1.0, r * r / d2);
	}
	return open;
}
/** Light that has come through the clay, for wax. */
float through(vec3 local, vec3 nl) {
	vec3 along = SUN * turned;
	float thick = 0.0;
	for (int i = 1; i <= 7; i++) thick += full(local - nl * 0.02 + along * (float(i) * 0.12), 1.0);
	return exp(-thick * 0.62);
}
float shine(vec3 n, vec3 v, float sharp) {
	return pow(max(dot(n, normalize(SUN + v)), 0.0), sharp) * (sharp + 8.0) / 25.0;
}

vec3 surface(vec3 local, vec3 world, vec3 rd) {
	vec3 nl = normalAt(local);
	float fresh = textureLod(warm, local / (2.0 * HALF) + 0.5, 0.0).r;
	float grain = layers(local * 26.0);
	// Clay and lava are rough. The bumps turn with the sculpture.
	float rough = look.x * 0.0075 * (1.0 - fresh * 0.7) + look.w * 0.05;
	if (rough > 0.001) {
		const vec2 e = vec2(0.012, 0.0);
		vec3 bump = vec3(layers((local + e.xyy) * 26.0), layers((local + e.yxy) * 26.0), layers((local + e.yyx) * 26.0)) - grain;
		nl = normalize(nl - (bump - nl * dot(bump, nl)) / e.x * rough);
	}
	// Slime quivers where it was touched.
	if (slime > 0.001) nl = normalize(nl + slime * fresh * 0.09 * sin(local.yzx * 15.0 + local.zxy * 6.0 + time * vec3(5.1, 4.3, 5.7)));
	vec3 n = turned * nl;
	vec3 v = -rd;
	float facing = max(dot(n, v), 0.0);
	float rim = pow(1.0 - facing, 4.0);
	float open = openness(world, local, nl, n);
	float sun = sunlight(world, local, n);
	float direct = max(dot(n, SUN), 0.0) * sun;
	vec3 sky = mix(dark * 0.8 + 0.05, lit * 0.7 + 0.36, 0.5 + 0.5 * n.y) * open;
	vec3 result = vec3(0.0);

	if (look.x > 0.001) {
		vec3 base = mix(vec3(0.36, 0.115, 0.055), vec3(0.50, 0.185, 0.095), layers(local * 5.0));
		base *= 0.88 + 0.24 * grain;
		float speck = smoothstep(0.8, 0.88, noise(local * 58.0));
		base = mix(base, vec3(0.24, 0.10, 0.07), speck * 0.55);
		// Damp where it was just worked, and drying.
		base *= 1.0 - 0.38 * fresh;
		vec3 c = base * (sky + vec3(2.1, 1.9, 1.7) * direct);
		c += base * vec3(0.5, 0.14, 0.05) * max(0.0, 0.35 - abs(dot(n, SUN))) * sun;
		c += (0.03 + 0.4 * fresh) * shine(n, v, mix(12.0, 60.0, fresh)) * sun;
		c += rim * (0.1 + 0.3 * fresh) * room(reflect(rd, n), 0.7) * open;
		result += c * look.x;
	}
	if (look.y > 0.001) {
		vec3 base = vec3(0.80, 0.46, 0.15);
		float glow = through(local, nl);
		vec3 c = base * (sky * 0.5 + vec3(0.95, 0.88, 0.78) * (direct * 0.8 + 0.2 * max(0.0, 0.5 + 0.5 * dot(n, SUN)) * sun));
		c += vec3(1.1, 0.34, 0.05) * glow * (0.55 + 0.6 * (1.0 - facing));
		c += vec3(0.30, 0.07, 0.01) * open * 0.5;
		c += 0.42 * shine(n, v, 70.0) * sun + (0.035 + rim * 0.5) * room(reflect(rd, n), 0.25 - 0.15 * fresh) * open;
		result += c * look.y;
	}
	if (look.z > 0.001) {
		vec3 r = reflect(rd, n);
		vec3 c = room(r, 0.02) * mix(vec3(0.86, 0.9, 0.94), vec3(1.0), rim);
		c *= mix(0.35, 1.0, open) * mix(0.75, 1.0, sun);
		result += c * look.z;
	}
	if (look.w > 0.001) {
		float crack = abs(layers(local * 5.5 + 0.4 * noise(local * 3.0 + time * 0.12)) - 0.5);
		float seam = smoothstep(0.075, 0.0, crack);
		float pulse = 0.75 + 0.25 * sin(time * 0.9 + local.y * 3.0 + 4.0 * noise(local * 2.0));
		float heat = clamp(seam * 0.62 * pulse + fresh * (0.75 + 0.4 * seam), 0.0, 1.25);
		vec3 base = mix(vec3(0.045, 0.032, 0.03), vec3(0.11, 0.075, 0.065), grain) * (1.0 - 0.5 * seam);
		vec3 c = base * (sky * 1.2 + vec3(2.2, 1.9, 1.7) * direct) + 0.1 * shine(n, v, 24.0) * sun + rim * 0.12 * lit;
		c += vec3(3.4, 0.62, 0.05) * heat * heat + vec3(1.2, 1.1, 0.35) * pow(heat, 5.0);
		result += c * look.w;
	}
	if (slime > 0.001) {
		vec3 into = refract(rd, n, 0.75);
		vec3 along = into * turned;
		float thick = 0.0;
		float bubbles = 0.0;
		for (int i = 1; i <= 8; i++) {
			vec3 q = local + along * (float(i) * 0.13);
			float inside = full(q, 0.5);
			thick += inside * 0.13;
			bubbles += inside * smoothstep(0.83, 0.93, noise(q * 13.0 + vec3(0.0, -time * 0.12, 0.0))) * exp(-float(i) * 0.35);
		}
		vec3 left = exp(-thick * vec3(1.9, 0.4, 3.4));
		float glow = through(local, nl);
		vec3 c = wall(uv + (into.xy - rd.xy) * 0.3) * 1.5 * left;
		c += (1.0 - left) * vec3(0.20, 0.52, 0.025) * (sky * 0.7 + 0.35 * direct + 0.12);
		c += vec3(0.42, 0.85, 0.06) * glow * (0.35 + 0.45 * (1.0 - facing));
		c += vec3(0.5, 0.8, 0.2) * bubbles * 0.35;
		c += (0.9 * shine(n, v, 160.0) + 0.12 * shine(n, v, 18.0)) * sun;
		c += (0.05 + rim * 0.65) * room(reflect(rd, n), 0.05) * open;
		result += c * slime;
	}
	return result;
}

vec2 crossBox(vec3 o, vec3 d) {
	vec3 a = (-HALF - o) / d;
	vec3 b = (HALF - o) / d;
	vec3 near = min(a, b);
	vec3 far = max(a, b);
	return vec2(max(max(near.x, near.y), near.z), min(min(far.x, far.y), far.z));
}

void main() {
	vec3 rd = sight(uv);
	colour = vec4(wall(uv), 100.0);

	// The floor has no edge: it fades into the wall.
	if (rd.y < -0.01) {
		float t = (FLOOR - EYE.y) / rd.y;
		vec3 spot = EYE + rd * t;
		float there = smoothstep(-5.0, -0.5, spot.z);
		vec3 from = (spot - place) * turned / size;
		vec3 up = normalize(vec3(-0.2, 1.0, 0.15)) * turned;
		float blocked = 0.0;
		for (int i = 0; i < 7; i++) {
			float far = (0.3 + float(i) * 0.32) / size;
			float level = 2.0 + float(i) * 0.4;
			blocked += full(from + up * far, level) * (1.0 - float(i) * 0.09);
		}
		colour.rgb = mix(colour.rgb, colour.rgb * 1.12 + lit * 0.03, there);
		colour.rgb *= 1.0 - there * 0.72 * (1.0 - exp(-blocked * 0.75));
		float glow = look.w * 0.05 + look.y * 0.004;
		colour.rgb += there * glow * vec3(1.0, 0.33, 0.08) * blocked;
	}

	vec3 o = (EYE - place) * turned / size;
	vec3 d = rd * turned;
	vec2 span = crossBox(o, d);
	if (span.x > span.y) span = vec2(1e5, -1e5);
	for (int i = 0; i < lumps; i++) {
		vec3 to = o - lump[i].xyz;
		float r = lump[i].w + 0.1;
		float b = dot(to, d);
		float h = b * b - dot(to, to) + r * r;
		if (h > 0.0) span = vec2(min(span.x, -b - sqrt(h)), max(span.y, -b + sqrt(h)));
	}
	if (span.x > span.y) return;
	float t = max(span.x, 0.0);
	float best = 1e5;
	float bestT = t;
	bool hit = false;
	for (int i = 0; i < 110 && t < span.y; i++) {
		float near = map(o + d * t);
		float wide = pixel * t;
		if (near / wide < best) {
			best = near / wide;
			bestT = t;
		}
		if (near < wide * 0.25) {
			hit = true;
			break;
		}
		t += max(near * 0.85, 0.003);
	}
	// Rays that only just miss are partly covered, which softens the outline.
	float cover = hit ? 1.0 : clamp(1.0 - best, 0.0, 1.0);
	if (cover <= 0.0) return;
	vec3 local = o + d * bestT;
	vec3 world = EYE + rd * bestT * size;
	colour = vec4(mix(colour.rgb, surface(local, world, rd), cover), cover > 0.5 ? bestT * size : colour.a);
}`;

/** One hand, as a smooth solid. Leaves which way it faces, how much of the pixel it covers and its distance. */
export const HAND = `${SHARED}
uniform vec4 joint[21];
uniform float pixel;
out vec4 result;

float bone(vec3 p, vec4 a, vec4 b) {
	vec3 pa = p - a.xyz;
	vec3 ba = b.xyz - a.xyz;
	float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0);
	return length(pa - ba * h) - mix(a.w, b.w, h);
}
float join(float a, float b, float k) {
	float h = max(k - abs(a - b), 0.0) / k;
	return min(a, b) - h * h * k * 0.25;
}
float hand(vec3 p) {
	float palm = 1e5;
	float all = 1e5;
	for (int f = 0; f < 5; f++) {
		int i = f * 4 + 1;
		palm = join(palm, bone(p, joint[0], joint[i]), 0.09);
		float finger = min(min(bone(p, joint[i], joint[i + 1]), bone(p, joint[i + 1], joint[i + 2])), bone(p, joint[i + 2], joint[i + 3]));
		all = f == 0 ? finger : join(all, finger, 0.012);
	}
	return join(palm, all, 0.05);
}
void main() {
	vec3 rd = sight(uv);
	vec3 middle = joint[9].xyz;
	float around = dot(middle - EYE, rd);
	float t = max(0.1, around - 1.2);
	float best = 1e5;
	float bestT = t;
	for (int i = 0; i < 34 && t < around + 1.2; i++) {
		float d = hand(EYE + rd * t);
		float wide = pixel * t;
		if (d / wide < best) {
			best = d / wide;
			bestT = t;
		}
		if (d < wide * 0.2) break;
		t += d;
	}
	float cover = clamp(1.2 - best, 0.0, 1.0);
	if (cover <= 0.0) discard;
	vec3 p = EYE + rd * bestT;
	const vec2 e = vec2(1.0, -1.0) * 0.006;
	vec3 n = normalize(e.xyy * hand(p + e.xyy) + e.yyx * hand(p + e.yyx) + e.yxy * hand(p + e.yxy) + e.xxx * hand(p + e.xxx));
	result = vec4(n.xy, 1.0, bestT) * cover;
	gl_FragDepth = clamp(bestT / 20.0, 0.0, 1.0);
}`;

/** Lays the hands over the scene like frosted glass, and finishes the picture. */
export const FINISH = `${SHARED}
uniform sampler2D scene;
uniform sampler2D hands;
uniform vec3 tint;
out vec4 colour;

vec3 film(vec3 c) {
	c = c * (2.51 * c + 0.03) / (c * (2.43 * c + 0.59) + 0.14);
	return pow(clamp(c, 0.0, 1.0), vec3(1.0 / 2.2));
}
void main() {
	vec4 behind = texture(scene, uv);
	vec4 hand = texture(hands, uv);
	vec3 c = behind.rgb;
	if (hand.z > 0.01) {
		hand.xyw /= hand.z;
		vec3 n = vec3(hand.xy, sqrt(max(0.0, 1.0 - dot(hand.xy, hand.xy))));
		float edge = pow(1.0 - n.z, 2.0);
		float light = max(dot(n, SUN), 0.0);
		// Hands behind the clay only just show, so you don't lose them.
		float front = smoothstep(0.06, -0.04, hand.w - behind.a);
		vec3 glass = tint * (0.32 + 0.75 * light) + pow(light, 24.0) * 0.8 + edge * 0.5;
		vec3 bent = texture(scene, uv - n.xy * 0.012 * (1.0 - edge)).rgb;
		c = mix(c, mix(bent, glass, 0.3 + 0.55 * edge), hand.z * mix(0.12, 1.0, front));
	}
	vec2 p = uv - 0.5;
	c *= 1.0 - 0.45 * dot(p, p);
	colour = vec4(film(c), 1.0);
	// Hides the bands that slow gradients show on screens with 256 levels.
	colour.rgb += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
}`;
