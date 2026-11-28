import { MathUtils, Vector3, type PerspectiveCamera } from 'three';
import { GRAVITY_Y } from '../core/constants';
import type { Input } from '../core/Input';
import { RAPIER, type Physics } from '../core/Physics';

/** Collision capsule: total standing height is 2 * (halfHeight + radius). */
const RADIUS = 0.32;
const HALF_HEIGHT = 0.55;

/** Camera height above the floor when standing. */
const EYE_HEIGHT = 1.62;
/** Offset from the capsule centre to the eye. */
const EYE_OFFSET = EYE_HEIGHT - (HALF_HEIGHT + RADIUS);

const WALK_SPEED = 3.3;
const RUN_SPEED = 5.2;
/** Exponential-damping lambdas: higher = snappier. */
const GROUND_DAMPING = 16;
const AIR_DAMPING = 3.5;
const JUMP_SPEED = 5.6;

const LOOK_SENSITIVITY = 0.0022;
const MAX_PITCH = Math.PI / 2 - 0.02;

const BOB_AMPLITUDE = 0.026;
const BOB_FREQUENCY = 9.5;

/** Terminal fall speed, so a long drop cannot tunnel through the floor. */
const MAX_FALL_SPEED = 45;

/**
 * First-person player.
 *
 * The body is a kinematic capsule driven by Rapier's character controller,
 * which handles move-and-slide, steps and ground snapping. The physics engine
 * never integrates the player: we compute the movement ourselves and hand
 * Rapier the desired translation each fixed step.
 */
export class Player {
  /** Debug toggle, wired to the debug panel. */
  headBob = true;

  yaw: number;
  pitch = 0;

  private readonly body: RAPIER.RigidBody;
  private readonly collider: RAPIER.Collider;
  private readonly controller: RAPIER.KinematicCharacterController;

  private velocityX = 0;
  private velocityY = 0;
  private velocityZ = 0;
  private grounded = false;
  private jumpLatch = false;

  private bobPhase = 0;
  private bobOffset = 0;

  constructor(physics: Physics, spawn: Vector3, yaw: number) {
    this.yaw = yaw;

    this.body = physics.world.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(spawn.x, spawn.y, spawn.z),
    );

    this.collider = physics.world.createCollider(
      RAPIER.ColliderDesc.capsule(HALF_HEIGHT, RADIUS).setFriction(0.15),
      this.body,
    );

    this.controller = physics.world.createCharacterController(0.02);
    this.controller.setUp({ x: 0, y: 1, z: 0 });
    this.controller.enableAutostep(0.3, 0.15, true);
    this.controller.enableSnapToGround(0.4);
    this.controller.setMaxSlopeClimbAngle(45 * MathUtils.DEG2RAD);
    this.controller.setMinSlopeSlideAngle(35 * MathUtils.DEG2RAD);
    this.controller.setApplyImpulsesToDynamicBodies(true);
    this.controller.setCharacterMass(75);
  }

  /** Current capsule centre in world space. */
  get position(): Vector3 {
    const t = this.body.translation();
    return new Vector3(t.x, t.y, t.z);
  }

  get isGrounded(): boolean {
    return this.grounded;
  }

  /** Horizontal speed in metres per second. */
  get speed(): number {
    return Math.hypot(this.velocityX, this.velocityZ);
  }

  /** One fixed simulation step. Call before `physics.step()`. */
  update(dt: number, input: Input): void {
    this.applyLook(input);

    const axis = input.axis();
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);

    // With yaw = 0 the camera looks down -Z, so forward is (-sin, -cos) and
    // right is (cos, -sin) in the XZ plane.
    let wishX = -sin * axis.z + cos * axis.x;
    let wishZ = -cos * axis.z - sin * axis.x;
    const wishLength = Math.hypot(wishX, wishZ);
    if (wishLength > 1e-4) {
      wishX /= wishLength;
      wishZ /= wishLength;
    }

    const targetSpeed = input.isSprinting() ? RUN_SPEED : WALK_SPEED;
    const damping = this.grounded ? GROUND_DAMPING : AIR_DAMPING;
    this.velocityX = MathUtils.damp(this.velocityX, wishX * targetSpeed, damping, dt);
    this.velocityZ = MathUtils.damp(this.velocityZ, wishZ * targetSpeed, damping, dt);

    // Edge-triggered jump: holding space must not replay the jump on landing.
    const jumpHeld = input.isDown('Space');
    if (jumpHeld && !this.jumpLatch && this.grounded) {
      this.velocityY = JUMP_SPEED;
      this.grounded = false;
    }
    this.jumpLatch = jumpHeld;

    this.velocityY = Math.max(this.velocityY + GRAVITY_Y * dt, -MAX_FALL_SPEED);

    const desiredY = this.velocityY * dt;

    this.controller.computeColliderMovement(this.collider, {
      x: this.velocityX * dt,
      y: desiredY,
      z: this.velocityZ * dt,
    });
    const move = this.controller.computedMovement();
    const current = this.body.translation();

    this.body.setNextKinematicTranslation({
      x: current.x + move.x,
      y: current.y + move.y,
      z: current.z + move.z,
    });

    this.grounded = this.controller.computedGrounded();

    if (this.grounded && this.velocityY < 0) {
      this.velocityY = 0;
    } else if (this.velocityY > 0 && move.y < desiredY * 0.5) {
      // Blocked while rising: we hit a ceiling.
      this.velocityY = 0;
    }

    this.updateBob(dt);
  }

  /** Positions and orients the camera. Call after `physics.step()`. */
  syncCamera(camera: PerspectiveCamera): void {
    const t = this.body.translation();
    camera.position.set(t.x, t.y + EYE_OFFSET + (this.headBob ? this.bobOffset : 0), t.z);
    camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
  }

  /** Turns the eye towards a world point. Used by debug teleports. */
  faceTowards(target: Vector3): void {
    const t = this.body.translation();
    this.yaw = Math.atan2(-(target.x - t.x), -(target.z - t.z));
    this.pitch = 0;
  }

  teleport(position: Vector3): void {
    this.velocityX = 0;
    this.velocityY = 0;
    this.velocityZ = 0;
    this.grounded = false;
    const target = { x: position.x, y: position.y, z: position.z };
    this.body.setTranslation(target, true);
    this.body.setNextKinematicTranslation(target);
  }

  private applyLook(input: Input): void {
    const look = input.consumeLook();
    if (look.x === 0 && look.y === 0) return;

    // Mouse look is applied 1:1. Any smoothing here reads as input lag.
    this.yaw -= look.x * LOOK_SENSITIVITY;
    this.pitch = MathUtils.clamp(this.pitch - look.y * LOOK_SENSITIVITY, -MAX_PITCH, MAX_PITCH);
  }

  private updateBob(dt: number): void {
    const walking = this.grounded ? Math.min(this.speed / WALK_SPEED, 1) : 0;
    if (walking > 0.05) {
      this.bobPhase += dt * BOB_FREQUENCY * walking;
    }
    this.bobOffset = Math.sin(this.bobPhase) * BOB_AMPLITUDE * walking;
  }
}
