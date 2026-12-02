#!/usr/bin/env node
// Rasterises `public/favicon.svg` into the PNG icons a home-screen app needs.
//
// Chrome does the drawing, because it is the one rasteriser this repo already
// requires (see `scripts/verify.mjs`) — so adding icons costs no dependencies.
// The PNGs are committed; run this only when the art changes.
//
//   node scripts/make-icons.mjs
//
// Two variants, because the platforms disagree about transparency:
//   * rounded  — the favicon as drawn: rounded corners, transparent outside.
//                Android shows it as-is, iOS would paint those corners black.
//   * bleed    — a full-bleed square with the same glyph. iOS masks its own
//                squircles, and the maskable icon must survive a launcher's
//                circle crop, so neither can have holes in it.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'public', 'icons');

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

const icons = [
  // Apple reads the touch icon at 180 and dislikes alpha, so it gets the bleed.
  { file: 'icon-180.png', size: 180, bleed: true },
  // Chrome's install prompt and task switcher.
  { file: 'icon-192.png', size: 192, bleed: false },
  { file: 'icon-512.png', size: 512, bleed: false },
  // Android crops this to a circle or squircle; the glyph is 62% of the width,
  // so it sits comfortably inside the safe zone.
  { file: 'icon-maskable-512.png', size: 512, bleed: true },
];

const source = readFileSync(join(root, 'public', 'favicon.svg'), 'utf8');
const bleedSource = source.replace(/rx="12"/, '');

mkdirSync(outDir, { recursive: true });
const scratch = mkdtempSync(join(tmpdir(), 'shelf-life-icons-'));

try {
  for (const icon of icons) {
    const markup = bleedSource && icon.bleed ? bleedSource : source;
    const page = join(scratch, `${icon.file}.html`);
    writeFileSync(
      page,
      `<!doctype html><meta charset="utf-8"><style>
        html, body { margin: 0; background: transparent; }
        /* Explicit pixels, not viewport units: at a 180px window 100vw/100vh
           lay the SVG out at a size that does not match the surface, and the
           capture comes back as a sliver. */
        svg { display: block; width: ${icon.size}px; height: ${icon.size}px; }
      </style>${markup}`,
    );

    const shot = spawnSync(
      chromePath,
      [
        '--headless=new',
        // A single-shot screenshot can race the first paint on a small window,
        // which produced a blank 180px icon. These two make it deterministic.
        '--run-all-compositor-stages-before-draw',
        '--virtual-time-budget=1500',
        // Without this the "transparent" corners come out white.
        '--default-background-color=00000000',
        `--window-size=${icon.size},${icon.size}`,
        '--force-device-scale-factor=1',
        '--hide-scrollbars',
        '--disable-extensions',
        '--no-first-run',
        `--screenshot=${join(outDir, icon.file)}`,
        `file://${page}`,
      ],
      { stdio: 'ignore', timeout: 60000 },
    );

    const written = join(outDir, icon.file);
    if (shot.status !== 0 || !existsSync(written)) {
      throw new Error(`Chrome failed to write ${icon.file} (exit ${shot.status})`);
    }
    console.log(`${icon.file}  ${icon.size}x${icon.size}  ${icon.bleed ? 'bleed' : 'rounded'}`);
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
