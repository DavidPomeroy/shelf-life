import { BoxGeometry, Group, Mesh, MeshBasicMaterial, Vector3, type Mesh as ThreeMesh } from 'three';
import type { SkuId } from '../data/skus';
import { createPackMesh } from './packMesh';
import type { ShopMaterials } from './materials';
import { RollCage } from './RollCage';
import type { Physics } from '../core/Physics';

/** Display grid inside the cage. Surplus beyond this is counted, not drawn. */
const COLUMNS = [-0.26, 0, 0.26];
const ROWS = [-0.18, 0.18];
const LAYERS = [0.17, 0.42, 0.67];
const DISPLAY_SLOTS = COLUMNS.length * ROWS.length * LAYERS.length;

/**
 * The overstock cage by the stockroom door.
 *
 * Where surplus goes: you can be holding more of a product than its shelf has
 * room for, and this is the answer to "so where does this go?". It is static --
 * a fixture, not something you tow -- and accepting stock here is neither right
 * nor wrong, so it scores nothing.
 *
 * Like the towed cage, it holds a count and draws a sample of it: you can fill it
 * with far more than fits on screen.
 */
export class Overstock {
  readonly group = new Group();
  /** Aim target. Never added to the scene; raycast geometry only. */
  readonly picker: Mesh;

  private readonly display: Mesh[] = [];
  private readonly counts = new Map<SkuId, number>();

  constructor(physics: Physics, materials: ShopMaterials, position: Vector3) {
    const cage = new RollCage(physics, materials);
    cage.group.name = 'overstock-cage';
    cage.group.position.copy(position);
    cage.group.updateMatrixWorld(true);
    this.group.add(cage.group);

    this.picker = new Mesh(new BoxGeometry(1, 1, 1), new MeshBasicMaterial());
    this.picker.name = 'overstock-picker';
    this.picker.position.copy(position).setY(0.85);
    this.picker.scale.set(1.0, 1.7, 0.9);
    this.picker.updateMatrixWorld(true);
    this.picker.userData.overstock = true;
  }

  /** Packs in the overstock cage, across every product. */
  get total(): number {
    let sum = 0;
    for (const count of this.counts.values()) sum += count;
    return sum;
  }

  /** Products currently in overstock, most recently added last. */
  get contents(): Array<{ skuId: SkuId; count: number }> {
    return Array.from(this.counts, ([skuId, count]) => ({ skuId, count }));
  }

  deposit(skuId: SkuId): void {
    this.counts.set(skuId, (this.counts.get(skuId) ?? 0) + 1);
    this.refreshDisplay();
  }

  /** World position to aim at, for the prompt. */
  get position(): Vector3 {
    return this.picker.position.clone();
  }

  private refreshDisplay(): void {
    const sample = this.sample();

    for (let slot = 0; slot < DISPLAY_SLOTS; slot += 1) {
      const skuId = sample[slot];
      const existing = this.display[slot];

      if (skuId === undefined) {
        if (existing) existing.visible = false;
        continue;
      }

      if (!existing) {
        const mesh = createPackMesh(skuId);
        seat(mesh, slot);
        this.display[slot] = mesh;
        this.group.add(mesh);
      } else if (existing.userData.skuId !== skuId) {
        // Rebuild this one rather than swap geometry in place: deposits are
        // occasional, and a few meshes per deposit is not worth the bookkeeping.
        const replacement = createPackMesh(skuId);
        seat(replacement, slot);
        this.group.remove(existing);
        this.display[slot] = replacement;
        this.group.add(replacement);
      } else {
        seat(existing, slot);
      }

      const mesh = this.display[slot];
      if (mesh) mesh.visible = true;
    }
  }

  /** Round-robin, so overstock shows the mix rather than the first product. */
  private sample(): SkuId[] {
    const entries = Array.from(this.counts, ([skuId, left]) => ({ skuId, left }));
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
}

function seat(mesh: ThreeMesh, slot: number): void {
  const perLayer = COLUMNS.length * ROWS.length;
  const layer = Math.floor(slot / perLayer);
  const withinLayer = slot % perLayer;
  const column = withinLayer % COLUMNS.length;
  const row = Math.floor(withinLayer / COLUMNS.length);

  mesh.position.set(
    COLUMNS[column] ?? 0,
    (LAYERS[layer] ?? 0.17) + mesh.scale.y / 2,
    ROWS[row] ?? 0,
  );
  mesh.rotation.y = (column - row) * 0.16;
}
