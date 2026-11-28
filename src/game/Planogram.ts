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
  readonly categoryId: CategoryId;
  readonly skuId: SkuId;
  /** How many facings of the product fit in the slot. */
  readonly capacity: number;
  /**
   * Which facings are occupied. Index 0..capacity-1, filled one at a time, so
   * the player stocks the shelf where they aim rather than always from an end.
   */
  readonly taken: boolean[];
  /** Convenience count, kept in step with `taken`. */
  filled: number;
}

export interface PlanogramBay {
  readonly id: string;
  readonly label: string;
  readonly unitIndex: number;
  readonly bayIndex: number;
  readonly categoryId: CategoryId;
  readonly categoryName: string;
  readonly slots: readonly PlanogramSlot[];
}

export interface Planogram {
  readonly seed: number;
  readonly bays: readonly PlanogramBay[];
  readonly slots: readonly PlanogramSlot[];
  readonly byId: ReadonlyMap<string, PlanogramSlot>;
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
 * Structure: each *face* of a gondola (one unit, one side) is a category, so
 * walking an aisle you stay within one part of the shop. Within a face the
 * four shelf levels cycle through that category's products with a per-bay
 * offset, which keeps the aisle coherent without every bay looking identical.
 */
export function generatePlanogram(seed: number, layout: ShopLayout): Planogram {
  const rng = new Rng(seed);
  const bays: PlanogramBay[] = [];
  const slots: PlanogramSlot[] = [];
  const byId = new Map<string, PlanogramSlot>();

  // Build the list of faces and assign each a category, avoiding a category
  // repeating on directly adjacent faces where the list allows it.
  const faceCount = layout.unitCount * layout.sides.length;
  const faceCategories: CategoryId[] = [];
  while (faceCategories.length < faceCount) {
    for (const category of rng.shuffle(CATEGORIES)) {
      if (faceCategories.length >= faceCount) break;
      faceCategories.push(category.id);
    }
  }

  for (let unitIndex = 0; unitIndex < layout.unitCount; unitIndex += 1) {
    for (const side of layout.sides) {
      const faceIndex =
        unitIndex * layout.sides.length + layout.sides.indexOf(side);
      const categoryId = faceCategories[faceIndex] ?? 'tinned';
      const catalogue = skusInCategory(categoryId);
      if (catalogue.length === 0) continue;

      // A stable product order for this face, then a random starting point so
      // two faces of the same category do not mirror each other.
      const order = rng.shuffle(catalogue);
      const startOffset = rng.int(order.length);

      for (let bayIndex = 0; bayIndex < layout.baysPerUnit; bayIndex += 1) {
        const unitLabel = unitLetter(unitIndex);
        const bayId = `${unitLabel}${bayIndex + 1}${side === 1 ? 'E' : 'W'}`;
        const baySlots: PlanogramSlot[] = [];

        for (let levelIndex = 0; levelIndex < layout.levelCount; levelIndex += 1) {
          const sku = order[(levelIndex + bayIndex + startOffset) % order.length];
          if (!sku) continue;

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
            categoryId,
            skuId: sku.id,
            capacity,
            taken: new Array<boolean>(capacity).fill(false),
            filled: 0,
          };

          slots.push(slot);
          baySlots.push(slot);
          byId.set(slot.id, slot);
        }

        bays.push({
          id: bayId,
          label: bayId,
          unitIndex,
          bayIndex,
          categoryId,
          categoryName: categoryName(categoryId),
          slots: baySlots,
        });
      }
    }
  }

  return { seed, bays, slots, byId };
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
 * The products the shop needs most, ranked by how many facings they occupy.
 *
 * Used to fill the roll cage with stock that is actually useful: there is no
 * point handing the player a cage of product that appears on two shelves at the
 * far end of the shop.
 */
export function mostNeededSkus(planogram: Planogram, count: number): SkuId[] {
  const totals = new Map<SkuId, number>();
  for (const slot of planogram.slots) {
    totals.set(slot.skuId, (totals.get(slot.skuId) ?? 0) + slot.capacity);
  }

  return [...totals.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, count)
    .map(([skuId]) => skuId);
}
