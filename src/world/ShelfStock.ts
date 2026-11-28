import {
  DynamicDrawUsage,
  Group,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  Quaternion,
  Vector3,
  type BufferGeometry,
} from 'three';
import { getSku } from '../data/skus';
import type { PlanogramSlot } from '../game/Planogram';
import { facingOffset } from './facings';
import type { SlotAnchor } from './ShelfUnit';
import { packGeometry, type SlotPlacement } from './StockPreview';

/**
 * The products actually standing on the shelves.
 *
 * One InstancedMesh per SKU, preallocated to the number of facings the shop can
 * hold for that product, with `count` grown as items are placed. Placing is
 * therefore a single matrix write: no allocation, no re-render of the scene.
 */
export class ShelfStock {
  readonly group = new Group();

  private readonly meshes = new Map<string, { mesh: InstancedMesh; cursor: number }>();
  private readonly anchors = new Map<string, SlotAnchor>();
  private readonly geometries: BufferGeometry[] = [];
  private readonly materials: MeshStandardMaterial[] = [];

  constructor(placements: readonly SlotPlacement[]) {
    const capacityBySku = new Map<string, number>();

    for (const placement of placements) {
      this.anchors.set(placement.slot.id, placement.anchor);
      capacityBySku.set(
        placement.slot.skuId,
        (capacityBySku.get(placement.slot.skuId) ?? 0) + placement.slot.capacity,
      );
    }

    for (const [skuId, capacity] of capacityBySku) {
      const sku = getSku(skuId);
      const geometry = packGeometry(sku.shape);
      const material = new MeshStandardMaterial({
        color: sku.colour,
        roughness: 0.42,
        metalness: 0.04,
      });

      const mesh = new InstancedMesh(geometry, material, capacity);
      mesh.name = `stock-${sku.id}`;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      // The bounding sphere of an InstancedMesh is computed from its initial
      // (empty) matrices; without this the products vanish as soon as the
      // camera moves.
      mesh.frustumCulled = false;
      mesh.count = 0;
      mesh.instanceMatrix.setUsage(DynamicDrawUsage);

      this.geometries.push(geometry);
      this.materials.push(material);
      this.meshes.set(skuId, { mesh, cursor: 0 });
      this.group.add(mesh);
    }
  }

  /**
   * Adds one facing to a slot. `facingIndex` is the position within the slot,
   * which is also the slot's fill count *before* incrementing.
   *
   * Returns false if the slot could not be fulfilled, so callers can keep the
   * held item in hand rather than silently swallowing it.
   */
  placeFacing(slot: PlanogramSlot, facingIndex: number): boolean {
    const entry = this.meshes.get(slot.skuId);
    const anchor = this.anchors.get(slot.id);
    if (!entry || !anchor) return false;
    if (entry.cursor >= entry.mesh.instanceMatrix.count) return false;

    const sku = getSku(slot.skuId);

    const quaternion = new Quaternion().setFromAxisAngle(UP, anchor.yaw);
    const runDirection = new Vector3(1, 0, 0).applyQuaternion(quaternion);
    const position = new Vector3()
      .copy(anchor.position)
      .addScaledVector(runDirection, facingOffset(anchor, slot.capacity, facingIndex));
    position.y = anchor.position.y + sku.dims[1] / 2;

    const scale = new Vector3(sku.dims[0], sku.dims[1], sku.dims[2]);
    const matrix = new Matrix4().compose(position, quaternion, scale);

    entry.mesh.setMatrixAt(entry.cursor, matrix);
    entry.mesh.instanceMatrix.needsUpdate = true;
    entry.cursor += 1;
    entry.mesh.count = entry.cursor;

    return true;
  }

  /** Where the next facing of a slot will appear, for the placement preview. */
  facingTransform(slot: PlanogramSlot, facingIndex: number): {
    position: Vector3;
    quaternion: Quaternion;
    scale: Vector3;
  } | null {
    const anchor = this.anchors.get(slot.id);
    if (!anchor) return null;

    const sku = getSku(slot.skuId);
    const quaternion = new Quaternion().setFromAxisAngle(UP, anchor.yaw);
    const runDirection = new Vector3(1, 0, 0).applyQuaternion(quaternion);
    const position = new Vector3()
      .copy(anchor.position)
      .addScaledVector(runDirection, facingOffset(anchor, slot.capacity, facingIndex));
    position.y = anchor.position.y + sku.dims[1] / 2;

    return {
      position,
      quaternion,
      scale: new Vector3(sku.dims[0], sku.dims[1], sku.dims[2]),
    };
  }

  /** Total facings currently on the shelves. */
  get placedCount(): number {
    let total = 0;
    for (const entry of this.meshes.values()) total += entry.cursor;
    return total;
  }

  dispose(): void {
    for (const geometry of this.geometries) geometry.dispose();
    for (const material of this.materials) material.dispose();
    this.geometries.length = 0;
    this.materials.length = 0;
    this.meshes.clear();
    this.anchors.clear();
  }
}

const UP = new Vector3(0, 1, 0);
