/**
 * How much of the renderer a device gets.
 *
 * Three settings cost a mid-range phone more than anything else in this scene:
 * the framebuffer (pixel ratio), the shadow map, and the shelf-label atlas. A
 * phone gets less of all three; `?lite=1` takes the rest away for a device that
 * still struggles, and doubles as the way to test the low path on a desktop.
 */

export interface Quality {
  readonly mode: 'desktop' | 'touch' | 'lite';
  /** Ceiling applied to `window.devicePixelRatio`. */
  readonly maxPixelRatio: number;
  /** Shadow map edge in pixels. 0 turns shadows off entirely. */
  readonly shadowMapSize: number;
  /** One cell of the shelf-label atlas, in pixels. */
  readonly labelCell: { readonly width: number; readonly height: number };
}

/** The label cell the shop is designed around; see `ShelfLabels`. */
const FULL_CELL = { width: 288, height: 45 };

/** Half the pixels: the names are still legible, the texture is a quarter. */
const LITE_CELL = { width: 192, height: 32 };

export function chooseQuality(touch: boolean, lite: boolean): Quality {
  if (lite) {
    return { mode: 'lite', maxPixelRatio: 1, shadowMapSize: 0, labelCell: LITE_CELL };
  }

  if (touch) {
    return { mode: 'touch', maxPixelRatio: 1.5, shadowMapSize: 1024, labelCell: FULL_CELL };
  }

  return { mode: 'desktop', maxPixelRatio: 2, shadowMapSize: 2048, labelCell: FULL_CELL };
}

/** `?lite=1` requests the smallest settings. */
export function liteRequested(): boolean {
  return new URLSearchParams(window.location.search).get('lite') === '1';
}
