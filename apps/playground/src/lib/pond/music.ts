/** Everything musical that doesn't make sound: which notes, and when. */

export const INKS = [
	{ id: 'bell', name: 'Bell', colour: '#c4f3ff' },
	{ id: 'wood', name: 'Wood', colour: '#ffbd4a' },
	{ id: 'string', name: 'String', colour: '#ff7482' },
	{ id: 'breath', name: 'Breath', colour: '#cfaeff' },
	{ id: 'drum', name: 'Drum', colour: '#a5e66f' }
] as const;
export type InkId = (typeof INKS)[number]['id'];
export const inkColour = Object.fromEntries(INKS.map((ink) => [ink.id, ink.colour])) as Record<InkId, string>;

export interface Mood {
	id: string;
	name: string;
	/** Colours of the water: in shadow, in between, and in light. */
	deep: string;
	body: string;
	light: string;
	bpm: number;
	/** Pitch classes that sound good over each chord, root first. */
	chords: number[][];
}

export const MOODS: Mood[] = [
	{
		id: 'lagoon', name: 'Lagoon', deep: '#043a4a', body: '#12807f', light: '#a4ead6', bpm: 84,
		chords: [[2, 6, 9, 1, 4], [11, 2, 6, 9, 4], [7, 11, 2, 6, 9], [9, 2, 4, 6, 11]]
	},
	{
		id: 'dusk', name: 'Dusk', deep: '#3a1450', body: '#a8436b', light: '#ffb08c', bpm: 72,
		chords: [[4, 7, 11, 2, 6], [9, 1, 4, 7, 11], [0, 4, 7, 11, 2], [11, 2, 6, 9, 4]]
	},
	{
		id: 'moon', name: 'Moonlight', deep: '#0d1a55', body: '#3a57b0', light: '#b9ccff', bpm: 60,
		chords: [[0, 3, 7, 10, 2], [8, 0, 3, 7, 10], [5, 8, 0, 3, 7], [7, 10, 2, 5, 0]]
	},
	{
		id: 'meadow', name: 'Meadow', deep: '#12402c', body: '#5f8a35', light: '#f2e79b', bpm: 96,
		chords: [[5, 9, 0, 4, 7], [7, 11, 2, 4, 9], [4, 7, 11, 2, 9], [9, 0, 4, 7, 11]]
	}
];

/** A step is a sixteenth note. */
export const STEPS_PER_BAR = 16;
const BARS_PER_CHORD = 2;
const [LOWEST, HIGHEST] = [48, 86];

export function chordAt(mood: Mood, step: number): number[] {
	const index = Math.floor(step / (STEPS_PER_BAR * BARS_PER_CHORD));
	return mood.chords[((index % mood.chords.length) + mood.chords.length) % mood.chords.length];
}

/** The note for a height in the picture, always one that suits the chord. Returns a MIDI number. */
export function pitchAt(y: number, chord: number[]): number {
	const target = HIGHEST - Math.min(1, Math.max(0, y)) * (HIGHEST - LOWEST);
	for (let away = 0; away < 12; away++) {
		const near = Math.round(target);
		const sign = target >= near ? 1 : -1;
		for (const note of [near + sign * away, near - sign * away]) if (chord.includes(((note % 12) + 12) % 12)) return note;
	}
	return Math.round(target);
}

export interface Note {
	/** Steps after the start of the shape's cycle. */
	step: number;
	/** Where on the outline it sits, 0–1. */
	u: number;
}

export type Kind = 'loop' | 'line' | 'drop';

export const PATTERNS = ['As drawn', 'Slow', 'Steady', 'Skipping'] as const;

/** Bigger shapes take longer to go round. */
export function cycleSteps(kind: Kind, length: number): number {
	if (kind === 'drop') return STEPS_PER_BAR;
	const [short, long] = kind === 'loop' ? [0.6, 1.8] : [0.32, 1.1];
	return length < short ? 8 : length < long ? 16 : 32;
}

/** Moves each place to the nearest free eighth note, or sixteenth when that is taken. */
function quantise(places: number[], steps: number): Note[] {
	const notes: Note[] = [];
	for (const u of [...places].sort((a, b) => a - b)) {
		const exact = u * steps;
		// Keeping them in order means the bead never has to turn back.
		const after = notes.at(-1)?.step ?? -1;
		const step = [Math.round(exact / 2) * 2, Math.round(exact), Math.floor(exact)].find((s) => s > after && s < steps);
		if (step !== undefined) notes.push({ step, u });
	}
	return notes;
}

const evenly = (count: number) => Array.from({ length: count }, (_, i) => i / count);

export function patternNotes(kind: Kind, pattern: number, corners: number[], steps: number): Note[] {
	if (kind === 'drop') {
		const hits = [[0], [0, 8], [0, 4, 8, 12], [0, 3, 6, 11]][pattern];
		return hits.map((step) => ({ step, u: 0 }));
	}
	const onSteps = (hits: number[]) => hits.map((step) => ({ step, u: step / steps }));
	switch (pattern) {
		case 1:
			return onSteps([0, steps / 2]);
		case 2:
			return onSteps(evenly(steps / 2).map((u) => u * steps));
		case 3:
			return onSteps([0, 3, 6, 8, 11, 14, 16, 19, 22, 24, 27, 30].filter((step) => step < steps));
	}
	const places = kind === 'line' ? [0, ...corners] : corners;
	const enough = kind === 'line' ? 3 : 2;
	const drawn = quantise(places, steps);
	if (drawn.length >= enough) return drawn;
	return quantise(evenly(steps === 8 ? 3 : steps === 16 ? 5 : 7), steps);
}

/** Where the bead is at a moment in the cycle. It speeds up or slows down so that it meets each note exactly on time. */
export function beadAt(notes: Note[], step: number, steps: number): number {
	const position = ((step % steps) + steps) % steps;
	const first = notes[0];
	let from: Note = { step: 0, u: 0 };
	let to: Note = { step: steps, u: 1 };
	if (first.step > 0 && position < first.step) return (position / first.step) * first.u;
	for (const note of notes) {
		if (note.step <= position) from = note;
		else {
			to = note;
			break;
		}
	}
	return from.u + ((position - from.step) / (to.step - from.step)) * (to.u - from.u);
}
