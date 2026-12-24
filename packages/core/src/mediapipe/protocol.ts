import type { RawHand } from '../types.ts';
import type { Region } from './regions.ts';

export interface WorkerConfig {
  wasmPath: string;
  modelPath: string;
  maxHands: number;
  /** True if every image is the whole frame, letting the model carry on from the previous one. */
  continuous: boolean;
}

export type ToWorker =
  | { type: 'load'; config: WorkerConfig }
  | { type: 'detect'; images: ImageBitmap[]; regions: Region[]; timestamp: number };

export type FromWorker =
  | { type: 'loaded'; delegate: 'GPU' | 'CPU' }
  | { type: 'detected'; hands: RawHand[] }
  | { type: 'error'; message: string };
