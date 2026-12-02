#!/usr/bin/env node
// Headless touch verification.
//
// Emulates a phone (844x390, touch enabled), loads the game with ?touch=1, and
// drives the touch overlay with real CDP touch events. Pointer events are what
// the overlay listens to, so this exercises the same code path a thumb does.
//
// Usage:
//   npm run dev           # in one terminal
//   npm run verify:touch  # in another

import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const url = (process.env.URL ?? 'http://localhost:5173/') + '?touch=1';
const DEBUG_PORT = 9334;
const WIDTH = 844;
const HEIGHT = 390;

const chromeCandidates = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
].filter(Boolean);

const chromePath = chromeCandidates.find((candidate) => existsSync(candidate));
if (!chromePath) {
  console.error('No Chrome/Chromium binary found. Set CHROME_PATH and retry.');
  process.exit(1);
}

const profileDir = mkdtempSync(join(tmpdir(), 'shelf-life-touch-'));
const chrome = spawn(
  chromePath,
  [
    '--headless=new',
    `--remote-debugging-port=${DEBUG_PORT}`,
    `--user-data-dir=${profileDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--hide-scrollbars',
    `--window-size=${WIDTH},${HEIGHT}`,
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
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
      if (response.ok) return response.json();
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

// A phone in landscape with a touch screen.
await send('Emulation.setDeviceMetricsOverride', {
  width: WIDTH,
  height: HEIGHT,
  deviceScaleFactor: 3,
  mobile: true,
  screenOrientation: { type: 'landscapePrimary', angle: 90 },
});
await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
await send('Page.navigate', { url });

const evaluate = async (expression) => {
  const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
  return result.result.value;
};

const readState = async () =>
  JSON.parse(await evaluate('JSON.stringify(window.__shelfLife.game.getDebugState())'));

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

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
    await wait(80);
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

/** Centre of an element, in CSS pixels. */
const centreOf = async (selector) =>
  JSON.parse(
    await evaluate(`JSON.stringify((() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
    })())`),
  );

const touchEvent = (type, points) => send('Input.dispatchTouchEvent', { type, touchPoints: points });

const tap = async (point) => {
  await touchEvent('touchStart', [{ x: point.x, y: point.y, id: 1 }]);
  await wait(70);
  await touchEvent('touchEnd', []);
  await wait(160);
};

/**
 * Press at `from`, drag to `to`, hold, and return a release function so the
 * caller can read state while the gesture is still live.
 */
const drag = async (from, to, { steps = 6, holdMs = 250 } = {}) => {
  await touchEvent('touchStart', [{ x: from.x, y: from.y, id: 1 }]);
  await wait(40);

  for (let step = 1; step <= steps; step += 1) {
    const x = Math.round(from.x + ((to.x - from.x) * step) / steps);
    const y = Math.round(from.y + ((to.y - from.y) * step) / steps);
    await touchEvent('touchMove', [{ x, y, id: 1 }]);
    await wait(30);
  }

  await wait(holdMs);
  return async () => {
    await touchEvent('touchEnd', []);
    await wait(140);
  };
};

/** Points the view at a world position, as the desktop harness does. */
const aimAt = async (point) => {
  const now = await readState();
  const eye = { x: now.player.x, y: now.player.y + 0.75, z: now.player.z };
  const dx = point.x - eye.x;
  const dy = point.y - eye.y;
  const dz = point.z - eye.z;
  const yaw = Math.atan2(-dx, -dz);
  const pitch = Math.asin(dy / Math.hypot(dx, dy, dz));
  await evaluate(`window.__shelfLife.game.debugSetView(${yaw}, ${pitch})`);
  await wait(260);
};

// --- Boot -------------------------------------------------------------------
const booted = await until((s) => s.touch === true && s.grounded, 'the touch build to settle');
check('the build starts in touch mode', booted.touch === true, `touch=${booted.touch}`);
check(
  'a phone gets the cheaper renderer settings',
  booted.quality.mode === 'touch' &&
    booted.quality.labelCellWidth === 288 &&
    booted.quality.pixelRatio <= 1.5,
  JSON.stringify(booted.quality),
);

const overlayHidden = await evaluate(
  "document.getElementById('touch').classList.contains('hidden')",
);
check('touch controls wait for the player', overlayHidden === true, `hidden=${overlayHidden}`);

const beforeTap = await readState();
check('the clock waits for the tap', beforeTap.shift.started === false, `started=${beforeTap.shift.started}`);
await wait(700);
const stillWaiting = await readState();
check(
  'the clock does not run before the tap',
  stillWaiting.shift.timeRemaining === beforeTap.shift.timeRemaining,
  `${beforeTap.shift.timeRemaining.toFixed(1)}s -> ${stillWaiting.shift.timeRemaining.toFixed(1)}s`,
);

// --- Tap to start -----------------------------------------------------------
await tap(await centreOf('#lock-hint'));
const started = await readState();
check(
  'a tap takes control and starts the shift',
  started.shift.started === true && started.shift.inControl === true,
  `started=${started.shift.started}, inControl=${started.shift.inControl}`,
);

const overlayShown = await evaluate("!document.getElementById('touch').classList.contains('hidden')");
check('the touch overlay appears', overlayShown === true, `shown=${overlayShown}`);

const hintInput = await evaluate(
  "getComputedStyle(document.getElementById('lock-hint')).pointerEvents",
);
check('the title card stops swallowing input', hintInput === 'none', `pointer-events=${hintInput}`);

// --- Fullscreen -------------------------------------------------------------
// The tap above is a real user gesture, which is the only place a fullscreen
// request is allowed to happen. Headless Chrome may grant it or refuse it; what
// must hold either way is that the HUD matches the answer.
const fsState = JSON.parse(
  await evaluate(`JSON.stringify({
    enabled: document.fullscreenEnabled === true || document.webkitFullscreenEnabled === true,
    active: Boolean(document.fullscreenElement ?? document.webkitFullscreenElement),
    chipHidden: document.getElementById('touch-fullscreen').hidden,
    hintHidden: document.getElementById('install-hint').hidden,
  })`),
);
check(
  'the first tap takes the whole screen',
  fsState.active === true,
  `active=${fsState.active}, enabled=${fsState.enabled}`,
);
check(
  'the fullscreen retry is hidden once we are in it',
  fsState.chipHidden === true && fsState.hintHidden === true,
  `chip hidden=${fsState.chipHidden}, iPhone hint hidden=${fsState.hintHidden}`,
);

if (fsState.active) {
  await evaluate('document.exitFullscreen()');
  await wait(400);
}
const afterExit = JSON.parse(
  await evaluate(`JSON.stringify({
    active: Boolean(document.fullscreenElement ?? document.webkitFullscreenElement),
    chipHidden: document.getElementById('touch-fullscreen').hidden,
  })`),
);
const clockBefore = (await readState()).shift.timeRemaining;
await wait(500);
const clockAfter = (await readState()).shift.timeRemaining;
check(
  'leaving fullscreen keeps the shift running',
  afterExit.active === false && clockAfter < clockBefore,
  `clock ${clockBefore.toFixed(1)}s -> ${clockAfter.toFixed(1)}s`,
);
check(
  'the fullscreen retry comes back after a system exit',
  afterExit.chipHidden === false,
  `hidden=${afterExit.chipHidden}`,
);

// --- Home-screen install ----------------------------------------------------
// The manifest is what gives an iPhone the only fullscreen it has, so the
// hand-off has to survive the build: relative URLs, or the deployed copy points
// at the wrong origin.
const homeScreen = JSON.parse(
  await evaluate(`(async () => {
    const url = new URL('manifest.webmanifest', location.href).href;
    const res = await fetch(url);
    const manifest = await res.json();
    const icons = [];
    for (const icon of manifest.icons) {
      const head = await fetch(new URL(icon.src, url));
      icons.push(head.ok);
    }
    return JSON.stringify({
      type: res.headers.get('content-type') ?? '',
      display: manifest.display,
      icons,
    });
  })()`),
);
check(
  'the manifest asks to launch fullscreen',
  homeScreen.display === 'fullscreen' &&
    homeScreen.type.includes('manifest') &&
    homeScreen.icons.every(Boolean),
  `display=${homeScreen.display}, type=${homeScreen.type}, icons=${homeScreen.icons.join(',')}`,
);

// --- Viewport ---------------------------------------------------------------
// The drawing buffer comes from `window.innerHeight`, while the CSS box used to
// be `100vh` — the *large* viewport, which is taller than the visible one
// whenever the address bar is showing, and stretched the world on a phone. `dvh`
// is what makes the two agree, so compare the box with the buffer.
const fill = JSON.parse(
  await evaluate(`JSON.stringify((() => {
    const canvas = document.getElementById('game');
    const rect = canvas.getBoundingClientRect();
    return {
      cssW: Math.round(rect.width),
      cssH: Math.round(rect.height),
      bufferW: canvas.width,
      bufferH: canvas.height,
    };
  })())`),
);
const { pixelRatio } = (await readState()).quality;
check(
  'the canvas box matches the drawing buffer',
  Math.abs(fill.bufferW / pixelRatio - fill.cssW) <= 1 &&
    Math.abs(fill.bufferH / pixelRatio - fill.cssH) <= 1,
  `${fill.cssW}x${fill.cssH} css, ${fill.bufferW / pixelRatio}x${fill.bufferH / pixelRatio} from buffer`,
);

// --- Stick ------------------------------------------------------------------
const stick = await centreOf('#touch-stick');
const stickHit = await evaluate(`(() => {
  const el = document.elementFromPoint(${stick.x}, ${stick.y});
  const stick = document.getElementById('touch-stick');
  return el && stick ? stick.contains(el) : false;
})()`);
check('the stick is reachable with a thumb', stickHit === true, `inside=${stickHit}`);

const beforeWalk = await readState();
const releaseWalk = await drag(stick, { x: stick.x, y: stick.y - 60 }, { holdMs: 700 });
const duringWalk = await readState();
await releaseWalk();
check(
  'the stick walks the player',
  duringWalk.player.z < beforeWalk.player.z - 0.1,
  `z ${beforeWalk.player.z} -> ${duringWalk.player.z}`,
);

// --- Hop --------------------------------------------------------------------
const beforeHop = await readState();
await tap(await centreOf('#touch-jump'));
const airborne = await until(
  (s) => s.player.y > beforeHop.player.y + 0.2,
  'the hop to leave the ground',
);
check(
  'the hop button leaves the ground',
  airborne.player.y > beforeHop.player.y + 0.2,
  `y ${beforeHop.player.y} -> ${airborne.player.y}`,
);
await until((s) => s.grounded, 'the player to land again');

// --- Look -------------------------------------------------------------------
const look = await centreOf('#touch-look');
const beforeLook = await readState();
const releaseLook = await drag(
  { x: look.x - 80, y: look.y },
  { x: look.x + 80, y: look.y },
  { holdMs: 80 },
);
await releaseLook();
const afterLook = await readState();
check(
  'dragging the right side turns the view',
  Math.abs(afterLook.view.yaw - beforeLook.view.yaw) > 0.05,
  `yaw ${beforeLook.view.yaw} -> ${afterLook.view.yaw}`,
);

// --- Take -------------------------------------------------------------------
// Back to the spawn point, so the towed cage is within reach again.
await evaluate("window.__shelfLife.game.teleport('spawn')");
await wait(600);

const beforeTake = await readState();
await tap(await centreOf('#touch-take'));
const afterTake = await until((s) => s.carried.length > beforeTake.carried.length, 'the take button');
check(
  'the take button fills a hand',
  afterTake.carried.length === beforeTake.carried.length + 1,
  `${beforeTake.carried.length} -> ${afterTake.carried.length}`,
);
check(
  'taking decrements the cage',
  afterTake.run.packsLeft === beforeTake.run.packsLeft - 1,
  `${beforeTake.run.packsLeft} -> ${afterTake.run.packsLeft}`,
);

// --- Product chips ----------------------------------------------------------
const chips = await evaluate("document.querySelectorAll('.touch-chip').length");
check(
  'the strip lists the cage products',
  chips === afterTake.cage.length,
  `${chips} chips for ${afterTake.cage.length} products`,
);

await tap(await centreOf('.touch-chip:nth-child(2)'));
const afterChip = await readState();
check('tapping a chip selects that product', afterChip.cageSelected === 1, `selected=${afterChip.cageSelected}`);

const pickedSku = afterChip.cage[1]?.skuId;
const beforeSecondTake = await readState();
await tap(await centreOf('#touch-take'));
const afterSecondTake = await until(
  (s) => s.carried.length > beforeSecondTake.carried.length,
  'the selected product to be taken',
);
check(
  'taking follows the tapped chip',
  afterSecondTake.carried[afterSecondTake.carried.length - 1] === pickedSku,
  `${pickedSku} picked, holding ${afterSecondTake.carried.join(', ')}`,
);

// --- Place (hold) -----------------------------------------------------------
const slots = JSON.parse(
  await evaluate('JSON.stringify(window.__shelfLife.game.debugSlotPositions())'),
);
const held = (await readState()).carried;
const placeSlot = slots.find((slot) => held.includes(slot.skuId));

if (placeSlot) {
  await evaluate(`window.__shelfLife.game.debugStandAtSlot(${JSON.stringify(placeSlot.id)})`);
  await wait(500);
  await aimAt(placeSlot);

  const placeButton = await centreOf('#touch-place');
  const beforePlace = await readState();
  const releasePlace = await drag(placeButton, placeButton, { steps: 1, holdMs: 560 });
  await releasePlace();

  const stillDown = await evaluate('window.__shelfLife.game.input.isMouseDown(0)');
  const afterPlace = await readState();
  check('releasing Place lets go of the button', stillDown === false, `down=${stillDown}`);

  check(
    'holding Place stocks the slot',
    afterPlace.shop.filled === beforePlace.shop.filled + 1,
    `${beforePlace.shop.filled} -> ${afterPlace.shop.filled}`,
  );
  check(
    'placing comes out of the hands',
    afterPlace.carried.length === beforePlace.carried.length - 1,
    `${beforePlace.carried.length} -> ${afterPlace.carried.length}`,
  );

  // --- Pick ---------------------------------------------------------------
  // Hold Pick on the slot that was just stocked and take the pack back. The
  // view is unchanged, so the crosshair is still on that slot.
  const beforePick = await readState();
  const pickButton = await centreOf('#touch-pick');
  const releasePick = await drag(pickButton, pickButton, { steps: 1, holdMs: 700 });
  await releasePick();
  const afterPick = await readState();

  check(
    'holding Pick takes a pack back into the hand',
    afterPick.shop.filled === beforePick.shop.filled - 1 &&
      afterPick.carried.length === beforePick.carried.length + 1,
    `filled ${beforePick.shop.filled} -> ${afterPick.shop.filled}, hands ${beforePick.carried.length} -> ${afterPick.carried.length}`,
  );
} else {
  check('a held product has a home in the shop', false, 'no matching slot');
}

// --- Portrait gate ----------------------------------------------------------
await send('Emulation.setDeviceMetricsOverride', {
  width: 390,
  height: 844,
  deviceScaleFactor: 3,
  mobile: true,
  screenOrientation: { type: 'portraitPrimary', angle: 0 },
});
await wait(500);
const rotateDisplay = await evaluate(
  "getComputedStyle(document.getElementById('touch-rotate')).display",
);
check('portrait asks for a sideways phone', rotateDisplay === 'grid', `display=${rotateDisplay}`);

// Back to landscape for the screenshot.
await send('Emulation.setDeviceMetricsOverride', {
  width: WIDTH,
  height: HEIGHT,
  deviceScaleFactor: 3,
  mobile: true,
  screenOrientation: { type: 'landscapePrimary', angle: 90 },
});
await wait(600);

const shot = await send('Page.captureScreenshot', { format: 'png' });
writeFileSync('verify-touch.png', Buffer.from(shot.data, 'base64'));

check('no uncaught exceptions', pageErrors.length === 0, pageErrors.join(' | ') || 'none');

// --- Lite mode --------------------------------------------------------------
// A second load asks for the smallest settings, which must actually reach the
// renderer, the key light and the label atlas.
await send('Page.navigate', { url: `${url}&lite=1` });
const lite = await until((s) => s.quality?.mode === 'lite', 'lite mode to boot');
check(
  'lite mode halves the framebuffer, drops shadows and shrinks the atlas',
  lite.quality.pixelRatio === 1 && lite.quality.shadows === false && lite.quality.labelCellWidth === 192,
  JSON.stringify(lite.quality),
);

console.log(results.map((r) => r.line).join('\n'));
console.log('\nScreenshot written to verify-touch.png');

const failures = results.filter((r) => !r.ok).length;
ws.close();
cleanup();
process.exit(failures === 0 ? 0 : 1);
