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
- `apps/playground`: SvelteKit app with the live tracker (`/`), an example experiment (`/draw`), a music game (`/pond`) and a clay studio (`/sculpt`).

## Pond

Draw on water with your hands, and every shape becomes a loop of music. It also works with a mouse, without a camera.

| Do this | With hands | With a mouse |
| --- | --- | --- |
| Draw a shape | Pinch and draw | Press and draw |
| Add a beat | Tap thumb and finger together on open water | Click open water |
| Pluck a line | Sweep a straight finger through it | Sweep the pointer through it |
| Change its rhythm | Tap it | Click it |
| Move it | Close your hand on it, or pinch its line, and carry | Drag |
| Make it softer or brighter | Hold it and twist your wrist | Scroll over it |
| Change its instrument | Carry it over a colour | Drag it over a colour |
| Stretch and turn it | Hold it with both hands | |
| Remove it | Drop it in the bin that appears while you carry | The same, or right-click, or Delete |
| Clear everything | Pinch the Clear button | Click it |

Corners set the rhythm, height sets the notes, and size sets how long a loop takes. Notes always come from the current chord, so nothing sounds wrong. Space pauses and Z undoes.

A pinch has to be firm and last a moment before it draws, and longer if the hand is moving, so moving your hands around leaves no marks. A hand coming into view is ignored until it has been seen open, because it often looks pinched while only part of it is visible. The limits are at the top of `pond.ts`.

The code is in `apps/playground/src/lib/pond`: `geometry.ts` cleans up strokes, `music.ts` picks notes, `pond.ts` handles gestures, `band.ts` keeps time, `synth.ts` makes the sound, `water.ts` simulates the surface and `paint.ts` draws the ink. The first three have no browser code and are covered by tests.

## Sculpt

Shape a lump of clay with your bare hands. It also works with a mouse, without a camera.

| Do this | With hands | With a mouse |
| --- | --- | --- |
| Push the clay in, or stroke it smooth | Open hand, from the side or towards the screen. Only straight fingers press | Shift-drag, or drag with the right button |
| Pull it out | Pinch it and pull. Pull far enough and it tears off | Drag it |
| Add more | Pinch the air beside it, hold while a lump grows, let go | Double-click |
| Turn it | Close one fist and swing or twist it. The clay follows a little | Drag beside it |
| Leave it spinning | Open the fist mid-swing. Close it again to stop | Let go mid-drag |
| Carry, tilt and resize it | Close both fists | Scroll to resize |
| Throw it like a pot | Turn on Spin and hold a hand against it | The same, with Shift |

Clay holds every mark and dries slowly, wax is stiff and lets light through, liquid metal evens itself out and reflects you, lava glows where you touch it, and slime wobbles, droops and slowly sinks back. Space turns Spin on and off, and Z undoes. The sculpture is kept in the browser between visits.

A webcam can't measure depth well, so hands get help. A hand beside the clay is level with its middle, and a hand in front hovers just above the surface, so a small reach always touches. Hands never go behind the clay: to work on the back, turn it round. The clay stops the hand you see and then gives way, faster the further you push, which also hides jitter.

The Adjust button has sliders for softness, reach, steadiness, hand size and pinch size, and for how clearly the camera shows behind the clay. They are kept between visits. To make a setting the usual one, change the matching constant at the top of `sculptor.ts`.

The code is in `apps/playground/src/lib/sculpt`: `volume.ts` is the clay, `sculptor.ts` handles gestures, `materials.ts` lists the materials, and `renderer.ts` and `shaders.ts` draw it. The clay is a 128³ grid of distances to its surface, so it can join and tear. Pushing and pulling move it with [regularized Kelvinlets](https://graphics.pixar.com/library/Kelvinlets/), which keep its volume: clay pushed in somewhere comes up around your hand. The first two have no browser code and are covered by tests.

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

Live at [handwavy.geekmango.com](https://handwavy.geekmango.com), on Cloudflare Workers static assets. Merging to `main` deploys it if CI passes. Settings are in `wrangler.jsonc`. The domain is connected to the `handwavy` Worker in the Cloudflare dashboard, so the deploy token only needs Editor on that Worker. GitHub needs the secret `CLOUDFLARE_API_TOKEN` and the variable `CLOUDFLARE_ACCOUNT_ID`.

There is no server: inference runs on each visitor's own device, so any static host works. The site must be on https, or browsers refuse camera access. A first visit downloads about 12 MB. WebGL is required.
