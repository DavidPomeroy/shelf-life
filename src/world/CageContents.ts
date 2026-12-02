import { Group, type Mesh } from 'three';
import { getSku, type SkuId } from '../data/skus';
import { createPackMesh, packMaterial } from './packMesh';
import { packGeometry } from './StockPreview';

/** Pack base heights for the two display layers inside the cage. */
const LAYER_HEIGHTS = [0.17, 0.78];
/** Grid offsets within the cage footprint, in the cage's local space. */
const COLUMNS = [-0.26, 0, 0.26];
const ROWS = [-0.18, 0.18];

/** How many packs visibly fit in the cage, regardless of how many it holds. */
const DISPLAY_SLOTS = LAYER_HEIGHTS.length * COLUMNS.length * ROWS.length;

/**
 * The stock sitting inside the roll cage.
 *
 * The inventory is a count per product. The meshes in the cage are only a
 * *sample* of it: 200 packs cannot be shown in a 0.86 m frame -- they would not
 * fit, and at one draw call each they would cost more than the entire shop. So
 * the dozen visible packs stand in for the stack and are re-dealt from the
 * counts whenever those change.
 *
 * They no longer need to be individually raycastable: taking stock is
 * proximity-based (see Interaction), so nothing picks them by ray.
 */
export class CageContents {
  /** Remaining packs per product, in the order the products were loaded. */
  private readonly stock = new Map<SkuId, number>();
  /** The visible packs, reused in place so taking does not churn the graph. */
  private readonly display: Mesh[] = [];

  constructor(
    private readonly parent: Group,
    load: readonly SkuId[],
  ) {
    this.load(load);
  }

  /**
   * Replaces the inventory, which is how the next run's cage arrives: the counts
   * change and the visible sample is re-dealt from them.
   */
  load(load: readonly SkuId[]): void {
    this.stock.clear();
    for (const skuId of load) {
      this.stock.set(skuId, (this.stock.get(skuId) ?? 0) + 1);
    }
    this.refreshDisplay();
  }

  /** Total packs left, across every product. */
  get count(): number {
    let total = 0;
    for (const left of this.stock.values()) total += left;
    return total;
  }

  get isEmpty(): boolean {
    return this.stock.size === 0;
  }

  /**
   * The distinct products in the cage, in the order they were loaded, with
   * counts. This is what the player selects between.
   */
  distinctSkus(): Array<{ skuId: SkuId; count: number }> {
    return Array.from(this.stock, ([skuId, count]) => ({ skuId, count }));
  }

  /** Removes one pack of a product. Returns it, or null if there were none. */
  takeSku(skuId: SkuId): SkuId | null {
    const left = this.stock.get(skuId);
    if (left === undefined) return null;

    if (left <= 1) this.stock.delete(skuId);
    else this.stock.set(skuId, left - 1);

    this.refreshDisplay();
    return skuId;
  }

  /**
   * Which products the visible slots should show.
   *
   * Dealt round-robin, so a cage of four products reads as three of each rather
   * than twelve of whichever was loaded first. When the inventory is smaller
   * than the display, the surplus slots are simply left empty.
   */
  private sample(): SkuId[] {
    const entries = Array.from(this.stock, ([skuId, left]) => ({ skuId, left }));
    const shown: SkuId[] = [];

    while (shown.length < DISPLAY_SLOTS) {
      let dealt = false;
      for (const entry of entries) {
        if (shown.length >= DISPLAY_SLOTS) break;
        if (entry.left <= 0) continue;
        shown.push(entry.skuId);
        entry.left -= 1;
        dealt = true;
      }
      if (!dealt) break;
    }

    return shown;
  }

  private refreshDisplay(): void {
    const shown = this.sample();

    for (let slot = 0; slot < DISPLAY_SLOTS; slot += 1) {
      const skuId = shown[slot];
      let mesh = this.display[slot];

      if (skuId === undefined) {
        if (mesh) mesh.visible = false;
        continue;
      }

      if (!mesh) {
        mesh = createPackMesh(skuId);
        this.display[slot] = mesh;
        this.parent.add(mesh);
      } else if (mesh.userData.skuId !== skuId) {
        // Same pack, different product. Geometry and materials are shared per
        // SKU, so this allocates nothing.
        applySku(mesh, skuId);
      }

      // Always re-seat: a pack of a different product has a different height.
      seat(mesh, slot);
      mesh.visible = true;
    }
  }
}

/** Lays a pack into one of the display slots of the cage grid. */
function seat(mesh: Mesh, slot: number): void {
  const perLayer = COLUMNS.length * ROWS.length;
  const layer = Math.floor(slot / perLayer);
  const withinLayer = slot % perLayer;
  const column = withinLayer % COLUMNS.length;
  const row = Math.floor(withinLayer / COLUMNS.length);

  mesh.position.set(
    COLUMNS[column] ?? 0,
    (LAYER_HEIGHTS[layer] ?? 0.17) + mesh.scale.y / 2,
    ROWS[row] ?? 0,
  );
  // A touch of yaw so the cage does not look like a spreadsheet.
  mesh.rotation.y = (column - row) * 0.12;
}

function applySku(mesh: Mesh, skuId: SkuId): void {
  const sku = getSku(skuId);
  mesh.geometry = packGeometry(sku.shape);
  mesh.material = packMaterial(skuId);
  mesh.scale.set(sku.dims[0], sku.dims[1], sku.dims[2]);
  mesh.userData.skuId = skuId;
}
