# Hand tracker

Live hand, finger and gesture tracking for several people at once, in the browser. It is a base for games and experiments: a small tracking library, and an app to try things in.

```sh
bun install
bun run dev      # first run downloads the 8 MB model
bun run test
bun run check
bun run build    # static site in apps/playground/build
```

## Layout

- `packages/core`: the tracker. Plain TypeScript with no framework, so it works with Canvas, Three.js, Svelte or anything else.
- `apps/playground`: SvelteKit app with the live tracker (`/`) and an example experiment (`/draw`).

## Adding a game

1. Copy `apps/playground/src/routes/draw/+page.svelte` to a new folder under `routes`.
2. Add it to `PAGES` in `routes/+layout.svelte`.
3. Write a `draw` function. It runs on every screen refresh, over the video:

```ts
function draw({ ctx, frame, width, height, dt }: Scene) {
  for (const hand of frame.hands) {
    const tip = hand.landmarks[TIPS.index];
    ctx.fillRect(tip.x * width, tip.y * height, 10, 10);
  }
}
```

The camera and tracker are shared, so they keep running as you move between pages.

Each `hand` has a stable `id`, `side`, 21 `landmarks` (on screen) and `world` joints (metres, for 3D), `gesture`, `pose`, `fingers` (0 curled to 1 straight), `pinch`, `palm`, `size`, `velocity` and `visible`. See `packages/core/src/types.ts`.

For things that happen once, use events: `tracker.on('pinchstart', (hand) => …)`. There are also `pinchend`, `gesture`, `pose`, `handenter` and `handleave`.

### Without the playground

```ts
const video = document.querySelector('video')!;
await openCamera(video);
const tracker = new HandTracker(new MediaPipeDetector({ assetsUrl: '/mediapipe' }));
await tracker.start(video);
// then read tracker.frame in your render loop
```

`assetsUrl` is a folder like the one `scripts/fetch-assets.ts` creates.

## Gestures

Built in: fist, open palm, pointing up, thumbs up, thumbs down, victory, I love you. Others can be taught by example in the app, or in code with `PoseLibrary`. Taught poses describe hand *shape* only, so they work at any angle and with either hand, but can't tell up from down.

## Testing and tuning pinches

The Pinch test page walks you through eight movements and shows, for each, whether the hand was lost or the pinch was misread. Download the recording (joint positions only, no video) into `recordings/`, then:

```sh
bun run pinch-report recordings/*.json
```

This replays the same movements through the current code, so you can change `DEFAULT_PINCH` in `packages/core/src/pinch.ts` and see at once whether it helped. If the hand itself was lost, those settings won't help: try better light, or moving closer.

## How it works

Google's MediaPipe finds 21 joints per hand. It runs in a worker, so games keep the main thread. The core then gives hands lasting identities, smooths them, and works out pinches, fingers and gestures.

There are two ranges:

- `near` looks at the whole frame once. Fastest, for people at a laptop.
- `far` follows each hand with its own close-up while sweeping the frame for new ones. It finds much smaller hands, and costs about one extra pass per separate hand.

### Why MediaPipe is pinned to 0.10.35

From 1.0.0, MediaPipe sends usage metrics to Google, has no documented way to turn that off, and makes you responsible for getting users' consent. 0.10.35 is the last version without it. Check this before upgrading.

### Adding body tracking

`Detector` in `types.ts` is the only thing the tracker knows about a model. Its results can already include `bodies`, which are passed through to `frame.bodies`. MediaPipe's `PoseLandmarker` is the natural first choice, and its wrist joints can be used to work out whose hand is whose.

## Hosting

Upload `apps/playground/build` to any static host. There is no server: inference runs on each visitor's own device. The site must be on https, or browsers refuse camera access. A first visit downloads about 12 MB. WebGL is required.
