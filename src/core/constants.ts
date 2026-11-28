/**
 * Simulation and world constants that more than one module needs to agree on.
 * Everything here is a hard tuning knob -- change it and the game changes.
 */

/** Physics runs at a fixed 60 Hz, decoupled from the render rate. */
export const FIXED_STEP = 1 / 60;

/**
 * Gravity is deliberately harsher than 9.81. Real gravity feels floaty in
 * first-person games because we have no sense of the missing weight.
 */
export const GRAVITY_Y = -20;

/** Shop footprint in metres. The origin sits at the middle of the floor. */
export const SHOP = {
  width: 18,
  depth: 20,
  wallHeight: 3.35,
  wallThickness: 0.3,
} as const;
