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
import { getSku, type CategoryId, type PackShape } from '../data/skus';
import type { PlanogramSlot } from '../game/Planogram';
import { facingOffset } from './facings';
import type { SlotAnchor } from './ShelfUnit';

/** A planogram slot together with where it lives in the world. */
export interface SlotPlacement {
  readonly slot: PlanogramSlot;
  readonly anchor: SlotAnchor;
}

const GHOST_OPACITY = 0.2;
const BAND_HEIGHT = 0.082;
const BAND_DEPTH = 0.014;

/**
 * Aisle colour, not product colour.
 *
 * With 192 products a per-product band is visual noise, and the text label above
 * it is what actually identifies the slot. The band's job is to say "this whole
 * face is tinned goods" from the far end of the shop.
 */
const CATEGORY_BAND: Record<CategoryId, number> = {
  tinned: 0x2f6fb0,
  cereal: 0xc9972f,
  pasta: 0x9a6b3f,
  snacks: 0xb0472f,
  drinks: 0x2f8c6b,
};

interface FacingRef {
  readonly mesh: InstancedMesh;
  readonly index: number;
  /** The placement matrix, so a picked pack can put its ghost back. */
  readonly matrix: Matrix4;
}

/**
 * Shows where stock belongs.
 *
 * Two instanced layers, both faint enough to read as "missing" rather than
 * "present": a ghost of the product in every unoccupied facing, and a coloured
 * band on each shelf-edge lip.
 *
 * Ghosts are one mesh per pack *shape* with per-instance colour. One mesh per
 * product would be 192 draw calls before a single pack is on the shelf.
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

  /**
   * Puts a ghost back, because a pack came off that facing. The original matrix
   * was kept at build time; nothing has to be recomputed.
   */
  showFacing(slotId: string, facingIndex: number): void {
    const ref = this.facings.get(`${slotId}:${facingIndex}`);
    if (!ref) return;
    ref.mesh.setMatrixAt(ref.index, ref.matrix);
    ref.mesh.instanceMatrix.needsUpdate = true;
  }

  private buildGhosts(placements: readonly SlotPlacement[]): void {
    const byShape = new Map<PackShape, SlotPlacement[]>();
    for (const placement of placements) {
      const shape = getSku(placement.slot.skuId).shape;
      const bucket = byShape.get(shape) ?? [];
      bucket.push(placement);
      byShape.set(shape, bucket);
    }

    const matrix = new Matrix4();
    const position = new Vector3();
    const quaternion = new Quaternion();
    const scale = new Vector3();
    const runDirection = new Vector3();
    const up = new Vector3(0, 1, 0);
    const colour = new Color();

    for (const [shape, shapePlacements] of byShape) {
      let instanceCount = 0;
      for (const placement of shapePlacements) instanceCount += placement.slot.capacity;
      if (instanceCount === 0) continue;

      const geometry = packGeometry(shape);
      const material = new MeshStandardMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: GHOST_OPACITY,
        depthWrite: false,
        roughness: 0.6,
        metalness: 0,
      });
      this.geometries.push(geometry);
      this.materials.push(material);

      const mesh = new InstancedMesh(geometry, material, instanceCount);
      mesh.name = `ghost-${shape}`;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.frustumCulled = false;

      let index = 0;

      for (const placement of shapePlacements) {
        const { anchor, slot } = placement;
        const sku = getSku(slot.skuId);

        quaternion.setFromAxisAngle(up, anchor.yaw);
        // The pack's local +X points along the shelf run once rotated.
        runDirection.set(1, 0, 0).applyQuaternion(quaternion);
        scale.set(sku.dims[0], sku.dims[1], sku.dims[2]);

        for (let facing = 0; facing < slot.capacity; facing += 1) {
          // The placement matrix is kept even for occupied facings: a picked
          // pack puts its ghost back without recomputing anything.
          const along = facingOffset(anchor, slot.capacity, facing);
          position.copy(anchor.position).addScaledVector(runDirection, along);
          position.y = anchor.position.y + sku.dims[1] / 2;
          matrix.compose(position, quaternion, scale);

          this.facings.set(`${slot.id}:${facing}`, {
            mesh,
            index,
            matrix: matrix.clone(),
          });

          // Colours are per instance, so every instance needs one even when its
          // matrix is collapsed to nothing.
          mesh.setColorAt(index, colour.setHex(sku.colour));
          mesh.setMatrixAt(index, slot.taken[facing] === true ? this.hiddenMatrix : matrix);
          index += 1;
        }
      }

      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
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
      mesh.setColorAt(index, colour.setHex(CATEGORY_BAND[slot.categoryId]));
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
