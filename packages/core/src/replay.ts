import { HandSet, type HandSetOptions } from './hands.ts';
import type { RawHand } from './types.ts';

/** Raw detections with what the person was asked to do. Holds joint positions only, never images. */
export interface PinchRecording {
  version: 1;
  range: string;
  steps: { instruction: string; pinching: boolean; start: number; end: number }[];
  frames: { timestamp: number; aspect: number; hands: RawHand[] }[];
}

/** The start of each step is not scored, because people take a moment to react. ms. */
const REACTION_MS = 1000;

export interface PinchStepResult {
  instruction: string;
  pinching: boolean;
  /** Tracking results per second. */
  fps: number;
  /** Share of frames in which the model found a hand, 0–1. */
  seen: number;
  /** Of the frames with a hand, the share in which the pinch was read correctly, 0–1. */
  correct: number;
  /** Times the reading went wrong after being right: broken lines, or stray marks. */
  slips: number;
}

/** Runs a recording back through the tracker, to compare settings on exactly the same movements. */
export function replayPinches(recording: PinchRecording, options: HandSetOptions): PinchStepResult[] {
  const set = new HandSet(options);
  const readings = recording.frames.map(({ timestamp, aspect, hands }) => {
    set.update(hands, timestamp, aspect);
    return { timestamp, seen: hands.length > 0, pinching: set.hands.some((h) => h.pinch.active) };
  });
  return recording.steps.map(({ instruction, pinching, start, end }) => {
    const during = readings.filter((r) => r.timestamp >= start + REACTION_MS && r.timestamp < end);
    const withHand = during.filter((r) => r.seen);
    return {
      instruction,
      pinching,
      fps: during.length / ((end - start - REACTION_MS) / 1000),
      seen: withHand.length / (during.length || 1),
      correct: withHand.filter((r) => r.pinching === pinching).length / (withHand.length || 1),
      slips: during.filter((r, i) => i > 0 && r.pinching !== pinching && during[i - 1].pinching === pinching).length,
    };
  });
}
