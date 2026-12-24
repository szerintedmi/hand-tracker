import { expect, test } from 'bun:test';
import { HandTracker, type Detection, type Detector } from '../src/index.ts';
import { rawHand } from './hand.ts';

const video = {
  videoWidth: 640,
  videoHeight: 640,
  requestVideoFrameCallback: (callback: () => void) => setTimeout(callback, 1),
} as unknown as HTMLVideoElement;

const detector = (detect: () => Promise<Detection>): Detector => ({ load: async () => {}, detect, dispose() {} });
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test('reports frames and events, and ends hands on stop', async () => {
  const tracker = new HandTracker(detector(async () => ({ hands: [rawHand(0.5, 0.5)] })));
  const events: string[] = [];
  tracker.on('handenter', () => events.push('enter'));
  tracker.on('handleave', () => events.push('leave'));
  await tracker.start(video);
  await wait(30);
  expect(tracker.frame.hands).toHaveLength(1);
  tracker.stop();
  expect(tracker.frame.hands).toHaveLength(0);
  expect(events).toEqual(['enter', 'leave']);
});

test('a result that arrives after stopping is ignored', async () => {
  const late = Promise.withResolvers<Detection>();
  const tracker = new HandTracker(detector(() => late.promise));
  await tracker.start(video);
  await wait(10);
  tracker.stop();
  late.resolve({ hands: [rawHand(0.5, 0.5)] });
  await wait(5);
  expect(tracker.frame.hands).toHaveLength(0);
});

test('a failing detector stops tracking and says so', async () => {
  const tracker = new HandTracker(detector(async () => { throw new Error('GPU lost'); }));
  const failed = new Promise<Error>((resolve) => tracker.on('error', resolve));
  await tracker.start(video);
  expect((await failed).message).toBe('GPU lost');
});
