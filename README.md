# Shelf Life

A 3D browser game about filling supermarket shelves against the clock. You are
handed a roll cage of stock and a time limit; you score for putting the right
product in the right place *and* for how much of the cage you actually get onto
the shelves.

Built with **three.js** (rendering) and **Rapier** (physics), bundled by Vite.

## Status

**Milestone 3 of 7 complete: the core loop is playable.**

You can take stock out of the roll cage (two items at a time), walk to a shelf,
aim at a slot, and hold to place the product. Correct products snap to the
shelf, ghosts disappear as facings fill, and the wrong product is refused with a
red preview and an explanation. What is missing is the *game around* the loop:
there is no timer, no score, and no end of shift.

## Quick start

```bash
npm install
npm run dev        # http://localhost:5173
```

| Script | What it does |
| --- | --- |
| `npm run dev` | Vite dev server with hot reload |
| `npm run build` | Typecheck, then production build to `dist/` |
| `npm run preview` | Serve the production build at `/shelf-life/` |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run verify` | Headless Chrome smoke test (see below) |

## Controls

| Input | Action |
| --- | --- |
| `W` `A` `S` `D` | Walk |
| `Shift` | Hurry |
| `Space` | Hop (useful for testing ceilings and ledges) |
| `E` | Take the selected product from the cage |
| Wheel / `1`–`4` | Change which product you take from the cage |
| Hold left mouse | Place the held product on the aimed slot |
| Mouse | Look (click the canvas to capture the pointer, `Esc` to release) |
| `P` | Toggle the debug orbit camera |
| `H` | Hide/show the debug panel and frame readout |

The bottom-right of the screen shows what you are holding; the centre prompt
tells you what `E` or the mouse will do next.

## Verified behaviour

`npm run verify` launches Chrome headless, drives the game with synthetic key
events, and asserts against the running simulation rather than the DOM. It
requires the **dev** server (`window.__shelfLife` is stripped from production
builds). Current output:

```
PASS  spawns and settles on the floor   (y=0.917)
PASS  W walks forward                   (z=0.28)
PASS  stays grounded while walking      (grounded=true)
PASS  shelving is solid                 (stopped at x=-1.16, shelf face at -1.50)
PASS  player is not clamped inside the shelf
PASS  Space jumps                       (y=1.518)
PASS  lands back at standing height     (y=0.89)
PASS  P switches to the debug camera
PASS  P switches back to first person
PASS  no uncaught exceptions
PASS  a reachable slot needs something the cage holds  (peas-owl at 1.11 m)
PASS  E takes the selected product from the cage        (peas-owl)
PASS  taking decrements the cage                        (200 -> 199)
PASS  a tap does not place the product                  (0 -> 0)
PASS  holding place stocks the slot                     (0 -> 1)
PASS  placing consumes one held item                    (1 -> 0)
PASS  the wrong product cannot be placed                (slot wants wheat-crunch, 1 -> 1)
PASS  planogram is generated for the whole shop  (48 bays, 192 slots, 2364 facings)
PASS  every bay has one slot per shelf level     (192 slots / 48 bays = 4 per bay)
```

The collision assertion is a real geometric check: the gondola's near face is at
x = -1.50 and the player capsule has a 0.32 m radius, so stopping at x = -1.16
is exactly right. The placement checks drive the real verb end to end — selecting
a cage product with a number key, taking it with `E`, aiming at the slot that
wants it, and holding the mouse.

Two dev-only hooks exist for this: `debugSetView(yaw, pitch)` and
`debugSlotPositions()`, because mouse-look needs genuine pointer-lock deltas
that a headless browser cannot produce.

> **Note on headless rAF:** Chrome only services `requestAnimationFrame` when the
> tab is being composited. The harness activates the tab and starts a screencast
> to keep frames flowing, then polls for state changes instead of trusting
> `setTimeout` durations. If you see the frame readout stuck at `--`, that is the
> same throttling, not a bug in the game.

## Deploying

The game is a static bundle with no server-side code, so it runs on GitHub
Pages. Because Rapier's `-compat` build inlines its WebAssembly, there are no
COOP/COEP headers to worry about — the usual blocker for shipping a WASM
physics engine on Pages does not apply here.

A project site is served from `https://<user>.github.io/<repo>/`, so every
asset URL needs the repo name as a prefix. `vite.config.ts` owns that string:

```ts
const BASE = '/shelf-life/';
```

The dev server ignores it (staying at `/`, so `npm run verify` keeps working),
while `build` and `preview` both use it. **If you rename the repo or attach a
custom domain, change `BASE`** — a custom domain is served from the root, so it
needs `'/'`.

`.github/workflows/deploy.yml` typechecks, builds and publishes `dist/` on
every push to `main`. To turn it on: **Settings → Pages → Source = GitHub
Actions**. Not "Deploy from a branch", which would publish the TypeScript
source instead of the built bundle.

If the Pages setup screen also offers to add a starter workflow ("Deploy static
content to Pages"), **decline it**. It uploads `path: '.'` — the whole repo,
unbuilt — and triggers on the same push, so the two workflows race and whichever
finishes last wins. That is exactly how this site first went live serving
`index.html` that pointed at `/src/main.ts`, which browsers cannot execute: the
page loaded and nothing ran.

`npm run preview` serves the production build at
`http://localhost:4173/shelf-life/`, mirroring the deployed path. Worth checking
after any build config change: if `dist/index.html` contains
`src="/assets/…"` rather than `src="/shelf-life/assets/…"`, the deploy will be a
blank page.

`window.__shelfLife` is stripped from production builds, so `npm run verify`
only ever runs against the dev server. The deployed build is checked by hand.

## Layout

```
index.html               Canvas + HUD skeleton
src/
  main.ts                Boot: create the game, wire the pointer-lock overlay
  style.css              HUD, title overlay, frame readout
  core/
    constants.ts         Fixed timestep, gravity, shop dimensions
    Loop.ts              Fixed-timestep accumulator (60 Hz sim, any render rate)
    Input.ts             Keyboard + pointer lock; no three.js dependency
    Physics.ts           Rapier init, world wrapper, static box helper
    random.ts            Seeded PRNG, so a seed reproduces a shop
    textures.ts          Procedural canvas textures (floor, cardboard, mesh, metal)
  data/
    skus.ts              The product catalogue: 20 SKUs in 5 categories
  game/
    Game.ts              Composition root: owns everything, defines update order
    Planogram.ts         Seeded slot->product assignment. Pure, no engine imports
    Carry.ts             The two hands, rendered as a separate view-model pass
    Interaction.ts       The core verb: take from cage, aim at slot, hold to place
  ui/
    PromptHud.ts         Interaction prompt, hold progress, carried chips
  world/
    World.ts             Scene, lighting, room shell, gondolas, planogram wiring
    ShelfUnit.ts         Double-sided supermarket gondola + slot anchors
    ShelfStock.ts        Placed products: one InstancedMesh per SKU
    StockPreview.ts      Instanced ghost packs and shelf-edge colour bands
    CageContents.ts      Cage inventory counts + the sample of packs it draws
    RollCage.ts          Towed stock cage
    packMesh.ts          Shared pack meshes and per-SKU materials
    facings.ts           Where each facing sits within a slot
    materials.ts         Shared PBR material set
    environment.ts       PMREM room environment (see "Metal is black" below)
    build.ts             Box geometry cache and mesh helpers
  entities/
    Player.ts            Kinematic capsule + Rapier character controller
  debug/
    DebugPanel.ts        lil-gui controls + frame readout
scripts/
  verify.mjs             Headless Chrome smoke test
```

`Planogram.ts` is deliberately free of three.js and Rapier imports so it stays
unit testable. `Scoring.ts` does not exist yet; when it lands it should follow
the same rule. There is no unit-test runner installed — the planogram invariants
are currently covered by `npm run verify` instead, and adding Vitest is the
natural next step once scoring logic appears.

## Decisions already made

These were chosen up front and the code assumes them:

- **First person**, with a debug orbit camera (`P`) for inspecting the shop.
- **The cage is towed**, damping towards a point behind the player. It has no
  collider yet, so it cannot get stuck or shove the player.
- **Taking does not require aiming at the cage.** The cage trails behind you, so
  demanding you turn your back on the shelf every two items made the loop
  miserable. Instead the cage is a proximity resource: within 2.2 m, `E` takes
  the selected product and the wheel changes the selection.
- **Hands hold two.** This is the rule that makes trips back to the cage matter.
- **Placing is a held action (0.5 s), not a click.** Time is the only real cost
  in this game, so filling a slot has to cost time in the world rather than
  time spent clicking.
- **Facings are tracked individually**, and you fill the empty facing nearest
  your aim. Filling sequentially from one end of a 2 m bay meant the product
  landed up to a metre from the crosshair, which reads as a bug.
- **The cage's inventory is counts; only a sample is drawn.** It holds 200 packs
  but physically fits a dozen, so the visible packs are dealt round-robin from
  the counts and reused in place. Drawing all 200 would clip them through each
  other and cost more draw calls than the rest of the shop. This is why taking
  one pack of four products does not visibly change the cage.
- **View models render in a second pass** over a cleared depth buffer. As camera
  children they were swallowed by the shelving whenever the player stood close
  enough to fill it.
- **One timed shift** is the intended round shape (not cage-by-cage waves).
- **Fixed 60 Hz simulation** decoupled from render rate.

## Tuning knobs

- Movement: `Player.ts` — `WALK_SPEED`, `RUN_SPEED`, `JUMP_SPEED`,
  `GROUND_DAMPING`, `LOOK_SENSITIVITY`.
- Cage handling: `RollCage.ts` — `TOW_DISTANCE`, `POSITION_LAMBDA`,
  `ROTATION_LAMBDA`.
- Cage load: `Game.ts` — `CAGE_TOTAL_ITEMS` (how many packs ride in it) and
  `CAGE_SKU_COUNT` (how many distinct products they are split across).
- Shop shape: `World.ts` — `GONDOLA_X`, `GONDOLA_LENGTH`, `BAYS_PER_UNIT`, and
  `SHOP` in `core/constants.ts`.
- Which products go where: `World.ts` — `SHOP_SEED`. Change it for a different
  shop; the same seed always produces the same planogram.
- How faint the ghost packs are: `StockPreview.ts` — `GHOST_OPACITY`.
- How hard the core verb is: `Interaction.ts` — `REACH`, `CAGE_REACH`,
  `PLACE_TIME`. `PLACE_TIME` is the single most important number in the game:
  it is what a placement costs.
- Hand feel: `Carry.ts` — `VIEW_SCALE`, `HAND_POSITIONS`, `EQUIP_TIME`.
- Lighting: `World.ts` `buildLighting()`, and `environmentIntensity` in
  `world/environment.ts`.

## Gotchas worth knowing

**Metal renders black without an environment map.** Materials with a meaningful
`metalness` show only reflected light. With no environment, there is nothing to
reflect and they render pure black — which is exactly what the shelving did
before `environment.ts` existed. Do not raise `metalness` on a new material
without checking it still reads.

**Rapier's `-compat` build inlines its WebAssembly as base64.** That is why
there are no COOP/COEP headers to configure and the bundle is ~4.9 MB (1.8 MB
gzipped). It is the right trade for now. If load time becomes a problem, switch
to `@dimforge/rapier3d` plus a wasm asset so the payload is fetched and cached
separately instead of being part of the JS bundle.

**`PCFSoftShadowMap` was removed in three r187.** Use `PCFShadowMap`.

## Known gaps

- **No game around the loop**: no timer, no score, no end of shift, no restart.
  The cage holds 200 packs and never runs out in practice — 200 is far more than
  a shift's worth of 2364 facings — and `Interaction.placed` is counted but
  unused.
- The cage is towed, not pushed. Because it follows you, walking back to it is
  free — which weakens the two-item carry limit that the design leans on.
  Making the cage a body you push and leave behind is M5, and it is what will
  finally make cage *position* matter.
- **Product identity is shape + colour only.** No text on the shelf-edge bands.
  With 20 SKUs that is legible; past ~30 it will not be.
- **The shop is much larger than a shift.** 2364 facings across 192 slots; a
  3-minute shift cannot fill that. The round needs a smaller shop, a longer
  timer, or only a subset of bays flagged as needing filling. That is an M4
  decision.
- Dropping or returning a held item is impossible; you can only place it.
- Movement is keyboard and mouse only. `Input.ts` has no touch path yet.

## Roadmap

| | Milestone | Ends with |
| --- | --- | --- |
| ✅ | **M0** Scaffolding, tooling, deployable build | Done |
| ✅ | **M1** Walkable shop, character controller, towed cage | Done |
| ✅ | **M2** SKU catalogue, seeded planogram, ghost facings, edge bands | Planogram readable from across the aisle |
| ✅ | **M3** Take, carry two, hold-to-place with snapping and validation | The core loop works |
| ⬜ | **M4** Scoring, timer, HUD, results screen; size the round to the shop | First genuinely playable build — the go/no-go gate |
| ⬜ | **M5** Cage becomes a physical body you push and leave behind | Cage position finally matters |
| ⬜ | **M6** Juice and content: SFX, more aisles, difficulty ramp | Kenney Mini Shop (CC0) models if an authored look is wanted |
| ⬜ | **M7** Meta: local leaderboard, shareable score, touch controls | — |

If the loop is not fun at M4, change the verb. Do not push on to M5.
