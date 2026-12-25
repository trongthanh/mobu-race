# Mobu Race 🦆

A real-time multiplayer 3D race game built with Three.js and Node.js (WebSocket). Chubby
giant-lipped "mobu" characters race around a countryside dirt track while visitors watch
as spectators in a cozy, tree-top-view world.

## Run

```bash
pnpm install
pnpm start          # serves locally and on the Tailscale interface at port 3000
```

For an explicit bind address or a different port:

```bash
HOST=0.0.0.0 PORT=3000 pnpm start
```

To bind only the Tailscale interface, set `HOST` to this machine's Tailscale IPv4 address instead of `0.0.0.0`. Then preview from another Tailscale device at `http://<this-machine-tailscale-ip>:3000`
(or use the machine's Tailscale DNS name). The live multiplayer route is `/live`.

Inspect the reference-based character at http://localhost:3000/mobu-lab.html: turntable,
smile slider, 13 expressions, running and celebration poses, plus a seeded outfit preview.
http://localhost:3000/world-lab.html?course=1.05 shows the dirt course on its own;
add `&lake` for the lake.

### Graphics

Both courses render with **WebGPU** (Chrome/Edge 113+, Safari 26+); other browsers fall
back to the simpler scene over WebGL2. In the Camera panel:

- **Time of day** follows the local clock (Live) or a preset; `?time=17.6` pins an hour.
- **Graphics** (`?quality=cinematic|balanced|speed`): *Ray-traced* marches rays through the
  depth buffer for bounce light and occlusion (screen-space; browsers expose no hardware ray
  tracing), *Balanced* uses occlusion only, *120 fps* trims both. All render below output
  size and upscale temporally, to at most 3840×2160 (2048×1280 on *120 fps*).

Sustained on a base Apple M2 with nothing else running, 8 racers: 126 fps (*120 fps*, 2048×1280), 71 fps (*Balanced*,
2560×1600), 49 fps (*Ray-traced*, 2560×1600), 42 fps (*Balanced*, 3840×2160). The lake costs more: 93, 54 and 39 fps on the
first three, measured on a busier machine where the dirt track reached 116 fps on *120 fps*. During a race
the internal resolution drops automatically when that helps the frame rate, down to a floor.

From 20 racers up, `crowd.js` keeps the picture sharp instead: one shared shadow draw for the
whole field, a single light draw for each distant racer, and name tags only for the leaders and
the nearest. 100 runners hold 50-60 fps on *Balanced* at 2560×1600; 100 pedal boats, 38-50.
Ground textures are CC0 from Poly Haven (`public/assets/textures/ATTRIBUTION.md`).

Open http://localhost:3000 for a complete private race in the current tab. Open http://localhost:3000/live in one tab per participant for the real-time multiplayer race.

### Winter edition ⛄

Open **http://localhost:3000/winter** (also `/winter/`; the ordinary welcome card links to it) for a private race in the snow:
- The photoreal WebGPU valley under snow, with a light shower, a low winter sun, frosted trees, and icicles.
- Fairy lights, a decorated fir, snowmen, candy canes, wreaths and a sleigh of parcels.
- Everyone wraps up: puffers, jumpers, duffel coats, scarves, mittens, boots and woolly hats.
- **Frozen Duck Derby**: the lake is ice, and each Mobu runs a duck-shaped sled across it with his legs through the floor.
- Browsers without WebGPU get a simpler snowy valley with the same outfits and sleds.

### Mid-Autumn Festival edition 🏮

Open **http://localhost:3000/moon** (also `/moon/`) for a private **Tết Trung Thu** race.
The welcome card does not link to it for now (`#editionLink` is hidden outside `/moon`):
- A silver full moon, starry night, warm house windows, and swaying lantern garlands around the track and audience.
- Goats and feathered coconut palms replace sheep and pines **only in the Moon edition**. House window facades face the track in both editions.
- Land-racing Mobus keep their random clothes and carry seeded Vietnamese paper lanterns: star, bunny, rooster, fish, boat, pig, butterfly, Mobu, airplane, lotus, and dragon. Deep translucent paper sides reveal a warm inner glow, and the Mobu lantern has curved smiling lips.
- Both courses get the night scenery; pedal-boat riders and spectators do not carry lanterns.
- Lantern 🏮 start buttons and mooncake 🥮 winner celebrations. The ordinary `/` and `/live` editions stay daytime.

This is a client-side skin, not a new race type or multiplayer room. Direct entries and refreshes work on both the Node server and Cloudflare Pages; no Worker configuration changes are needed.

Tests:

```bash
pnpm test           # WebSocket protocol / race-logic integration test
node tests/plan-check.mjs   # statistical check of pack pacing, drama, no stalls
node tests/mobu-check.mjs   # headless mobu rig invariants (MOBU.md §10)
node tests/winter-check.mjs # /winter route, seeded winter outfits, solid ice, duck sled stride
node tests/moon-check.mjs   # seeded lantern shapes, carry poses, disposal, lighting budget
node tests/scenery-check.mjs # track-facing houses, Moon-only goats/palms, grounded geometry
node tests/surface-check.mjs # waves, buoyancy, Mobu aboard his pedal boat, foot contact, trail pools
node tests/crowd-check.mjs   # distant racers, shared shadows, tags, resolution governor
node tests/daylight-check.mjs # sun by the hour, deterministic course layout
node tests/visitor-check.mjs # seeded visitor looks, planted feet, poses, mesh budget
```

## Cloudflare deployment (automatic)

Production uses **Cloudflare Pages for the static Three.js client** and the included
**Cloudflare Worker + Durable Object for the authoritative WebSocket room**. Pages alone
cannot run this project's Express/`ws` server or share live room state between visitors.

Both Cloudflare projects are connected to this repository, so Cloudflare builds and deploys
both components automatically after every push:

- **Pages project** — repository root `/`, build command `pnpm run build:pages`, output
  directory `dist`, and `MOBU_RACE_WS_URL` set to the Worker endpoint (for example,
  `https://mobu-race-realtime.<account>.workers.dev/ws`). The build writes the endpoint to
  `dist/config.js`; do not commit `dist/`.
- **Worker project** — use `cloudflare/wrangler.jsonc` and configure the Workers Build
  deploy command as `pnpm exec wrangler deploy --config cloudflare/wrangler.jsonc`.
  Cloudflare deploys the Worker and its Durable Object from the same Git push.

One-time Cloudflare setup is still required: create the Worker and Pages projects, connect
them to the repository, choose a globally unique Worker name in
`cloudflare/wrangler.jsonc`, and set the Pages `MOBU_RACE_WS_URL` variable after the Worker
URL is known. After that, pushing to Git is the deployment process—do not add a separate
CI deployment workflow.

The local scripts remain available for manual validation or an emergency one-off deploy:

```bash
pnpm run build:pages
pnpm run deploy:worker
MOBU_RACE_WS_URL=https://mobu-race-realtime.<account>.workers.dev/ws pnpm run deploy:pages
```

The client retains same-origin WebSockets for `pnpm start`; `public/config.js` is its local
fallback. The production build replaces it with the Worker endpoint.

## How it works

- **Private race** — `/` starts a standalone race in the current tab. The browser generates the same paced race plan, countdown, grid, costumes, results and celebration locally; it never opens a WebSocket or admits spectators. Its welcome screen simply lets you choose a race and start.
- **Live race** — `/live` is the WebSocket-only multiplayer room. Its welcome screen lets visitors choose a race type and screen name; it includes a link back to the private game.
- **Host** — the first visitor to connect becomes the host (👑). They can hand the host role
  to any spectator ("Make host"); if the host leaves, the earliest-connected visitor is
  promoted automatically.
- **Choose the spectacle** — on the welcome card, pick **Lake Duck Derby** or the original
  **Countryside Mobu Dash** before joining. The host's choice is room-authoritative: late
  joiners rebuild the same course and cast.
- **Two-step setup** — step 1: the host types racer names (one per line) and picks the race
  duration (10/20/30/60/90/120s — the duration scales the track ring), then hits "Create
  race": the ring is rebuilt and the racers appear standing at random spots just behind the
  start line. Step 2: the host hits "Start race" for the 3-2-1 countdown, and they're off.
  A quick generator fills the field with numbered racers (001, 002, …) in one click, and
  the last setup draft is kept in localStorage and recovered the next time the host joins.
- **Lake Duck Derby** — every racer is Mobu riding a duck-shaped pedal boat, in one of
  eight liveries. He pedals, steers and celebrates aboard, dressed from his usual wardrobe.
- **Costumes** — Mobus get nine coordinated looks (farmer, athlete, chef,
  royal, explorer, mushroom, varsity, winter stripes and party), plus occasional
  mix-and-match outfits. Lower wear is about 96% pants/shorts and 4% skirts;
  signature and plain shorts have separate boxing-trunk legs and an elastic waistband.
  New overalls, jerseys, striped tees and varsity/chef jackets
  follow the egg profile; sleeves move with the arms and necklines preserve the grin.
  Outfits are not controllable: every
  "Create race" reshuffles them, seeded by the server so all clients render the same
  wardrobe. The mobu mesh and wardrobe live in `public/js/rig.js` / `public/js/mobu.js` /
  `public/js/costumes.js` (spec: `ref/MOBU.md`).
- **Race** — the server decides the winner randomly, then paces the whole pack off one
  shared baseline so racers run close together, with staggered surge bumps for challengers
  so the lead changes hands mid-race without anyone stopping or "acting". Clients animate
  from the same server-authored plan, so everyone sees the same race.
- **Surface motion** — the lake and the boats' buoyancy share the same analytic waves.
  On WebGPU the water also refracts its bed, reflects the scene by marching rays through
  the depth buffer, and runs a ripple simulation that the hulls push wakes into. On dirt, strides follow
  distance travelled, stance feet stay grounded, torsos absorb landings and pooled
  dust puffs fade behind the racers. Sidesteps are damped rather than snapping.
  These are lightweight visual physics, not a fluid/rigid-body simulation: the
  authoritative plan still controls positions and finish order exactly.
- **Finish** — the camera locks onto the winner the moment they cross the line; a big
  congratulations banner with confetti takes over while the leaderboard shows the final
  standings. The winner screen stays up until the host clicks "Back to paddock".
- **Spectators** — every visitor gets a soft, chibi avatar beside the start line with
  their screen name overhead. Six hairstyles and four outfits are seed-derived, with
  skin-tone variety, optional glasses/freckles, expressive eyes and small blinks.
  Articulated elbows and weight shifts make cheering lively without floating feet.
  Joining mid-race syncs you into the live race.
- **Cameras** — follow the current leader; switch between Chase / Front / High / Orbit
  (drag to orbit, wheel to zoom in Orbit mode).
- **Pause** — the Pause button or `P` freezes the whole scene while the cameras keep working.
  In a live race only the host can pause, and it pauses for everyone.

UI text is set in [Reddit Sans](https://fonts.google.com/specimen/Reddit+Sans) (Google
Fonts), falling back to the system sans-serif stack.

## Structure

```
src/game-logic.js      Shared pure game logic: state machine, message handling, progressAt
                       (no platform deps — called via a thin adapter interface)
server/index.js        Node.js adapter: express + ws wiring around game-logic
cloudflare/worker.js   Cloudflare adapter: Durable Object + WebSocketPair around game-logic
public/js/main.js      Route-aware private/live client control, UI, cameras, race rendering
public/js/race-plan.js Shared offline race-plan and start-grid generator
public/js/environment.js  Procedural cozy world (oval track, trees, houses, lights)
public/js/engine/season.js  The winter switch and snow cover for any material
public/js/world/snow.js     Snowfield, footprints and tracks, falling snow, breath and powder
public/js/world/ice.js      The frozen lake; world/winter-props.js holds the decorations
public/js/moon-festival.js Mid-Autumn moon, stars, track and audience lantern canopies
public/js/countryside.js Moon-only goat/palm builders and shared house-facing helper
public/js/lanterns.js   Eleven seeded, framed paper lanterns and hand-held bamboo carrier
public/js/surface.js   Shared wave sampler, tessellated lake, bounded wake/dust pools
public/js/crowd.js     Big fields: shared shadows, distant racers, name tag selection
public/js/duck-boat.js Duck-shaped pedal boat with Mobu aboard: liveries, pedals, buoyancy
public/js/rig.js       Mobu rig spec: canonical measurements, egg profile, materials
public/js/mobu.js      Smooth Mobu rig + expressive pose engine, name sprites, visitor API
public/js/mobu-model.js  Mobu's body from the baked GLB: bones, mouth, face shapes, clothing fit
public/js/mobu-landmarks.js  Face, waist and arm positions shared with the bake script
scripts/bake-mobu.mjs  Rebuilds the source GLB into a smooth, symmetric public/assets/models/mobu.glb
public/js/engine/      WebGPU pipeline, quality tiers, time-of-day lighting, shader helpers
public/js/world/       Photoreal valley: dirt track, lake and water, grass, trees, props
public/js/mobu-shorts.js Two-leg boxing trunks and fitted patch geometry
public/mobu-lab.html   Model studio: turntable, smile, poses and outfit inspection
public/js/visitors.js  Soft chibi spectators, seeded appearance, articulated cheering
public/js/costumes.js  Mix-and-match wardrobe (pants/top/head/face) + randomizer
public/js/confetti.js  Winner celebration confetti (canvas, dependency-free)
public/index.html      UI shell (join screen, host panel, HUD, celebration)
tests/ws-test.mjs      End-to-end protocol test (host flow, plan validity, drama, results)
tests/mobu-check.mjs   Headless mobu rig invariants (grin/head ratios, grounding, shells)
```

## Server architecture

The game server logic lives in a single **pure module** (`src/game-logic.js`) that is
shared by both the Node.js dev server and the Cloudflare Worker. It never touches a
WebSocket, HTTP, or timer API directly — instead it receives a **platform adapter**
object at construction time:

```
Adapter {
  send(peer, msg)              – send one JSON-serialisable object
  broadcast(msg)               – send to every connected peer
  schedule(fn, ms)             – setTimeout equivalent
  clearSchedule(id)            – clearTimeout equivalent
  scheduleInterval(fn, ms)     – setInterval equivalent
  clearScheduleInterval(id)    – clearInterval equivalent
  now()                        – Date.now() equivalent
  uuid()                       – fresh unique string
}
```

The adapter pattern means:
- **One state machine** — `idle → ready → countdown → racing → finished` transitions
  are identical across platforms
- **One message handler** — `ping/hello/rename/setup/create/start/reset/assign_host`
  all behave the same way
- **One `progressAt` interpolation** — duplicated in `main.js` (client) and
  `plan-check.mjs`, but the canonical server implementation lives here
- Both adapters are thin — the Node.js one is ~40 lines, the Cloudflare one is ~50 lines

When modifying game behaviour (new message types, state transitions, plan logic,
sanitisation rules), change **only `src/game-logic.js`**. The adapter files
(`server/index.js`, `cloudflare/worker.js`) should rarely need changes.

## License

This project is available under the [ISC License](LICENSE).
