import {
  BoxGeometry,
  Color,
  CylinderGeometry,
  Group,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  Quaternion,
  Vector3,
  type BufferGeometry,
} from 'three';
import { getSku, type PackShape } from '../data/skus';
import type { PlanogramSlot } from '../game/Planogram';
import { facingOffset } from './facings';
import type { SlotAnchor } from './ShelfUnit';

/** A planogram slot together with where it lives in the world. */
export interface SlotPlacement {
  readonly slot: PlanogramSlot;
  readonly anchor: SlotAnchor;
}

const GHOST_OPACITY = 0.2;
const BAND_HEIGHT = 0.055;
const BAND_DEPTH = 0.012;

interface FacingRef {
  readonly mesh: InstancedMesh;
  readonly index: number;
}

/**
 * Shows where stock belongs.
 *
 * Two instanced layers, both faint enough to read as "missing" rather than
 * "present":
 *
 * - a ghost of the product in every unoccupied facing, so shape, size and
 *   brand colour identify it from across the aisle;
 * - a coloured band on each shelf-edge lip, the equivalent of a price strip.
 *
 * One mesh per slot would cost ~2400 draw calls. Instancing by SKU brings the
 * whole shop down to roughly one call per product.
 */
export class StockPreview {
  readonly group = new Group();

  private readonly geometries: BufferGeometry[] = [];
  private readonly materials: MeshStandardMaterial[] = [];
  /** `${slotId}:${facingIndex}` -> the instance that draws that facing. */
  private readonly facings = new Map<string, FacingRef>();
  private readonly hiddenMatrix = new Matrix4();

  constructor(placements: readonly SlotPlacement[]) {
    this.hiddenMatrix.makeScale(0, 0, 0);
    this.buildGhosts(placements);
    this.buildBands(placements);
  }

  dispose(): void {
    for (const geometry of this.geometries) geometry.dispose();
    for (const material of this.materials) material.dispose();
    this.geometries.length = 0;
    this.materials.length = 0;
    this.facings.clear();
  }

  /**
   * Removes the ghost for one facing, because a real pack now occupies it.
   * O(1): the instance is collapsed to zero scale rather than rebuilt.
   */
  hideFacing(slotId: string, facingIndex: number): void {
    const ref = this.facings.get(`${slotId}:${facingIndex}`);
    if (!ref) return;
    ref.mesh.setMatrixAt(ref.index, this.hiddenMatrix);
    ref.mesh.instanceMatrix.needsUpdate = true;
  }

  private buildGhosts(placements: readonly SlotPlacement[]): void {
    // Group by SKU so each product needs one InstancedMesh, not one per slot.
    const bySku = new Map<string, SlotPlacement[]>();
    for (const placement of placements) {
      const bucket = bySku.get(placement.slot.skuId) ?? [];
      bucket.push(placement);
      bySku.set(placement.slot.skuId, bucket);
    }

    const matrix = new Matrix4();
    const position = new Vector3();
    const quaternion = new Quaternion();
    const scale = new Vector3();
    const runDirection = new Vector3();
    const up = new Vector3(0, 1, 0);

    for (const [skuId, placementsForSku] of bySku) {
      const sku = getSku(skuId);

      // One instance per facing the shop can hold for this product, whether or
      // not it is on the shelf yet. Filled facings are scaled to zero.
      let instanceCount = 0;
      for (const placement of placementsForSku) instanceCount += placement.slot.capacity;
      if (instanceCount === 0) continue;

      const geometry = packGeometry(sku.shape);
      const material = new MeshStandardMaterial({
        color: sku.colour,
        transparent: true,
        opacity: GHOST_OPACITY,
        depthWrite: false,
        roughness: 0.6,
        metalness: 0,
      });
      this.geometries.push(geometry);
      this.materials.push(material);

      const mesh = new InstancedMesh(geometry, material, instanceCount);
      mesh.name = `ghost-${sku.id}`;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.frustumCulled = false;

      scale.set(sku.dims[0], sku.dims[1], sku.dims[2]);
      let index = 0;

      for (const placement of placementsForSku) {
        const { anchor, slot } = placement;
        quaternion.setFromAxisAngle(up, anchor.yaw);
        // The pack's local +X points along the shelf run once rotated.
        runDirection.set(1, 0, 0).applyQuaternion(quaternion);

        for (let facing = 0; facing < slot.capacity; facing += 1) {
          this.facings.set(`${slot.id}:${facing}`, { mesh, index });

          if (slot.taken[facing] === true) {
            // Already stocked: keep the instance but make it invisible.
            mesh.setMatrixAt(index, this.hiddenMatrix);
          } else {
            const along = facingOffset(anchor, slot.capacity, facing);
            position.copy(anchor.position).addScaledVector(runDirection, along);
            position.y = anchor.position.y + sku.dims[1] / 2;
            matrix.compose(position, quaternion, scale);
            mesh.setMatrixAt(index, matrix);
          }
          index += 1;
        }
      }

      mesh.instanceMatrix.needsUpdate = true;
      this.group.add(mesh);
    }
  }

  private buildBands(placements: readonly SlotPlacement[]): void {
    if (placements.length === 0) return;

    const geometry = new BoxGeometry(1, 1, 1);
    const material = new MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.55,
      metalness: 0.05,
    });
    this.geometries.push(geometry);
    this.materials.push(material);

    const mesh = new InstancedMesh(geometry, material, placements.length);
    mesh.name = 'shelf-edge-bands';
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.frustumCulled = false;

    const matrix = new Matrix4();
    const position = new Vector3();
    const scale = new Vector3();
    const quaternion = new Quaternion();
    const colour = new Color();

    // Bands are axis-aligned: every gondola in this shop runs along Z. A
    // rotated gondola would need its own quaternion here.
    placements.forEach((placement, index) => {
      const { anchor, slot } = placement;
      position.copy(anchor.labelPosition);
      scale.set(BAND_DEPTH, BAND_HEIGHT, anchor.bayWidth - 0.06);
      matrix.compose(position, quaternion.identity(), scale);
      mesh.setMatrixAt(index, matrix);
      mesh.setColorAt(index, colour.setHex(getSku(slot.skuId).colour));
    });

    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    this.group.add(mesh);
  }
}

const geometryCache = new Map<PackShape, BufferGeometry>();

/**
 * Unit-sized base geometry per pack shape. Instances are scaled to the SKU's
 * real dimensions, so one geometry serves every product of that shape.
 * A can is radius 0.5 so that scaling x by the diameter is correct.
 */
export function packGeometry(shape: PackShape): BufferGeometry {
  const cached = geometryCache.get(shape);
  if (cached) return cached;

  let geometry: BufferGeometry;
  switch (shape) {
    case 'can':
      geometry = new CylinderGeometry(0.5, 0.5, 1, 14);
      break;
    case 'bottle':
      geometry = new CylinderGeometry(0.34, 0.5, 1, 12);
      break;
    case 'box':
    case 'bag':
    default:
      geometry = new BoxGeometry(1, 1, 1);
      break;
  }

  geometryCache.set(shape, geometry);
  return geometry;
}

/** Frees the shared shape geometries. */
export function disposePackGeometry(): void {
  for (const geometry of geometryCache.values()) geometry.dispose();
  geometryCache.clear();
}
