import { Box3, Group, Vector3 } from 'three';
import type { BoxShape } from '../core/Physics';
import type { SlotSide } from '../game/Planogram';
import { addBox } from './build';
import type { ShopMaterials } from './materials';

export interface ShelfUnitConfig {
  /** Length along the unit's local Z axis (metres). */
  readonly length: number;
  /** Total width across both faces. */
  readonly width: number;
  readonly height: number;
  /** Y height of each shelf deck, measured from the floor. */
  readonly levels: readonly number[];
  readonly position: readonly [number, number, number];
  readonly rotationY?: number;
}

/** Where one shelf slot sits, in world space. */
export interface SlotAnchor {
  readonly bayIndex: number;
  readonly side: SlotSide;
  readonly levelIndex: number;
  /** Centre of the deck surface the stock stands on. */
  readonly position: Vector3;
  /** Y rotation that turns a pack to face the aisle. */
  readonly yaw: number;
  /** Metres of shelf run in this bay. */
  readonly bayWidth: number;
  /** Centre of the shelf-edge lip, where the price band goes. */
  readonly labelPosition: Vector3;
}

const BACK_PANEL = 0.09;
const DECK_THICKNESS = 0.05;
const DECK_LIP = 0.1;
const POST = 0.075;
const PLINTH_HEIGHT = 0.16;

const SIDES: readonly SlotSide[] = [-1, 1];

/**
 * A double-sided supermarket gondola: central back panel, shelves facing both
 * aisles, four corner posts. Built entirely from boxes so the level of detail
 * matches the rest of the grey-box shop.
 */
export class ShelfUnit {
  readonly group = new Group();
  /** One AABB per unit -- see the note in the constructor. */
  readonly colliders: BoxShape[];

  /** The resolved layout, kept so callers can ask where the slots are. */
  private readonly layout: {
    readonly length: number;
    readonly halfWidth: number;
    readonly deckCentre: number;
    readonly levels: readonly number[];
  };

  constructor(materials: ShopMaterials, config: ShelfUnitConfig) {
    const { length, width, height, levels } = config;
    const group = this.group;

    group.position.set(config.position[0], config.position[1], config.position[2]);
    if (config.rotationY) group.rotation.y = config.rotationY;

    const halfWidth = width / 2;
    const inner = BACK_PANEL / 2;
    const deckWidth = halfWidth - inner - 0.01;
    const deckCentre = inner + deckWidth / 2;
    const deckLength = length - 0.16;
    const backHeight = height - PLINTH_HEIGHT;

    this.layout = { length, halfWidth, deckCentre, levels };

    // Base plinth -- hides the floor gap under the bottom shelf.
    addBox(group, materials.plinth, [width, PLINTH_HEIGHT, length], [0, PLINTH_HEIGHT / 2, 0]);

    addBox(group, materials.frame, [BACK_PANEL, backHeight, length - 0.12], [
      0,
      PLINTH_HEIGHT + backHeight / 2,
      0,
    ]);

    for (const side of [-1, 1] as const) {
      for (const level of levels) {
        // Deck.
        addBox(group, materials.deck, [deckWidth, DECK_THICKNESS, deckLength], [
          side * deckCentre,
          level,
          0,
        ]);
        // Price-edge lip. This reads as the shelf-edge label strip and is where
        // the planogram label will be applied in M2.
        addBox(group, materials.frame, [0.03, DECK_LIP, deckLength], [
          side * (halfWidth - 0.015),
          level + DECK_LIP / 2 - 0.01,
          0,
        ]);
      }
    }

    for (const sx of [-1, 1] as const) {
      for (const sz of [-1, 1] as const) {
        addBox(group, materials.frame, [POST, height, POST], [
          sx * (halfWidth - POST / 2),
          height / 2,
          sz * (length / 2 - POST / 2),
        ]);
      }
    }

    // A single box collider around the whole footprint is plenty: the player
    // should never be inside a gondola, and one collider per unit is far
    // cheaper than one per shelf. It is exact for axis-aligned units, and a
    // safe over-estimate for rotated ones.
    group.updateMatrixWorld(true);
    const bounds = new Box3().setFromObject(group);
    const size = bounds.getSize(new Vector3());
    const centre = bounds.getCenter(new Vector3());
    this.colliders = [
      {
        center: { x: centre.x, y: centre.y, z: centre.z },
        half: { x: size.x / 2, y: size.y / 2, z: size.z / 2 },
      },
    ];
  }

  /**
   * Divides both faces of the unit into bays and returns the world-space
   * anchor for every shelf slot.
   *
   * The order is stable: side, then bay, then level. Callers zip this against
   * a planogram generated with the same `baysPerUnit`.
   */
  getSlotAnchors(baysPerUnit: number): SlotAnchor[] {
    this.group.updateMatrixWorld(true);

    const { length, halfWidth, deckCentre, levels } = this.layout;
    const bayWidth = length / baysPerUnit;
    const anchors: SlotAnchor[] = [];
    const local = new Vector3();

    for (const side of SIDES) {
      // A pack's front faces its own +Z, so quarter-turn it towards the aisle.
      const yaw = side === 1 ? Math.PI / 2 : -Math.PI / 2;

      for (let bayIndex = 0; bayIndex < baysPerUnit; bayIndex += 1) {
        const bayCentreZ = -length / 2 + bayWidth * (bayIndex + 0.5);

        for (let levelIndex = 0; levelIndex < levels.length; levelIndex += 1) {
          const deckY = levels[levelIndex] + DECK_THICKNESS / 2;

          local.set(side * deckCentre, deckY, bayCentreZ);
          const position = this.group.localToWorld(local.clone());

          // Just proud of the price-edge lip.
          local.set(side * (halfWidth + 0.008), levels[levelIndex] + DECK_LIP / 2 - 0.01, bayCentreZ);
          const labelPosition = this.group.localToWorld(local.clone());

          anchors.push({ bayIndex, side, levelIndex, position, yaw, bayWidth, labelPosition });
        }
      }
    }

    return anchors;
  }
}
