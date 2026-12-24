import { FilesetResolver, GestureRecognizer } from '@mediapipe/tasks-vision';
import type { Gesture, RawHand, Side } from '../types.ts';
import type { FromWorker, ToWorker, WorkerConfig } from './protocol.ts';
import type { Region } from './regions.ts';

// Typed by hand because the DOM and WebWorker type libraries can't be loaded together.
const scope = self as unknown as {
  onmessage: (event: MessageEvent<ToWorker>) => void;
  postMessage(message: FromWorker): void;
};

let recognizer: GestureRecognizer;
let continuous = true;

scope.onmessage = async ({ data }) => {
  try {
    if (data.type === 'load') {
      scope.postMessage({ type: 'loaded', delegate: await load(data.config) });
    } else {
      const { images, regions, timestamp } = data;
      scope.postMessage({ type: 'detected', hands: images.flatMap((image, i) => detect(image, regions[i], timestamp)) });
    }
  } catch (error) {
    scope.postMessage({ type: 'error', message: error instanceof Error ? error.message : String(error) });
  }
};

const run = (image: ImageBitmap | OffscreenCanvas, timestamp: number) =>
  continuous ? recognizer.recognizeForVideo(image, timestamp) : recognizer.recognize(image);

async function load(config: WorkerConfig): Promise<'GPU' | 'CPU'> {
  continuous = config.continuous;
  const fileset = await FilesetResolver.forVisionTasks(config.wasmPath, true);
  const response = await fetch(config.modelPath);
  if (!response.ok) throw new Error(`Could not load the hand model (${response.status})`);
  const model = new Uint8Array(await response.arrayBuffer());

  // MediaPipe discards its runtime factory after each use and expects re-importing the script to
  // bring it back, but a module only ever runs once. Without this, the CPU retry below always fails.
  const { default: factory } = await import(/* @vite-ignore */ fileset.wasmLoaderPath);

  const create = async (delegate: 'GPU' | 'CPU') => {
    Object.assign(self, { ModuleFactory: factory });
    recognizer = await GestureRecognizer.createFromOptions(fileset, {
      baseOptions: { modelAssetBuffer: model.slice(), delegate },
      runningMode: continuous ? 'VIDEO' : 'IMAGE',
      numHands: config.maxHands,
      // Generous when looking for palms, so small ones are found. A second check on each hand,
      // left at its stricter default, weeds out most false alarms.
      minHandDetectionConfidence: 0.3,
    });
    // The first run compiles shaders, which can take seconds. Do it now, while the app shows it is loading.
    const blank = new OffscreenCanvas(256, 256);
    blank.getContext('2d')!.fillRect(0, 0, 256, 256);
    run(blank, 0);
    return delegate;
  };
  try {
    return await create('GPU');
  } catch (error) {
    console.warn('Hand tracking could not use the GPU; falling back to the CPU.', error);
    return await create('CPU');
  }
}

function detect(image: ImageBitmap, region: Region, timestamp: number): RawHand[] {
  const result = run(image, timestamp);
  image.close();
  return result.landmarks.map((landmarks, h): RawHand => {
    const handedness = result.handedness[h][0];
    const gesture = result.gestures[h]?.[0]?.categoryName;
    return {
      landmarks: landmarks.map((p) => ({
        x: region.x + p.x * region.width,
        y: region.y + p.y * region.height,
        z: p.z * region.width,
      })),
      world: result.worldLandmarks[h].map(({ x, y, z }) => ({ x, y, z })),
      side: handedness.categoryName.toLowerCase() as Side,
      sideScore: handedness.score,
      gesture: gesture && gesture !== 'None' ? (gesture as Gesture) : null,
    };
  });
}
