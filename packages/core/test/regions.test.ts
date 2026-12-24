import { expect, test } from 'bun:test';
import { RegionPlanner, type Region } from '../src/mediapipe/regions.ts';
import { rawHand } from './hand.ts';

const covers = (r: Region, x: number, y: number) => x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height;

test('the search sweep reaches every part of the frame', () => {
  const planner = new RegionPlanner(10);
  const seen = Array.from({ length: 5 }, () => planner.plan(16 / 9)).flat().filter((r) => r.width < 0.5);
  for (let x = 0.05; x < 1; x += 0.1) {
    for (let y = 0.05; y < 1; y += 0.1) expect(seen.some((r) => covers(r, x, y))).toBe(true);
  }
});

test('known hands get close-ups that contain them and stay inside the frame', () => {
  const planner = new RegionPlanner(2);
  const hands = [rawHand(0.05, 0.2), rawHand(0.95, 0.95)];
  planner.observe(hands, 1);
  const regions = planner.plan(1);
  expect(regions).toHaveLength(2); // Both hands known, so no searching.
  regions.forEach((r, i) => {
    expect(r.x >= 0 && r.y >= 0 && r.x + r.width <= 1.0001 && r.y + r.height <= 1.0001).toBe(true);
    expect(covers(r, hands[i].landmarks[9].x, hands[i].landmarks[9].y)).toBe(true);
  });
});

test('hands close together share a close-up', () => {
  const planner = new RegionPlanner(2);
  planner.observe([rawHand(0.45, 0.5), rawHand(0.6, 0.5)], 1);
  expect(planner.plan(1)).toHaveLength(1);
});

test('keeps watching where a hand was, but not forever', () => {
  const planner = new RegionPlanner(10);
  planner.observe([rawHand(0.5, 0.5)], 1);
  const watched = () => planner.plan(1).length - 2; // Two regions a frame are searches.
  planner.observe([], 1);
  expect(watched()).toBe(1);
  for (let i = 0; i < 10; i++) planner.observe([], 1);
  expect(watched()).toBe(0);
});
