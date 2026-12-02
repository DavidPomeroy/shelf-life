import {
  BoxGeometry,
  Color,
  DirectionalLight,
  Group,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  Scene,
  Vector3,
} from 'three';
import {
  generatePlanogram,
  makeSlotId,
  type Planogram,
  type PlanogramSlot,
  type ShopLayout,
  type SlotSide,
} from '../game/Planogram';
import { SHOP } from '../core/constants';
import type { Physics } from '../core/Physics';
import { addBox, boxShape } from './build';
import { createShopMaterials, type ShopMaterials } from './materials';
import { ShelfUnit, type SlotAnchor } from './ShelfUnit';
import { ShelfStock } from './ShelfStock';
import { StockPreview, type SlotPlacement } from './StockPreview';
import { ShelfLabels } from './ShelfLabels';
import { Overstock } from './Overstock';

/**
 * An invisible box you can aim at to identify a shelf slot.
 *
 * These are never added to the scene: they exist only as raycast geometry, so
 * 192 of them cost nothing to render.
 */
export interface SlotPicker {
  readonly mesh: Mesh;
  readonly slot: PlanogramSlot;
  readonly anchor: SlotAnchor;
}

/** Metres of floor per tile texture repeat. */
const FLOOR_TILE_SIZE = 1.6;

const GONDOLA_LENGTH = 12;
const GONDOLA_WIDTH = 1.2;
const GONDOLA_HEIGHT = 2.05;
/** Y heights of the four shelf decks on each face. */
const GONDOLA_LEVELS = [0.34, 0.82, 1.3, 1.78];
/** X positions of the six gondolas. Gaps between them are 3 m aisles. */
const GONDOLA_X = [-9.45, -6.3, -2.1, 2.1, 6.3, 9.45];
/** Each gondola is split into bays this many times along its length. */
const BAYS_PER_UNIT = 6;

const SHOP_SIDES: readonly SlotSide[] = [-1, 1];

/** Change this to get a different shop. Fixed for now; will come from a URL. */
/** One seed for the shop, so every level opens the same shelves in the same order. */
export const SHOP_SEED = 20261128;

/** Renderer settings the composition root hands down; see `core/quality.ts`. */
export interface WorldOptions {
  /** Shadow map edge in pixels. 0 turns the key light's shadow off. */
  readonly shadowMapSize?: number;
  /** One cell of the shelf-label atlas, in pixels. */
  readonly labelCell?: { readonly width: number; readonly height: number };
  /**
   * The planogram to stock. The composition root generates it, because the run
   * plan and the level are worked out from it *before* the world exists — and
   * because a run has to point at the same slot objects the shelf will fill.
   */
  readonly planogram?: Planogram;
  /**
   * How many faces of the shop carry stock. Past this the shelving stands bare,
   * which is how a level gates the shop without moving a wall or hiding an
   * aisle: an unopened face reads as "delivery pending". Defaults to all of it.
   */
  readonly faces?: number;
}

/**
 * Owns the scene graph, the static collision and the planogram. Anything that
 * moves (player, cage) lives elsewhere.
 */
export class World {
  readonly scene = new Scene();
  readonly materials: ShopMaterials;
  readonly shelfUnits: ShelfUnit[] = [];
  readonly planogram: Planogram;
  readonly stockPreview: StockPreview;
  readonly shelfStock: ShelfStock;
  readonly shelfLabels: ShelfLabels;
  readonly overstock: Overstock;
  readonly slotPickers: readonly SlotPicker[];

  /** Faces of the shop that carry stock; see `WorldOptions.faces`. */
  readonly faces: number;
  /** Every slot the player can aim at: the stock-carrying faces only. */
  readonly stockedSlots: readonly PlanogramSlot[];
  /** How many bays carry stock, i.e. how much of the shop this level opens. */
  readonly stockedBays: number;

  /** Where the player starts, in world space, and the yaw they face. */
  readonly spawn = new Vector3(0, 1, 7.8);
  readonly spawnYaw = 0;

  constructor(
    private readonly physics: Physics,
    private readonly anisotropy: number,
    private readonly options: WorldOptions = {},
  ) {
    // Set before anything is stocked: `buildStock` reads it to decide how much
    // of the shop gets products on it.
    this.faces = Math.max(1, Math.floor(options.faces ?? Number.MAX_SAFE_INTEGER));

    this.materials = createShopMaterials(anisotropy, [
      SHOP.width / FLOOR_TILE_SIZE,
      SHOP.depth / FLOOR_TILE_SIZE,
    ]);

    // Only ever visible above the wall line, but a cold night blue beats an
    // empty black void when the camera peeks over the top.
    this.scene.background = new Color(0x11161d);
    this.buildLighting(options.shadowMapSize ?? 2048);
    this.buildRoom();
    this.buildGondolas();

    // Parked beside the stockroom door, out of the aisles but on the way in.
    this.overstock = new Overstock(this.physics, this.materials, new Vector3(-2.4, 0, -8.8));
    this.scene.add(this.overstock.group);
    this.physics.addStaticBox({
      center: { x: -2.4, y: 0.86, z: -8.8 },
      half: { x: 0.45, y: 0.86, z: 0.4 },
    });

    const stock = this.buildStock();
    this.planogram = stock.planogram;
    this.stockPreview = stock.preview;
    this.shelfStock = stock.stock;
    this.shelfLabels = stock.labels;
    this.slotPickers = stock.pickers;
    this.stockedSlots = stock.slots;
    this.stockedBays = new Set(stock.slots.map((slot) => slot.bayId)).size;
    this.scene.add(this.stockPreview.group, this.shelfStock.group, this.shelfLabels.group);
  }

  /** Everything aimable: shelf slots plus the overstock cage. */
  get pickerMeshes(): Mesh[] {
    return [...this.slotPickers.map((picker) => picker.mesh), this.overstock.picker];
  }

  /** Facings the shop can hold, and how many are already on the shelf. */
  get fillSummary(): { facings: number; filled: number } {
    let facings = 0;
    let filled = 0;
    for (const slot of this.stockedSlots) {
      facings += slot.capacity;
      filled += slot.filled;
    }
    return { facings, filled };
  }

  private buildLighting(shadowMapSize: number): void {
    // The room environment does most of the ambient fill (see environment.ts),
    // so these lights only add direction, shadow and a warm/cool tint.
    const hemisphere = new HemisphereLight(0xeaf0ff, 0x8d949c, 0.6);
    hemisphere.position.set(0, SHOP.wallHeight, 0);
    this.scene.add(hemisphere);

    // Key light. Above the ceiling and outside the walls, but neither casts a
    // shadow, so it reads as the room's own overhead lighting.
    const key = new DirectionalLight(0xfff6ea, 2.3);
    key.position.set(7, 16, 5);
    key.target.position.set(0, 0, 0);
    key.castShadow = shadowMapSize > 0;
    if (shadowMapSize > 0) key.shadow.mapSize.set(shadowMapSize, shadowMapSize);
    key.shadow.camera.left = -15;
    key.shadow.camera.right = 15;
    key.shadow.camera.top = 15;
    key.shadow.camera.bottom = -15;
    key.shadow.camera.near = 1;
    key.shadow.camera.far = 50;
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.02;
    this.scene.add(key, key.target);

    // Fill from the opposite corner so shadowed faces are not flat.
    const fill = new DirectionalLight(0xdfe9ff, 0.45);
    fill.position.set(-9, 9, -10);
    this.scene.add(fill);
  }

  private buildRoom(): void {
    const { width, depth, wallHeight, wallThickness } = SHOP;

    // --- Floor -------------------------------------------------------------
    const floor = new Mesh(
      new PlaneGeometry(width, depth),
      this.materials.floor,
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.scene.add(floor);

    // A thick slab rather than a plane collider, so nothing can tunnel through
    // it at high speed.
    this.physics.addStaticBox({
      center: { x: 0, y: -0.5, z: 0 },
      half: { x: width / 2, y: 0.5, z: depth / 2 },
    });

    // --- Walls -------------------------------------------------------------
    const wallGroup = new Group();
    const halfWidth = width / 2;
    const halfDepth = depth / 2;

    const wallSpecs: Array<{ size: [number, number, number]; pos: [number, number, number] }> = [
      { size: [width, wallHeight, wallThickness], pos: [0, wallHeight / 2, -halfDepth] },
      { size: [width, wallHeight, wallThickness], pos: [0, wallHeight / 2, halfDepth] },
      { size: [wallThickness, wallHeight, depth], pos: [-halfWidth, wallHeight / 2, 0] },
      { size: [wallThickness, wallHeight, depth], pos: [halfWidth, wallHeight / 2, 0] },
    ];

    for (const spec of wallSpecs) {
      addBox(wallGroup, this.materials.wall, spec.size, spec.pos);
      this.physics.addStaticBox(boxShape(spec.size, spec.pos));
    }
    this.scene.add(wallGroup);

    // --- Ceiling and light panels -----------------------------------------
    const ceiling = new Mesh(new PlaneGeometry(width, depth), this.materials.ceiling);
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.y = wallHeight;
    ceiling.receiveShadow = false;
    ceiling.castShadow = false;
    this.scene.add(ceiling);

    const ceilingGroup = new Group();
    for (const x of [-3.6, 3.6]) {
      for (const z of [-6, 0, 6]) {
        addBox(
          ceilingGroup,
          this.materials.lightPanel,
          [2.4, 0.06, 1.2],
          [x, wallHeight - 0.05, z],
          { castShadow: false, receiveShadow: false },
        );
      }
    }
    this.scene.add(ceilingGroup);

    // --- Stockroom door ----------------------------------------------------
    // A landmark so the player can orient at a glance, and the hook for the
    // "next cage arrives" beat in a later milestone.
    const doorGroup = new Group();
    addBox(doorGroup, this.materials.door, [1.9, 2.35, 0.08], [0, 1.175, -halfDepth + 0.2]);
    addBox(doorGroup, this.materials.signage, [1.4, 0.16, 0.03], [0, 2.62, -halfDepth + 0.22], {
      castShadow: false,
    });
    this.scene.add(doorGroup);
  }

  private buildGondolas(): void {
    GONDOLA_X.forEach((x, index) => {
      const unit = new ShelfUnit(this.materials, {
        length: GONDOLA_LENGTH,
        width: GONDOLA_WIDTH,
        height: GONDOLA_HEIGHT,
        levels: GONDOLA_LEVELS,
        position: [x, 0, 0],
      });
      unit.group.name = `gondola-${index}`;
      this.shelfUnits.push(unit);
      this.scene.add(unit.group);
      for (const collider of unit.colliders) this.physics.addStaticBox(collider);
    });
  }

  /**
   * Generates the planogram and pairs every slot with its world-space anchor.
   *
   * The two are matched by slot id rather than array order, because the shelf
   * walks sides/bays/levels while the planogram walks units/sides/bays/levels.
   */
  private buildStock(): {
    planogram: Planogram;
    preview: StockPreview;
    stock: ShelfStock;
    labels: ShelfLabels;
    pickers: SlotPicker[];
    slots: PlanogramSlot[];
  } {
    const layout = shopLayout(this.shelfUnits.length);

    const planogram = this.options.planogram ?? generatePlanogram(SHOP_SEED, layout);

    const anchors = new Map<string, SlotAnchor>();
    this.shelfUnits.forEach((unit, unitIndex) => {
      for (const anchor of unit.getSlotAnchors(BAYS_PER_UNIT)) {
        anchors.set(
          makeSlotId(unitIndex, anchor.bayIndex, anchor.side, anchor.levelIndex),
          anchor,
        );
      }
    });

    const placements: SlotPlacement[] = [];
    let missingAnchors = 0;
    for (const slot of planogram.slots) {
      const anchor = anchors.get(slot.id);
      if (!anchor) {
        missingAnchors += 1;
        continue;
      }
      placements.push({ slot, anchor });
    }

    if (missingAnchors > 0) {
      // A mismatch means the planogram layout and the shelving disagree, which
      // would leave invisible slots. Loud in dev, survivable in production.
      console.warn(`[world] ${missingAnchors} planogram slots have no shelf anchor`);
    }

    // A level only opens part of the shop. The rest keeps its shelving and gets
    // nothing else — no packs, no ghosts, no labels and no aim targets — so an
    // unopened face cannot be worked, and reads as "delivery pending" rather
    // than as work you cannot reach.
    const stocked = placements.filter(({ slot }) => slot.faceIndex < this.faces);

    return {
      planogram,
      preview: new StockPreview(stocked),
      stock: new ShelfStock(stocked),
      labels: new ShelfLabels(stocked, this.anisotropy, this.options.labelCell),
      pickers: buildSlotPickers(stocked),
      slots: stocked.map(({ slot }) => slot),
    };
  }
}

/**
 * The shop's dimensions as a planogram layout.
 *
 * Shared so the run plan, the level list and the world are generated from the
 * same numbers: a run has to point at the slots the shelf will actually fill.
 */
export function shopLayout(unitCount = GONDOLA_X.length): ShopLayout {
  return {
    unitCount,
    baysPerUnit: BAYS_PER_UNIT,
    bayWidth: GONDOLA_LENGTH / BAYS_PER_UNIT,
    levelCount: GONDOLA_LEVELS.length,
    sides: SHOP_SIDES,
  };
}

/**
 * Builds the invisible aiming targets for every slot.
 *
 * The box covers the volume a product would occupy on the deck, so aiming at
 * the front of a shelf, at the products, or into the gap above them all resolve
 * to the same slot. They are never added to the scene.
 */
function buildSlotPickers(placements: readonly SlotPlacement[]): SlotPicker[] {
  const geometry = new BoxGeometry(1, 1, 1);
  const material = new MeshBasicMaterial();

  return placements.map(({ slot, anchor }) => {
    const mesh = new Mesh(geometry, material);
    mesh.position.copy(anchor.position);
    // Lift the pick box from the deck surface into the space above it.
    mesh.position.y += 0.2;
    mesh.rotation.y = anchor.yaw;
    mesh.scale.set(anchor.bayWidth - 0.02, 0.42, 0.5);
    mesh.updateMatrixWorld(true);

    const picker: SlotPicker = { mesh, slot, anchor };
    mesh.userData.slotPicker = picker;
    return picker;
  });
}
