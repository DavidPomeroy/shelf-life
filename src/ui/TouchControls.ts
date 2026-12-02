import type { Input } from '../core/Input';
import { getSku, type SkuId } from '../data/skus';
import { immersiveActive, immersiveSupported, isStandalone, onImmersiveChange, requestImmersive } from './immersive';

/* Drag deltas are scaled up: a thumb is less precise than a mouse. The player
   can change the multiplier from the title card; see `lookSpeed`. */
const LOOK_SCALE_DEFAULT = 1.4;
const LOOK_SCALE_MIN = 0.6;
const LOOK_SCALE_MAX = 2.6;

/** Per-device preference: thumbs differ, and so do phone sizes. */
const LOOK_SCALE_KEY = 'shelf-life-look-speed';

/** Stick radius in CSS pixels, measured from where the thumb landed. */
const STICK_RADIUS = 64;

/** Deflection below this does nothing, so a resting thumb does not drift. */
const STICK_DEAD_ZONE = 0.14;

export interface TouchProduct {
  readonly skuId: SkuId;
  readonly count: number;
  /** How many are already in hand: the strip doubles as the hands display. */
  readonly carried: number;
}

export interface TouchView {
  readonly products: readonly TouchProduct[];
  readonly selected: number;
}

export interface TouchDeps {
  readonly input: Input;
  /** First tap: hand control to the player, which starts the shift and audio. */
  readonly onStart: () => void;
  /** A product chip was tapped. */
  readonly onSelect: (index: number) => void;
}

/**
 * Touch controls: a look area, a stick, two buttons and a product strip.
 *
 * Every gesture is translated into `Input`'s virtual channels rather than into
 * gameplay calls, so `Player` and `Interaction` run the same code on a phone as
 * on a desktop. Pointer events are used rather than touch events because they
 * give per-finger capture for free — and because they are what a headless
 * browser can drive in the test harness.
 */
export class TouchControls {
  /**
   * Phones and tablets. A touchscreen laptop reports a fine pointer and hover,
   * so it keeps the desktop UI; `?touch=1` forces this on for testing.
   */
  static supported(): boolean {
    const flag = new URLSearchParams(window.location.search).get('touch');
    if (flag === '1') return true;
    if (flag === '0') return false;
    if (window.matchMedia?.('(pointer: coarse)').matches) return true;
    return window.matchMedia?.('(hover: none)').matches === true && navigator.maxTouchPoints > 0;
  }

  private readonly root: HTMLElement | null;
  private readonly lookArea: HTMLElement | null;
  private readonly stick: HTMLElement | null;
  private readonly nub: HTMLElement | null;
  private readonly takeButton: HTMLElement | null;
  private readonly placeButton: HTMLElement | null;
  private readonly jumpButton: HTMLElement | null;
  private readonly pickButton: HTMLElement | null;
  private readonly fullscreenButton: HTMLElement | null;
  private readonly installHint: HTMLElement | null;
  private readonly lookSlider: HTMLInputElement | null;
  private readonly strip: HTMLElement | null;
  private readonly disposers: Array<() => void> = [];

  private started = false;
  private lookScale = LOOK_SCALE_DEFAULT;

  private lookPointer: number | null = null;
  private lookX = 0;
  private lookY = 0;

  private stickPointer: number | null = null;
  private stickX = 0;
  private stickY = 0;

  private chips: HTMLElement[] = [];
  private chipSignature = '';
  private selectedIndex = -1;

  constructor(
    private readonly deps: TouchDeps,
    root: ParentNode = document,
  ) {
    this.root = root.querySelector<HTMLElement>('#touch');
    this.lookArea = root.querySelector<HTMLElement>('#touch-look');
    this.stick = root.querySelector<HTMLElement>('#touch-stick');
    this.nub = root.querySelector<HTMLElement>('#touch-nub');
    this.takeButton = root.querySelector<HTMLElement>('#touch-take');
    this.placeButton = root.querySelector<HTMLElement>('#touch-place');
    this.jumpButton = root.querySelector<HTMLElement>('#touch-jump');
    this.pickButton = root.querySelector<HTMLElement>('#touch-pick');
    this.fullscreenButton = root.querySelector<HTMLElement>('#touch-fullscreen');
    this.installHint = root.querySelector<HTMLElement>('#install-hint');
    this.lookSlider = root.querySelector<HTMLInputElement>('#touch-look-speed');
    this.strip = root.querySelector<HTMLElement>('#touch-products');

    // Look speed is the one setting worth a control: a thumb is not a mouse, and
    // the right multiplier depends on the phone and the person holding it.
    this.lookScale = this.readLookScale();
    if (this.lookSlider) {
      this.lookSlider.value = String(this.lookScale);
      this.listen(this.lookSlider, 'input', this.onLookSpeedInput);
    }

    if (this.jumpButton) {
      this.listen(this.jumpButton, 'pointerdown', this.onJumpDown);
      this.listen(this.jumpButton, 'pointerup', this.onJumpUp);
      this.listen(this.jumpButton, 'pointercancel', this.onJumpUp);
      this.listen(this.jumpButton, 'pointerleave', this.onJumpUp);
    }

    if (this.pickButton) {
      this.listen(this.pickButton, 'pointerdown', this.onPickDown);
      this.listen(this.pickButton, 'pointerup', this.onPickUp);
      this.listen(this.pickButton, 'pointercancel', this.onPickUp);
      this.listen(this.pickButton, 'pointerleave', this.onPickUp);
    }

    if (this.fullscreenButton) this.listen(this.fullscreenButton, 'click', this.onFullscreenClick);
    this.disposers.push(onImmersiveChange(() => this.syncImmersive()));
    this.syncImmersive();

    if (this.lookArea) {
      this.listen(this.lookArea, 'pointerdown', this.onLookDown);
      this.listen(this.lookArea, 'pointermove', this.onLookMove);
      this.listen(this.lookArea, 'pointerup', this.onLookUp);
      this.listen(this.lookArea, 'pointercancel', this.onLookUp);
    }

    if (this.stick) {
      this.listen(this.stick, 'pointerdown', this.onStickDown);
      this.listen(this.stick, 'pointermove', this.onStickMove);
      this.listen(this.stick, 'pointerup', this.onStickUp);
      this.listen(this.stick, 'pointercancel', this.onStickUp);
    }

    if (this.takeButton) {
      this.listen(this.takeButton, 'pointerdown', this.onTakeDown);
      this.listen(this.takeButton, 'pointerup', this.onTakeUp);
      this.listen(this.takeButton, 'pointercancel', this.onTakeUp);
      this.listen(this.takeButton, 'pointerleave', this.onTakeUp);
    }

    if (this.placeButton) {
      this.listen(this.placeButton, 'pointerdown', this.onPlaceDown);
      this.listen(this.placeButton, 'pointerup', this.onPlaceUp);
      this.listen(this.placeButton, 'pointercancel', this.onPlaceUp);
      this.listen(this.placeButton, 'pointerleave', this.onPlaceUp);
    }

    // A long press on a button must not open a context menu mid-shift.
    this.listen(document, 'contextmenu', this.onContextMenu);
    this.listen(document, 'visibilitychange', this.onVisibilityChange);
  }

  /** First tap on the title card: this gesture is what takes control. */
  begin(): void {
    if (this.started) return;
    this.started = true;

    this.root?.classList.remove('hidden');
    this.deps.input.setTouchActive(true);
    this.deps.onStart();
    // This tap is the user gesture Chrome and iOS want before anything
    // fullscreen-shaped is allowed, so ask now rather than from a timer.
    void requestImmersive().then(() => this.syncImmersive());
    this.syncImmersive();
  }

  /** Syncs the product strip. Chips rebuild only when the cage contents change. */
  update(view: TouchView): void {
    const signature = view.products
      .map((product) => `${product.skuId}:${product.count}:${product.carried}`)
      .join('|');
    if (signature !== this.chipSignature) {
      this.chipSignature = signature;
      this.rebuildChips(view.products);
    }

    if (view.selected !== this.selectedIndex) {
      this.selectedIndex = view.selected;
      this.markSelection(view.selected);
    }
  }

  dispose(): void {
    for (const off of this.disposers) off();
    this.disposers.length = 0;
    this.releaseAll();
    this.deps.input.setTouchActive(false);
  }

  private listen<E extends Event>(
    target: EventTarget,
    type: string,
    handler: (event: E) => void,
  ): void {
    const listener = handler as EventListener;
    target.addEventListener(type, listener);
    this.disposers.push(() => target.removeEventListener(type, listener));
  }

  /** A tap on the retry chip. Same gesture requirement as the first tap. */
  private readonly onFullscreenClick = (): void => {
    void requestImmersive().then(() => this.syncImmersive());
  };

  /**
   * Keep the retry chip and the iPhone hint honest.
   *
   * Three states, and a given platform is only ever in one: fullscreen works
   * (offer the chip until we are in it), it does not exist at all (iPhone, so
   * point at the home screen instead), or we are already running *from* the home
   * screen (neither — there is no chrome left to hide).
   */
  private syncImmersive(): void {
    const canAsk = immersiveSupported() && !isStandalone();
    if (this.fullscreenButton) this.fullscreenButton.hidden = !canAsk || immersiveActive();
    if (this.installHint) this.installHint.hidden = canAsk || isStandalone();
  }

  // --- Look ----------------------------------------------------------------

  private readonly onLookDown = (event: PointerEvent): void => {
    if (!this.started || this.lookPointer !== null) return;
    this.lookPointer = event.pointerId;
    this.lookX = event.clientX;
    this.lookY = event.clientY;
    this.lookArea?.setPointerCapture(event.pointerId);
    event.preventDefault();
  };

  private readonly onLookMove = (event: PointerEvent): void => {
    if (event.pointerId !== this.lookPointer) return;

    const dx = event.clientX - this.lookX;
    const dy = event.clientY - this.lookY;
    this.lookX = event.clientX;
    this.lookY = event.clientY;

    this.deps.input.addLook(dx * this.lookScale, dy * this.lookScale);
    event.preventDefault();
  };

  private readonly onLookUp = (event: PointerEvent): void => {
    if (event.pointerId !== this.lookPointer) return;
    this.lookPointer = null;
  };

  // --- Stick ---------------------------------------------------------------

  private readonly onStickDown = (event: PointerEvent): void => {
    if (!this.started || this.stickPointer !== null) return;
    this.stickPointer = event.pointerId;
    // The stick is centred where the thumb landed: thumbs are not accurate
    // enough to find a small fixed pad at speed.
    this.stickX = event.clientX;
    this.stickY = event.clientY;
    this.stick?.setPointerCapture(event.pointerId);
    this.moveNub(0, 0);
    event.preventDefault();
  };

  private readonly onStickMove = (event: PointerEvent): void => {
    if (event.pointerId !== this.stickPointer) return;

    const dx = event.clientX - this.stickX;
    const dy = event.clientY - this.stickY;
    const distance = Math.hypot(dx, dy);
    const reach = Math.min(distance, STICK_RADIUS);
    const nx = distance > 0 ? dx / distance : 0;
    const ny = distance > 0 ? dy / distance : 0;

    this.moveNub(nx * reach, ny * reach);

    const deflection = reach / STICK_RADIUS;
    const strength = deflection < STICK_DEAD_ZONE ? 0 : deflection;
    // Screen up is forward, which is -z in the player's wish direction.
    this.deps.input.setTouchAxis(nx * strength, -ny * strength);
    event.preventDefault();
  };

  private readonly onStickUp = (event: PointerEvent): void => {
    if (event.pointerId !== this.stickPointer) return;
    this.stickPointer = null;
    this.moveNub(0, 0);
    this.deps.input.setTouchAxis(0, 0);
  };

  private moveNub(x: number, y: number): void {
    if (this.nub) this.nub.style.transform = `translate(${x}px, ${y}px)`;
  }

  // --- Buttons -------------------------------------------------------------

  private readonly onTakeDown = (event: PointerEvent): void => {
    event.preventDefault();
    this.takeButton?.classList.add('active');
    // The same virtual key the E key produces: one edge per tap.
    this.deps.input.setVirtualKey('KeyE', true);
  };

  private readonly onTakeUp = (): void => {
    this.takeButton?.classList.remove('active');
    this.deps.input.setVirtualKey('KeyE', false);
  };

  private readonly onPlaceDown = (event: PointerEvent): void => {
    event.preventDefault();
    this.placeButton?.classList.add('active');
    // Hold-to-place reads the same mouse button the desktop holds down.
    this.deps.input.setVirtualButton(0, true);
  };

  private readonly onPlaceUp = (): void => {
    this.placeButton?.classList.remove('active');
    this.deps.input.setVirtualButton(0, false);
  };

  private readonly onJumpDown = (event: PointerEvent): void => {
    event.preventDefault();
    this.jumpButton?.classList.add('active');
    // The same hold-the-Space key the keyboard uses; the player latches the jump.
    this.deps.input.setVirtualKey('Space', true);
  };

  private readonly onJumpUp = (): void => {
    this.jumpButton?.classList.remove('active');
    this.deps.input.setVirtualKey('Space', false);
  };

  private readonly onPickDown = (event: PointerEvent): void => {
    event.preventDefault();
    this.pickButton?.classList.add('active');
    // Held, like Place: lifting a pack costs the same kind of time.
    this.deps.input.setVirtualKey('KeyF', true);
  };

  private readonly onPickUp = (): void => {
    this.pickButton?.classList.remove('active');
    this.deps.input.setVirtualKey('KeyF', false);
  };

  private readonly onLookSpeedInput = (): void => {
    const value = Number(this.lookSlider?.value);
    if (!Number.isFinite(value) || value <= 0) return;

    this.lookScale = Math.min(LOOK_SCALE_MAX, Math.max(LOOK_SCALE_MIN, value));
    try {
      localStorage.setItem(LOOK_SCALE_KEY, String(this.lookScale));
    } catch {
      // Private browsing can refuse storage; the setting still applies now.
    }
  };

  /** Reads the remembered look speed, falling back to the default. */
  private readLookScale(): number {
    let stored = Number.NaN;
    try {
      stored = Number(localStorage.getItem(LOOK_SCALE_KEY));
    } catch {
      /* storage unavailable */
    }

    if (!Number.isFinite(stored) || stored <= 0) return LOOK_SCALE_DEFAULT;
    return Math.min(LOOK_SCALE_MAX, Math.max(LOOK_SCALE_MIN, stored));
  }

  // --- Housekeeping --------------------------------------------------------

  private readonly onContextMenu = (event: Event): void => {
    event.preventDefault();
  };

  /**
   * A phone that goes to the home screen or takes a call must not come back to
   * a shift that ran on without it. Dropping control stops the clock, which is
   * what Esc does to the pointer-lock path.
   */
  private readonly onVisibilityChange = (): void => {
    if (!this.started) return;

    if (document.visibilityState === 'visible') {
      this.deps.input.setTouchActive(true);
      return;
    }

    this.releaseAll();
    this.deps.input.setTouchActive(false);
  };

  /** Drops every held gesture. Used when control is lost mid-touch. */
  private releaseAll(): void {
    this.lookPointer = null;
    this.stickPointer = null;
    this.moveNub(0, 0);
    this.deps.input.setTouchAxis(0, 0);
    this.deps.input.setVirtualButton(0, false);
    this.deps.input.setVirtualKey('KeyE', false);
    this.deps.input.setVirtualKey('KeyF', false);
    this.deps.input.setVirtualKey('Space', false);
    this.takeButton?.classList.remove('active');
    this.placeButton?.classList.remove('active');
    this.jumpButton?.classList.remove('active');
    this.pickButton?.classList.remove('active');
  }

  // --- Product strip -------------------------------------------------------

  private rebuildChips(products: readonly TouchProduct[]): void {
    const strip = this.strip;
    if (!strip) return;

    strip.replaceChildren(
      ...products.map((product, index) => {
        const sku = getSku(product.skuId);

        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'touch-chip';
        chip.setAttribute('aria-pressed', 'false');
        chip.setAttribute(
          'aria-label',
          `${sku.brand} ${sku.name}, ${product.count} left, ${product.carried} in hand`,
        );

        const swatch = document.createElement('i');
        swatch.style.setProperty('--chip', `#${sku.colour.toString(16).padStart(6, '0')}`);

        const label = document.createElement('span');
        label.textContent = sku.name.replace(/\s+\d.*$/, '');

        const count = document.createElement('b');
        count.textContent = String(product.count);

        chip.append(swatch, label, count);

        if (product.carried > 0) {
          const held = document.createElement('em');
          held.textContent = `+${product.carried}`;
          chip.append(held);
          chip.classList.add('in-hand');
        }

        chip.addEventListener('pointerdown', (event) => {
          // The strip scrolls sideways; a tap must not also drag it.
          event.preventDefault();
          event.stopPropagation();
          this.deps.onSelect(index);
        });

        return chip;
      }),
    );

    this.chips = Array.from(strip.querySelectorAll<HTMLElement>('.touch-chip'));
    // Force the next `update` to paint the selection onto the new chips.
    this.selectedIndex = -1;
  }

  private markSelection(index: number): void {
    this.chips.forEach((chip, chipIndex) => {
      chip.setAttribute('aria-pressed', String(chipIndex === index));
    });

    this.chips[index]?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }
}
