import type { Run } from './Runs';

/**
 * The shop, opened one aisle at a time.
 *
 * A run is already a shift's worth of work: one cage load, three bays, about a
 * hundred and twenty packs. So a level is one run — the smallest unit that can
 * be *won* in a sitting — and the shop opens behind it: two levels merchandise
 * one face of a gondola, four finish a gondola, twenty-four finish the shop.
 *
 * `RUNS_PER_LEVEL` is the whole experiment. Set it to 2 and a level becomes a
 * full face of a gondola: the clock doubles with it (it is derived, not fixed),
 * the unlock cadence halves, and nothing else has to change.
 *
 * Like `Planogram`, `Runs` and `Scoring`, this module is free of engine imports.
 */

/** Cage loads one level asks for. Two makes a level a whole face of a gondola. */
export const RUNS_PER_LEVEL = 1;

/** Length of a shift, per cage load it has to clear. */
export const SHIFT_SECONDS_PER_RUN = 180;

/**
 * Persisted progress. Written when a level is won, and only then — the old
 * shift counter bumped on every page load, which was harmless while it only
 * changed a number and is not once it moves a wall.
 */
export const LEVEL_KEY = 'shelf-life-level';

export interface Level {
  /** 1-based, and the number the HUD shows. */
  readonly index: number;
  readonly runs: readonly Run[];
  /** Taken from the first run: "A · West · Bays 1-3". */
  readonly label: string;
  /** Faces of the shop that have to carry stock for this level to be playable. */
  readonly faces: number;
  readonly seconds: number;
  /** Packs the shelves can take across the level's runs. */
  readonly demand: number;
}

/** Groups the shop's runs into levels, in the order the player meets them. */
export function planLevels(runs: readonly Run[]): Level[] {
  const perLevel = Math.max(1, Math.floor(RUNS_PER_LEVEL));
  const levels: Level[] = [];
  for (let start = 0; start < runs.length; start += perLevel) {
    levels.push(makeLevel(levels.length + 1, runs.slice(start, start + perLevel)));
  }
  return levels;
}

/** An empty shop still needs a level to show. */
const NO_LEVEL: Level = {
  index: 1,
  runs: [],
  label: 'Shelf',
  faces: 1,
  seconds: SHIFT_SECONDS_PER_RUN,
  demand: 0,
};

function makeLevel(index: number, runs: readonly Run[]): Level {
  let faces = 0;
  let demand = 0;
  for (const run of runs) {
    faces = Math.max(faces, run.faceIndex + 1);
    demand += run.demand;
  }

  return {
    index,
    runs,
    label: runs[0]?.label ?? NO_LEVEL.label,
    faces,
    seconds: SHIFT_SECONDS_PER_RUN * runs.length,
    demand,
  };
}

/**
 * Which level to play: `?level=N` when the URL pins one — the harness, and
 * jumping ahead to look at the shop — otherwise the stored progress.
 */
export function levelFor(
  levels: readonly Level[],
  pinned: number | null,
  stored: number,
): Level {
  const wanted = pinned !== null && Number.isFinite(pinned) && pinned > 0 ? pinned : stored;
  const clamped = Math.min(
    Math.max(1, Math.floor(wanted) || 1),
    Math.max(1, levels.length),
  );
  return levels[clamped - 1] ?? levels[0] ?? NO_LEVEL;
}

/** `?level=3` → 3, `?level=` or absent → null. */
export function pinnedLevel(search: string): number | null {
  const raw = new URLSearchParams(search).get('level');
  if (raw === null || raw === '') return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}
