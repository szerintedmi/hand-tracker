import { expect, test } from 'bun:test';
import { beadAt, chordAt, cycleSteps, MOODS, patternNotes, PATTERNS, pitchAt, type Kind } from '../src/lib/pond/music.ts';

test('every height gives a note from the chord, and higher is never lower', () => {
	for (const chord of MOODS.flatMap((m) => m.chords)) {
		let previous = Infinity;
		for (let y = 0; y <= 1; y += 0.01) {
			const pitch = pitchAt(y, chord);
			expect(chord).toContain(pitch % 12);
			expect(pitch).toBeLessThanOrEqual(previous);
			previous = pitch;
		}
	}
});

test('chords change every two bars and come round again', () => {
	const [mood] = MOODS;
	expect(chordAt(mood, 31)).toBe(mood.chords[0]);
	expect(chordAt(mood, 32)).toBe(mood.chords[1]);
	expect(chordAt(mood, 128)).toBe(mood.chords[0]);
	expect(chordAt(mood, -1)).toBe(mood.chords[3]);
});

test('a triangle plays three uneven notes and a square four even ones', () => {
	const steps = (corners: number[]) => patternNotes('loop', 0, corners, 16).map((n) => n.step);
	expect(steps([0, 1 / 3, 2 / 3])).toEqual([0, 6, 10]);
	expect(steps([0, 0.25, 0.5, 0.75])).toEqual([0, 4, 8, 12]);
});

test('every pattern stays in order and inside its cycle, and the bead meets each note', () => {
	const corners = [[], [0], [0, 0.5], [0, 0.1, 0.12, 0.7], Array.from({ length: 14 }, (_, i) => i / 14), [0, 0.97, 0.99]];
	for (const kind of ['loop', 'line'] as Kind[]) {
		for (const length of [0.2, 1, 3]) {
			for (const places of corners) {
				const steps = cycleSteps(kind, length);
				PATTERNS.forEach((_, pattern) => {
					const notes = patternNotes(kind, pattern, places, steps);
					expect(notes.length).toBeGreaterThan(1);
					notes.forEach((note, i) => {
						expect(note.step).toBeLessThan(steps);
						if (i) expect(note.step).toBeGreaterThan(notes[i - 1].step);
						expect(beadAt(notes, note.step, steps)).toBeCloseTo(note.u);
					});
					let last = -1;
					for (let step = 0; step < steps; step += 0.1) {
						const u = beadAt(notes, step, steps);
						expect(u).toBeGreaterThanOrEqual(last);
						expect(u).toBeLessThanOrEqual(1);
						last = u;
					}
				});
			}
		}
	}
});
