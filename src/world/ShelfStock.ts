import {
  Color,
  DynamicDrawUsage,
  Group,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  Quaternion,
  Vector3,
  type BufferGeometry,
} from 'three';
import { getSku, type PackShape, type SkuId } from '../data/skus';
import type { PlanogramSlot } from '../game/Planogram';
import { facingOffset } from './facings';
import type { SlotAnchor } from './ShelfUnit';
import { packGeometry, type SlotPlacement } from './StockPreview';

const SHAPES: readonly PackShape[] = ['can', 'box', 'bag', 'bottle'];
const UP = new Vector3(0, 1, 0);

/**
 * The products actually standing on the shelves.
 *
 * One InstancedMesh per pack *shape*, tinted per instance, preallocated to every
 * facing in the shop. Placing is two writes: a matrix and a colour.
 *
 * This used to be one mesh per product, sized to that product's own facings.
 * That cannot survive misplaced stock: put enough cans on the wrong shelves and
 * the can pool empties, so the can shelf can no longer be stocked correctly.
 * Sizing by shape removes the failure rather than papering over it.
 */
export class ShelfStock {
  readonly group = new Group();

  private readonly meshes = new Map<
    PackShape,
    { mesh: InstancedMesh; cursor: number; skus: SkuId[] }
  >();
  private readonly anchors = new Map<string, SlotAnchor>();
  private readonly geometries: BufferGeometry[] = [];
  private readonly materials: MeshStandardMaterial[] = [];
  private readonly colour = new Color();
  /** Scratch for the swap-remove in `removePack`. */
  private readonly swapMatrix = new Matrix4();
  private readonly swapColour = new Color();

  constructor(placements: readonly SlotPlacement[]) {
    for (const placement of placements) {
      this.anchors.set(placement.slot.id, placement.anchor);
    }

    const facings = placements.reduce((sum, placement) => sum + placement.slot.capacity, 0);

    for (const shape of SHAPES) {
      const geometry = packGeometry(shape);
      // White: the colour comes from the instance, not the material.
      const material = new MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.42,
        metalness: 0.04,
      });

      const mesh = new InstancedMesh(geometry, material, facings);
      mesh.name = `stock-${shape}`;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      // The bounding sphere of an InstancedMesh is computed from its initial
      // (empty) matrices; without this the products vanish as soon as the
      // camera moves.
      mesh.frustumCulled = false;
      mesh.count = 0;
      mesh.instanceMatrix.setUsage(DynamicDrawUsage);
      // Allocate the per-instance colour buffer up front so it exists on frame 1.
      mesh.setColorAt(0, this.colour.setRGB(1, 1, 1));
      mesh.instanceColor?.setUsage(DynamicDrawUsage);

      this.geometries.push(geometry);
      this.materials.push(material);
      this.meshes.set(shape, { mesh, cursor: 0, skus: [] });
      this.group.add(mesh);
    }
  }

  /**
   * Stands one pack in a facing, whether or not it is the product the slot
   * wants. Whether that was a good idea is `Scoring`'s problem.
   *
   * Returns false only if the shop ran out of instance space for that shape,
   * so callers can keep the held item rather than silently swallowing it.
   */
  placePack(skuId: SkuId, slot: PlanogramSlot, facingIndex: number): boolean {
    const sku = getSku(skuId);
    const entry = this.meshes.get(sku.shape);
    const anchor = this.anchors.get(slot.id);
    if (!entry || !anchor) return false;
    if (entry.cursor >= entry.mesh.instanceMatrix.count) return false;

    const quaternion = new Quaternion().setFromAxisAngle(UP, anchor.yaw);
    const runDirection = new Vector3(1, 0, 0).applyQuaternion(quaternion);
    const position = new Vector3()
      .copy(anchor.position)
      .addScaledVector(runDirection, facingOffset(anchor, slot.capacity, facingIndex));
    position.y = anchor.position.y + sku.dims[1] / 2;

    const scale = new Vector3(sku.dims[0], sku.dims[1], sku.dims[2]);

    entry.mesh.setMatrixAt(entry.cursor, new Matrix4().compose(position, quaternion, scale));
    entry.mesh.setColorAt(entry.cursor, this.colour.setHex(sku.colour));
    entry.mesh.instanceMatrix.needsUpdate = true;
    if (entry.mesh.instanceColor) entry.mesh.instanceColor.needsUpdate = true;

    entry.skus[entry.cursor] = skuId;
    entry.cursor += 1;
    entry.mesh.count = entry.cursor;

    return true;
  }

  /**
   * Takes one pack of a product back off the shelf.
   *
   * Instances are pooled per shape, so the last instance is moved into the hole
   * the removal leaves. Order does not matter: instances are static and nothing
   * indexes them afterwards.
   */
  removePack(skuId: SkuId): boolean {
    const sku = getSku(skuId);
    const entry = this.meshes.get(sku.shape);
    if (!entry) return false;

    const index = entry.skus.lastIndexOf(skuId);
    if (index < 0) return false;

    const last = entry.cursor - 1;
    if (index !== last) {
      entry.mesh.getMatrixAt(last, this.swapMatrix);
      entry.mesh.setMatrixAt(index, this.swapMatrix);
      entry.mesh.getColorAt(last, this.swapColour);
      entry.mesh.setColorAt(index, this.swapColour);
      entry.skus[index] = entry.skus[last] ?? skuId;
    }

    entry.skus.pop();
    entry.cursor = last;
    entry.mesh.count = last;
    entry.mesh.instanceMatrix.needsUpdate = true;
    if (entry.mesh.instanceColor) entry.mesh.instanceColor.needsUpdate = true;

    return true;
  }

  /** Where a facing sits, for the placement preview. */
  facingTransform(
    slot: PlanogramSlot,
    facingIndex: number,
  ): { position: Vector3; quaternion: Quaternion; scale: Vector3 } | null {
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
