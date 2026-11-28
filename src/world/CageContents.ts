import { Group, type Mesh } from 'three';
import type { SkuId } from '../data/skus';
import { createPackMesh } from './packMesh';

export interface CageItem {
  readonly id: number;
  readonly skuId: SkuId;
  readonly mesh: Mesh;
}

/** Pack base heights for the two layers inside the cage. */
const LAYER_HEIGHTS = [0.17, 0.78];
/** Grid offsets within the cage footprint, in the cage's local space. */
const COLUMNS = [-0.26, 0, 0.26];
const ROWS = [-0.18, 0.18];

const CAPACITY = LAYER_HEIGHTS.length * COLUMNS.length * ROWS.length;

/**
 * The stock sitting inside the roll cage.
 *
 * Items are real meshes rather than instances because there are only twelve and
 * they have to be individually raycastable to be picked up, and individually
 * removable when they are.
 */
export class CageContents {
  private readonly items: CageItem[] = [];
  private nextId = 1;

  constructor(
    private readonly parent: Group,
    load: readonly SkuId[],
  ) {
    let slot = 0;

    for (const skuId of load.slice(0, CAPACITY)) {
      const layer = Math.floor(slot / (COLUMNS.length * ROWS.length));
      const withinLayer = slot % (COLUMNS.length * ROWS.length);
      const column = withinLayer % COLUMNS.length;
      const row = Math.floor(withinLayer / COLUMNS.length);

      const mesh = createPackMesh(skuId);
      const dims = mesh.scale;
      mesh.position.set(
        COLUMNS[column] ?? 0,
        (LAYER_HEIGHTS[layer] ?? 0.17) + dims.y / 2,
        ROWS[row] ?? 0,
      );
      // A touch of yaw so the cage does not look like a spreadsheet.
      mesh.rotation.y = (column - row) * 0.12;

      const item: CageItem = { id: this.nextId, skuId, mesh };
      this.nextId += 1;
      mesh.userData.cageItemId = item.id;

      this.items.push(item);
      this.parent.add(mesh);
      slot += 1;
    }
  }

  get count(): number {
    return this.items.length;
  }

  get isEmpty(): boolean {
    return this.items.length === 0;
  }

  /**
   * The distinct products in the cage, in the order they were loaded, with
   * counts. This is what the player selects between.
   */
  distinctSkus(): Array<{ skuId: SkuId; count: number }> {
    const order: SkuId[] = [];
    const counts = new Map<SkuId, number>();

    for (const item of this.items) {
      if (!counts.has(item.skuId)) order.push(item.skuId);
      counts.set(item.skuId, (counts.get(item.skuId) ?? 0) + 1);
    }

    return order.map((skuId) => ({ skuId, count: counts.get(skuId) ?? 0 }));
  }

  /** Removes one item of a product from the cage. */
  takeSku(skuId: SkuId): CageItem | null {
    const index = this.items.findIndex((item) => item.skuId === skuId);
    if (index === -1) return null;

    const [item] = this.items.splice(index, 1);
    if (!item) return null;

    this.parent.remove(item.mesh);
    return item;
  }
}
