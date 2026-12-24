/** Scores pinch recordings with the current settings: bun run pinch-report recordings/*.json */
import { HandTracker, replayPinches, type Detector, type PinchRecording } from '../packages/core/src/index.ts';

const { options } = new HandTracker({} as Detector);
const files = process.argv.slice(2);
if (!files.length) throw new Error('Pass one or more recordings from the Pinch test page.');
for (const file of files) {
  const recording: PinchRecording = await Bun.file(file).json();
  console.log(`\n${file} (${recording.range})`);
  console.table(
    replayPinches(recording, options).map((r) => ({
      step: r.instruction,
      fps: Math.round(r.fps),
      'hand seen %': Math.round(r.seen * 100),
      'correct %': Math.round(r.correct * 100),
      slips: r.slips,
    })),
  );
}
