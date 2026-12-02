import { Rng } from '../core/random';
import {
  CATEGORIES,
  categoryName,
  skusInCategory,
  type CategoryId,
  type SkuId,
} from '../data/skus';

/**
 * The planogram: which product belongs in which slot.
 *
 * This module is deliberately free of three.js and Rapier imports. It is the
 * part of the game worth unit testing, and the part that will keep changing as
 * the scoring is tuned, so it should stay cheap to reason about.
 */

export type SlotSide = -1 | 1;

/** How the shelving is divided up. Supplied by the world, not assumed here. */
export interface ShopLayout {
  readonly unitCount: number;
  readonly baysPerUnit: number;
  /** Metres of shelf run per bay, along the aisle. */
  readonly bayWidth: number;
  readonly levelCount: number;
  readonly sides: readonly SlotSide[];
}

export interface PlanogramSlot {
  readonly id: string;
  readonly bayId: string;
  readonly unitIndex: number;
  readonly bayIndex: number;
  readonly side: SlotSide;
  readonly levelIndex: number;
  /**
   * Which face of the shop this slot is on, counted the way the generator walks
   * them: `unitIndex * sides.length + sideIndex`. Levels use it to say how much
   * of the shop has to carry stock, so it belongs on the data rather than being
   * re-derived in three places.
   */
  readonly faceIndex: number;
  readonly categoryId: CategoryId;
  readonly skuId: SkuId;
  /** How many facings of the product fit in the slot. */
  readonly capacity: number;
  /**
   * Which facings are occupied. Index 0..capacity-1, filled one at a time, so
   * the player stocks the shelf where they aim rather than always from an end.
   */
  readonly taken: boolean[];
  /**
   * What each facing actually holds, right or wrong. `taken` says a facing is
   * occupied; this says by what, which is what a pick-up has to hand back.
   */
  readonly contents: Array<SkuId | null>;
  /** Convenience count, kept in step with `taken`. */
  filled: number;
}

export interface PlanogramBay {
  readonly id: string;
  readonly label: string;
  readonly unitIndex: number;
  readonly bayIndex: number;
  /** Which face of the shop the bay is on. See `PlanogramSlot.faceIndex`. */
  readonly faceIndex: number;
  /** Which face of the gondola this bay is on. */
  readonly side: SlotSide;
  readonly categoryId: CategoryId;
  readonly categoryName: string;
  readonly slots: readonly PlanogramSlot[];
}

export interface Planogram {
  readonly seed: number;
  readonly bays: readonly PlanogramBay[];
  readonly slots: readonly PlanogramSlot[];
  readonly byId: ReadonlyMap<string, PlanogramSlot>;
  /** Bays by id, so completion checks do not walk the whole shop. */
  readonly bayById: ReadonlyMap<string, PlanogramBay>;
}

/** Stable identifier for a slot, used as a map key and in save data. */
export function makeSlotId(
  unitIndex: number,
  bayIndex: number,
  side: SlotSide,
  levelIndex: number,
): string {
  return `${unitIndex}:${bayIndex}:${side}:${levelIndex}`;
}

/** `0 -> "A"`, `25 -> "Z"`, then `"AA"` etc. Used for bay labels. */
function unitLetter(index: number): string {
  let letter = '';
  let n = index;
  do {
    letter = String.fromCharCode(65 + (n % 26)) + letter;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return letter;
}

/**
 * Builds a planogram from a seed.
 *
 * Every slot holds a *different* product: no product appears in two places. That
 * is what makes "put it where it belongs" a real question, because a product has
 * exactly one home.
 *
 * Structure: each *face* of a gondola (one unit, one side) is a category, so
 * walking an aisle you stay within one part of the shop. A face has room for
 * `baysPerUnit * levelCount` products, and a category takes as many faces as its
 * catalogue needs. The catalogue is built to divide evenly (see `skus.ts`), so
 * the faces are exactly filled.
 */
export function generatePlanogram(seed: number, layout: ShopLayout): Planogram {
  const rng = new Rng(seed);
  const bays: PlanogramBay[] = [];
  const slots: PlanogramSlot[] = [];
  const byId = new Map<string, PlanogramSlot>();
  const bayById = new Map<string, PlanogramBay>();

  const slotsPerFace = layout.baysPerUnit * layout.levelCount;
  const faceCount = layout.unitCount * layout.sides.length;

  // Which category each face carries.
  const needed: CategoryId[] = [];
  for (const category of CATEGORIES) {
    const products = skusInCategory(category.id).length;
    const faces = Math.max(1, Math.ceil(products / slotsPerFace));
    for (let i = 0; i < faces; i += 1) needed.push(category.id);
  }

  if (needed.length !== faceCount) {
    console.warn(
      `[planogram] catalogue needs ${needed.length} faces but the shop has ${faceCount}`,
    );
  }

  // Shuffled so the shop does not read as the catalogue in order. Seeded, so the
  // same seed always gives the same shop.
  const faceCategories = rng.shuffle(needed);

  // Products already given a slot. Guarantees the one-product-per-slot rule even
  // if the catalogue does not divide evenly into faces.
  const placed = new Set<SkuId>();

  for (let unitIndex = 0; unitIndex < layout.unitCount; unitIndex += 1) {
    for (const side of layout.sides) {
      const faceIndex = unitIndex * layout.sides.length + layout.sides.indexOf(side);
      const categoryId = faceCategories[faceIndex] ?? 'tinned';

      const spare = skusInCategory(categoryId).filter((sku) => !placed.has(sku.id));
      const products = rng.shuffle(spare);
      if (products.length === 0) continue;

      let cursor = 0;

      for (let bayIndex = 0; bayIndex < layout.baysPerUnit; bayIndex += 1) {
        const unitLabel = unitLetter(unitIndex);
        const bayId = `${unitLabel}${bayIndex + 1}${side === 1 ? 'E' : 'W'}`;
        const baySlots: PlanogramSlot[] = [];

        for (let levelIndex = 0; levelIndex < layout.levelCount; levelIndex += 1) {
          const sku = products[cursor];
          if (!sku) break;
          cursor += 1;
          placed.add(sku.id);

          const capacity = Math.max(
            1,
            Math.floor((layout.bayWidth - 0.06) / (sku.dims[0] + 0.02)),
          );

          const slot: PlanogramSlot = {
            id: makeSlotId(unitIndex, bayIndex, side, levelIndex),
            bayId,
            unitIndex,
            bayIndex,
            side,
            levelIndex,
            faceIndex,
            categoryId,
            skuId: sku.id,
            capacity,
            taken: new Array<boolean>(capacity).fill(false),
            contents: new Array<SkuId | null>(capacity).fill(null),
            filled: 0,
          };

          slots.push(slot);
          baySlots.push(slot);
          byId.set(slot.id, slot);
        }

        const bay: PlanogramBay = {
          id: bayId,
          label: bayId,
          unitIndex,
          bayIndex,
          faceIndex,
          side,
          categoryId,
          categoryName: categoryName(categoryId),
          slots: baySlots,
        };
        bays.push(bay);
        bayById.set(bayId, bay);
      }
    }
  }

  return { seed, bays, slots, byId, bayById };
}

/** Total facings the shop can hold. Used for the end-of-shift percentage. */
export function totalCapacity(planogram: Planogram): number {
  return planogram.slots.reduce((sum, slot) => sum + slot.capacity, 0);
}

/** Total facings currently on the shelves. */
export function totalFilled(planogram: Planogram): number {
  return planogram.slots.reduce((sum, slot) => sum + slot.filled, 0);
}

/** Slots that still have room, in planogram order. */
export function slotsNeedingStock(planogram: Planogram): readonly PlanogramSlot[] {
  return planogram.slots.filter((slot) => slot.filled < slot.capacity);
}

/**
 * The products for the first `count` slots in planogram order.
 *
 * The cage carries the run you meet first rather than a random scatter across
 * the shop, so a shift has a spatial shape and you learn where things live.
 */
export function firstProducts(planogram: Planogram, count: number): SkuId[] {
  return planogram.slots.slice(0, count).map((slot) => slot.skuId);
}
