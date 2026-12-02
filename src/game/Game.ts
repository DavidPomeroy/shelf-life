import {
  ACESFilmicToneMapping,
  DirectionalLight,
  HemisphereLight,
  PCFShadowMap,
  PerspectiveCamera,
  SRGBColorSpace,
  Scene,
  Vector3,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Input } from '../core/Input';
import { Loop } from '../core/Loop';
import { initPhysics, Physics } from '../core/Physics';
import { chooseQuality, liteRequested } from '../core/quality';
import { DebugPanel, type CameraMode, type TeleportTarget } from '../debug/DebugPanel';
import { Player } from '../entities/Player';
import { Carry } from './Carry';
import { Interaction } from './Interaction';
import { planRuns, type Run } from './Runs';
import type { SkuId } from '../data/skus';
import { Clock } from '../ui/Clock';
import { PromptHud, type RunView } from '../ui/PromptHud';
import { TouchControls, type TouchView } from '../ui/TouchControls';
import { gradeShift, type ShiftReport } from './Scoring';
import { Scoring } from './Scoring';
import { CageContents } from '../world/CageContents';
import { RollCage } from '../world/RollCage';
import { applyRoomEnvironment } from '../world/environment';
import { World } from '../world/World';
import { Audio } from '../core/audio';

/** Shift number persistence key. Survives page reloads so the ramp is real. */
const SHIFT_KEY = 'shelf-life-shift';

/** Base length of shift 1, in seconds of real time. */
const SHIFT_SECONDS_BASE = 180;

/** Seconds shaved off the shift each subsequent shift. Floor at 90s. */
const SHIFT_TIME_DECREMENT = 15;

/** Bays of shelf one cage serves on shift 1. About a shift's worth of work. */
const BAYS_PER_RUN_BASE = 3;

/** Every this many shifts a run grows by a bay: same clock, more shelf. */
const SHIFTS_PER_EXTRA_BAY = 2;

/** Ceiling on run size, so a late shift stays walkable rather than a marathon. */
const BAYS_PER_RUN_MAX = 6;

/** Spare packs per run. No facing wants them, so they go to overstock. */
const RUN_SPARES = 3;

/** Runs a shift asks for. Clearing them is the goal; the clock is the stop. */
const RUNS_TARGET = 2;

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
  overstock: { position: [-4.1, 1, -8.2], lookAt: [-2.4, 0.9, -8.8] },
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
  /** Holds only the view models, rendered in a second pass over cleared depth. */
  private readonly viewScene = new Scene();
  private readonly input: Input;
  private readonly physics: Physics;
  private readonly world: World;
  private readonly player: Player;
  private readonly cage: RollCage;
  private readonly cageContents: CageContents;
  private readonly carry: Carry;
  private readonly interaction: Interaction;
  private readonly hud: PromptHud;
  /** Points for the shift. Engine-free, so it is cheap to reason about. */
  private readonly scoring = new Scoring();
  /** Rotary clock face in the HUD. */
  private readonly clock = new Clock();
  /** Procedural SFX. Initialized on first pointer-lock click. */
  private readonly audio = Audio.instance;
  /**
   * True on a phone or tablet, where the game is driven by the touch overlay
   * instead of a locked pointer. Decided once, before anything reads it.
   */
  private readonly touch = TouchControls.supported();
  private readonly touchControls: TouchControls | null;
  /** What this device can afford to render; see `core/quality.ts`. */
  private readonly quality = chooseQuality(this.touch, liteRequested());
  private readonly loop: Loop;
  private readonly debug: DebugPanel;
  private readonly orbit: OrbitControls;

  /** Which shift this is, persisted in localStorage for the difficulty ramp. */
  private readonly shiftNumber: number;
  /** Length of this shift, scaled by shift number. */
  private readonly shiftSeconds: number;
  /** Bays of shelf per run, scaled by shift number. */
  private readonly baysPerRun: number;
  /** Every run in the shop, in the order the cages arrive. */
  private readonly runs: readonly Run[];
  /** Runs this shift asks for: the objective, not the stop. */
  private readonly runsTarget: number;
  /** Which run the cage currently holds. */
  private runIndex = 0;
  /** Wrong placements when the current run started: a perfect run adds none. */
  private wrongAtRunStart = 0;
  /** The results screen is built once, not every frame it is visible. */
  private resultsShown = false;

  private cameraMode: CameraMode = 'first-person';

  /** Shift state. The clock starts ticking when the game loop begins. */
  private shiftStarted = false;
  private shiftElapsed = 0;
  private shiftEnded = false;

  /** Reused so the per-step orbit target does not allocate. */
  private readonly orbitTarget = new Vector3();

  private constructor(private readonly options: GameOptions) {
    const { canvas } = options;

    this.renderer = new WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, this.quality.maxPixelRatio));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = this.quality.shadowMapSize > 0;
    // `PCFSoftShadowMap` was removed in r187; PCF is the soft-filtered option
    // that remains, and VSM smears at these shadow-bias levels.
    this.renderer.shadowMap.type = PCFShadowMap;
    // The view models need a second pass, so clearing is done by hand.
    this.renderer.autoClear = false;
    // ...and draw stats must accumulate across both passes instead of being
    // reset by the second `render()` call.
    this.renderer.info.autoReset = false;

    this.camera = new PerspectiveCamera(
      74,
      window.innerWidth / window.innerHeight,
      0.05,
      140,
    );

    this.input = new Input(canvas);
    this.input.onLockChange = (locked) => this.handleLockChange(locked);
    // A thumb cannot lock a pointer, so a tap on the canvas must not try.
    this.input.lockOnClick = !this.touch;

    this.physics = new Physics();
    const anisotropy = Math.min(this.renderer.capabilities.getMaxAnisotropy(), 8);
    this.world = new World(this.physics, anisotropy, {
      shadowMapSize: this.quality.shadowMapSize,
      labelCell: this.quality.labelCell,
    });
    applyRoomEnvironment(this.renderer, this.world.scene);

    // Which shift is this? Persisted so the difficulty ramp is real across
    // page reloads. Each new game bumps the stored counter for next time.
    const stored = Number(localStorage.getItem(SHIFT_KEY)) || 1;
    this.shiftNumber = stored;
    localStorage.setItem(SHIFT_KEY, String(stored + 1));
    this.shiftSeconds = Math.max(90, SHIFT_SECONDS_BASE - (stored - 1) * SHIFT_TIME_DECREMENT);
    this.baysPerRun = Math.min(
      BAYS_PER_RUN_MAX,
      BAYS_PER_RUN_BASE + Math.floor((stored - 1) / SHIFTS_PER_EXTRA_BAY),
    );
    this.runsTarget = RUNS_TARGET;

    this.player = new Player(this.physics, this.world.spawn, this.world.spawnYaw);
    this.cage = new RollCage(this.physics, this.world.materials);
    this.cage.reset(this.world.spawn, this.world.spawnYaw);
    this.world.scene.add(this.cage.group);

    // Held items live in their own scene. Giving them the shop's environment
    // map and a matching key light keeps them looking like the same objects.
    this.viewScene.environment = this.world.scene.environment;
    this.viewScene.environmentIntensity = 1;
    this.viewScene.add(new HemisphereLight(0xffffff, 0x9aa6b4, 1.8));
    const viewKey = new DirectionalLight(0xffffff, 2.2);
    viewKey.position.set(0.4, 0.8, 1);
    this.viewScene.add(viewKey);

    this.runs = planRuns(this.world.planogram, {
      baysPerRun: this.baysPerRun,
      surplus: RUN_SPARES,
    });
    // The cage arrives already loaded with the first run, so the first thing the
    // player can see is the work rather than an empty cart.
    this.cageContents = new CageContents(this.cage.group, this.runs[0]?.load ?? []);
    this.carry = new Carry(this.viewScene, 2);
    this.hud = new PromptHud();
    this.interaction = new Interaction({
      camera: this.camera,
      input: this.input,
      carry: this.carry,
      world: this.world,
      cage: this.cage,
      cageContents: this.cageContents,
      hud: this.hud,
      scoring: this.scoring,
      audio: this.audio,
      touch: this.touch,
    });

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

    // Touch players get their own overlay; the debug panel is desktop only.
    document.body.dataset.touch = String(this.touch);
    this.touchControls = this.touch
      ? new TouchControls({
          input: this.input,
          onStart: () => this.beginShift(),
          onSelect: (index) => this.interaction.selectCageProduct(index),
        })
      : null;
    if (this.touch) this.debug.setVisible(false);

    this.loop = new Loop(this.fixedUpdate, this.renderFrame);

    window.addEventListener('resize', this.handleResize);

    this.player.syncCamera(this.camera);
    this.renderer.clear();
    this.renderer.render(this.world.scene, this.camera);
    options.onStatus('Shop ready -- click to take control', 'ready');
  }

  /**
   * Starts rendering and the simulation. The shift clock deliberately waits for
   * the first pointer lock: time on the title card is not time on the shift.
   */
  start(): void {
    this.loop.start();
  }

  requestPointerLock(): void {
    this.input.requestPointerLock();
  }

  /**
   * The player asked to start. A desktop gets a pointer lock; a touch screen gets
   * a touch session, because there is no pointer to lock.
   */
  beginControl(): void {
    if (this.touch) {
      this.beginTouch();
      return;
    }

    this.requestPointerLock();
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
    carried: readonly SkuId[];
    /** True when a touch overlay is driving the game. */
    touch: boolean;
    /** Which cage product is selected. */
    cageSelected: number;
    view: { yaw: number; pitch: number };
    quality: {
      mode: 'desktop' | 'touch' | 'lite';
      pixelRatio: number;
      shadows: boolean;
      labelCellWidth: number;
    };
    cage: Array<{ skuId: string; count: number }>;
    cageRemaining: number;
    score: {
      score: number;
      correct: number;
      wrong: number;
      overstocked: number;
      slotsCompleted: number;
      baysCompleted: number;
      runsCleared: number;
      perfectRuns: number;
    };
    packsPlaced: number;
    grade: { letter: string; detail: string };
    overstock: number;
    run: {
      index: number;
      label: string;
      demand: number;
      surplus: number;
      packsLeft: number;
      slotsFull: number;
      slotsTotal: number;
      runsCleared: number;
      runsTarget: number;
    };
    shop: { bays: number; slots: number; facings: number; filled: number };
    shift: {
      started: boolean;
      ended: boolean;
      inControl: boolean;
      timeRemaining: number;
      progress: number;
    };
  } {
    const p = this.player.position;
    const summary = this.world.fillSummary;
    const run = this.runs[this.runIndex];
    const view = run ? this.runView(run) : null;
    return {
      cameraMode: this.cameraMode,
      player: {
        x: Number(p.x.toFixed(3)),
        y: Number(p.y.toFixed(3)),
        z: Number(p.z.toFixed(3)),
      },
      grounded: this.player.isGrounded,
      speed: Number(this.player.speed.toFixed(2)),
      carried: this.carry.skus,
      touch: this.touch,
      cageSelected: this.interaction.selected,
      view: {
        yaw: Number(this.player.yaw.toFixed(4)),
        pitch: Number(this.player.pitch.toFixed(4)),
      },
      quality: {
        mode: this.quality.mode,
        pixelRatio: this.renderer.getPixelRatio(),
        shadows: this.renderer.shadowMap.enabled,
        labelCellWidth: this.quality.labelCell.width,
      },
      cage: this.cageContents.distinctSkus(),
      cageRemaining: this.cageContents.count,
      score: this.scoring.summary,
      packsPlaced: this.scoring.packsPlaced,
      grade: gradeShift(this.shiftReport()),
      overstock: this.world.overstock.total,
      run: {
        index: this.runIndex,
        label: view?.label ?? '',
        demand: run?.demand ?? 0,
        surplus: run?.surplus ?? 0,
        packsLeft: this.cageContents.count,
        slotsFull: view?.slotsFull ?? 0,
        slotsTotal: view?.slotsTotal ?? 0,
        runsCleared: this.scoring.summary.runsCleared,
        runsTarget: this.runsTarget,
      },
      shop: {
        bays: this.world.planogram.bays.length,
        slots: this.world.planogram.slots.length,
        facings: summary.facings,
        filled: summary.filled,
      },
      shift: {
        started: this.shiftStarted,
        ended: this.shiftEnded,
        inControl: this.inControl,
        timeRemaining: Math.max(0, this.shiftSeconds - this.shiftElapsed),
        progress: this.shiftElapsed / this.shiftSeconds,
      },
    };
  }

  dispose(): void {
    this.loop.stop();
    this.touchControls?.dispose();
    this.input.dispose();
    this.orbit.dispose();
    this.debug.dispose();
    this.hud.hide();
    this.audio.dispose();
    window.removeEventListener('resize', this.handleResize);
    this.renderer.dispose();
  }

  /**
   * Simulation order matters: the player proposes a movement, physics resolves
   * it, then anything that follows the player reads the resolved position.
   */
  private readonly fixedUpdate = (dt: number): void => {
    // Before the shift starts the player is still settling onto the floor, so
    // keep simulating. Once it has begun, losing pointer lock pauses outright.
    const simulatePlayer = !this.shiftStarted || this.inControl;

    this.player.headBob = this.debug.headBobEnabled;
    if (simulatePlayer) this.player.update(dt, this.input);
    this.physics.step();

    const playerPosition = this.player.position;

    if (this.cameraMode === 'orbit') {
      // Keep the debug camera circling the player rather than a fixed point.
      this.orbitTarget.set(playerPosition.x, 1, playerPosition.z);
      this.orbit.target.lerp(this.orbitTarget, 1 - Math.exp(-8 * dt));
    }

    this.cage.syncVisual();

    // Shift clock: ticks only while the player is in control -- not while the
    // title card is up, and not while paused. When it runs out the shift ends
    // and the results screen is shown.
    if (this.shiftStarted && this.inControl && !this.shiftEnded) {
      this.shiftElapsed += dt;
      if (this.shiftElapsed >= this.shiftSeconds) {
        this.shiftElapsed = this.shiftSeconds;
        this.shiftEnded = true;
        this.audio.playShiftEnd();
      }
      this.clock.setProgress(this.shiftElapsed / this.shiftSeconds);
    }

    // A run ends when its cage is empty: the shelf it serves is full and the
    // spares have gone to overstock. The clock, not the cage, ends the shift.
    if (this.shiftStarted && !this.shiftEnded && this.cageContents.count === 0) {
      this.finishRun();
    }
  };

  /**
   * The cage is empty, so this run is done. Swap the next run's stock into the
   * same cage: replacing the cart in place is a smaller lie than teleporting a
   * new one behind a player who may be wedged between shelves.
   */
  private finishRun(): void {
    if (this.runs.length === 0) return;

    const cleared = this.runs[this.runIndex];
    const perfect =
      cleared !== undefined &&
      this.runIsPerfect(cleared) &&
      this.scoring.summary.wrong === this.wrongAtRunStart;

    const points = this.scoring.runCleared(perfect);
    this.audio.playRunComplete();
    this.hud.toast(
      `Run complete — ${cleared?.label ?? 'shelf'} +${points}${perfect ? ' · perfect' : ''}`,
      'good',
    );

    this.wrongAtRunStart = this.scoring.summary.wrong;
    this.runIndex = (this.runIndex + 1) % this.runs.length;

    const next = this.runs[this.runIndex];
    if (!next) return;

    this.cageContents.load(next.load);
    this.audio.playCageRestock();
    this.hud.setRun(this.runView(next));
    this.hud.pulseRun();
  }

  /** Every facing of every slot in the run is full. */
  private runIsPerfect(run: Run): boolean {
    return run.slots.every((slot) => slot.filled >= slot.capacity);
  }

  /**
   * The shift in the terms the grade is computed from: the runs the player was
   * handed, so far, and how much of that shelf is full.
   */
  private shiftReport(): ShiftReport {
    const summary = this.scoring.summary;
    let slotsTotal = 0;
    let slotsFull = 0;

    for (let index = 0; index <= this.runIndex && index < this.runs.length; index += 1) {
      const run = this.runs[index];
      if (!run) continue;
      slotsTotal += run.slots.length;
      for (const slot of run.slots) {
        if (slot.filled >= slot.capacity) slotsFull += 1;
      }
    }

    return {
      runsCleared: summary.runsCleared,
      runsTarget: this.runsTarget,
      slotsFull,
      slotsTotal,
      correct: summary.correct,
      wrong: summary.wrong,
    };
  }

  /** The run strip's view of a run: label, packs left, slots filled. */
  private runView(run: Run): RunView {
    let slotsFull = 0;
    for (const slot of run.slots) {
      if (slot.filled >= slot.capacity) slotsFull += 1;
    }

    return {
      label: run.label,
      packsLeft: this.cageContents.count,
      slotsFull,
      slotsTotal: run.slots.length,
    };
  }

  /**
   * The touch strip's view: what is left in the cage, how much is already in
   * hand, and which product is picked.
   */
  private touchView(): TouchView {
    const carried = this.carry.skus;
    return {
      products: this.cageContents.distinctSkus().map(({ skuId, count }) => ({
        skuId,
        count,
        carried: carried.filter((id) => id === skuId).length,
      })),
      selected: this.interaction.selected,
    };
  }

  private readonly renderFrame = (_alpha: number, frameDt: number): void => {
    // Key edges are cleared in `finally`: if a system throws mid-frame, leaving
    // "E was pressed" armed would fire the same take again on the next frame.
    try {
      this.renderFrameBody(frameDt);
    } finally {
      this.input.endFrame();
    }
  };

  private renderFrameBody(frameDt: number): void {
    if (this.cameraMode === 'first-person') {
      this.player.syncCamera(this.camera);
      // Interaction runs here, not in the fixed step, so the ray it casts is
      // guaranteed to match the camera the player is actually looking through.
      this.carry.update(frameDt, this.camera);
      // Taking and placing are frozen while paused, so a pause cannot bank work
      // against a clock that has stopped.
      if (!this.shiftEnded && this.inControl) this.interaction.update(frameDt);
      this.hud.setScore(this.scoring.summary);
      const run = this.runs[this.runIndex];
      this.hud.setRun(run ? this.runView(run) : null);
      this.touchControls?.update(this.touchView());

      if (this.shiftEnded) this.showResults();
    } else {
      this.orbit.update();
    }

    this.renderer.info.reset();
    this.renderer.clear();
    this.renderer.render(this.world.scene, this.camera);

    // Second pass: clear only depth, so the held packs draw over the shelving
    // instead of disappearing inside it when the player stands close.
    if (this.carry.count > 0) {
      this.renderer.clearDepth();
      this.renderer.render(this.viewScene, this.camera);
    }

    const summary = this.world.fillSummary;
    this.debug.tick(frameDt, this.renderer, { filled: summary.filled, facings: summary.facings });
  }

  /**
   * Test/dev hook: take control without a real pointer lock.
   *
   * The harness has no user gesture to lock the pointer with, and the shift
   * clock waits for control, so this stands in for the click.
   */
  debugTakeControl(): void {
    this.input.pointerLocked = true;
    this.handleLockChange(true);
  }

  /**
   * First tap on a touch device. That gesture is what takes control, and going
   * through here keeps the tap inside the handler that unlocks audio on iOS.
   */
  beginTouch(): void {
    this.touchControls?.begin();
  }

  /**
   * Test/dev hook: select a cage product by index. The touch chip strip uses the
   * same call; the keyboard only has digits 1-9, and a run can carry twelve.
   */
  debugSelectCageProduct(index: number): void {
    this.interaction.selectCageProduct(index);
  }

  /** Test/dev hook: end the shift now, so results are reachable in a test. */
  debugEndShift(): void {
    this.shiftElapsed = this.shiftSeconds;
    this.shiftEnded = true;
    this.clock.setProgress(1);
  }

  /**
   * Test/dev hook: point the camera without a mouse. Mouse-look needs real
   * pointer-lock deltas, which a headless harness cannot produce.
   */
  debugSetView(yaw: number, pitch: number): void {
    this.player.yaw = yaw;
    this.player.pitch = Math.max(-1.5, Math.min(1.5, pitch));
  }

  /** Test/dev hook: every slot's world position, for scripting aim. */
  debugSlotPositions(): Array<{
    id: string;
    skuId: string;
    capacity: number;
    filled: number;
    x: number;
    y: number;
    z: number;
  }> {
    return this.world.slotPickers.map(({ slot, anchor }) => ({
      id: slot.id,
      skuId: slot.skuId,
      capacity: slot.capacity,
      filled: slot.filled,
      x: anchor.position.x,
      y: anchor.position.y + 0.2,
      z: anchor.position.z,
    }));
  }

  /**
   * Dev helper: stand the player in the aisle in front of a slot, facing it.
   *
   * The verify harness needs a deterministic way to reach a slot whose product
   * is in the cage. Now that the cage carries one contiguous run of shelf rather
   * than a scatter of the most-needed products, walking into the nearest shelf
   * no longer guarantees finding a match.
   */
  debugStandAtSlot(slotId: string): boolean {
    const picker = this.world.slotPickers.find((entry) => entry.slot.id === slotId);
    if (!picker) return false;

    const { anchor } = picker;
    const stand = anchor.position.clone();
    stand.x += anchor.side * 1.3;
    stand.y = 0.9;

    this.player.teleport(stand);
    this.player.faceTowards(anchor.position);
    // Keep the cage within reach, since taking stock is proximity-based.
    this.cage.reset(stand, this.player.yaw);
    return true;
  }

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
      // A touch UI never wants a pointer lock, even after the orbit camera.
      this.input.lockOnClick = !this.touch;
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
    if (locked) {
      // Taking control is what starts the shift. Losing it pauses the game, so
      // a pause cannot be used to stock shelves against a frozen clock.
      this.beginShift();
      return;
    }

    document.body.dataset.inControl = 'false';
    this.options.onStatus('Paused -- click to take control');
  }

  /**
   * The player has taken control: start the shift and open the audio context.
   * On a desktop that is the pointer lock; on a phone it is the first tap, which
   * keeps the call inside the user gesture iOS needs before it will make sound.
   */
  private beginShift(): void {
    this.shiftStarted = true;
    Audio.boot();
    document.body.dataset.inControl = 'true';
  }

  /** True while the player has control: a locked pointer, or a touch session. */
  private get inControl(): boolean {
    return this.input.hasControl;
  }

  private readonly handleResize = (): void => {
    const width = window.innerWidth;
    const height = window.innerHeight;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, this.quality.maxPixelRatio));
    this.renderer.setSize(width, height, false);
  };

  /** Reveal the end-of-shift results: score, grade and the personal best. */
  private showResults(): void {
    // Called every frame the shift is over; the best score must only be written
    // once, or the "new best" flag would flip on the second frame.
    if (this.resultsShown) return;

    const results = document.getElementById('results');
    const scoreValue = document.getElementById('results-score-value');
    const scoreDetail = document.getElementById('results-score-detail');
    if (!results || !scoreValue || !scoreDetail) return;

    this.resultsShown = true;

    const summary = this.scoring.summary;
    const report = this.shiftReport();
    const grade = gradeShift(report);
    const best = this.rememberBest(summary.score);

    results.classList.remove('hidden');
    scoreValue.textContent = String(summary.score);

    const parts = [`Shift ${this.shiftNumber}`, `${summary.correct} right`, `${summary.wrong} wrong`];
    if (summary.overstocked > 0) parts.push(`${summary.overstocked} overstock`);
    scoreDetail.textContent = parts.join(' · ');

    const gradeLetter = document.getElementById('results-grade-letter');
    if (gradeLetter) gradeLetter.textContent = grade.letter;

    const gradeDetail = document.getElementById('results-grade-detail');
    if (gradeDetail) gradeDetail.textContent = grade.detail;

    const quota = document.getElementById('results-quota');
    if (quota) {
      const packWord = this.scoring.packsPlaced === 1 ? 'pack' : 'packs';
      const slotWord = summary.slotsCompleted === 1 ? 'slot' : 'slots';
      const bayWord = summary.baysCompleted === 1 ? 'bay' : 'bays';
      quota.textContent = [
        `${this.scoring.packsPlaced} ${packWord}`,
        `${summary.slotsCompleted} ${slotWord}`,
        `${summary.baysCompleted} ${bayWord}`,
      ].join(' · ');
    }

    const bestLine = document.getElementById('results-best');
    if (bestLine) {
      bestLine.textContent = best.improved ? `New best — ${best.score}` : `Best ${best.score}`;
      bestLine.dataset.improved = String(best.improved);
    }
  }

  /**
   * Remembers the best score for this shift number, so the ramp has a target
   * beyond the grade. It is per shift: shift 4 is a different game to shift 1.
   */
  private rememberBest(score: number): { score: number; improved: boolean } {
    const key = `shelf-life-best-${this.shiftNumber}`;
    let best = 0;
    try {
      best = Number(localStorage.getItem(key)) || 0;
    } catch {
      // Storage can be refused; the grade still shows.
    }

    if (score <= best) return { score: best, improved: false };

    try {
      localStorage.setItem(key, String(score));
    } catch {
      /* storage unavailable */
    }
    return { score, improved: true };
  }
}

