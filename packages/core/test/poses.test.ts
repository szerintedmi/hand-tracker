import { expect, test } from 'bun:test';
import { PoseLibrary, type Point } from '../src/index.ts';
import { joints } from './hand.ts';

const transform = (points: Point[], angle: number, scale: number): Point[] =>
  points.map(({ x, y, z }) => ({
    x: scale * (x * Math.cos(angle) - y * Math.sin(angle)) + 0.3,
    y: scale * (x * Math.sin(angle) + y * Math.cos(angle)) - 0.1,
    z: scale * z,
  }));

const taught = () => {
  const library = new PoseLibrary();
  library.addSample('open', { world: joints('open'), side: 'right' });
  library.addSample('fist', { world: joints('fist'), side: 'right' });
  return library;
};

test('recognises a taught pose at another angle, size and place', () => {
  expect(taught().match(transform(joints('fist'), 1.2, 1.5), 'right')).toBe('fist');
  expect(taught().match(transform(joints('open'), -2, 0.7), 'right')).toBe('open');
});

test('a pose taught with one hand works with the other', () => {
  expect(taught().match(joints('fist', 'left'), 'left')).toBe('fist');
});

test('an unfamiliar shape matches nothing', () => {
  const library = new PoseLibrary();
  library.addSample('fist', { world: joints('fist'), side: 'right' });
  expect(library.match(joints('open'), 'right')).toBeNull();
});

test('survives a round trip through JSON', () => {
  const copy = new PoseLibrary(JSON.parse(JSON.stringify(taught())));
  expect(copy.match(joints('open'), 'right')).toBe('open');
});
