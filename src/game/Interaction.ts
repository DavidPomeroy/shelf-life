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
import { HEIGHT } from '../world/RollCage';
import type { RollCage } from '../world/RollCage';
import type { SlotAnchor } from '../world/ShelfUnit';
import { packGeometry } from '../world/StockPreview';
import type { SlotPicker, World } from '../world/World';
import type { Carry } from './Carry';
import type { PlanogramSlot } from './Planogram';
import type { Scoring } from './Scoring';
import type { PromptHud } from '../ui/PromptHud';
import type { Audio } from '../core/audio';

/** How far the player can reach to take or place. */
const REACH = 2.8;
/** Horizontal distance within which the cage can be reached into. */
const CAGE_REACH = 2.2;
/** Seconds of holding the place button to commit. This *is* the game's cost. */
const PLACE_TIME = 0.5;
/** Seconds of holding pick to lift a pack back off the shelf. */
const PICK_TIME = 0.6;
/** Stand-in for a slot id when the aimed target is the overstock cage. */
const OVERSTOCK_HOLD_ID = '@overstock';
/** Hold-id prefix, so a pick on one slot cannot bank progress on another. */
const PICK_HOLD_ID = '@pick';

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
  readonly scoring: Scoring;
  readonly audio: Audio;
  /** Prompts name the buttons the player actually has in their hands. */
  readonly touch: boolean;
}

/** What the crosshair is on. */
type Target =
  | { kind: 'slot'; picker: SlotPicker; point: Vector3 }
  | { kind: 'overstock'; point: Vector3 };

/**
 * The core verb: take stock out of the cage, put it on the shelf.
 *
 * Placement is deliberately a *held* action rather than a click. Time is the
 * only real cost in this game, so the cost of filling a slot has to be
 * time-in-the-world, not time-spent-clicking.
 *
 * Putting the wrong product on a shelf is allowed. It costs a point and it
 * occupies a facing, which is a real consequence; refusing the action would be a
 * cheaper lesson and a less interesting one.
 */
export class Interaction {
  private readonly raycaster = new Raycaster();
  private readonly screenCentre = new Vector2(0, 0);
  private readonly preview: Mesh;
  private readonly previewMaterial: MeshStandardMaterial;

  private previewSku: SkuId | null = null;
  private holdProgress = 0;
  private holdTargetId: string | null = null;
  /** Index into the cage's distinct products. */
  private selectedIndex = 0;
  /** Cage grab state: true while the player is dragging the cage with LMB. */
  private isGrabbing = false;
  /** Distance from camera to cage when the grab started. */
  private grabDistance = 0;
  /** World point the cage is being dragged towards. */
  private readonly grabTarget = new Vector3();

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
        if (carry.add(selected.skuId)) {
          cageContents.takeSku(selected.skuId);
          this.deps.audio.playTakeStock();
        }
      }
    } else {
      this.selectedIndex = 0;
    }

    // --- Grabbing the cage ----------------------------------------------------
    // Point at the cage and hold LMB to drag it around. Takes priority over
    // placement and overstock, so nothing else happens while dragging.
    if (this.updateGrab(hud)) return;

    const target = this.pickTarget();

    // Aiming at a shelf or the overstock cage wins over the cage prompt: if you
    // are looking at something, that is what you are trying to do.
    if (target?.kind === 'slot') {
      // Holding pick overrides placing: you are reaching for a pack, not for a
      // gap between packs.
      if (input.isDown('KeyF')) {
        this.updatePick(target, dt, hud);
        return;
      }

      this.updatePlacement(target, dt, hud);
      return;
    }

    if (target?.kind === 'overstock') {
      this.updateOverstock(dt, hud);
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
      hud.show(`${wanted.name} — shelf full · hold ${this.pickCta} to pick one up`, 'info');
      this.clearPreview();
      this.resetHold();
      return;
    }

    // Red now means "this will cost you", not "you cannot do this".
    this.showPreview(slot, facing, hasMatch ? GREEN : RED);

    if (carry.isEmpty) {
      hud.show(`This slot needs ${wanted.brand} ${wanted.name}`, 'info');
      this.resetHold();
      return;
    }

    if (!input.isMouseDown(0)) {
      hud.show(
        hasMatch
          ? `${this.holdCta} — place ${wanted.name}`
          : `Wrong product — this slot needs ${wanted.name}`,
        hasMatch ? 'good' : 'bad',
      );
      this.resetHold();
      return;
    }

    // Holding. Progress resets if the player slides to a different slot, so
    // you cannot drag the reticle around and bank progress across slots.
    if (this.holdTargetId !== slot.id) {
      this.holdTargetId = slot.id;
      this.holdProgress = 0;
    }
    this.holdProgress += dt / PLACE_TIME;

    if (this.holdProgress >= 1) {
      this.commit(slot, facing, hasMatch);
    } else {
      hud.show(
        hasMatch ? `Placing ${wanted.name}…` : 'Placing the wrong product…',
        hasMatch ? 'good' : 'bad',
        this.holdProgress,
      );
    }
  }

  private commit(slot: PlanogramSlot, facingIndex: number, hasMatch: boolean): void {
    const { carry, world, scoring, hud } = this.deps;

    // The matching product if we have it, otherwise whatever is on top: a
    // deliberate mistake, not an accident of hand order.
    const placedSku = carry.takeForSlot(slot.skuId);
    if (!placedSku) {
      this.resetHold();
      return;
    }

    if (!world.shelfStock.placePack(placedSku, slot, facingIndex)) {
      // Should not happen: each shape is preallocated to every facing in the shop.
      console.warn(`[interaction] no stock instance left for ${placedSku}`);
      carry.add(placedSku);
      this.resetHold();
      return;
    }

    slot.taken[facingIndex] = true;
    slot.contents[facingIndex] = placedSku;
    slot.filled += 1;
    world.stockPreview.hideFacing(slot.id, facingIndex);

    const placed = getSku(placedSku);
    scoring.place(slot.skuId, placedSku);

    // Slot and bay completions are detected here because this is the only place
    // that knows which slot was just filled. `filled` only ever increases, so
    // each of these fires exactly once.
    const slotFull = slot.filled >= slot.capacity;
    const bayFull = slotFull && this.isBayFull(slot);
    let callout = '';

    if (slotFull) {
      callout += ` · slot full +${scoring.slotComplete()}`;
      this.deps.audio.playSlotComplete(scoring.summary.slotsCompleted - 1);
    }
    if (bayFull) {
      callout += ` · bay ${slot.bayId} full +${scoring.bayComplete()}`;
      this.deps.audio.playBayComplete();
    }

    // Disarm before the feedback: the hold is spent. If audio or the HUD threw,
    // leaving it charged would place the next held item on the following frame.
    this.clearPreview();
    this.resetHold();

    if (hasMatch) this.deps.audio.playPlaceCorrect();
    else this.deps.audio.playPlaceWrong();

    hud.show(
      `${hasMatch ? '+1' : '-1'} — ${placed.name}${callout}`,
      hasMatch ? 'good' : 'bad',
    );
  }

  /** True when every slot on the shelf it belongs to is full. */
  private isBayFull(slot: PlanogramSlot): boolean {
    const bay = this.deps.world.planogram.bayById.get(slot.bayId);
    if (!bay) return false;
    return bay.slots.every((entry) => entry.filled >= entry.capacity);
  }

  /**
   * Reaching for a pack that is already on the shelf.
   *
   * Held like placing, and for the same reason: the loop's only real cost is
   * time. This is how a mistake gets fixed without a facing being held hostage
   * for the rest of the shift, and how a pack gets moved after a re-think.
   */
  private updatePick(
    target: { picker: SlotPicker; point: Vector3 },
    dt: number,
    hud: PromptHud,
  ): void {
    const { carry } = this.deps;
    const { slot, anchor } = target.picker;

    const facing = this.nearestFilledFacing(slot, anchor, target.point);
    const skuId = facing >= 0 ? slot.contents[facing] : null;
    if (!skuId) {
      hud.show('Nothing here to pick up', 'info');
      this.clearPreview();
      this.resetHold();
      return;
    }

    if (carry.isFull) {
      hud.show('Hands full — put one down first', 'bad');
      this.clearPreview();
      this.resetHold();
      return;
    }

    this.clearPreview();

    // Progress is per slot: sliding to another slot starts the pull again.
    const holdId = `${PICK_HOLD_ID}:${slot.id}`;
    if (this.holdTargetId !== holdId) {
      this.holdTargetId = holdId;
      this.holdProgress = 0;
    }
    this.holdProgress += dt / PICK_TIME;

    const sku = getSku(skuId);
    if (this.holdProgress >= 1) {
      this.commitPick(slot, facing, skuId);
      return;
    }

    hud.show(`Hold ${this.pickCta} — pick up ${sku.name}`, 'info', this.holdProgress);
  }

  private commitPick(slot: PlanogramSlot, facingIndex: number, skuId: SkuId): void {
    const { carry, world, scoring, hud } = this.deps;

    if (!carry.add(skuId)) {
      this.resetHold();
      return;
    }

    // Record the completions before the shelf changes: both are about to end.
    const wasFull = slot.filled >= slot.capacity;
    const bay = world.planogram.bayById.get(slot.bayId);
    const bayWasFull =
      bay !== undefined && bay.slots.every((entry) => entry.filled >= entry.capacity);

    slot.contents[facingIndex] = null;
    slot.taken[facingIndex] = false;
    slot.filled = Math.max(0, slot.filled - 1);

    world.shelfStock.removePack(skuId);
    world.stockPreview.showFacing(slot.id, facingIndex);

    // The pack's points go back with it, and so do the completions it was part
    // of: a pick and a re-place must be worth nothing, and a fixed mistake must
    // stop counting against accuracy.
    scoring.undoPlace(slot.skuId, skuId);
    if (wasFull) scoring.slotIncomplete();
    if (bayWasFull) scoring.bayIncomplete();

    this.deps.audio.playTakeStock();
    this.resetHold();

    hud.show(`Picked up ${getSku(skuId).name}`, 'info');
  }

  /** How a prompt names the button that lifts a pack back off the shelf. */
  private get pickCta(): string {
    return this.touch ? 'Pick' : 'F';
  }

  /** Standing at the overstock cage with something to put down. */
  private updateOverstock(dt: number, hud: PromptHud): void {
    const { input, carry, world, scoring } = this.deps;
    this.clearPreview();

    if (carry.isEmpty) {
      hud.show('Overstock — nothing in hand', 'info');
      this.resetHold();
      return;
    }

    const top = carry.peek();
    if (!top) return;
    const sku = getSku(top);

    if (!input.isMouseDown(0)) {
      hud.show(`${this.holdCta} — put ${sku.name} in overstock`, 'info');
      this.resetHold();
      return;
    }

    if (this.holdTargetId !== OVERSTOCK_HOLD_ID) {
      this.holdTargetId = OVERSTOCK_HOLD_ID;
      this.holdProgress = 0;
    }
    this.holdProgress += dt / PLACE_TIME;

    if (this.holdProgress >= 1) {
      const taken = carry.takeTop();
      // Spend the hold before depositing: one hold deposits exactly one pack,
      // even if the audio or the overstock cage fails mid-way.
      this.resetHold();
      if (taken) {
        world.overstock.deposit(taken);
        scoring.overstock();
        this.deps.audio.playDepositOverstock();
      }
    } else {
      hud.show(`Overstocking ${sku.name}…`, 'info', this.holdProgress);
    }
  }

  /**
   * Point at the cage and hold LMB to drag it around.
   *
   * Returns true when the cage is being grabbed, in which case placement and
   * overstock must be skipped. The cage is pulled towards a point at the same
   * distance in front of the camera it had when the grab started.
   */
  private updateGrab(hud: PromptHud): boolean {
    const { camera, input, cage } = this.deps;

    // Keep the picker's transform current for raycasting.
    cage.picker.updateMatrixWorld();

    const cageHit = this.raycaster.intersectObjects([cage.picker], false)[0];

    // Start grabbing: crosshair on cage + LMB down.
    if (!this.isGrabbing && cageHit && input.isMouseDown(0)) {
      this.isGrabbing = true;
      const eye = camera.position;
      const cagePos = cage.position;
      this.grabDistance = eye.distanceTo(cagePos);
    }

    if (this.isGrabbing) {
      // Release on mouse up.
      if (!input.isMouseDown(0)) {
        this.stopGrab();
        return false;
      }

      // Target: point at grabDistance in front of the camera, at cage height.
      const forward = new Vector3();
      camera.getWorldDirection(forward);
      const eye = camera.position;
      this.grabTarget.copy(eye).add(forward.multiplyScalar(this.grabDistance));
      this.grabTarget.y = cage.position.y;

      // Pull the cage towards the target.
      const cagePos = cage.position;
      const dir = this.grabTarget.clone().sub(cagePos);
      const distance = dir.length();
      if (distance > 0.05) {
        dir.normalize();
        const speed = Math.min(distance * 8, 6);
        cage.body.setLinvel({ x: dir.x * speed, y: 0, z: dir.z * speed }, true);
        this.deps.audio.playCageRoll(speed);
      }

      // Clamp Y to floor height: gravity is applied by physics.step between our
      // velocity sets, which would otherwise make the cage sink a fraction each
      // frame until it's partway through the floor.
      cage.body.setTranslation(
        { x: cagePos.x, y: HEIGHT / 2 + 0.05, z: cagePos.z },
        true,
      );

      hud.show(this.touch ? 'Hold Place to drag the cage' : 'Drag the cage', 'info');
      this.clearPreview();
      this.resetHold();
      return true;
    }

    return false;
  }

  private stopGrab(): void {
    this.isGrabbing = false;
    this.deps.cage.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.deps.audio.stopCageRoll();
    this.resetHold();
  }

  /** What the crosshair is on: a shelf slot, the overstock cage, or nothing. */
  private pickTarget(): Target | null {
    const meshes = this.deps.world.pickerMeshes;
    if (meshes.length === 0) return null;

    const hit = this.raycaster.intersectObjects(meshes, false)[0];
    if (!hit) return null;

    const picker = hit.object.userData.slotPicker as SlotPicker | undefined;
    if (picker) return { kind: 'slot', picker, point: hit.point };

    if (hit.object.userData.overstock === true) {
      return { kind: 'overstock', point: hit.point };
    }

    return null;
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
      hud.show(`Hands full — ${this.holdCta.toLowerCase()} to place`, 'bad');
      return;
    }

    const sku = getSku(selected.skuId);
    const hint =
      contents.length > 1
        ? this.touch
          ? ' · tap a chip for another'
          : ' · scroll for other products'
        : '';
    hud.show(
      `${this.takeCta} — take ${sku.brand} ${sku.name} (${selected.count} left)${hint}`,
      'info',
    );
  }

  /** True when prompts should name touch buttons rather than keys. */
  private get touch(): boolean {
    return this.deps.touch;
  }

  /** How a prompt names the button that commits a placement. */
  private get holdCta(): string {
    return this.touch ? 'Hold Place' : 'Hold left mouse';
  }

  /** How a prompt names the button that takes stock. */
  private get takeCta(): string {
    return this.touch ? 'Tap Take' : 'E';
  }

  /** Which cage product is selected. The touch chips read this. */
  get selected(): number {
    return this.selectedIndex;
  }

  /**
   * Selects a cage product by index. The touch strip uses this; the wheel still
   * cycles. `update` clamps the index against the cage's contents, so an index
   * left over from a previous run cannot select nothing.
   */
  selectCageProduct(index: number): void {
    if (!Number.isFinite(index)) return;
    this.selectedIndex = Math.max(0, Math.floor(index));
  }

  /**
   * Which facing the crosshair is nearest to, as a slot index.
   *
   * Inverting `facingOffset`: along = (i - (capacity-1)/2) * pitch.
   */
  private idealFacing(slot: PlanogramSlot, anchor: SlotAnchor, point: Vector3): number {
    const pitch = anchor.bayWidth / slot.capacity;
    const run = new Vector3(1, 0, 0).applyQuaternion(
      new Quaternion().setFromAxisAngle(UP, anchor.yaw),
    );
    const along = point.clone().sub(anchor.position).dot(run);
    return Math.round(along / pitch + (slot.capacity - 1) / 2);
  }

  /**
   * Which empty facing is closest to where the player is pointing.
   *
   * Without this the product would always land at one end of a two-metre run,
   * which reads as "I aimed there and it went somewhere else". Returns -1 when
   * the slot has no room left.
   */
  private nearestEmptyFacing(slot: PlanogramSlot, anchor: SlotAnchor, point: Vector3): number {
    const ideal = this.idealFacing(slot, anchor, point);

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

  /**
   * Which occupied facing is closest to the crosshair. The mirror of
   * `nearestEmptyFacing`: you pick up the pack you are looking at, not the last
   * one the slot happened to take.
   */
  private nearestFilledFacing(slot: PlanogramSlot, anchor: SlotAnchor, point: Vector3): number {
    const ideal = this.idealFacing(slot, anchor, point);

    let best = -1;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (let index = 0; index < slot.capacity; index += 1) {
      if (!slot.contents[index]) continue;
      const distance = Math.abs(index - ideal);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = index;
      }
    }
    return best;
  }

  /** Shows a tinted copy of the pack where it would land. */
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
    this.holdTargetId = null;
  }
}
