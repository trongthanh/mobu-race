# AGENTS.md — Mobu Race

Real-time multiplayer 3D race game: chubby "mobu" characters race around a procedural
cozy-countryside oval track while connected visitors watch as avatars. Three.js client
(vendored, no bundler) + Node/express/ws authoritative server. First visitor is host and
runs a two-step setup (create race → start race). See README.md for the current flow and
PLAN.md for the original brief.

## Commands

- `pnpm install` — pnpm exclusively (no npm/yarn).
- `pnpm start` — serve on http://localhost:3000 (`PORT` env to override).
- `pnpm test` — `tests/ws-test.mjs`: end-to-end WS protocol test (host flow, plan
  validity, leader drama, results). Update it whenever server messages/state change.
- `node tests/plan-check.mjs` — statistical check of race-plan pacing (imports
  `buildPlan` from the server; keep that export intact).
- `node tests/mobu-check.mjs` — headless mobu rig invariants from `ref/MOBU.md` §10
  (grin/head ratios, grounded feet, ~3.75 canonical height, garment shells, pose
  finiteness). Run it after touching `rig.js` / `mobu.js` / `costumes.js`.
- `node tests/daylight-check.mjs` — sun position by hour, deterministic course layouts, lake depth.
- `node tests/crowd-check.mjs` — distant versions keep outline and pose, shadow stand-ins fit,
  tags never overlap, the governor lowers resolution only when that buys speed.
- `node tests/winter-check.mjs` — `/winter` route in both servers, seeded winter outfits,
  flat ice, and Mobu's stride through the floor of the duck sled.
- `node tests/moon-check.mjs` — seeded lantern shapes, carry poses, ground clearance,
  disposal and fixed lighting budget for the `/moon` Mid-Autumn edition.
- `node tests/scenery-check.mjs` — track-facing house facades in both editions;
  Moon-only goat/coconut replacements, geometry and grounding across land/lake scales.

- `node tests/pause-check.mjs` — server pause on a fake clock: countdown, race, results and late joiners all lose no time.
- `node tests/loading-check.mjs` — the module preload list in `index.html` equals the import
  graph, textures exist in the format the loader requests. After adding or removing a client
  module run it with `--write`.

## Cloudflare deployment

Production is Git-connected on Cloudflare: both the Pages site and the Worker/Durable
Object are built and deployed automatically after a push. Keep the two projects aligned:

- Pages runs `pnpm run build:pages` from the repository root and publishes `dist/`.
  `MOBU_RACE_WS_URL` is a Pages build variable pointing at the Worker `/ws` endpoint.
- Workers deploy with `pnpm exec wrangler deploy --config cloudflare/wrangler.jsonc`.
  The Worker entrypoint is `cloudflare/worker.js`; its Durable Object binding and
  migrations live in `cloudflare/wrangler.jsonc`.

Do not add a separate CI deployment workflow or commit `dist/`. The `deploy:pages` and
`deploy:worker` package scripts are manual fallbacks; normal production deployment is a
Cloudflare build triggered by Git.

**Tell the user about this.** The game is built and hosted on Cloudflare, so a push to
`main` is a production release (https://moburace.pages.dev). When reporting on work:

- Before pushing, make clear that the push also deploys the live site.
- After pushing, say that Cloudflare is building it, then check the result and report it.
  GitHub has only shown a status for the Pages build, so do not claim the Worker was
  redeployed unless you confirmed it.
- If `src/game-logic.js`, `cloudflare/` or `public/js/pause-clock.js` changed, say that the
  Worker must update too, and that `/live` needs a check on the live site.
- `pnpm start` is only the local Node server; working there does not prove the Cloudflare
  Worker works.

## Verification

- After implementing a substantial user-visible change, verify it in the browser with Chrome DevTools MCP. For a full implementation check, always hand off to a background agent pinned to `openai-codex/gpt-5.6-luna`; it must exercise the relevant flow, inspect the rendered scene, and check the console. For small, targeted changes (for example, a generator button's label, layout, or click action), do not start browser verification automatically: ask the user for confirmation first. Once confirmed, the primary agent should use Chrome DevTools MCP directly; do not delegate these quick checks.

## Layout

- `src/game-logic.js` — **pure shared game logic**: state machine (`idle | ready |
  countdown | racing | finished`), `buildPlan` / `randomSlots` re-exports, message
  handling (`ping/hello/rename/setup/create/start/pause/reset/assign_host`), name validation,
  `progressAt`, `sanitizeSetup`, `syncVisitors` logic. No platform dependencies —
  communicates through a thin adapter object passed at construction.
- `server/index.js` — Node.js adapter: express + ws wiring around `createGameLogic`.
  Maintains the `createGameServer` export for tests. Also hosts the static file server
  and auto-start (`pnpm start`) entrypoint.
- `cloudflare/worker.js` — Cloudflare adapter: `RaceRoom` Durable Object + `WebSocketPair`
  wiring around `createGameLogic`. Entrypoint routes `/ws` to the DO.
- `public/js/main.js` — client: WS handling, race scene, cameras, HUD, localStorage.
- `/winter` (also `/winter/`) is a private-race skin on the photoreal course. `main.js` sets
  `season.winter` before anything is built and material makers branch on it in JavaScript, so
  other editions compile their usual shaders: never read it inside a TSL graph or per race.
  Winter clothes carry `season: 'winter'` in `WARDROBE` and must stay out of ordinary outfits.
  On the ice the craft is a sled (`createDuckBoat({ sled })`): no skates and no duck legs;
  Mobu's own feet reach the ice through its floor.
- `/moon` (also `/moon/`) is a private-race presentation skin, not a new race type.
  Pass `edition: 'moon'` into every world rebuild; only land racers receive
  `createMobu({ lanternSeed })` derived from their existing costume seed. Keep `/`
  and `/live` daytime. Node routes and Pages directory entries must stay aligned.
- `public/js/countryside.js` — goat/palm builders (Moon only) and shared house
  orientation. Daytime retains sheep/pines; house windows face the track in both skins.
- `public/js/lanterns.js` / `moon-festival.js` — seeded Vietnamese paper lantern
  meshes/carriers and moonlit scenery; no per-racer lights (five scenery lights).
- `public/js/environment.js` — procedural world; `lanePoint(progress, lateral)` takes
  **meters from the centerline** (lane band is ±4.4; keep racers within ±3.3).
- `public/js/rig.js` — canonical mobu measurements, egg-profile math (`radiusAt(y)`),
  memoised materials. Ported from `ref/MOBU.md` — keep the relationship invariants there
  intact (`HIP_R > HEAD_R`, `LIP_R = 1.1 × HEAD_R`, `DY ≈ 0.60 × R`).
- `scripts/bake-mobu.mjs` — rebuilds `ref/optimized-model-10-6k.glb` offline into the clean,
  mirror-symmetric `public/assets/models/mobu.glb` the game loads. Never edit or replace that
  file by hand; re-run the script. The source GLB is git-ignored.
- `public/js/mobu-landmarks.js` — face, waist and arm positions shared by the game and the bake
  (re-bake after changing them).
- `public/js/mobu-model.js` — his body from the baked model: cuts the mouth open, adds bones
  and face shapes, builds the shorts and tufts, `FIT` for clothes.
- `public/js/mobu.js` — mobu rig + pose/expression engine (`EXPRESSIONS`), watcher
  avatars, name sprites, `disposeRig`. Racers are built in canonical units (3.75 tall)
  and scaled by `MOBU_SCALE` as ONE unit.
- `public/js/costumes.js` — mix-and-match wardrobe: pants / top / head / face slots,
  each `[itemId, paletteIndex]`; `applyCostume`, `randomCostume`, seed-based outfits.
- `public/js/duck-boat.js` — Lake Derby craft. Racers are always Mobu riding a duck-shaped
  pedal boat, never live ducks. Group origin = waterline; the seed picks the livery.
- `public/js/crowd.js` — fields of 20+: the processor runs out before the GPU, so draws per
  racer are what to save. Racers expose `setFar(on)` and `shadowParts()`; a new part of a
  racer must appear in both. Fewer pixels do not help here, and the governor knows it.
- `public/js/confetti.js` — winner celebration (dependency-free canvas).
- `public/js/engine/` — WebGPU renderer: `pipeline.js` (quality tiers, SSGI/GTAO, temporal
  upscaling, governor), `daylight.js` (sun/moon/sky/exposure from the hour), `tsl.js`
  (shared shader helpers), `upscaler.js` (patched three.js TAAU), `bake.js`, `textures.js`.
- **Pause**: `sceneClock` (`engine/clock.js`) is the scene's time, and TSL `time` follows it.
  Anything that moves in the scene, makes a sound or times the race must use it (or the `now` /
  `sceneDt` that `tick()` derives from it), never `performance.now()` or `setTimeout`. The camera,
  level of detail and interface stay on real time. `{type:'pause', paused}` is host-only; the server
  runs its race timers on the same `createPausableClock` (`pause-clock.js`) and broadcasts `paused`.
  Creating, starting or resetting a race ends a pause.
- **Loading**: the join button (inline script in `index.html`, `window.mobuLoading`) shows progress
  and stays disabled until the course is built, compiled and drawn (end of `main.js`). Never
  enable it earlier: joining while shaders compile freezes the browser. Long jobs are
  generators run through `engine/slices.js` (`prepareMobuModel`, `prepareDuckBoats`,
  `valley.prepare`); their synchronous twins finish whatever is outstanding.
  `engine.render()` compiles pipelines asynchronously and three.js skips an object until its own
  is ready, so one-off renders into a texture must stay outside it. `engine.warm(roots)`
  introduces unseen scenery a few objects per frame; don't pass it racers or watchers, which
  toggle their own parts. Textures are WebP except noisy normal maps (`JPEG` in `textures.js`)
  and are cached for 30 days by `public/_headers`: rename a texture or sound to change it.
- `public/js/world/` — the photoreal valley, with the dirt track and the lake as two layouts of
  one scene (`course.js`; water in `water.js`, quay and boats in `lakeside.js`). WebGPU
  only; `environment.js` still builds the Moon edition and the WebGL2 fallback. Both must
  agree on `lanePoint`. Swaying vertices go through `displaced()`, dust/glows through
  `ghostly()` and name tags through `tagged()`, or the upscaler smears them. The course lives as long as the page:
  `relayout()` swaps only length-dependent geometry and `prepare()` builds it between frames.
  Keep layout values in `courseUniforms` and repeated props in the instance pool; a new
  material or `InstancedMesh` per race recompiles shaders and freezes the page. Never put a
  `select()`/`If` around an SSGI sample: three r186 then loops forever building the shader.
- `public/vendor/three.webgpu.js`, `three.tsl.js`, `addons/` — vendored Three.js r186, with fixes to
  the motion vectors of skinned and morphed meshes marked `Mobu Race` (keep them when upgrading, or
  racers turn jagged); every
  module imports `'three'` through the page's import map. Clients load plain ES modules from
  the static `public/` root. There is no bundler: Cloudflare Pages runs the lightweight
  `build:pages` step only to copy `public/` and generate the Worker endpoint config.

## Architecture rules

- **Server-authoritative sync**: every client animates the same race from the
  server-authored plan (`race_start` keyframes `[t, progress]`, linear interpolation).
  Anything that must look identical across clients (start slots, winner, parking order,
  **costumes**) derives from plan/server data — never from per-client `Math.random()`.
  Costumes are not controllable: every `create` rolls a fresh `costumeSeed` per racer and
  clients derive the outfit via `costumeFromSeed(seed)`; a racer without a seed falls back
  to `costumeSeedFromText(id|name)`, also deterministic across clients. Cosmetic
  randomness is OK only if it converges (e.g. the anti-overlap sidestep in `tick()`).
- `progressAt()` lives in `src/game-logic.js` (canonical), duplicated in `public/js/main.js`
  (client) and `tests/plan-check.mjs` — keep the three implementations identical when
  touching one.
- **Game-logic changes go in `src/game-logic.js` only**. The adapter files
  (`server/index.js`, `cloudflare/worker.js`) are just wiring — rarely need changes.
  When adding a new message type: add the handler case in `game-logic.js`, add the client
  handling in `main.js`, add the assertion in `ws-test.mjs`.
- The adapter interface (`send`, `broadcast`, `schedule`, `clearSchedule`,
  `scheduleInterval`, `clearScheduleInterval`, `now`, `uuid`) is defined at the top of
  `src/game-logic.js`. If you need a new platform capability, add it to both adapters.
- Server state machine and message types are asserted by `tests/ws-test.mjs`; the winner
  screen persists until the host sends `reset` (allowed in `ready` and `finished` only).
- Racer track position maps plan progress via
  `dispP = -startFrac + p * (1 + startFrac)` so racers start behind the line and cross
  exactly on plan time. Finished racers park past the line in leaderboard order —
  the winner coasts farthest, the last finisher stops right by it (cooldown parade),
  and the winner celebrates (`setCelebrating`) once parked; a
  lateral separation pass keeps mobus from merging.
- `rebuildWorld(timeSec)` recreates the scene (track scale follows race duration);
  racers/watchers must be re-added to the new scene afterwards.

## Client conventions

- UI font is Reddit Sans (Google Fonts link) with system-sans fallback; name sprites use
  the same stack in canvas. Reddit Sans has tall metrics — Chrome gives number inputs a
  ~40px natural height, so paired controls need explicit equal heights.
- localStorage keys (all guarded with try/catch): `mobu-race:setup-draft` (names +
  duration, restored once for a host facing an empty setup) and
  `mobu-race:visitor-name`.
- Cozy game aesthetic: cream panels, chunky borders, gold/amber accents — match existing
  CSS patterns in `public/css/style.css` rather than restyling.
- WS client auto-reconnects after 1.2s; on host disconnect the server promotes the
  earliest visitor. Late joiners sync into whatever stage is current via `welcome`
  payloads (ready/racing/finished all carry enough data to rebuild).
