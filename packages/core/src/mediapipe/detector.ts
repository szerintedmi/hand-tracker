import { dropDuplicates } from '../hands.ts';
import type { Detection, Detector } from '../types.ts';
import type { FromWorker, ToWorker } from './protocol.ts';
import { RegionPlanner, WHOLE } from './regions.ts';

export type Range = 'near' | 'far';

export interface MediaPipeOptions {
  /** URL of the folder holding `wasm/` and `gesture_recognizer.task`. */
  assetsUrl: string;
  /** Most hands to look for. Default 10, enough for five people. */
  maxHands?: number;
  /**
   * `near` looks at the whole frame once: fastest, and enough for hands within about a metre.
   * `far` adds close-ups to follow small or distant hands. Each separate hand costs about one more pass.
   */
  range?: Range;
}

/** Hands and gestures from Google's MediaPipe, run in a worker so games keep the main thread to themselves. */
export class MediaPipeDetector implements Detector {
  /** What the model ended up running on. Null until loaded. */
  delegate: 'GPU' | 'CPU' | null = null;

  private worker: Worker | null = null;
  private loading: Promise<void> | null = null;
  private pending: PromiseWithResolvers<FromWorker> | null = null;
  /** Only used at far range. */
  private planner: RegionPlanner | null;
  private maxHands: number;

  constructor(private options: MediaPipeOptions) {
    this.maxHands = options.maxHands ?? 10;
    this.planner = options.range === 'far' ? new RegionPlanner(this.maxHands) : null;
  }

  load(): Promise<void> {
    this.loading ??= this.createWorker().catch((error) => {
      this.dispose(); // Leaves the way clear for another try.
      throw error;
    });
    return this.loading;
  }

  async detect(video: HTMLVideoElement, timestamp: number): Promise<Detection> {
    const { videoWidth: w, videoHeight: h } = video;
    const regions = this.planner?.plan(w / h) ?? [WHOLE];
    const images = await Promise.all(
      regions.map((r) => createImageBitmap(video, r.x * w, r.y * h, r.width * w, r.height * h)),
    );
    const reply = await this.request({ type: 'detect', images, regions, timestamp }, images);
    const hands = dropDuplicates(reply.type === 'detected' ? reply.hands : [], w / h);
    this.planner?.observe(hands, w / h);
    return { hands };
  }

  dispose() {
    this.worker?.terminate();
    this.pending?.reject(new Error('Detector disposed'));
    this.worker = this.loading = this.pending = this.delegate = null;
  }

  private async createWorker() {
    this.worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = ({ data }: MessageEvent<FromWorker>) => {
      const pending = this.pending;
      this.pending = null;
      if (data.type === 'error') pending?.reject(new Error(data.message));
      else pending?.resolve(data);
    };
    this.worker.onerror = (event) => {
      this.pending?.reject(new Error(event.message || 'The tracking worker failed to start'));
      this.pending = null;
    };
    // Resolved here because relative URLs would otherwise be relative to the worker's own file.
    const base = new URL(this.options.assetsUrl.replace(/\/?$/, '/'), location.href);
    const reply = await this.request({
      type: 'load',
      config: {
        wasmPath: new URL('wasm', base).href,
        modelPath: new URL('gesture_recognizer.task', base).href,
        maxHands: this.maxHands,
        continuous: !this.planner,
      },
    });
    if (reply.type === 'loaded') this.delegate = reply.delegate;
  }

  private async request(message: ToWorker, transfer: Transferable[] = []): Promise<FromWorker> {
    // After a quick stop and start, the previous frame can still be in progress.
    while (this.pending) await this.pending.promise.catch(() => {});
    if (!this.worker) throw new Error('Detector is not loaded');
    this.pending = Promise.withResolvers<FromWorker>();
    this.worker.postMessage(message, transfer);
    return this.pending.promise;
  }
}
