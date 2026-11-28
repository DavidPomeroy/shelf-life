/**
 * Keyboard + pointer-lock mouse input.
 *
 * Deliberately free of any three.js or physics import so it can be unit tested
 * and, later, swapped for a touch implementation on mobile. Nothing here reads
 * the camera; the consumer converts raw axes into world directions.
 */
export class Input {
  /** Currently held key codes, e.g. "KeyW". */
  readonly keys = new Set<string>();

  pointerLocked = false;

  /** Fired when pointer lock is gained or lost. */
  onLockChange: ((locked: boolean) => void) | null = null;

  /**
   * When false, clicking the canvas will not request pointer lock. The debug
   * orbit camera sets this to false so it can be dragged around normally.
   */
  lockOnClick = true;

  private lookX = 0;
  private lookY = 0;
  private readonly disposers: Array<() => void> = [];

  constructor(private readonly element: HTMLElement) {
    this.listen(window, 'keydown', this.onKeyDown as EventListener);
    this.listen(window, 'keyup', this.onKeyUp as EventListener);
    this.listen(window, 'blur', this.onBlur as EventListener);
    this.listen(document, 'pointerlockchange', this.onPointerLockChange as EventListener);
    this.listen(document, 'mousemove', this.onMouseMove as EventListener);
    this.listen(element, 'click', this.onClick as EventListener);

    // A rejected pointer-lock request (e.g. clicked too soon after exiting)
    // is noisy in the console and harmless. Swallow it.
    this.listen(document, 'pointerlockerror', ((event: Event) => {
      event.preventDefault();
      console.warn('[input] pointer lock rejected by the browser');
    }) as EventListener);
  }

  /** Raw movement axis in the range -1..1. z = +1 is "forward". */
  axis(): { x: number; z: number } {
    let x = 0;
    let z = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) z += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) z -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) x += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) x -= 1;
    return { x, z };
  }

  isDown(code: string): boolean {
    return this.keys.has(code);
  }

  isSprinting(): boolean {
    return this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
  }

  /** Returns accumulated mouse movement since the last call, then clears it. */
  consumeLook(): { x: number; y: number } {
    const delta = { x: this.lookX, y: this.lookY };
    this.lookX = 0;
    this.lookY = 0;
    return delta;
  }

  requestPointerLock(): void {
    if (this.pointerLocked) return;
    // The spec returns a promise in Chromium and undefined elsewhere.
    const result = this.element.requestPointerLock() as unknown;
    if (result instanceof Promise) result.catch(() => {});
  }

  releasePointerLock(): void {
    if (this.pointerLocked) document.exitPointerLock();
  }

  dispose(): void {
    for (const off of this.disposers) off();
    this.disposers.length = 0;
    this.keys.clear();
  }

  private listen(
    target: EventTarget,
    type: string,
    handler: EventListener,
  ): void {
    target.addEventListener(type, handler);
    this.disposers.push(() => target.removeEventListener(type, handler));
  }

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    // Let browser shortcuts (Cmd+R etc.) and devtools keys through untouched.
    if (event.metaKey || event.ctrlKey || event.altKey) return;

    this.keys.add(event.code);
    if (SCROLL_KEYS.has(event.code)) event.preventDefault();
  };

  private readonly onKeyUp = (event: KeyboardEvent): void => {
    this.keys.delete(event.code);
  };

  private readonly onBlur = (): void => {
    // Without this, alt-tabbing mid-walk leaves the player sprinting forever.
    this.keys.clear();
  };

  private readonly onMouseMove = (event: MouseEvent): void => {
    if (!this.pointerLocked) return;
    this.lookX += event.movementX;
    this.lookY += event.movementY;
  };

  private readonly onClick = (): void => {
    if (this.lockOnClick) this.requestPointerLock();
  };

  private readonly onPointerLockChange = (): void => {
    const locked = document.pointerLockElement === this.element;
    if (locked === this.pointerLocked) return;
    this.pointerLocked = locked;
    if (!locked) {
      this.lookX = 0;
      this.lookY = 0;
    }
    this.onLockChange?.(locked);
  };
}

/** Keys whose default browser behaviour (scrolling) we must suppress. */
const SCROLL_KEYS = new Set(['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
