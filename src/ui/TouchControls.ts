import type { Input } from '../core/Input';
import { getSku, type SkuId } from '../data/skus';

/** Drag deltas are scaled up: a thumb is less precise than a mouse. */
const LOOK_SCALE = 1.4;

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
  private readonly strip: HTMLElement | null;
  private readonly disposers: Array<() => void> = [];

  private started = false;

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
    this.strip = root.querySelector<HTMLElement>('#touch-products');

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
    this.requestImmersive();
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

  /**
   * Fullscreen and landscape lock where the platform allows them.
   *
   * Both are best-effort: iPhone Safari has no element fullscreen, and the
   * orientation lock is Chromium-only and needs fullscreen first, so the
   * landscape CSS is what actually guarantees a usable layout.
   */
  private requestImmersive(): void {
    try {
      void document.documentElement.requestFullscreen?.().catch(() => {});
    } catch {
      /* not supported */
    }

    try {
      void screen.orientation?.lock('landscape').catch(() => {});
    } catch {
      /* not supported */
    }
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

    this.deps.input.addLook(dx * LOOK_SCALE, dy * LOOK_SCALE);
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
    this.takeButton?.classList.remove('active');
    this.placeButton?.classList.remove('active');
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
