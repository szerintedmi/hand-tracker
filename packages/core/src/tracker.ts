import { HandSet, type HandSetOptions } from './hands.ts';
import { DEFAULT_PINCH } from './pinch.ts';
import { PoseLibrary } from './poses.ts';
import type { Detector, Frame, Hand, RawHand } from './types.ts';

export type HandTrackerOptions = Partial<HandSetOptions>;

export interface HandTrackerEvents {
  /** New results. Fires at the tracking rate, which can be lower than the display rate. */
  frame: Frame;
  /** What the detector returned, before any processing. For recording and debugging. */
  detection: { timestamp: number; aspect: number; hands: RawHand[] };
  handenter: Hand;
  handleave: Hand;
  /** `hand.gesture` changed, possibly to null. */
  gesture: Hand;
  /** `hand.pose` changed, possibly to null. */
  pose: Hand;
  pinchstart: Hand;
  pinchend: Hand;
  /** Tracking has stopped because the detector failed. */
  error: Error;
}

export interface Stats {
  /** Results per second. */
  fps: number;
  /** Time from handing over a frame to having its results, in ms. */
  latency: number;
}

type Listener<K extends keyof HandTrackerEvents> = (event: HandTrackerEvents[K]) => void;

/**
 * Follows hands in a playing video. Games can either read `frame` from their own render loop
 * or subscribe to events with `on`.
 */
export class HandTracker {
  readonly options: HandSetOptions;
  /** Latest results. */
  frame: Frame = { timestamp: 0, hands: [], bodies: [], aspect: 16 / 9 };
  readonly stats: Stats = { fps: 0, latency: 0 };

  private handSet: HandSet;
  private listeners = new Map<keyof HandTrackerEvents, Set<Listener<never>>>();
  /** Changes on every start and stop, so work from an earlier run knows to give up. */
  private run = 0;
  private lastResult = 0;

  constructor(
    private detector: Detector,
    options: HandTrackerOptions = {},
  ) {
    this.options = {
      mirror: true,
      smoothing: { minCutoff: 1.5, beta: 1.2 },
      holdMs: 300,
      gestureMs: 80,
      poses: new PoseLibrary(),
      pinch: { ...DEFAULT_PINCH },
      ...options,
    };
    this.handSet = new HandSet(this.options);
  }

  /** Loads the model if needed, then follows the video until `stop`. */
  async start(video: HTMLVideoElement) {
    this.stop();
    const run = this.run;
    await this.detector.load();
    if (run === this.run) void this.loop(video, run);
  }

  stop() {
    this.run++;
    this.stats.fps = 0;
    this.lastResult = 0;
    for (const { type, hand } of this.handSet.clear()) this.emit(type, hand);
    this.frame = { ...this.frame, hands: [], bodies: [] };
  }

  dispose() {
    this.stop();
    this.listeners.clear();
    this.detector.dispose();
  }

  /** Subscribes to an event. Returns the function that unsubscribes. */
  on<K extends keyof HandTrackerEvents>(type: K, listener: Listener<K>): () => void {
    const set = this.listeners.get(type) ?? new Set();
    this.listeners.set(type, set.add(listener));
    return () => set.delete(listener);
  }

  private emit<K extends keyof HandTrackerEvents>(type: K, event: HandTrackerEvents[K]) {
    for (const listener of this.listeners.get(type) ?? []) (listener as Listener<K>)(event);
  }

  private async loop(video: HTMLVideoElement, run: number) {
    while (true) {
      // Waiting for a new frame each time round means slow devices skip frames instead of falling behind.
      await nextVideoFrame(video);
      if (run !== this.run) return;
      const timestamp = performance.now();
      let detection;
      try {
        detection = await this.detector.detect(video, timestamp);
      } catch (error) {
        if (run !== this.run) return;
        this.stop();
        this.emit('error', error instanceof Error ? error : new Error(String(error)));
        return;
      }
      if (run !== this.run) return;

      const now = performance.now();
      this.stats.latency += ((now - timestamp) - this.stats.latency) * (this.stats.latency ? 0.1 : 1);
      if (this.lastResult) {
        const fps = 1000 / (now - this.lastResult);
        this.stats.fps += (fps - this.stats.fps) * (this.stats.fps ? 0.1 : 1);
      }
      this.lastResult = now;

      const aspect = video.videoWidth / video.videoHeight;
      this.emit('detection', { timestamp, aspect, hands: detection.hands });
      const changes = this.handSet.update(detection.hands, timestamp, aspect);
      this.frame = { timestamp, hands: this.handSet.hands, bodies: detection.bodies ?? [], aspect };
      for (const { type, hand } of changes) this.emit(type, hand);
      this.emit('frame', this.frame);
    }
  }
}

function nextVideoFrame(video: HTMLVideoElement): Promise<void> {
  return new Promise((resolve) => {
    if ('requestVideoFrameCallback' in video) video.requestVideoFrameCallback(() => resolve());
    else requestAnimationFrame(() => resolve());
  });
}
