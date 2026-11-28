import {
  Euler,
  Quaternion,
  Vector3,
  type Camera,
  type Mesh,
  type Scene,
} from 'three';
import type { SkuId } from '../data/skus';
import { createPackMesh } from '../world/packMesh';

/** Packs are scaled up as view models; a 7 cm can is invisible at arm's length. */
const VIEW_SCALE = 1.35;

/**
 * Where each hand sits in camera space. +x right, +y up, -z forward.
 * Pushed out far enough that a cereal box does not fill a quarter of the screen.
 */
const HAND_POSITIONS: readonly Vector3[] = [
  new Vector3(0.3, -0.34, -0.85),
  new Vector3(0.46, -0.41, -0.92),
];

/** Seconds for a pack to travel from the cage into the hand. */
const EQUIP_TIME = 0.18;

/** Fixed tilt so the packs read as held rather than floating. */
const TILT = new Quaternion().setFromEuler(new Euler(0.18, -0.35, 0.06));

export interface HeldItem {
  readonly skuId: SkuId;
  readonly mesh: Mesh;
  /** 0 = just picked up, 1 = settled in hand. */
  equip: number;
}

/**
 * The player's hands.
 *
 * Two items maximum. This is the rule that makes cage positioning matter: if
 * you could carry the whole cage at once there would never be a reason to walk
 * back to it.
 *
 * The packs live in their own scene, not as children of the camera. Rendering
 * them in a second pass over a cleared depth buffer is what stops them being
 * swallowed by shelving the moment the player stands close enough to fill it —
 * which is most of the time.
 */
export class Carry {
  readonly max: number;
  private readonly held: HeldItem[] = [];
  private readonly viewScene: Scene;
  private readonly scratch = new Vector3();
  private swayTime = 0;

  constructor(viewScene: Scene, max = 2) {
    this.viewScene = viewScene;
    this.max = max;
  }

  get count(): number {
    return this.held.length;
  }

  get isFull(): boolean {
    return this.held.length >= this.max;
  }

  get isEmpty(): boolean {
    return this.held.length === 0;
  }

  /** SKUs currently held, in the order they were picked up. */
  get skus(): readonly SkuId[] {
    return this.held.map((item) => item.skuId);
  }

  /** The item that would be placed next if nothing matched the slot better. */
  peek(): SkuId | null {
    return this.held[this.held.length - 1]?.skuId ?? null;
  }

  add(skuId: SkuId): boolean {
    if (this.isFull) return false;

    const mesh = createPackMesh(skuId, false);
    mesh.scale.multiplyScalar(VIEW_SCALE);
    this.viewScene.add(mesh);

    this.held.push({ skuId, mesh, equip: 0 });
    return true;
  }

  /**
   * Removes a held item of a specific product, if there is one. This is what
   * makes carrying two different products workable: you place the one the slot
   * actually wants, not whichever happened to be on top.
   */
  takeMatching(skuId: SkuId): boolean {
    for (let index = this.held.length - 1; index >= 0; index -= 1) {
      const item = this.held[index];
      if (item && item.skuId === skuId) {
        this.held.splice(index, 1);
        item.mesh.removeFromParent();
        return true;
      }
    }
    return false;
  }

  /** Removes and returns the most recently picked up item. */
  takeTop(): SkuId | null {
    const item = this.held.pop();
    if (!item) return null;
    item.mesh.removeFromParent();
    return item.skuId;
  }

  /**
   * Removes the pack to place on a shelf: the product the slot wants if you are
   * holding one, otherwise whatever is on top.
   *
   * Falling back to the top item is what makes a *wrong* placement possible, so
   * a mistake has to be a deliberate one -- you cannot mis-stock a slot while
   * holding its product.
   */
  takeForSlot(expected: SkuId): SkuId | null {
    if (this.takeMatching(expected)) return expected;
    return this.takeTop();
  }

  clear(): void {
    for (const item of this.held) item.mesh.removeFromParent();
    this.held.length = 0;
  }

  /** Advances the equip animation and places the packs relative to the eye. */
  update(dt: number, camera: Camera): void {
    if (this.held.length === 0) return;

    this.swayTime += dt;
    camera.updateMatrixWorld();

    const swayX = Math.sin(this.swayTime * 1.7) * 0.004;
    const swayY = Math.cos(this.swayTime * 2.3) * 0.005;

    this.held.forEach((item, index) => {
      item.equip = Math.min(1, item.equip + dt / EQUIP_TIME);

      const target = HAND_POSITIONS[index] ?? HAND_POSITIONS[0]!;
      // Ease out cubic: quick off the mark, settles gently.
      const eased = 1 - (1 - item.equip) ** 3;
      const drop = (1 - eased) * 0.35;

      this.scratch.set(
        target.x + swayX,
        target.y - drop + swayY,
        target.z + (1 - eased) * 0.04,
      );
      this.scratch.applyMatrix4(camera.matrixWorld);

      item.mesh.position.copy(this.scratch);
      item.mesh.quaternion.copy(camera.quaternion).multiply(TILT);
    });
  }
}
