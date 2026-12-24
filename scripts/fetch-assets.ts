/**
 * Puts the MediaPipe runtime and model where the playground can serve them itself,
 * so a deployed build makes no third-party requests. Skips anything already in place.
 */
import { cp, mkdir, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';

const root = join(import.meta.dir, '..');
const out = join(root, 'apps/playground/static/mediapipe');

const MODEL = {
  url: 'https://storage.googleapis.com/mediapipe-models/gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task',
  file: 'gesture_recognizer.task',
  sha256: '97952348cf6a6a4915c2ea1496b4b37ebabc50cbbf80571435643c455f2b0482',
};

const sha256 = (data: ArrayBuffer) => new Bun.CryptoHasher('sha256').update(data).digest('hex');

const entry = Bun.resolveSync('@mediapipe/tasks-vision', join(root, 'packages/core'));
const wasmDir = join(dirname(entry), 'wasm');
await mkdir(join(out, 'wasm'), { recursive: true });
for (const file of await readdir(wasmDir)) {
  // Only the ES-module build is used (it is what module workers can load).
  if (file.startsWith('vision_wasm_module_internal')) await cp(join(wasmDir, file), join(out, 'wasm', file));
}

const target = Bun.file(join(out, MODEL.file));
if (!(await target.exists()) || sha256(await target.arrayBuffer()) !== MODEL.sha256) {
  console.log(`Downloading ${MODEL.file} (8 MB)…`);
  const response = await fetch(MODEL.url);
  if (!response.ok) throw new Error(`Model download failed: ${response.status} ${MODEL.url}`);
  const data = await response.arrayBuffer();
  if (sha256(data) !== MODEL.sha256) throw new Error(`Checksum mismatch for ${MODEL.url}`);
  await Bun.write(target, data);
}
