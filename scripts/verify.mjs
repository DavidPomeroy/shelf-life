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
  const result = await send('Runtime.evaluate', { expression, returnByValue: true });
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

// --- Render a frame without the title overlay, for eyeballing -------------
await evaluate("document.body.dataset.pointerLocked = 'true'");
await new Promise((r) => setTimeout(r, 600));
const shot = await send('Page.captureScreenshot', { format: 'png' });
writeFileSync('verify-shot.png', Buffer.from(shot.data, 'base64'));

check('no uncaught exceptions', pageErrors.length === 0, pageErrors.join(' | ') || 'none');

// --- Planogram (M2) -------------------------------------------------------
check(
  'planogram is generated for the whole shop',
  booted.shop.slots > 0 && booted.shop.facings > 0,
  `${booted.shop.bays} bays, ${booted.shop.slots} slots, ${booted.shop.facings} facings`,
);
check(
  'every bay has one slot per shelf level',
  booted.shop.slots === booted.shop.bays * 4,
  `${booted.shop.slots} slots / ${booted.shop.bays} bays = ${booted.shop.slots / booted.shop.bays} per bay`,
);

console.log(results.map((r) => r.line).join('\n'));
console.log('\nScreenshot written to verify-shot.png');

const failures = results.filter((r) => !r.ok).length;
ws.close();
cleanup();
process.exit(failures === 0 ? 0 : 1);
