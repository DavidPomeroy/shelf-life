import { CylinderGeometry, Group, MathUtils, Mesh, PlaneGeometry, Vector3 } from 'three';
import { addBox } from './build';
import type { ShopMaterials } from './materials';

/** Cage footprint and height, in metres. */
const WIDTH = 0.86;
const DEPTH = 0.76;
const HEIGHT = 1.72;
const TUBE = 0.045;
const BASE_Y = 0.14;

/** How far behind the player the cage trails. */
const TOW_DISTANCE = 1.15;
/** Damping lambdas for the tow. Lower = the cage lags further behind. */
const POSITION_LAMBDA = 7;
const ROTATION_LAMBDA = 5;

const WHEEL_RADIUS = 0.055;
const WHEEL_THICKNESS = 0.045;

/**
 * The roll cage of stock.
 *
 * For now it is towed: it damps towards a point behind the player and turns to
 * match their heading. That is deliberate -- it makes "where the stock is"
 * matter without any physics tuning, and it cannot get stuck because it has no
 * collider yet. Milestone 5 replaces this with a real constrained body.
 */
export class RollCage {
  readonly group = new Group();

  private readonly anchored = new Vector3();
  private heading = 0;

  constructor(materials: ShopMaterials) {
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

    // Cardboard stock inside, so the cage reads as "full of product".
    const stockBoxes: Array<[number, number, number, number, number, number]> = [
      [0.5, 0.34, 0.44, -0.12, BASE_Y + 0.19, -0.1],
      [0.46, 0.3, 0.4, 0.14, BASE_Y + 0.36 + 0.15, 0.12],
      [0.4, 0.26, 0.36, -0.06, BASE_Y + 0.56 + 0.13, 0.1],
    ];
    for (const [w, h, d, x, y, z] of stockBoxes) {
      addBox(this.group, materials.cardboard, [w, h, d], [x, y, z], {
        rotateY: (x + z) * 0.6,
      });
    }
  }

  /** World position of the cage's centre on the floor. */
  get position(): Vector3 {
    return this.anchored.clone();
  }

  /**
   * Damp the cage towards a trail position behind the player.
   *
   * @param target Player capsule centre.
   * @param yaw Player heading.
   * @param dt Fixed timestep.
   */
  updateTow(target: Vector3, yaw: number, dt: number): void {
    // Forward is (-sin, -cos); trailing point is behind the player.
    const desiredX = target.x + Math.sin(yaw) * TOW_DISTANCE;
    const desiredZ = target.z + Math.cos(yaw) * TOW_DISTANCE;

    this.anchored.x = MathUtils.damp(this.anchored.x, desiredX, POSITION_LAMBDA, dt);
    this.anchored.z = MathUtils.damp(this.anchored.z, desiredZ, POSITION_LAMBDA, dt);
    this.anchored.y = 0;

    const yawDelta = Math.atan2(Math.sin(yaw - this.heading), Math.cos(yaw - this.heading));
    this.heading += yawDelta * (1 - Math.exp(-ROTATION_LAMBDA * dt));

    this.group.position.copy(this.anchored);
    this.group.rotation.y = this.heading;
  }

  /** Snap the cage straight to its trail position, e.g. after a teleport. */
  reset(target: Vector3, yaw: number): void {
    this.anchored.set(target.x + Math.sin(yaw) * TOW_DISTANCE, 0, target.z + Math.cos(yaw) * TOW_DISTANCE);
    this.heading = yaw;
    this.group.position.copy(this.anchored);
    this.group.rotation.y = this.heading;
  }
}
