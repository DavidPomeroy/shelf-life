import {
  Color,
  Mesh,
  MeshStandardMaterial,
  Quaternion,
  Raycaster,
  Vector2,
  Vector3,
  type PerspectiveCamera,
} from 'three';
import type { Input } from '../core/Input';
import { getSku, type SkuId } from '../data/skus';
import type { CageContents } from '../world/CageContents';
import type { RollCage } from '../world/RollCage';
import type { SlotAnchor } from '../world/ShelfUnit';
import { packGeometry } from '../world/StockPreview';
import type { SlotPicker, World } from '../world/World';
import type { Carry } from './Carry';
import type { PlanogramSlot } from './Planogram';
import type { PromptHud } from '../ui/PromptHud';

/** How far the player can reach to take or place. */
const REACH = 2.8;
/** Horizontal distance within which the cage can be reached into. */
const CAGE_REACH = 2.2;
/** Seconds of holding the place button to commit. This *is* the game's cost. */
const PLACE_TIME = 0.5;

const UP = new Vector3(0, 1, 0);

const GREEN = new Color(0x53d769);
const RED = new Color(0xef4444);

export interface InteractionDeps {
  readonly camera: PerspectiveCamera;
  readonly input: Input;
  readonly carry: Carry;
  readonly world: World;
  readonly cage: RollCage;
  readonly cageContents: CageContents;
  readonly hud: PromptHud;
}

/**
 * The core verb: take stock out of the cage, put it on the shelf.
 *
 * Placement is deliberately a *held* action rather than a click. Time is the
 * only real cost in this game, so the cost of filling a slot has to be
 * time-in-the-world, not time-spent-clicking.
 */
export class Interaction {
  /** Facings placed since the shift started. */
  placed = 0;

  private readonly raycaster = new Raycaster();
  private readonly screenCentre = new Vector2(0, 0);
  private readonly preview: Mesh;
  private readonly previewMaterial: MeshStandardMaterial;

  private previewSku: SkuId | null = null;
  private holdProgress = 0;
  private holdSlotId: string | null = null;
  /** Index into the cage's distinct products. */
  private selectedIndex = 0;

  constructor(private readonly deps: InteractionDeps) {
    this.raycaster.far = REACH;
    this.previewMaterial = new MeshStandardMaterial({
      transparent: true,
      opacity: 0.8,
      depthWrite: false,
      roughness: 0.45,
      metalness: 0,
    });
    this.preview = new Mesh(packGeometry('box'), this.previewMaterial);
    this.preview.visible = false;
    this.preview.name = 'placement-preview';
    this.preview.renderOrder = 4;
    deps.world.scene.add(this.preview);
  }

  /** Runs once per rendered frame, after the camera has been positioned. */
  update(dt: number): void {
    const { camera, input, carry, cageContents, hud } = this.deps;

    this.raycaster.setFromCamera(this.screenCentre, camera);
    hud.setCarried(carry.skus);

    // Consumed every frame so a scroll while nowhere near the cage does not
    // queue up and fire later.
    const wheel = input.consumeWheel();

    // --- Taking from the cage -------------------------------------------------
    // Taking does not require aiming at the cage. The cage is towed behind the
    // player, so demanding they turn their back on the shelf every two items
    // would make the loop miserable. Within reach, `E` takes the selected
    // product; the wheel changes the selection.
    const contents = this.isCageInReach() ? cageContents.distinctSkus() : [];

    if (contents.length > 0) {
      this.cycleSelection(wheel, input, contents.length);

      const selected = contents[Math.min(this.selectedIndex, contents.length - 1)];
      if (selected && !carry.isFull && input.wasPressed('KeyE')) {
        if (carry.add(selected.skuId)) cageContents.takeSku(selected.skuId);
      }
    } else {
      this.selectedIndex = 0;
    }

    // The shelf prompt wins when both are available: if you are looking at a
    // slot, that is what you are trying to do.
    const slotTarget = this.pickSlot();
    if (slotTarget) {
      this.updatePlacement(slotTarget, dt, hud);
      return;
    }

    if (contents.length > 0) {
      this.showCagePrompt(contents, hud);
      this.clearPreview();
      this.resetHold();
      return;
    }

    hud.hide();
    this.clearPreview();
    this.resetHold();
  }

  private updatePlacement(
    target: { picker: SlotPicker; point: Vector3 },
    dt: number,
    hud: PromptHud,
  ): void {
    const { input, carry } = this.deps;
    const { slot, anchor } = target.picker;
    const wanted = getSku(slot.skuId);
    const facing = this.nearestEmptyFacing(slot, anchor, target.point);
    const hasMatch = carry.skus.includes(slot.skuId);

    if (facing < 0) {
      hud.show(`${wanted.name} — shelf full`, 'bad');
      this.clearPreview();
      this.resetHold();
      return;
    }

    this.showPreview(slot, facing, hasMatch ? GREEN : RED);

    if (!hasMatch) {
      hud.show(
        carry.isEmpty
          ? `Needs ${wanted.brand} ${wanted.name}`
          : `Wrong product — this slot needs ${wanted.name}`,
        'bad',
      );
      this.resetHold();
      return;
    }

    if (!input.isMouseDown(0)) {
      hud.show(`Hold left mouse — place ${wanted.name}`, 'good');
      this.resetHold();
      return;
    }

    // Holding. Progress resets if the player slides to a different slot, so
    // you cannot drag the reticle around and bank progress across slots.
    if (this.holdSlotId !== slot.id) {
      this.holdSlotId = slot.id;
      this.holdProgress = 0;
    }
    this.holdProgress += dt / PLACE_TIME;

    if (this.holdProgress >= 1) {
      this.commit(slot, facing);
    } else {
      hud.show(`Placing ${wanted.name}…`, 'good', this.holdProgress);
    }
  }

  private commit(slot: PlanogramSlot, facingIndex: number): void {
    const { carry, world } = this.deps;

    if (!world.shelfStock.placeFacing(slot, facingIndex)) {
      // Should not happen: capacity is preallocated from the same planogram.
      console.warn(`[interaction] no stock instance left for slot ${slot.id}`);
      this.resetHold();
      return;
    }

    slot.taken[facingIndex] = true;
    slot.filled += 1;
    world.stockPreview.hideFacing(slot.id, facingIndex);
    carry.takeMatching(slot.skuId);

    this.placed += 1;
    this.clearPreview();
    this.resetHold();
  }

  /** True when the player is standing close enough to reach into the cage. */
  private isCageInReach(): boolean {
    const cage = this.deps.cage.position;
    const eye = this.deps.camera.position;
    const dx = cage.x - eye.x;
    const dz = cage.z - eye.z;
    return Math.hypot(dx, dz) <= CAGE_REACH;
  }

  /**
   * Changes the selected cage product. The wheel cycles; the number keys pick
   * directly, which is faster once you know what is in the cage.
   */
  private cycleSelection(wheel: number, input: Input, count: number): void {
    for (let index = 0; index < Math.min(count, 9); index += 1) {
      if (input.wasPressed(`Digit${index + 1}`)) {
        this.selectedIndex = index;
        return;
      }
    }

    const step = wheel > 0 ? 1 : wheel < 0 ? -1 : 0;
    if (step === 0) {
      if (this.selectedIndex >= count) this.selectedIndex = 0;
      return;
    }

    this.selectedIndex = (this.selectedIndex + step + count) % count;
  }

  private showCagePrompt(
    contents: readonly { skuId: SkuId; count: number }[],
    hud: PromptHud,
  ): void {
    const { carry } = this.deps;
    const selected = contents[Math.min(this.selectedIndex, contents.length - 1)];
    if (!selected) return;

    if (carry.isFull) {
      hud.show('Hands full — hold left mouse to place', 'bad');
      return;
    }

    const sku = getSku(selected.skuId);
    const hint = contents.length > 1 ? ' · scroll for other products' : '';
    hud.show(`E — take ${sku.brand} ${sku.name} (${selected.count} left)${hint}`, 'info');
  }

  private pickSlot(): { picker: SlotPicker; point: Vector3 } | null {
    const meshes = this.deps.world.pickerMeshes;
    if (meshes.length === 0) return null;

    const hit = this.raycaster.intersectObjects(meshes, false)[0];
    if (!hit) return null;

    const picker = hit.object.userData.slotPicker as SlotPicker | undefined;
    if (!picker) return null;

    return { picker, point: hit.point };
  }

  /**
   * Which empty facing is closest to where the player is pointing.
   *
   * Without this the product would always land at one end of a two-metre run,
   * which reads as "I aimed there and it went somewhere else". Returns -1 when
   * the slot has no room left.
   */
  private nearestEmptyFacing(slot: PlanogramSlot, anchor: SlotAnchor, point: Vector3): number {
    const pitch = anchor.bayWidth / slot.capacity;
    const run = new Vector3(1, 0, 0).applyQuaternion(
      new Quaternion().setFromAxisAngle(UP, anchor.yaw),
    );
    const along = point.clone().sub(anchor.position).dot(run);

    // Invert `facingOffset`: along = (i - (capacity-1)/2) * pitch.
    const ideal = Math.round(along / pitch + (slot.capacity - 1) / 2);

    let best = -1;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (let index = 0; index < slot.capacity; index += 1) {
      if (slot.taken[index] === true) continue;
      const distance = Math.abs(index - ideal);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = index;
      }
    }
    return best;
  }

  /** Shows a tinted copy of the held pack where it would land. */
  private showPreview(slot: PlanogramSlot, facingIndex: number, tint: Color): void {
    const transform = this.deps.world.shelfStock.facingTransform(slot, facingIndex);
    if (!transform) {
      this.clearPreview();
      return;
    }

    const sku = getSku(slot.skuId);
    if (this.previewSku !== sku.id) {
      this.preview.geometry = packGeometry(sku.shape);
      this.previewSku = sku.id;
    }

    this.preview.position.copy(transform.position);
    this.preview.quaternion.copy(transform.quaternion);
    this.preview.scale.copy(transform.scale);
    this.previewMaterial.color.copy(tint);
    this.preview.visible = true;
  }

  private clearPreview(): void {
    this.preview.visible = false;
  }

  private resetHold(): void {
    this.holdProgress = 0;
    this.holdSlotId = null;
  }
}
