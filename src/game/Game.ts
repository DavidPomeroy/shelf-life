import {
  ACESFilmicToneMapping,
  PCFShadowMap,
  PerspectiveCamera,
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Input } from '../core/Input';
import { Loop } from '../core/Loop';
import { initPhysics, Physics } from '../core/Physics';
import { DebugPanel, type CameraMode, type TeleportTarget } from '../debug/DebugPanel';
import { Player } from '../entities/Player';
import { RollCage } from '../world/RollCage';
import { applyRoomEnvironment } from '../world/environment';
import { World } from '../world/World';

export type StatusTone = 'info' | 'ready' | 'error';

export interface GameOptions {
  canvas: HTMLCanvasElement;
  onStatus: (message: string, tone?: StatusTone) => void;
}

/** Named places the debug panel can drop the player. */
const TELEPORTS: Record<
  TeleportTarget,
  { position: readonly [number, number, number]; lookAt: readonly [number, number, number] }
> = {
  spawn: { position: [0, 1, 7.8], lookAt: [0, 1, -6] },
  'aisle-left': { position: [-4.2, 1, 7], lookAt: [-4.2, 1, -7] },
  'aisle-right': { position: [4.2, 1, 7], lookAt: [4.2, 1, -7] },
  'back-aisle': { position: [0, 1, -8.4], lookAt: [0, 1, 6] },
};

/**
 * Composition root: owns the renderer, camera, loop and every subsystem, and
 * defines the order they run in. Gameplay lives in the systems, not here.
 */
export class Game {
  static async create(options: GameOptions): Promise<Game> {
    // Rapier's wasm has to be ready before any collider exists.
    await initPhysics();
    return new Game(options);
  }

  private readonly renderer: WebGLRenderer;
  private readonly camera: PerspectiveCamera;
  private readonly input: Input;
  private readonly physics: Physics;
  private readonly world: World;
  private readonly player: Player;
  private readonly cage: RollCage;
  private readonly loop: Loop;
  private readonly debug: DebugPanel;
  private readonly orbit: OrbitControls;

  private cameraMode: CameraMode = 'first-person';

  /** Reused so the per-step orbit target does not allocate. */
  private readonly orbitTarget = new Vector3();
  private readonly cageTrailTarget = new Vector3();

  private constructor(private readonly options: GameOptions) {
    const { canvas } = options;

    this.renderer = new WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    // `PCFSoftShadowMap` was removed in r187; PCF is the soft-filtered option
    // that remains, and VSM smears at these shadow-bias levels.
    this.renderer.shadowMap.type = PCFShadowMap;

    this.camera = new PerspectiveCamera(
      74,
      window.innerWidth / window.innerHeight,
      0.05,
      140,
    );

    this.input = new Input(canvas);
    this.input.onLockChange = (locked) => this.handleLockChange(locked);

    this.physics = new Physics();
    const anisotropy = Math.min(this.renderer.capabilities.getMaxAnisotropy(), 8);
    this.world = new World(this.physics, anisotropy);
    applyRoomEnvironment(this.renderer, this.world.scene);

    this.player = new Player(this.physics, this.world.spawn, this.world.spawnYaw);
    this.cage = new RollCage(this.world.materials);
    this.cage.reset(this.world.spawn, this.world.spawnYaw);
    this.world.scene.add(this.cage.group);

    this.orbit = new OrbitControls(this.camera, canvas);
    this.orbit.enabled = false;
    this.orbit.enableDamping = true;
    this.orbit.dampingFactor = 0.08;
    this.orbit.minDistance = 3;
    this.orbit.maxDistance = 42;
    // Stop the debug camera dropping below the shop floor.
    this.orbit.maxPolarAngle = Math.PI * 0.495;
    this.orbit.update();

    this.debug = new DebugPanel({
      onCameraMode: (mode) => this.setCameraMode(mode),
      onTeleport: (target) => this.teleport(target),
      planogram: {
        seed: this.world.planogram.seed,
        bays: this.world.planogram.bays.length,
        slots: this.world.planogram.slots.length,
        facings: this.world.fillSummary.facings,
      },
    });

    this.loop = new Loop(this.fixedUpdate, this.renderFrame);

    window.addEventListener('resize', this.handleResize);

    this.player.syncCamera(this.camera);
    this.renderer.render(this.world.scene, this.camera);
    options.onStatus('Shop ready -- click to take control', 'ready');
  }

  start(): void {
    this.loop.start();
  }

  requestPointerLock(): void {
    this.input.requestPointerLock();
  }

  /**
   * Snapshot of the simulation state. Used by the headless smoke test and handy
   * in the browser console while tuning movement.
   */
  getDebugState(): {
    cameraMode: CameraMode;
    player: { x: number; y: number; z: number };
    grounded: boolean;
    speed: number;
    shop: { bays: number; slots: number; facings: number };
  } {
    const p = this.player.position;
    const summary = this.world.fillSummary;
    return {
      cameraMode: this.cameraMode,
      player: {
        x: Number(p.x.toFixed(3)),
        y: Number(p.y.toFixed(3)),
        z: Number(p.z.toFixed(3)),
      },
      grounded: this.player.isGrounded,
      speed: Number(this.player.speed.toFixed(2)),
      shop: {
        bays: this.world.planogram.bays.length,
        slots: this.world.planogram.slots.length,
        facings: summary.facings,
      },
    };
  }

  dispose(): void {
    this.loop.stop();
    this.input.dispose();
    this.orbit.dispose();
    this.debug.dispose();
    window.removeEventListener('resize', this.handleResize);
    this.renderer.dispose();
  }

  /**
   * Simulation order matters: the player proposes a movement, physics resolves
   * it, then anything that follows the player reads the resolved position.
   */
  private readonly fixedUpdate = (dt: number): void => {
    this.player.headBob = this.debug.headBobEnabled;
    this.player.update(dt, this.input);
    this.physics.step();

    const playerPosition = this.player.position;

    if (this.cameraMode === 'orbit') {
      // Keep the debug camera circling the player rather than a fixed point.
      this.orbitTarget.set(playerPosition.x, 1, playerPosition.z);
      this.orbit.target.lerp(this.orbitTarget, 1 - Math.exp(-8 * dt));
    }

    this.cageTrailTarget.copy(playerPosition);
    this.cage.updateTow(this.cageTrailTarget, this.player.yaw, dt);
  };

  private readonly renderFrame = (_alpha: number, frameDt: number): void => {
    if (this.cameraMode === 'first-person') {
      this.player.syncCamera(this.camera);
    } else {
      this.orbit.update();
    }

    this.renderer.render(this.world.scene, this.camera);
    this.debug.tick(frameDt, this.renderer);
  };

  private setCameraMode(mode: CameraMode): void {
    if (mode === this.cameraMode) return;
    this.cameraMode = mode;
    this.debug.syncCameraMode(mode);

    if (mode === 'orbit') {
      // Dragging the orbit camera must not also grab pointer lock.
      this.input.lockOnClick = false;
      this.input.releasePointerLock();
      this.orbit.enabled = true;

      const p = this.player.position;
      this.orbit.target.set(p.x, 1, p.z);

      // Start the debug camera *inward* from the player, towards the middle of
      // the shop, so it begins inside the room instead of buried in a wall.
      const inward = new Vector3(-p.x, 0, -p.z);
      if (inward.lengthSq() < 0.01) inward.set(0, 0, -1);
      inward.normalize();
      this.camera.position.set(p.x + inward.x * 5, p.y + 2.1, p.z + inward.z * 5);
      this.orbit.update();
    } else {
      this.orbit.enabled = false;
      this.input.lockOnClick = true;
    }
  }

  private teleport(target: TeleportTarget): void {
    const spec = TELEPORTS[target];
    const position = new Vector3(spec.position[0], spec.position[1], spec.position[2]);
    this.player.teleport(position);
    this.player.faceTowards(new Vector3(spec.lookAt[0], spec.lookAt[1], spec.lookAt[2]));
    this.cage.reset(position, this.player.yaw);

    if (this.cameraMode === 'orbit') {
      this.orbit.target.set(position.x, 1, position.z);
      this.orbit.update();
    }
  }

  private handleLockChange(locked: boolean): void {
    document.body.dataset.pointerLocked = String(locked);
    if (!locked) {
      this.options.onStatus('Paused -- click to take control');
    }
  }

  private readonly handleResize = (): void => {
    const width = window.innerWidth;
    const height = window.innerHeight;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(width, height, false);
  };
}
