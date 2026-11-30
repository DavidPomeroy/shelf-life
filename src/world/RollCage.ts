import {
  BoxGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  Vector3,
} from 'three';
import { RAPIER, type Physics } from '../core/Physics';
import { addBox } from './build';
import type { ShopMaterials } from './materials';

/** Cage footprint and height, in metres. */
export const HEIGHT = 1.72;
const WIDTH = 0.86;
const DEPTH = 0.76;
const TUBE = 0.045;
const BASE_Y = 0.14;

/** How far behind the player the cage parks after a teleport. */
const TOW_DISTANCE = 1.15;

const WHEEL_RADIUS = 0.055;
const WHEEL_THICKNESS = 0.045;

/**
 * The roll cage of stock.
 *
 * It is now a dynamic Rapier body with a box collider: the player pushes it
 * around, it collides with shelves and walls, and wherever you leave it is
 * where it stays. That finally makes the two-item carry limit bite -- you
 * have to physically maneuver the cage to restock, not just walk near it.
 */
export class RollCage {
  readonly group = new Group();
  readonly body: RAPIER.RigidBody;
  /** Raycast target matching the cage's collision bounds. Not added to the scene. */
  readonly picker: Mesh;

  constructor(physics: Physics, materials: ShopMaterials) {
    this.group.name = 'roll-cage';

    const halfW = WIDTH / 2;
    const halfD = DEPTH / 2;
    const topY = HEIGHT - TUBE / 2;

    // Vertical corner posts.
    for (const sx of [-1, 1] as const) {
      for (const sz of [-1, 1] as const) {
        addBox(this.group, materials.cageMetal, [TUBE, HEIGHT, TUBE], [
          sx * (halfW - TUBE / 2),
          HEIGHT / 2,
          sz * (halfD - TUBE / 2),
        ]);
      }
    }

    // Horizontal rails at the top and at the base.
    for (const y of [BASE_Y, topY]) {
      for (const sz of [-1, 1] as const) {
        addBox(this.group, materials.cageMetal, [WIDTH, TUBE, TUBE], [0, y, sz * (halfD - TUBE / 2)]);
      }
      for (const sx of [-1, 1] as const) {
        addBox(this.group, materials.cageMetal, [TUBE, TUBE, DEPTH], [sx * (halfW - TUBE / 2), y, 0]);
      }
    }

    // Base deck.
    addBox(this.group, materials.cageMetal, [WIDTH - 0.02, 0.03, DEPTH - 0.02], [0, BASE_Y, 0]);

    // Wire-mesh sides. Aligned to face outwards along each axis.
    const panelHeight = topY - BASE_Y;
    const panelY = BASE_Y + panelHeight / 2;

    const sideMaterials = materials.cageMesh;
    for (const sx of [-1, 1] as const) {
      const panel = new Mesh(new PlaneGeometry(DEPTH, panelHeight), sideMaterials);
      panel.position.set(sx * halfW, panelY, 0);
      panel.rotation.y = sx > 0 ? Math.PI / 2 : -Math.PI / 2;
      this.group.add(panel);
    }
    for (const sz of [-1, 1] as const) {
      const panel = new Mesh(new PlaneGeometry(WIDTH, panelHeight), sideMaterials);
      panel.position.set(0, panelY, sz * halfD);
      panel.rotation.y = sz > 0 ? 0 : Math.PI;
      this.group.add(panel);
    }

    // Castors.
    const wheelGeometry = new CylinderGeometry(WHEEL_RADIUS, WHEEL_RADIUS, WHEEL_THICKNESS, 12);
    for (const sx of [-1, 1] as const) {
      for (const sz of [-1, 1] as const) {
        const wheel = new Mesh(wheelGeometry, materials.cageMetal);
        wheel.rotation.z = Math.PI / 2;
        wheel.position.set(sx * (halfW - 0.1), WHEEL_RADIUS, sz * (halfD - 0.1));
        wheel.castShadow = true;
        this.group.add(wheel);
      }
    }

    // Cardboard liner in the base of the cage. The stock itself is added by
    // CageContents, which lays out a visible sample of the packs it holds.
    addBox(
      this.group,
      materials.cardboard,
      [WIDTH - 0.06, 0.012, DEPTH - 0.06],
      [0, BASE_Y + 0.02, 0],
      { castShadow: false },
    );

    // --- Physics body -------------------------------------------------------
    // A dynamic, heavy cart the player pushes around. It rests on the floor
    // and collides with shelves and walls, so where you leave it matters.
    this.body = physics.world.createRigidBody(
      // Start a small margin above the floor so Rapier establishes a stable
      // contact instead of starting in a zero-gap penetration edge case.
      RAPIER.RigidBodyDesc.dynamic().setTranslation(0, HEIGHT / 2 + 0.05, 0),
    );
    this.body.setLinearDamping(0.5);
    this.body.setAngularDamping(0.8);

    physics.world.createCollider(
      RAPIER.ColliderDesc.cuboid(WIDTH / 2, HEIGHT / 2, DEPTH / 2)
        .setFriction(0.8)
        .setDensity(25),
      this.body,
    );

    // Raycast target: a box matching the collider, so the player can aim at
    // the cage to grab it. Not added to the scene; synced each fixed step.
    this.picker = new Mesh(
      new BoxGeometry(WIDTH, HEIGHT, DEPTH),
      new MeshBasicMaterial(),
    );
    this.picker.name = 'cage-picker';
  }

  /** World position of the cage's centre. */
  get position(): Vector3 {
    const t = this.body.translation();
    return new Vector3(t.x, t.y, t.z);
  }

  /** Sync the Three.js visual group from the physics body. Call each fixed step. */
  syncVisual(): void {
    const t = this.body.translation();
    const rot = this.body.rotation();
    this.group.position.set(t.x, t.y - HEIGHT / 2, t.z);

    const { x, y, z, w } = rot;
    const yaw = Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z));
    this.group.rotation.y = yaw;

    // Keep the raycast picker at the body's centre.
    this.picker.position.set(t.x, t.y, t.z);
    this.picker.rotation.y = yaw;
  }

  /** Snap the cage straight to a world position, e.g. after a teleport. */
  reset(target: Vector3, yaw: number): void {
    const x = target.x + Math.sin(yaw) * TOW_DISTANCE;
    const z = target.z + Math.cos(yaw) * TOW_DISTANCE;
    this.body.setTranslation({ x, y: HEIGHT / 2 + 0.05, z }, true);
    this.body.setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.syncVisual();
  }
}
