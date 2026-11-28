import RAPIER from '@dimforge/rapier3d-compat';
import { FIXED_STEP, GRAVITY_Y } from './constants';

/** Axis-aligned box in world space, described by centre and half-extents. */
export interface BoxShape {
  readonly center: { x: number; y: number; z: number };
  readonly half: { x: number; y: number; z: number };
}

let initPromise: Promise<void> | null = null;

/**
 * Rapier ships as WebAssembly. The `-compat` build inlines the wasm as base64,
 * so there is no extra fetch, no bundler plugin, and no COOP/COEP headers
 * needed on the host. The cost is a slightly larger bundle; worth it.
 */
export function initPhysics(): Promise<void> {
  initPromise ??= RAPIER.init();
  return initPromise;
}

export { RAPIER };

/**
 * Thin wrapper over a Rapier world. Court-keeping only -- gameplay bodies are
 * created by the modules that own them (Player, RollCage, ...).
 */
export class Physics {
  readonly world: RAPIER.World;

  constructor() {
    this.world = new RAPIER.World({ x: 0, y: GRAVITY_Y, z: 0 });
    this.world.timestep = FIXED_STEP;
  }

  step(): void {
    this.world.step();
  }

  /**
   * Adds an immovable box. Used for the floor, walls and shelving: all of it is
   * static, so one fixed body per collider is fine.
   */
  addStaticBox(shape: BoxShape, friction = 0.9): RAPIER.Collider {
    const { center, half } = shape;
    const bodyDesc = RAPIER.RigidBodyDesc.fixed().setTranslation(
      center.x,
      center.y,
      center.z,
    );
    const body = this.world.createRigidBody(bodyDesc);
    const colliderDesc = RAPIER.ColliderDesc.cuboid(half.x, half.y, half.z).setFriction(
      friction,
    );
    return this.world.createCollider(colliderDesc, body);
  }
}
