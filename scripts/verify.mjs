#!/usr/bin/env node
// Headless verification harness.
//
// Launches Chrome, loads the game from the dev server, drives WASD with
// synthetic key events, and asserts against the game's own simulation state.
// Also writes verify-shot.png so you can eyeball the render.
//
// Usage:
//   npm run dev          # in one terminal
//   npm run verify       # in another
//
// Requires the DEV server, because it reads `window.__shelfLife`, which is
// only exposed when import.meta.env.DEV is true.

import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const url = process.env.URL ?? 'http://localhost:5173/';
const DEBUG_PORT = 9333;

const chromeCandidates = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
].filter(Boolean);

const chromePath = chromeCandidates.find((candidate) => existsSync(candidate));
if (!chromePath) {
  console.error('No Chrome/Chromium binary found. Set CHROME_PATH and retry.');
  process.exit(1);
}

const profileDir = mkdtempSync(join(tmpdir(), 'shelf-life-verify-'));

const chrome = spawn(
  chromePath,
  [
    '--headless=new',
    `--remote-debugging-port=${DEBUG_PORT}`,
    `--user-data-dir=${profileDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--hide-scrollbars',
    '--window-size=1280,800',
    // Software WebGL: works on machines and CI runners with no GPU.
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    // The harness has no real user gesture, and a page that has not been
    // clicked may not start an AudioContext. Allow it so the SFX checks can
    // measure real output.
    '--autoplay-policy=no-user-gesture-required',
    '--disable-extensions',
    'about:blank',
  ],
  { stdio: 'ignore' },
);

function cleanup() {
  chrome.kill();
  try {
    rmSync(profileDir, { recursive: true, force: true });
  } catch {
    /* best effort */
  }
}
process.on('exit', cleanup);

async function waitForDevtools(timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/version`);
      if (response.ok) return await response.json();
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Chrome DevTools endpoint never came up');
}

const version = await waitForDevtools();
console.log(`Browser: ${version.Browser}`);

const target = await (
  await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/new?` + encodeURIComponent(url), {
    method: 'PUT',
  })
).json();

// The new tab must be the visible one, or Chrome never composites and
// requestAnimationFrame is throttled to a standstill.
await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/activate/${target.id}`).catch(() => {});

const ws = new WebSocket(target.webSocketDebuggerUrl);
const pending = new Map();
const pageErrors = [];
let nextId = 0;

const send = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });

ws.addEventListener('message', (event) => {
  const message = JSON.parse(event.data);
  if (message.id && pending.has(message.id)) {
    const { resolve, reject } = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) reject(new Error(JSON.stringify(message.error)));
    else resolve(message.result);
    return;
  }
  if (message.method === 'Page.screencastFrame') {
    void send('Page.screencastFrameAck', { sessionId: message.params.sessionId });
  }
  if (message.method === 'Runtime.exceptionThrown') {
    const d = message.params.exceptionDetails;
    pageErrors.push(d.exception?.description ?? d.text);
  }
});

await new Promise((r) => ws.addEventListener('open', r, { once: true }));
await send('Runtime.enable');
await send('Page.enable');
await send('Page.startScreencast', { format: 'jpeg', quality: 20, maxWidth: 320, maxHeight: 240 });
await send('Page.navigate', { url });

const evaluate = async (expression) => {
  // `awaitPromise` lets a check resolve a promise in the page (see the SFX
  // sampling below) instead of handing back the un-awaited object.
  const result = await send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
  return result.result.value;
};

const readState = async () =>
  JSON.parse(await evaluate('JSON.stringify(window.__shelfLife.game.getDebugState())'));

const keyEvent = (type, code) =>
  evaluate(
    `window.dispatchEvent(new KeyboardEvent('${type}', { code: '${code}', key: '${code}', bubbles: true }))`,
  );

/** Polls until `predicate(state)` holds. Never trust wall-clock timing here. */
async function until(predicate, label, timeoutMs = 25000) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    try {
      last = await readState();
    } catch {
      /* still booting */
    }
    if (last && predicate(last)) return last;
    await new Promise((r) => setTimeout(r, 80));
  }
  throw new Error(`Timed out waiting for ${label}. Last state: ${JSON.stringify(last)}`);
}

const results = [];
const check = (label, ok, detail) => {
  results.push({
    ok,
    line: `${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  (${detail})` : ''}`,
  });
};

// --- Boot -----------------------------------------------------------------
const booted = await until((s) => s.grounded, 'the player to land on the floor');
check(
  'spawns and settles on the floor',
  booted.player.y > 0.85 && booted.player.y < 0.95,
  `y=${booted.player.y}`,
);

// --- The clock waits for control -------------------------------------------
// Time on the title card is not time on the shift: the clock only runs once the
// player has clicked in and taken the pointer.
const beforeControl = await readState();
await new Promise((r) => setTimeout(r, 800));
const waiting = await readState();
check(
  'the shift clock waits for the player to take control',
  waiting.shift.started === false &&
    waiting.shift.inControl === false &&
    waiting.shift.timeRemaining === beforeControl.shift.timeRemaining,
  `started=${waiting.shift.started}, ${beforeControl.shift.timeRemaining.toFixed(0)}s -> ${waiting.shift.timeRemaining.toFixed(0)}s`,
);

// What the click does, without a pointer to lock in headless Chrome.
await evaluate('window.__shelfLife.game.debugTakeControl()');

// --- Shift timer (M4) -------------------------------------------------------
const shiftStarted = await until((s) => s.shift.started, 'the shift to start');
check(
  'the shift starts when the player takes control',
  shiftStarted.shift.started && shiftStarted.shift.inControl,
  '',
);
check(
  'shift has about 3 minutes remaining at start',
  shiftStarted.shift.timeRemaining > 179,
  `${shiftStarted.shift.timeRemaining.toFixed(0)}s`,
);

// Wait a moment and confirm the clock is ticking down (not waiting the full 3 minutes).
await new Promise((r) => setTimeout(r, 1100));
const shiftLater = await readState();
check(
  'shift timer is counting down',
  shiftLater.shift.timeRemaining < shiftStarted.shift.timeRemaining,
  `${shiftStarted.shift.timeRemaining.toFixed(0)}s -> ${shiftLater.shift.timeRemaining.toFixed(0)}s`,
);
check(
  'shift progress is advancing',
  shiftLater.shift.progress > shiftStarted.shift.progress,
  `${shiftStarted.shift.progress.toFixed(3)} -> ${shiftLater.shift.progress.toFixed(3)}`,
);

// Losing control (Esc in a real browser) has to pause the clock too, or pause
// becomes free time to plan the next run.
await evaluate('window.__shelfLife.game.input.pointerLocked = false');
const pausedBefore = await readState();
await new Promise((r) => setTimeout(r, 700));
const pausedAfter = await readState();
check(
  'losing control pauses the shift clock',
  pausedAfter.shift.timeRemaining === pausedBefore.shift.timeRemaining,
  `${pausedBefore.shift.timeRemaining.toFixed(1)}s -> ${pausedAfter.shift.timeRemaining.toFixed(1)}s`,
);
await evaluate('window.__shelfLife.game.debugTakeControl()');

// --- Walking --------------------------------------------------------------
await keyEvent('keydown', 'KeyW');
const inAisle = await until((s) => s.player.z < 0.5, 'the player to walk forward');
await keyEvent('keyup', 'KeyW');
check('W walks forward', inAisle.player.z < 0.5, `z=${inAisle.player.z.toFixed(2)}`);
check('stays grounded while walking', inAisle.grounded, `grounded=${inAisle.grounded}`);

// --- Collision ------------------------------------------------------------
// Gondola at x = -2.1, half-width 0.6 -> near face at x = -1.5.
// Capsule radius 0.32 -> the player should stall around x = -1.18.
await keyEvent('keydown', 'KeyA');
await keyEvent('keydown', 'ShiftLeft');
await until((s) => s.player.x < -1.1, 'contact with the shelving');
await keyEvent('keyup', 'KeyA');
await keyEvent('keyup', 'ShiftLeft');
const pressed = await until(() => true, 'settle');
check(
  'shelving is solid',
  pressed.player.x > -1.4,
  `stopped at x=${pressed.player.x.toFixed(2)}, shelf face at -1.50`,
);
check(
  'player is not clamped inside the shelf',
  pressed.player.x < -1.05,
  `x=${pressed.player.x.toFixed(2)}`,
);

// --- Jump -----------------------------------------------------------------
await keyEvent('keydown', 'Space');
const airborne = await until((s) => s.player.y > 1.3, 'the jump to peak');
await keyEvent('keyup', 'Space');
check('Space jumps', airborne.player.y > 1.3, `y=${airborne.player.y}`);
const landed = await until((s) => s.grounded && s.player.y < 1.0, 'the player to land');
check(
  'lands back at standing height',
  landed.player.y > 0.85 && landed.player.y < 0.95,
  `y=${landed.player.y}`,
);

// --- Debug camera ---------------------------------------------------------
const pressP = () =>
  evaluate(
    "window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyP', key: 'p', bubbles: true }))",
  );
await pressP();
const orbit = await until((s) => s.cameraMode === 'orbit', 'the orbit camera');
check('P switches to the debug camera', orbit.cameraMode === 'orbit', orbit.cameraMode);
await pressP();
const firstPerson = await until((s) => s.cameraMode === 'first-person', 'first person');
check('P switches back to first person', firstPerson.cameraMode === 'first-person', firstPerson.cameraMode);

// --- Take stock and place it (M3) -----------------------------------------
const pressKey = async (code) => {
  await evaluate(
    `window.dispatchEvent(new KeyboardEvent('keydown', { code: '${code}', key: '${code}', bubbles: true }))`,
  );
  await new Promise((r) => setTimeout(r, 90));
  await evaluate(
    `window.dispatchEvent(new KeyboardEvent('keyup', { code: '${code}', key: '${code}', bubbles: true }))`,
  );
  await new Promise((r) => setTimeout(r, 90));
};

const holdMouse = async (ms) => {
  await evaluate("document.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true }))");
  await new Promise((r) => setTimeout(r, ms));
  await evaluate("document.dispatchEvent(new MouseEvent('mouseup', { button: 0, bubbles: true }))");
  await new Promise((r) => setTimeout(r, 260));
};

/**
 * Holds the place button until `predicate` is true, then releases it.
 *
 * A fixed hold commits twice if the renderer stalls: the 0.5s placement timer is
 * spent by frames, not by wall clock, so a long frame can bank a second commit.
 * Waiting for the effect keeps every "one hold, one pack" assertion honest.
 */
const holdMouseUntil = async (predicate, label, timeoutMs = 5000) => {
  await evaluate("document.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true }))");
  try {
    return await until(predicate, label, timeoutMs);
  } finally {
    await evaluate("document.dispatchEvent(new MouseEvent('mouseup', { button: 0, bubbles: true }))");
    await new Promise((r) => setTimeout(r, 240));
  }
};

/**
 * Holds a key until `predicate` is true, then releases it.
 *
 * Holding for a fixed number of milliseconds assumes a frame rate: a 0.6s hold
 * only commits if the renderer produced enough frames to spend it. This waits
 * for the effect instead, and always releases the key.
 */
const holdKeyUntil = async (code, predicate, label, timeoutMs = 5000) => {
  await keyEvent('keydown', code);
  try {
    return await until(predicate, label, timeoutMs);
  } finally {
    await keyEvent('keyup', code);
    await new Promise((r) => setTimeout(r, 220));
  }
};

// Make sure we are pressed up against the shelving, so nearby slots are in reach.
await keyEvent('keydown', 'KeyA');
await until((s) => s.player.x < -1.1, 'contact with the shelving again');
await keyEvent('keyup', 'KeyA');
await new Promise((r) => setTimeout(r, 300));

const slots = JSON.parse(
  await evaluate('JSON.stringify(window.__shelfLife.game.debugSlotPositions())'),
);
const cageSkus = (await readState()).cage.map((entry) => entry.skuId);

// The cage now carries one contiguous run of shelf rather than a scatter of the
// most-needed products, so the slot it can supply has to be chosen rather than
// found by walking into the nearest gondola.
const matchSlot = slots.find((slot) => cageSkus.includes(slot.skuId));

check(
  'the cage carries stock for one of the shop slots',
  Boolean(matchSlot),
  matchSlot ? `${matchSlot.skuId} for slot ${matchSlot.id}` : 'no overlap',
);

/** Points the view at a world position from wherever the player is now. */
const aimAt = async (point) => {
  const now = await readState();
  const eye = { x: now.player.x, y: now.player.y + 0.75, z: now.player.z };
  const dx = point.x - eye.x;
  const dy = point.y - eye.y;
  const dz = point.z - eye.z;
  const yaw = Math.atan2(-dx, -dz);
  const pitch = Math.asin(dy / Math.hypot(dx, dy, dz));
  await evaluate(`window.__shelfLife.game.debugSetView(${yaw}, ${pitch})`);
  await new Promise((r) => setTimeout(r, 220));
};

if (matchSlot) {
  // Stand in front of the slot so the towed cage is within reach of it.
  await evaluate(
    `window.__shelfLife.game.debugStandAtSlot(${JSON.stringify(matchSlot.id)})`,
  );
  await new Promise((r) => setTimeout(r, 500));

  // Select that product in the cage with its number key, then take it.
  await pressKey(`Digit${cageSkus.indexOf(matchSlot.skuId) + 1}`);
  const beforeTake = await readState();
  await pressKey('KeyE');
  const afterTake = await until(
    (s) => s.carried.includes(matchSlot.skuId),
    'the selected product to be taken',
  );
  check(
    'E takes the selected product from the cage',
    afterTake.carried.includes(matchSlot.skuId),
    afterTake.carried.join(', '),
  );
  check(
    'taking decrements the cage',
    afterTake.cageRemaining === beforeTake.cageRemaining - 1,
    `${beforeTake.cageRemaining} -> ${afterTake.cageRemaining}`,
  );

  await aimAt(matchSlot);

  // A tap must not be enough: placing is a held action by design.
  const beforeTap = await readState();
  await holdMouse(120);
  const afterTap = await readState();
  check(
    'a tap does not place the product',
    afterTap.shop.filled === beforeTap.shop.filled,
    `${beforeTap.shop.filled} -> ${afterTap.shop.filled}`,
  );

  await aimAt(matchSlot);
  const beforePlace = await readState();
  const afterPlace = await holdMouseUntil(
    (s) => s.shop.filled > beforePlace.shop.filled,
    'the pack to go on the shelf',
  );
  check(
    'holding place stocks the slot',
    afterPlace.shop.filled === beforePlace.shop.filled + 1,
    `${beforePlace.shop.filled} -> ${afterPlace.shop.filled}`,
  );
  check(
    'placing consumes one held item',
    afterPlace.carried.length === beforePlace.carried.length - 1,
    `${beforePlace.carried.length} -> ${afterPlace.carried.length}`,
  );
  check(
    'a correct placement scores a point',
    afterPlace.score.score === beforePlace.score.score + 1,
    `score ${beforePlace.score.score} -> ${afterPlace.score.score}`,
  );

  // --- The wrong product (M4) ---------------------------------------------
  // Same slot, a product that is not its own. This is now allowed, and it costs
  // a point, which is the whole difference from the old behaviour.
  const otherSku = cageSkus.find((id) => id !== matchSlot.skuId);
  if (otherSku) {
    await pressKey(`Digit${cageSkus.indexOf(otherSku) + 1}`);
    await pressKey('KeyE');
    await until((s) => s.carried.includes(otherSku), 'the wrong product to be taken');

    await aimAt(matchSlot);
    const beforeWrong = await readState();
    const afterWrong = await holdMouseUntil(
      (s) => s.shop.filled > beforeWrong.shop.filled,
      'the wrong pack to be shelved',
    );

    check(
      'the wrong product is allowed onto the shelf',
      afterWrong.shop.filled === beforeWrong.shop.filled + 1,
      `${otherSku} on ${matchSlot.skuId}'s slot, filled ${beforeWrong.shop.filled} -> ${afterWrong.shop.filled}`,
    );
    check(
      'an incorrect placement costs a point',
      afterWrong.score.score === beforeWrong.score.score - 1,
      `score ${beforeWrong.score.score} -> ${afterWrong.score.score}`,
    );
    check(
      'the mistake is counted as wrong',
      afterWrong.score.wrong === beforeWrong.score.wrong + 1,
      `${beforeWrong.score.wrong} -> ${afterWrong.score.wrong} wrong`,
    );

    // Picking a wrong pack back off the shelf undoes the mistake: the facing
    // reopens and the point comes back. This is what the pick-up verb is *for*.
    // A slot holding nothing but the wrong pack keeps the assertion exact.
    const spareSlot = slots.find(
      (slot) =>
        slot.id !== matchSlot.id &&
        slot.skuId !== otherSku &&
        cageSkus.includes(slot.skuId) &&
        slot.capacity >= 2,
    );

    if (spareSlot) {
      // A known hand state, so the take and the pick are about one pack each.
      await evaluate(`(() => {
        const carry = window.__shelfLife.game.carry;
        while (!carry.isEmpty) carry.takeTop();
      })()`);

      await evaluate(`window.__shelfLife.game.debugStandAtSlot(${JSON.stringify(spareSlot.id)})`);
      await new Promise((r) => setTimeout(r, 500));
      await aimAt(spareSlot);

      // Take the wrong product and put it where it does not belong.
      await evaluate(
        `window.__shelfLife.game.debugSelectCageProduct(${cageSkus.indexOf(otherSku)})`,
      );
      await pressKey('KeyE');
      await until((s) => s.carried.includes(otherSku), 'the wrong product in hand');
      await aimAt(spareSlot);
      const beforeMisplace = await readState();
      await holdMouseUntil(
        (s) => s.shop.filled > beforeMisplace.shop.filled,
        'the wrong pack to be shelved',
      );

      await aimAt(spareSlot);
      const beforeFix = await readState();
      const afterFix = await holdKeyUntil(
        'KeyF',
        (s) => s.score.wrong < beforeFix.score.wrong,
        'the wrong pack to come back off the shelf',
      );

      check(
        'picking a wrong pack undoes the mistake',
        afterFix.score.wrong === beforeFix.score.wrong - 1 &&
          afterFix.score.score === beforeFix.score.score + 1 &&
          afterFix.shop.filled === beforeFix.shop.filled - 1,
        `${beforeFix.score.wrong} -> ${afterFix.score.wrong} wrong, score ${beforeFix.score.score} -> ${afterFix.score.score}`,
      );
    }

    // --- Overstock (M4) ---------------------------------------------------
    // Fill both hands, then put one into the cage by the door. A pick above may
    // already have left a pack in hand, so wait for the hand to be *full* —
    // assuming it started empty is how this raced the take and compared a stale
    // count.
    const beforeTake = await readState();
    if (beforeTake.carried.length < 2) await pressKey('KeyE');
    const beforeDeposit = await until(
      (s) => s.carried.length >= 2,
      'both hands full for the overstock test',
    );

    await evaluate("window.__shelfLife.game.teleport('overstock')");
    await new Promise((r) => setTimeout(r, 700));
    const afterDeposit = await holdMouseUntil(
      (s) => s.overstock > beforeDeposit.overstock,
      'the pack to go into overstock',
    );

    check(
      'the overstock cage takes surplus stock',
      afterDeposit.overstock === beforeDeposit.overstock + 1,
      `${beforeDeposit.overstock} -> ${afterDeposit.overstock} in overstock`,
    );
    check(
      'overstocking consumes a held item',
      afterDeposit.carried.length === beforeDeposit.carried.length - 1,
      `${beforeDeposit.carried.length} -> ${afterDeposit.carried.length}`,
    );
    check(
      'overstocking is not scored',
      afterDeposit.score.score === beforeDeposit.score.score,
      `score stayed at ${afterDeposit.score.score}`,
    );
  }
}

// --- Sound effects (M6) -----------------------------------------------------
// Every cue is synthesised at play time, so the only honest check is that it
// reaches the output: the engine meters its own mix with an analyser between
// the master gain and the destination.
const peakWhile = async (action, ms = 1200) => {
  const sampling = evaluate(`new Promise((resolve) => {
    const audio = window.__shelfLife.game.audio;
    let peak = 0;
    const timer = setInterval(() => { peak = Math.max(peak, audio.peakLevel()); }, 8);
    setTimeout(() => { clearInterval(timer); resolve(Number(peak.toFixed(4))); }, ${ms});
  })`);
  await action();
  return sampling;
};

check('the audio engine has an output', await evaluate('Boolean(window.__shelfLife.game.audio.ctx)'), '');

const placeCuePeak = await peakWhile(
  () => evaluate('window.__shelfLife.game.audio.playPlaceCorrect()'),
  800,
);
check('a correct placement cue is audible', placeCuePeak > 0.005, `peak ${placeCuePeak.toFixed(3)}`);

const wrongCuePeak = await peakWhile(
  () => evaluate('window.__shelfLife.game.audio.playPlaceWrong()'),
  800,
);
check('a wrong placement cue is audible', wrongCuePeak > 0.005, `peak ${wrongCuePeak.toFixed(3)}`);

const endCuePeak = await peakWhile(
  () => evaluate('window.__shelfLife.game.audio.playShiftEnd()'),
  1400,
);
check('the shift-end fanfare is audible', endCuePeak > 0.005, `peak ${endCuePeak.toFixed(3)}`);

// Integration: pressing E at the cage has to fire the take cue, once.
await evaluate(`(() => {
  const audio = window.__shelfLife.game.audio;
  window.__takeCues = 0;
  const take = audio.playTakeStock.bind(audio);
  audio.playTakeStock = () => { window.__takeCues += 1; take(); };
})()`);
const takeCuePeak = await peakWhile(() => pressKey('KeyE'));
const takeCues = await evaluate('window.__takeCues');
check(
  'taking stock is audible',
  takeCues === 1 && takeCuePeak > 0.005,
  `${takeCues} cue(s), peak ${takeCuePeak.toFixed(3)}`,
);

await evaluate("document.body.dataset.pointerLocked = 'true'");
await new Promise((r) => setTimeout(r, 600));
const shot = await send('Page.captureScreenshot', { format: 'png' });
writeFileSync('verify-shot.png', Buffer.from(shot.data, 'base64'));

// --- Completions (M6) -------------------------------------------------------
// Start from a known hand state: earlier sections can leave packs in hand, and
// the fill loop needs room to take.
await evaluate(`(() => {
  const carry = window.__shelfLife.game.carry;
  while (!carry.isEmpty) carry.takeTop();
})()`);
// Fill one slot's every facing with its own product: the last pack must pay the
// per-pack point plus exactly one slot bonus. The smallest slot the cage can
// serve keeps this to a handful of round trips, and it must start *empty* — the
// M4 block above leaves a misplaced pack on the shelf, and a slot holding a mix
// of packs makes "which one did the pick take?" a coin flip.
const slotsNow = JSON.parse(
  await evaluate('JSON.stringify(window.__shelfLife.game.debugSlotPositions())'),
);
const cageNow = (await readState()).cage.map((entry) => entry.skuId);
const fillSlot = slotsNow
  .filter((slot) => cageNow.includes(slot.skuId) && slot.filled === 0)
  .sort((a, b) => a.capacity - b.capacity)[0];

if (fillSlot) {
  await evaluate(`window.__shelfLife.game.debugStandAtSlot(${JSON.stringify(fillSlot.id)})`);
  await new Promise((r) => setTimeout(r, 500));

  const beforeFill = await readState();
  const remaining = fillSlot.capacity - fillSlot.filled;

  for (let placed = 0; placed < remaining; placed += 1) {
    const cage = (await readState()).cage;
    const index = cage.findIndex((entry) => entry.skuId === fillSlot.skuId);
    await evaluate(`window.__shelfLife.game.debugSelectCageProduct(${index})`);
    await pressKey('KeyE');
    await until((s) => s.carried.includes(fillSlot.skuId), 'the slot product in hand');
    await aimAt(fillSlot);
    const filledBefore = (await readState()).shop.filled;
    await holdMouseUntil(
      (s) => s.shop.filled > filledBefore,
      `pack ${placed + 1} of ${remaining} to go on the shelf`,
    );
  }

  const afterFill = await readState();
  check(
    'filling a slot pays one slot bonus',
    afterFill.score.slotsCompleted === beforeFill.score.slotsCompleted + 1,
    `${beforeFill.score.slotsCompleted} -> ${afterFill.score.slotsCompleted} slots`,
  );
  check(
    'the slot bonus sits on top of the packs',
    afterFill.score.score === beforeFill.score.score + remaining + 2,
    `${beforeFill.score.score} -> ${afterFill.score.score} for ${remaining} packs + slot`,
  );
} else {
  check('a slot in the run can be filled', false, 'no cage slot found');
}

// --- Pick-up (M6) -----------------------------------------------------------
// Lift the pack back off the shelf: it returns to the hand, the facing opens up
// again, and the points it earned go back with it -- a pick and a re-place must
// be worth nothing, or the shelf becomes a point machine.
await aimAt(fillSlot);
const beforePick = await readState();
const afterPick = await holdKeyUntil(
  'KeyF',
  (s) => s.carried.length > beforePick.carried.length,
  'the pack to come off the shelf',
);

check(
  'picking lifts a pack back into the hand',
  afterPick.carried.length === beforePick.carried.length + 1,
  `${beforePick.carried.length} -> ${afterPick.carried.length} in hand`,
);
check(
  'the facing opens up again',
  afterPick.shop.filled === beforePick.shop.filled - 1,
  `${beforePick.shop.filled} -> ${afterPick.shop.filled} filled`,
);
check(
  'a pick takes its points back',
  afterPick.score.score === beforePick.score.score - 3 &&
    afterPick.score.correct === beforePick.score.correct - 1 &&
    afterPick.score.slotsCompleted === beforePick.score.slotsCompleted - 1,
  `score ${beforePick.score.score} -> ${afterPick.score.score}, correct ${beforePick.score.correct} -> ${afterPick.score.correct}, wrong ${beforePick.score.wrong} -> ${afterPick.score.wrong}, ${beforePick.score.slotsCompleted} -> ${afterPick.score.slotsCompleted} slots`,
);

// --- Winning the level (M7) -------------------------------------------------
// Clear however many cage loads the level asks for (`RUNS_PER_LEVEL` in
// `Progression.ts`). With one run per level the first empty cage wins; with two,
// the first hands over the second load into the same cart and only the last one
// wins. Draining inside one evaluate is safe: `finishRun` runs on the next
// frame, so a single call empties exactly one load.
const drainCage = `(() => {
  const cage = window.__shelfLife.game.cageContents;
  let taken = 0;
  while (cage.count > 0) {
    const first = cage.distinctSkus()[0];
    if (!first) break;
    cage.takeSku(first.skuId);
    taken += 1;
    if (taken > 5000) break;
  }
})()`;

const beforeRun = await readState();
await evaluate(drainCage);
let afterRun = await until(
  (s) => s.run.runsCleared === beforeRun.run.runsCleared + 1,
  'the run to clear',
);
check(
  'clearing the cage pays the run bonus',
  afterRun.score.score === beforeRun.score.score + 25,
  `${beforeRun.score.score} -> ${afterRun.score.score}`,
);

for (let load = 1; load < 4 && afterRun.level.outcome === null; load += 1) {
  const cleared = afterRun.run.runsCleared;
  await evaluate(drainCage);
  afterRun = await until(
    (s) => s.run.runsCleared === cleared + 1,
    `cage load ${load + 1} of the level to clear`,
  );
}
// --- Winning the level (M7) -------------------------------------------------
// The cage emptying is the win: the level is one cage load, so an empty cage
// means the aisle behind the player is stocked.
check(
  'clearing the cage wins the level',
  afterRun.level.outcome === 'complete' && afterRun.shift.ended === true,
  `outcome=${afterRun.level.outcome}, ended=${afterRun.shift.ended}`,
);

const storedLevel = await evaluate("localStorage.getItem('shelf-life-level')");
check(
  'the win is remembered for the next visit',
  storedLevel === '2',
  `shelf-life-level=${storedLevel}`,
);

const winCopy = JSON.parse(
  await evaluate(`JSON.stringify({
    shown: !document.getElementById('results').classList.contains('hidden'),
    heading: document.getElementById('results-heading').textContent,
    next: document.getElementById('results-next').textContent,
    button: document.getElementById('results-restart').textContent,
  })`),
);
check(
  'the results celebrate the aisle and name the next one',
  winCopy.shown === true &&
    winCopy.heading === 'Aisle complete' &&
    winCopy.button === 'Next aisle' &&
    winCopy.next.startsWith('Next: ') &&
    winCopy.next !== `Next: ${booted.run.label}`,
  `${winCopy.heading} · "${winCopy.next}" · ${winCopy.button}`,
);

// The results panel gained a line, so keep a picture of it next to the in-game
// one: layout regressions there are invisible to every other check here.
const winShot = await send('Page.captureScreenshot', { format: 'png' });
writeFileSync('verify-results.png', Buffer.from(winShot.data, 'base64'));

// --- Grade and results (M6) -------------------------------------------------
await evaluate('window.__shelfLife.game.debugEndShift()');
await new Promise((r) => setTimeout(r, 500));

const resultsShown = await evaluate(
  "!document.getElementById('results').classList.contains('hidden')",
);
const gradeLetter = (
  await evaluate("document.getElementById('results-grade-letter').textContent")
).trim();
const gradeDetail = await evaluate(
  "document.getElementById('results-grade-detail').textContent",
);
const quotaLine = await evaluate("document.getElementById('results-quota').textContent");
const bestLine = await evaluate("document.getElementById('results-best').textContent");

check('the shift ends with a results screen', resultsShown === true, `shown=${resultsShown}`);
check(
  'the results carry a grade',
  /^[SABCD]$/.test(gradeLetter),
  `${gradeLetter} (${gradeDetail})`,
);
check(
  'the results carry a quota and a best score',
  quotaLine.includes('packs') && /best/i.test(bestLine),
  `${quotaLine} · ${bestLine}`,
);

// --- Levels (M7) ----------------------------------------------------------
// The shop opens one aisle at a time: a level stocks the faces it has reached
// and leaves the rest as bare shelving. Level 1 is the first three bays of the
// first face, so exactly one face should carry anything at all.
check(
  'level 1 stocks a single face of the shop',
  booted.level.index === 1 && booted.level.faces === 1 && booted.shop.bays > 0,
  `level ${booted.level.index} of ${booted.level.total} · ${booted.level.faces} face · ${booted.shop.bays} bays, ${booted.shop.slots} slots`,
);
check(
  'the level starts with three bays of shelf',
  booted.run.label.endsWith('Bays 1-3') &&
    booted.run.demand > 0 &&
    booted.level.seconds === 180 * booted.run.runsTarget,
  `${booted.run.label} · ${booted.run.demand} packs · ${booted.run.runsTarget} run(s) · ${booted.level.seconds}s`,
);

const gating = JSON.parse(
  await evaluate(`JSON.stringify((() => {
    const world = window.__shelfLife.game.world;
    const stocked = world.stockedSlots;
    return {
      stocked: stocked.length,
      total: world.planogram.slots.length,
      beyond: stocked.filter((slot) => slot.faceIndex >= world.faces).length,
      pickers: world.slotPickers.length,
      labelled: world.shelfLabels.labelledCount,
    };
  })())`),
);
check(
  'the rest of the shop stands bare',
  gating.beyond === 0 &&
    gating.stocked < gating.total &&
    gating.pickers === gating.stocked &&
    gating.labelled === gating.stocked,
  `${gating.stocked} of ${gating.total} slots stocked, ${gating.beyond} past the gate, ${gating.labelled} labels`,
);
check(
  'every stocked bay has one slot per shelf level',
  booted.shop.slots === booted.shop.bays * 4,
  `${booted.shop.slots} slots / ${booted.shop.bays} bays = ${(booted.shop.slots / booted.shop.bays).toFixed(2)} per bay`,
);

const products = JSON.parse(
  await evaluate(`JSON.stringify((() => {
    const slots = window.__shelfLife.game.world.planogram.slots;
    const ids = slots.map((slot) => slot.skuId);
    return { slots: ids.length, unique: new Set(ids).size };
  })())`),
);
check(
  'every slot holds a different product',
  products.slots === products.unique,
  `${products.unique} products across ${products.slots} slots`,
);

check(
  'every stocked slot has a shelf label',
  gating.labelled === gating.stocked,
  `${gating.labelled} labels for ${gating.stocked} slots`,
);

// A later level opens more of the shop, which is the whole point of gating it.
const levelThree = new URL(url);
levelThree.searchParams.set('level', '3');
await send('Page.navigate', { url: levelThree.href });
const opened = await until((s) => s.level?.index === 3 && s.shop?.bays > 0, 'level 3 to boot');
check(
  'a later level opens more of the shop',
  opened.level.faces > booted.level.faces && opened.shop.bays > booted.shop.bays,
  `level 3 · ${opened.level.faces} faces · ${opened.shop.bays} bays (level 1: ${booted.level.faces} / ${booted.shop.bays})`,
);

// Running out of time is the other ending: same aisle again, not a win.
await evaluate('window.__shelfLife.game.debugEndShift()');
await new Promise((r) => setTimeout(r, 500));
const lossCopy = JSON.parse(
  await evaluate(`JSON.stringify({
    heading: document.getElementById('results-heading').textContent,
    button: document.getElementById('results-restart').textContent,
    outcome: window.__shelfLife.game.getDebugState().level.outcome,
  })`),
);
check(
  'running out of time offers the same aisle again',
  lossCopy.outcome === null &&
    lossCopy.heading === 'Shift over' &&
    lossCopy.button === 'Try again',
  `${lossCopy.heading} · ${lossCopy.button}`,
);

check('no uncaught exceptions', pageErrors.length === 0, pageErrors.join(' | ') || 'none');

console.log(results.map((r) => r.line).join('\n'));
console.log('\nScreenshot written to verify-shot.png');

const failures = results.filter((r) => !r.ok).length;
ws.close();
cleanup();
process.exit(failures === 0 ? 0 : 1);
