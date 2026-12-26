# Agent notes

Hand tracking in the browser, as a Bun workspace. README.md explains the design and how to add a game.

- `packages/core`: the tracker. Plain TypeScript, no framework.
- `apps/playground`: the SvelteKit app. Static build, no server.

## Commands

- `bun install`
- `bun run dev`
- `bun run check`, `bun run test` and `bun run build`: CI runs all three, so run them before pushing.

## Rules

- Don't upgrade `@mediapipe/tasks-vision` past 0.10.35: later versions send usage metrics to Google.
- Keep the site free of third-party requests. `scripts/fetch-assets.ts` puts the model and runtime in the build.
- Don't commit `recordings/` or `apps/playground/static/mediapipe/`.
- Merging to `main` deploys to handwavy.geekmango.com. Work on a branch and open a PR.
