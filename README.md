# Shelf Life

A 3D browser game about filling supermarket shelves against the clock. You are
handed a roll cage of stock and a time limit; you score for putting the right
product in the right place *and* for how much of the cage you actually get onto
the shelves.

Built with **three.js** (rendering) and **Rapier** (physics), bundled by Vite.

## Status

**Milestone 2 of 7 complete: the shop is planned, but not stocked.**

Every shelf slot knows which product belongs in it. Unoccupied facings show a
translucent ghost of the correct pack (shape, size and brand colour) and each
shelf edge carries a colour band, so you can read the planogram from across the
aisle. There is still no gameplay — nothing can be picked up, nothing is scored,
and every slot starts empty.

## Quick start

```bash
npm install
npm run dev        # http://localhost:5173
```

| Script | What it does |
| --- | --- |
| `npm run dev` | Vite dev server with hot reload |
| `npm run build` | Typecheck, then production build to `dist/` |
| `npm run preview` | Serve the production build |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run verify` | Headless Chrome smoke test (see below) |

## Controls

| Input | Action |
| --- | --- |
| `W` `A` `S` `D` | Walk |
| `Shift` | Hurry |
| `Space` | Hop (useful for testing ceilings and ledges) |
| Mouse | Look (click the canvas to capture the pointer, `Esc` to release) |
| `P` | Toggle the debug orbit camera |
| `H` | Hide/show the debug panel and frame readout |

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
PASS  planogram is generated for the whole shop  (48 bays, 192 slots, 2364 facings)
PASS  every bay has one slot per shelf level     (192 slots / 48 bays = 4 per bay)
```

The collision assertion is a real geometric check: the gondola's near face is at
x = -1.50 and the player capsule has a 0.32 m radius, so stopping at x = -1.16
is exactly right.

> **Note on headless rAF:** Chrome only services `requestAnimationFrame` when the
> tab is being composited. The harness activates the tab and starts a screencast
> to keep frames flowing, then polls for state changes instead of trusting
> `setTimeout` durations. If you see the frame readout stuck at `--`, that is the
> same throttling, not a bug in the game.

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
  world/
    World.ts             Scene, lighting, room shell, gondolas, planogram wiring
    ShelfUnit.ts         Double-sided supermarket gondola + slot anchors
    StockPreview.ts      Instanced ghost packs and shelf-edge colour bands
    RollCage.ts          Towed stock cage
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
  collider yet, so it cannot get stuck or shove the player. Making it physical
  is milestone 5 and is deliberately deferred.
- **One timed shift** is the intended round shape (not cage-by-cage waves).
- **Fixed 60 Hz simulation** decoupled from render rate.

## Tuning knobs

- Movement: `Player.ts` — `WALK_SPEED`, `RUN_SPEED`, `JUMP_SPEED`,
  `GROUND_DAMPING`, `LOOK_SENSITIVITY`.
- Cage handling: `RollCage.ts` — `TOW_DISTANCE`, `POSITION_LAMBDA`,
  `ROTATION_LAMBDA`.
- Shop shape: `World.ts` — `GONDOLA_X`, `GONDOLA_LENGTH`, `BAYS_PER_UNIT`, and
  `SHOP` in `core/constants.ts`.
- Which products go where: `World.ts` — `SHOP_SEED`. Change it for a different
  shop; the same seed always produces the same planogram.
- How faint the ghost packs are: `StockPreview.ts` — `GHOST_OPACITY`.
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

- No gameplay: nothing can be picked up, nothing is scored, no timer.
- The cage has no collider and can clip through shelving if you turn sharply.
- **Product identity is shape + colour only.** There is no text on the shelf-edge
  bands. With 20 SKUs that is legible; past ~30 it will not be, and labels will
  need real text (a texture atlas of SKU names, one quad per slot).
- **The shop is much larger than a shift.** The planogram holds 2364 facings
  across 192 slots. A 3-minute shift cannot fill that, so the round needs either
  a smaller shop, a longer timer, or only a subset of bays flagged as "needs
  filling". This is a design decision for M4, not a bug.
- The shop is one open room; no stockroom, no checkout, no customers.
- Movement is keyboard and mouse only. `Input.ts` has no touch path yet.

## Roadmap

| | Milestone | Ends with |
| --- | --- | --- |
| ✅ | **M0** Scaffolding, tooling, deployable build | Done |
| ✅ | **M1** Walkable shop, character controller, towed cage | Done |
| ✅ | **M2** SKU catalogue, seeded planogram, ghost facings, edge bands | Planogram readable from across the aisle |
| ⬜ | **M3** Pick up, carry (max 2), hold-to-place with snapping | Filling a bay feels good with zero art |
| ⬜ | **M4** Scoring, timer, HUD, results screen; size the round to the shop | First genuinely playable build — the go/no-go gate |
| ⬜ | **M5** Cage becomes a physical body you push and pull | Optional flavour; do not start before M4 |
| ⬜ | **M6** Juice and content: SFX, more aisles, difficulty ramp | Kenney Mini Shop (CC0) models if an authored look is wanted |
| ⬜ | **M7** Meta: local leaderboard, shareable score, touch controls | — |

If the loop is not fun at M4, change the verb. Do not push on to M5.
