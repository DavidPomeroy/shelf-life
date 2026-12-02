import type { SkuId } from '../data/skus';
import type { Planogram, PlanogramBay, PlanogramSlot, SlotSide } from './Planogram';

/**
 * Cutting the shop into runs.
 *
 * A run is the unit the game is played in: a block of whole bays on one face,
 * stocked from one cage. The cage carries exactly the demand of the run --
 * `capacity` packs of every product the run serves -- so "the cage is empty"
 * and "this shelf is full" become the same event. That is what turns the ghost
 * facings into a progress bar you can actually drive to zero.
 *
 * A few deliberate spares ride on top. They cannot go on the shelf, so the last
 * thing a run asks for is the walk to the overstock cage: the closing beat of
 * the loop rather than an errand taken whenever it is convenient.
 *
 * Like `Planogram` and `Scoring`, this module is free of engine imports so it
 * stays cheap to reason about and to test.
 */

export interface Run {
  /** Position in the shop's run order. */
  readonly index: number;
  /** Human label, e.g. "A · West · Bays 1-3". */
  readonly label: string;
  /** Which gondola, and which face of it, this run walks. */
  readonly unitIndex: number;
  readonly side: SlotSide;
  /** The shop-wide face number: what a level counts to know what to stock. */
  readonly faceIndex: number;
  /** Every slot the run serves, in planogram order. */
  readonly slots: readonly PlanogramSlot[];
  /** Bay ids in the run, so a bay can be checked for completion. */
  readonly bays: readonly string[];
  /** Cage contents: the demand first, then the spares. */
  readonly load: readonly SkuId[];
  /** Packs the shelves can take. */
  readonly demand: number;
  /** Packs with no facing left: overstock, not shelf. */
  readonly surplus: number;
}

export interface RunPlanOptions {
  /** Whole bays per run. Three is about what a three-minute shift can clear. */
  readonly baysPerRun: number;
  /** Extra packs loaded that no facing wants. */
  readonly surplus: number;
}

/** Every run in the shop, in the order they are handed to the player. */
export function planRuns(planogram: Planogram, options: RunPlanOptions): Run[] {
  const baysPerRun = Math.max(1, Math.floor(options.baysPerRun));
  const surplus = Math.max(0, Math.floor(options.surplus));

  const runs: Run[] = [];
  for (const face of faces(planogram)) {
    for (let start = 0; start < face.length; start += baysPerRun) {
      runs.push(makeRun(runs.length, face.slice(start, start + baysPerRun), surplus));
    }
  }
  return runs;
}

/**
 * The bays grouped into faces, kept in planogram order.
 *
 * A face is one side of one gondola, so a run never spans an aisle: walking it
 * is a straight line, which is what makes three bays a legible unit of work.
 */
function faces(planogram: Planogram): PlanogramBay[][] {
  const byFace = new Map<string, PlanogramBay[]>();
  for (const bay of planogram.bays) {
    // A bay is left empty when the catalogue runs out mid-face; it would make a
    // run with nothing to do.
    if (bay.slots.length === 0) continue;
    const key = `${bay.unitIndex}:${bay.side}`;
    const face = byFace.get(key) ?? [];
    face.push(bay);
    byFace.set(key, face);
  }
  return [...byFace.values()];
}

function makeRun(index: number, bays: readonly PlanogramBay[], surplus: number): Run {
  const slots = bays.flatMap((bay) => [...bay.slots]);

  const load: SkuId[] = [];
  let demand = 0;
  for (const slot of slots) {
    demand += slot.capacity;
    for (let pack = 0; pack < slot.capacity; pack += 1) load.push(slot.skuId);
  }

  // Spread the spares across the run rather than stacking them on one product,
  // so a run never asks you to carry three of the same leftover at once.
  const spares = Math.min(surplus, slots.length);
  for (let spare = 0; spare < spares; spare += 1) {
    const slot = slots[Math.floor(((spare + 0.5) * slots.length) / spares)];
    if (slot) load.push(slot.skuId);
  }

  return {
    index,
    label: labelFor(bays),
    unitIndex: bays[0]?.unitIndex ?? 0,
    side: bays[0]?.side ?? 1,
    faceIndex: bays[0]?.faceIndex ?? 0,
    slots,
    bays: bays.map((bay) => bay.id),
    load,
    demand,
    surplus: spares,
  };
}

/** "A · West · Bays 1-3", read off the bay ids the planogram already uses. */
function labelFor(bays: readonly PlanogramBay[]): string {
  const first = bays[0];
  if (!first) return 'Shelf';

  const last = bays[bays.length - 1] ?? first;
  const unit = first.id.replace(/[0-9].*$/, '');
  const from = first.bayIndex + 1;
  const to = last.bayIndex + 1;
  const range = from === to ? `Bay ${from}` : `Bays ${from}-${to}`;

  return `${unit} · ${sideName(first.side)} · ${range}`;
}

function sideName(side: SlotSide): string {
  return side === 1 ? 'East' : 'West';
}
