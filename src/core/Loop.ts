import { FIXED_STEP } from './constants';

export type FixedUpdate = (dt: number) => void;

/**
 * Frame callback. `alpha` is the leftover fraction of a fixed step (0..1) and
 * is only useful once rendering interpolates between simulation states, which
 * we do not do yet -- camera smoothing happens inside the fixed step instead.
 */
export type FrameUpdate = (alpha: number, frameDt: number) => void;

/**
 * A fixed-timestep loop with an accumulator.
 *
 * Physics at 60 Hz regardless of display refresh rate keeps movement identical
 * on a 60 Hz laptop and a 144 Hz monitor. The accumulator is clamped so that a
 * long stall (tab backgrounded, breakpoint hit) cannot trigger a spiral of
 * hundreds of catch-up steps.
 */
export class Loop {
  private accumulator = 0;
  private lastTime = 0;
  private rafId: number | null = null;
  private running = false;

  /** Hard cap on catch-up steps per frame. */
  private readonly maxStepsPerFrame = 5;

  constructor(
    private readonly onFixedUpdate: FixedUpdate,
    private readonly onFrame: FrameUpdate,
    /** Ignore frame gaps longer than this (seconds). */
    private readonly maxFrameTime = 0.25,
  ) {}

  get isRunning(): boolean {
    return this.running;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastTime = performance.now();
    this.accumulator = 0;
    this.rafId = requestAnimationFrame(this.tick);
  }

  stop(): void {
    this.running = false;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private readonly tick = (now: number): void => {
    if (!this.running) return;
    this.rafId = requestAnimationFrame(this.tick);

    const frameDt = Math.min((now - this.lastTime) / 1000, this.maxFrameTime);
    this.lastTime = now;

    this.accumulator += frameDt;

    let steps = 0;
    while (this.accumulator >= FIXED_STEP && steps < this.maxStepsPerFrame) {
      this.onFixedUpdate(FIXED_STEP);
      this.accumulator -= FIXED_STEP;
      steps += 1;
    }

    // If we hit the cap the machine cannot keep up; drop the backlog rather
    // than letting the game run in slow motion.
    if (steps === this.maxStepsPerFrame) {
      this.accumulator = 0;
    }

    this.onFrame(this.accumulator / FIXED_STEP, frameDt);
  };
}
