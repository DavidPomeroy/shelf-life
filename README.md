# Shelf Life

A 3D browser game about filling supermarket shelves against the clock. You are
handed a roll cage of stock and a time limit; you score for putting the right
product in the right place *and* for how much of the cage you actually get onto
the shelves.

Built with **three.js** (rendering) and **Rapier** (physics), bundled by Vite.

## Status

**Milestone 4 of 7, in progress: the loop is now scored.**

You can take stock out of the roll cage (two items at a time), walk to a shelf,
aim at a slot, and hold to place the product. Every slot holds a *different*
product, so a product has exactly one home. Correct placements score +1; putting
the wrong product on a shelf is allowed and costs −1. Surplus stock goes into an
overstock cage by the stockroom door, which scores nothing.

Still missing from M4: the timer and the results screen.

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
| `npm run verify:touch` | The same, on an emulated phone with touch events |
| `npm run make:icons` | Rasterise `favicon.svg` into the home-screen PNG icons |

## Controls

| Input | Action |
| --- | --- |
| `W` `A` `S` `D` | Walk |
| `Shift` | Hurry |
| `Space` | Hop (useful for testing ceilings and ledges) |
| `E` | Take the selected product from the cage |
| Wheel / `1`–`9` | Change which product you take from the cage |
| Hold left mouse | Place the held product on the aimed slot |
| Hold left mouse (at the overstock cage) | Put the held product into overstock |
| Hold `F` | Pick the aimed pack back off the shelf |
| Mouse | Look (click the canvas to capture the pointer, `Esc` to release) |
| `P` | Toggle the debug orbit camera |
| `H` | Hide/show the debug panel and frame readout |

The bottom-right of the screen shows what you are holding; the centre prompt
tells you what `E` or the mouse will do next. Milestones — a full slot, a full
bay, a cleared cage — announce themselves in their own line above the crosshair,
because the centre prompt is rewritten every frame by whatever you are aiming at.

### On a phone

The game picks touch controls on a coarse pointer (force them anywhere with
`?touch=1`). Tap the title card to start; that tap is also the gesture that
unlocks audio on iOS.

| Input | Action |
| --- | --- |
| Left thumb, anywhere in the left third | Walk; push past 90% to hurry |
| Right thumb, anywhere in the right 58% | Look |
| `Take` | Take the selected product from the cage |
| Hold `Place` | Place the held product &middot; overstock |
| Hold `Pick` | Lift the aimed pack back off the shelf |
| Hold `Place` while looking at the cage | Drag it — the other thumb still looks |
| `Hop` | A small jump |
| Product chips | Pick which product to take; the badge is the stock left |

The chip strip doubles as the hands display (a green `+1` means one of those is
in your hand). Look speed is a slider on the title card, remembered per device;
portrait mode asks for a sideways phone. `?lite=1` drops the frame rate costs
(shadows, pixel ratio, atlas size) if the device struggles.

### Fullscreen

The first tap asks for fullscreen and a landscape lock, so a phone that supports
either is already using it by the time the shift starts. What supports it is
narrower than it looks:

| Platform | What happens |
| --- | --- |
| Android (Chrome, Firefox, Samsung) | real fullscreen, browser bars gone |
| iPad (Safari 16.4+, prefixed back to 12) | real fullscreen, plus Apple's own exit overlay |
| iPhone, every browser | **no element fullscreen exists** — Safari keeps it to the iPad |

An iPhone gets the home-screen app instead: `public/manifest.webmanifest` and the
`apple-mobile-web-app-*` tags make Add to Home Screen launch with no browser
chrome, which is as close to fullscreen as iOS allows a web page. The title card
says so when it detects an iPhone.

If fullscreen is denied, or swiped away mid-shift, a **Fullscreen** chip appears
under the clock. The request needs a user gesture, so a button is the only way
back in; the chip hides itself whenever the answer is already yes, or the
platform can never say yes.

## Levels

A level is one run: one cage load, three bays, about 120 packs, and a
180-second shift. `Progression.ts` groups the shop's runs into levels, and the
run strip already names the aisle you are in — `A · West · Bays 1-3`.

A level only stocks the faces it has reached. The rest of the shelving is built,
lit and walkable but carries nothing — no packs, no ghosts, no labels — so an
unopened aisle reads as "delivery pending" rather than as work you cannot reach.
The world gates itself without a wall, and the label atlas gets smaller rather
than larger.

| Levels | What is stocked |
| --- | --- |
| 1-2 | `A · West` — one face of the first gondola |
| 3-4 | `A · East` — the first gondola complete |
| 5-8 | gondola B, both faces |
| 9-21 | one more face every two levels, `F · East · Bays 1-3` last |

Empty the cage and the aisle is **won**: every facing it served is full and the
spares are in overstock, so "the cage is empty" and "this shelf is stocked" are
the same event. The results screen leads with `Aisle complete`, names what is
next, and its button (`Next aisle`) reloads onto it. Running out of time is the
other ending — `Shift over`, `Try again`, same aisle, grade and all.

The win is recorded the moment the cage empties rather than when the button is
pressed, so the reload lands on the next aisle and closing the tab mid-results
costs nothing. The last level records level 1 instead, which starts the shop
over: the ladder has an end without dead-ending.

Progress is `localStorage['shelf-life-level']`, and `?level=12` pins a level for
testing. `RUNS_PER_LEVEL` is the knob that changes the shape: at 2 a level is a
whole gondola face, its clock doubles with it, and nothing else needs touching —
`npm run verify` is written against the level shape, so it stays green either way.

## Verified behaviour

`npm run verify` launches Chrome headless, drives the game with synthetic key
events, and asserts against the running simulation rather than the DOM. It
requires the **dev** server (`window.__shelfLife` is stripped from production
builds). Current output, 55 checks:

```
PASS  spawns and settles on the floor  (y=0.889)
PASS  the shift clock waits for the player to take control  (started=false, 180s -> 180s)
PASS  the shift starts when the player takes control
PASS  shift has about 3 minutes remaining at start  (180s)
PASS  shift timer is counting down  (180s -> 179s)
PASS  shift progress is advancing  (0.000 -> 0.004)
PASS  losing control pauses the shift clock  (179.3s -> 179.3s)
PASS  W walks forward  (z=0.30)
PASS  stays grounded while walking  (grounded=true)
PASS  shelving is solid  (stopped at x=-1.16, shelf face at -1.50)
PASS  player is not clamped inside the shelf  (x=-1.16)
PASS  Space jumps  (y=1.48)
PASS  lands back at standing height  (y=0.89)
PASS  P switches to the debug camera  (orbit)
PASS  P switches back to first person  (first-person)
PASS  the cage carries stock for one of the shop slots  (cheese-250g for slot 0:0:-1:0)
PASS  E takes the selected product from the cage  (cheese-250g)
PASS  taking decrements the cage  (129 -> 128)
PASS  a tap does not place the product  (0 -> 0)
PASS  holding place stocks the slot  (0 -> 1)
PASS  placing consumes one held item  (1 -> 0)
PASS  a correct placement scores a point  (score 0 -> 1)
PASS  the wrong product is allowed onto the shelf  (oatbiscuits-150g on cheese-250g's slot, filled 1 -> 2)
PASS  an incorrect placement costs a point  (score 1 -> 0)
PASS  the mistake is counted as wrong  (0 -> 1 wrong)
PASS  picking a wrong pack undoes the mistake  (2 -> 1 wrong, score -1 -> 0)
PASS  the overstock cage takes surplus stock  (0 -> 1 in overstock)
PASS  overstocking consumes a held item  (2 -> 1)
PASS  overstocking is not scored  (score stayed at 0)
PASS  the audio engine has an output
PASS  a correct placement cue is audible  (peak 0.122)
PASS  a wrong placement cue is audible  (peak 0.089)
PASS  the shift-end fanfare is audible  (peak 0.090)
PASS  taking stock is audible  (1 cue(s), peak 0.177)
PASS  filling a slot pays one slot bonus  (0 -> 1 slots)
PASS  the slot bonus sits on top of the packs  (0 -> 10 for 8 packs + slot)
PASS  picking lifts a pack back into the hand  (0 -> 1 in hand)
PASS  the facing opens up again  (10 -> 9 filled)
PASS  a pick takes its points back  (score 10 -> 7, correct 9 -> 8, wrong 1 -> 1, 1 -> 0 slots)
PASS  clearing the cage pays the run bonus  (7 -> 32)
PASS  clearing the cage wins the level  (outcome=complete, ended=true)
PASS  the win is remembered for the next visit  (shelf-life-level=2)
PASS  the results celebrate the aisle and name the next one  (Aisle complete · "Next: A · West · Bays 4-6" · Next aisle)
PASS  the shift ends with a results screen  (shown=true)
PASS  the results carry a grade  (C (1 of 1 runs · 0/12 slots · 89% right))
PASS  the results carry a quota and a best score  (9 packs · 0 slots · 0 bays · New best — 32)
PASS  level 1 stocks a single face of the shop  (level 1 of 21 · 1 face · 6 bays, 24 slots)
PASS  the level is one cage load of three bays  (A · West · Bays 1-3 · 126 packs · 180s)
PASS  the rest of the shop stands bare  (24 of 248 slots stocked, 0 past the gate, 24 labels)
PASS  every stocked bay has one slot per shelf level  (24 slots / 6 bays = 4.00 per bay)
PASS  every slot holds a different product  (248 products across 248 slots)
PASS  every stocked slot has a shelf label  (24 labels for 24 slots)
PASS  a later level opens the next face  (level 3 · 2 faces · 12 bays)
PASS  running out of time offers the same aisle again  (Shift over · Try again)
PASS  no uncaught exceptions  (none)
```

`every stocked bay has one slot per shelf level` was red for a long time at
3.44 slots per bay. It was never a layout bug: the catalogue runs dry part-way
through a face, so the *tail* of the shop has bays with fewer than four slots.
A level only stocks whole faces, so what it measures now is green — and the
shortfall moved to the known gap below.

The collision assertion is a real geometric check: the gondola's near face is at
x = -1.50 and the player capsule has a 0.32 m radius, so stopping at x = -1.16
is exactly right. The placement checks drive the real verb end to end — selecting
a cage product with a number key, taking it with `E`, aiming at the slot that
wants it, and holding the mouse. Scoring is asserted on the `Scoring` summary,
not on the HUD text.

Five dev-only hooks exist for this: `debugSetView(yaw, pitch)`,
`debugSlotPositions()`, `debugStandAtSlot(id)`, `debugTakeControl()` and
`debugEndShift()`, because mouse-look and pointer lock need genuine user gestures
that a headless browser cannot produce, and because the cage now carries one
contiguous run of shelf — so the harness has to stand in front of the right slot
rather than walk into the nearest gondola.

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

The home-screen app adds a second prefix trap. Vite rewrites
`<link rel="manifest">` with `BASE` like any other asset URL, but it does **not**
look inside `public/manifest.webmanifest` — so every URL *in* the manifest
(`start_url`, `scope`, each `icons[].src`) has to stay relative (`"./"`,
`"icons/icon-192.png"`) or the installed app launches against the domain root.
`npm run verify:touch` fetches the manifest and all three icons, and
`curl -sI localhost:4173/shelf-life/icons/icon-192.png` checks the real path.

## Layout

```
index.html               Canvas + HUD skeleton
public/
  favicon.svg            Tab icon, and the source art for the PNG icons
  manifest.webmanifest   Home-screen app: fullscreen, landscape, three icons
  icons/                 Generated PNGs, from `npm run make:icons`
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
    audio.ts             Procedural SFX: every cue is synthesised, no audio assets
  data/
    skus.ts              The catalogue: 192 products, generated from 60 lines
  game/
    Game.ts              Composition root: owns everything, defines update order
    Planogram.ts         Seeded slot->product assignment. Pure, no engine imports
    Progression.ts       Runs grouped into levels: what a level asks for, and how
                         much of the shop it opens. Pure, no engine imports
    Scoring.ts           +1 right, -1 wrong, overstock neutral. Pure, no engine imports
    Carry.ts             The two hands, rendered as a separate view-model pass
    Interaction.ts       The core verb: take from cage, aim, hold to place
  ui/
    PromptHud.ts         Interaction prompt, hold progress, carried chips, score
    Clock.ts             Shift clock and its paused state
    TouchControls.ts     Thumb stick, look area, buttons, product chips
    immersive.ts         Fullscreen + landscape lock, as far as the platform goes
  world/
    World.ts             Scene, lighting, room shell, gondolas, planogram wiring
    ShelfUnit.ts         Double-sided supermarket gondola + slot anchors
    ShelfStock.ts        Placed products: one InstancedMesh per shape, tinted
    StockPreview.ts      Instanced ghost packs and shelf-edge colour bands
    ShelfLabels.ts       Product names on the shelf edges, one atlas, one mesh
    Overstock.ts         Static cage by the door for surplus stock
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
  verify-touch.mjs       The same on an emulated phone, with touch events
  make-icons.mjs         favicon.svg -> the home-screen PNG icons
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
  time spent clicking. Picking a pack back up is the same shape at 0.6 s.
- **Picking reverses the placement.** The pack you aimed at comes back, its
  facing reopens, and the points and completions it earned go back with it, so a
  pick-and-replace is worth nothing and a mistake you fix stops counting against
  accuracy. The shelf, not your history, is what gets graded. It takes the
  *aimed* facing, mirroring how placing picks the nearest empty one.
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
- **One product per slot.** No product appears in two places, so "where does this
  go?" has exactly one answer. That is why the catalogue has 192 products: the
  shop has 192 slots, and the rule is only meaningful if it can be filled.
- **Wrong placements are allowed and cost a point.** Refusing them would be a
  cheaper lesson and a less interesting one. The mistake also occupies a facing,
  so it costs you capacity as well as score.
- **Completions are the beats of a run.** The last facing of a slot (+2), the
  last slot of a bay (+10) and an empty cage (+25, plus 25 more for a run with
  every facing filled and nothing misplaced) are what turn 129 placements into a
  shape. They fire from `Interaction.commit`, where the filled slot is known, and
  `filled` only ever increases, so each one fires exactly once.
- **The shift is graded.** `gradeShift` weighs runs cleared (60%), the shelf it
  handed you (20%) and accuracy (20%); `S` is reserved for clearing the target
  with no mistakes. The best score is remembered per shift number, because shift
  4 is a different game to shift 1.
- **Colour cannot identify 192 products, so the shelf edges carry text.** The
  name on the price strip is what makes a slot findable; shape and colour are
  hints. Bands are coloured per *category* for exactly this reason — 192
  product colours would be noise.
- **Overstock scores nothing.** It is where surplus goes, not a mistake.
- **One timed shift, played in runs.** The shift is the round and the clock ends
  it, but the work arrives one cage at a time: each cage serves a run of shelf,
  and clearing it hands over the next run. A wave, in other words, but inside a
  single shift rather than as the round shape itself.
- **The clock belongs to the player, not the wall.** It starts on the first
  pointer lock and stops whenever control is lost, so neither the title card nor
  a pause costs shift time. Taking and placing freeze with it: a pause must not
  be free time to stock shelves.
- **Fixed 60 Hz simulation** decoupled from render rate.

## Tuning knobs

- Movement: `Player.ts` — `WALK_SPEED`, `RUN_SPEED`, `JUMP_SPEED`,
  `GROUND_DAMPING`, `LOOK_SENSITIVITY`.
- Cage handling: `RollCage.ts` — `TOW_DISTANCE`, `POSITION_LAMBDA`,
  `ROTATION_LAMBDA`.
- Level shape: `Progression.ts` — `RUNS_PER_LEVEL` (cage loads one level asks
  for) and `SHIFT_SECONDS_PER_RUN`. The clock is derived from the two, so
  doubling one doubles the other.
- Run size: `Game.ts` — `BAYS_PER_RUN` (bays of shelf one cage serves) and
  `RUN_SPARES` (packs that no facing wants, so they go to overstock).
- Scoring: `Scoring.ts` — `POINTS_CORRECT`, `POINTS_WRONG`, `POINTS_SLOT`,
  `POINTS_BAY`, `POINTS_RUN`, `POINTS_PERFECT_RUN`, and the weights in
  `gradeShift`.
- Shelf labels: `ShelfLabels.ts` — `COLS`/`ROWS` (how many slots the atlas can
  label) and `FULL_CELL`, plus `LITE_CELL` in `core/quality.ts` (how much detail a
  cell gets). Both trade atlas memory against readability.
- Shop shape: `World.ts` — `GONDOLA_X`, `GONDOLA_LENGTH`, `BAYS_PER_UNIT`, and
  `SHOP` in `core/constants.ts`.
- Which products go where: `World.ts` — `SHOP_SEED`. Change it for a different
  shop; the same seed always produces the same planogram.
- How faint the ghost packs are: `StockPreview.ts` — `GHOST_OPACITY`.
- How hard the core verb is: `Interaction.ts` — `REACH`, `CAGE_REACH`,
  `PLACE_TIME`, `PICK_TIME`. `PLACE_TIME` is the single most important number in
  the game: it is what a placement costs.
- Hand feel: `Carry.ts` — `VIEW_SCALE`, `HAND_POSITIONS`, `EQUIP_TIME`.
- Lighting: `World.ts` `buildLighting()`, and `environmentIntensity` in
  `world/environment.ts`.
- Renderer cost: `core/quality.ts` — the pixel-ratio ceiling, shadow map size and
  shelf-label atlas cell for each device. `?lite=1` forces the smallest of all
  three, which is also how to see the low path on a desktop.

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

**Shelf labels must sit proud of the shelf-edge band.** Flush quads z-fight and
vanish. The bug that shipped this looked like `outward.set(east ? 1 : 0, ...)`
instead of `-1` for the west face, so one side of every gondola had no readable
labels and the other side looked perfect. Check both faces of an aisle.

**An iPhone cannot go fullscreen, and no feature detection will change that.**
`document.fullscreenEnabled` is `undefined` there — Safari keeps
`requestFullscreen` to the iPad, where it has worked since 16.4. That is why the
in-browser Fullscreen chip hides itself when the API is missing instead of
offering a button that can never work, and why the home-screen manifest exists.
Do not "fix" the missing button with a fallback: there is nothing to fall back
to, short of asking the player to install the app.

**The icon script cannot size its SVG with `100vw`/`100vh`.** At
`--window-size=180,180` Chrome lays a viewport-sized SVG out at a size that does
not match the capture surface, and the screenshot comes back as a sliver of
colour on a blank square — silently, exit code 0. Explicit pixels at every size,
and look at the PNG afterwards rather than trusting the file size.

## Known gaps

- The cage is towed, not pushed. Because it follows you, walking back to it is
  free — which weakens the two-item carry limit that the design leans on.
  Making the cage a body you push and leave behind is M5, and it is what will
  finally make cage *position* matter.
- **Ten of the shop's 72 bays never get a slot.** The catalogue runs dry
  part-way through a face, so the end of the shop is thinner than the start: 62
  bays carry 248 slots, and the last level asks for 88 packs where the first
  asks for 126. Fixing it means either a catalogue that divides evenly into 72
  bays or a planogram that redistributes each face's remainder — until then, the
  last aisles are the sparsest. A level only stocks whole faces, so the gap
  shows up as uneven levels rather than as half-filled shelves.
- **The label atlas is one 4608×720 texture (~13 MB of video memory).** Fine on
  a desktop, and `?lite=1` quarters it for a phone, but it is the first thing to
  shrink further.

## Roadmap

| | Milestone | Ends with |
| --- | --- | --- |
| ✅ | **M0** Scaffolding, tooling, deployable build | Done |
| ✅ | **M1** Walkable shop, character controller, towed cage | Done |
| ✅ | **M2** SKU catalogue, seeded planogram, ghost facings, edge bands | Planogram readable from across the aisle |
| ✅ | **M3** Take, carry two, hold-to-place with snapping and validation | The core loop works |
| 🟡 | **M4** Scoring, overstock, one product per slot | **Scoring and overstock done; timer and results screen left** |
| ⬜ | **M5** Cage becomes a physical body you push and leave behind | Cage position finally matters |
| ⬜ | **M6** Juice and content: SFX, more aisles, difficulty ramp | Kenney Mini Shop (CC0) models if an authored look is wanted |
| ⬜ | **M7** Meta: local leaderboard, shareable score, touch controls | — |

If the loop is not fun at M4, change the verb. Do not push on to M5.
