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
  private wheelDelta = 0;
  private readonly disposers: Array<() => void> = [];
  /** Keys that went down this frame, for edge-triggered actions. */
  private readonly pressedThisFrame = new Set<string>();
  private readonly mouseButtons = new Set<number>();

  /** True when a touch UI is driving the game instead of a locked pointer. */
  private touchActive = false;
  private touchAxisX = 0;
  private touchAxisZ = 0;
  /** Stick deflection before clamping, so the rim can mean "sprint". */
  private touchMagnitude = 0;

  constructor(private readonly element: HTMLElement) {
    this.listen(window, 'keydown', this.onKeyDown as EventListener);
    this.listen(window, 'keyup', this.onKeyUp as EventListener);
    this.listen(window, 'blur', this.onBlur as EventListener);
    this.listen(document, 'pointerlockchange', this.onPointerLockChange as EventListener);
    this.listen(document, 'mousemove', this.onMouseMove as EventListener);
    this.listen(document, 'mousedown', this.onMouseDown as EventListener);
    this.listen(document, 'mouseup', this.onMouseUp as EventListener);
    this.listen(element, 'wheel', this.onWheel as EventListener);
    this.listen(element, 'contextmenu', this.onContextMenu as EventListener);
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

    // A thumb on a stick adds to the keys, and the sum is clamped so the two
    // together can never produce more than a full-length wish direction.
    x += this.touchAxisX;
    z += this.touchAxisZ;
    const length = Math.hypot(x, z);
    if (length > 1) {
      x /= length;
      z /= length;
    }

    return { x, z };
  }

  isDown(code: string): boolean {
    return this.keys.has(code);
  }

  isSprinting(): boolean {
    // Pushing the stick to the rim sprints; a phone has no room for a Shift key.
    return (
      this.keys.has('ShiftLeft') ||
      this.keys.has('ShiftRight') ||
      this.touchMagnitude > 0.9
    );
  }

  /** True only on the frame the key first went down. */
  wasPressed(code: string): boolean {
    return this.pressedThisFrame.has(code);
  }

  isMouseDown(button = 0): boolean {
    return this.mouseButtons.has(button);
  }

  // --- Virtual input -------------------------------------------------------
  // A touch UI drives the game through the same signals as a keyboard and
  // mouse, so nothing downstream needs a second code path.

  /**
   * True while the game has the player's attention: a locked pointer on a
   * desktop, an active touch session on a phone. The shift clock is gated on it.
   */
  get hasControl(): boolean {
    return this.pointerLocked || this.touchActive;
  }

  /** Enters or leaves touch control. Leaving drops any held state. */
  setTouchActive(active: boolean): void {
    this.touchActive = active;
    if (active) return;

    this.touchAxisX = 0;
    this.touchAxisZ = 0;
    this.touchMagnitude = 0;
    this.mouseButtons.clear();
    this.pressedThisFrame.clear();
  }

  /** Virtual stick, in the same axes as the keyboard: +z forward, +x right. */
  setTouchAxis(x: number, z: number): void {
    const magnitude = Math.hypot(x, z);
    this.touchMagnitude = magnitude;

    // The clamp is applied on read; keep the deflection for the sprint test.
    this.touchAxisX = magnitude > 1 ? x / magnitude : x;
    this.touchAxisZ = magnitude > 1 ? z / magnitude : z;
  }

  /** Adds look deltas to the same accumulator the mouse writes to. */
  addLook(dx: number, dy: number): void {
    this.lookX += dx;
    this.lookY += dy;
  }

  /**
   * Presses or releases a key on behalf of something that is not a keyboard, so
   * a touch button can drive `wasPressed`/`isDown` without its own path.
   */
  setVirtualKey(code: string, down: boolean): void {
    if (!down) {
      this.keys.delete(code);
      return;
    }

    // Same edge rule as a real key: auto-repeat must not re-fire the action.
    if (!this.keys.has(code)) this.pressedThisFrame.add(code);
    this.keys.add(code);
  }

  /** Presses or releases a mouse button, for a hold-to-place touch button. */
  setVirtualButton(button: number, down: boolean): void {
    if (down) this.mouseButtons.add(button);
    else this.mouseButtons.delete(button);
  }

  /**
   * Clears per-frame edges. The render loop calls this once, after everything
   * that could have read a press has run.
   */
  endFrame(): void {
    this.pressedThisFrame.clear();
  }

  /** Returns accumulated mouse movement since the last call, then clears it. */
  consumeLook(): { x: number; y: number } {
    const delta = { x: this.lookX, y: this.lookY };
    this.lookX = 0;
    this.lookY = 0;
    return delta;
  }

  /** Returns accumulated mouse-wheel movement since the last call. */
  consumeWheel(): number {
    const delta = this.wheelDelta;
    this.wheelDelta = 0;
    return delta;
  }

  requestPointerLock(): void {
    // A touch UI holds no pointer lock; its session already counts as control.
    if (this.pointerLocked || this.touchActive) return;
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

    // Auto-repeat fires keydown continuously; only the first one is an edge.
    if (!this.keys.has(event.code)) this.pressedThisFrame.add(event.code);
    this.keys.add(event.code);
    if (SCROLL_KEYS.has(event.code)) event.preventDefault();
  };

  private readonly onKeyUp = (event: KeyboardEvent): void => {
    this.keys.delete(event.code);
  };

  private readonly onMouseDown = (event: MouseEvent): void => {
    this.mouseButtons.add(event.button);
  };

  private readonly onMouseUp = (event: MouseEvent): void => {
    this.mouseButtons.delete(event.button);
  };

  private readonly onContextMenu = (event: Event): void => {
    // Right-drag should not open a menu mid-shift.
    event.preventDefault();
  };

  private readonly onWheel = (event: WheelEvent): void => {
    this.wheelDelta += event.deltaY;
  };

  private readonly onBlur = (): void => {
    // Without this, alt-tabbing mid-walk leaves the player sprinting forever.
    this.keys.clear();
    this.mouseButtons.clear();
    this.pressedThisFrame.clear();
    // A phone that loses focus mid-drag would otherwise keep walking on return.
    this.touchAxisX = 0;
    this.touchAxisZ = 0;
    this.touchMagnitude = 0;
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
      // A button held when the player pressed Esc would otherwise still read as
      // down on resume, and a placement would start by itself.
      this.mouseButtons.clear();
      this.pressedThisFrame.clear();
    }
    this.onLockChange?.(locked);
  };
}

/** Keys whose default browser behaviour (scrolling) we must suppress. */
const SCROLL_KEYS = new Set(['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
