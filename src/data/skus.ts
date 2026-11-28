/**
 * The product catalogue.
 *
 * Dimensions are metres in the pack's own space: `x` runs along the shelf,
 * `y` is height, `z` is depth front-to-back. A pack is rotated about Y when it
 * is placed, so `z` ends up pointing into the shelf.
 *
 * Every category needs at least as many SKUs as a bay has shelf levels, so a
 * bay can be stocked without repeating a product vertically.
 */

export type SkuId = string;
export type CategoryId = 'tinned' | 'cereal' | 'pasta' | 'snacks' | 'drinks';
export type PackShape = 'box' | 'can' | 'bottle' | 'bag';

export interface Category {
  readonly id: CategoryId;
  readonly name: string;
}

export interface Sku {
  readonly id: SkuId;
  readonly brand: string;
  readonly name: string;
  readonly category: CategoryId;
  readonly shape: PackShape;
  /** Brand colour, used for the pack tint and the shelf-edge band. */
  readonly colour: number;
  /** Pack size in metres: [along the shelf, height, depth]. */
  readonly dims: readonly [number, number, number];
}

export const CATEGORIES: readonly Category[] = [
  { id: 'tinned', name: 'Tinned Goods' },
  { id: 'cereal', name: 'Cereals' },
  { id: 'pasta', name: 'Pasta & Rice' },
  { id: 'snacks', name: 'Snacks' },
  { id: 'drinks', name: 'Drinks' },
];

const CAN: readonly [number, number, number] = [0.075, 0.112, 0.075];
const CEREAL_BOX: readonly [number, number, number] = [0.2, 0.3, 0.075];
const SMALL_BOX: readonly [number, number, number] = [0.145, 0.075, 0.07];
const BAG: readonly [number, number, number] = [0.2, 0.26, 0.09];
const BOTTLE: readonly [number, number, number] = [0.09, 0.29, 0.09];

export const SKUS: readonly Sku[] = [
  // --- Tinned ------------------------------------------------------------
  { id: 'beans-owl', brand: 'Owl', name: 'Baked Beans 400g', category: 'tinned', shape: 'can', colour: 0x1f5fbf, dims: CAN },
  { id: 'peas-owl', brand: 'Owl', name: 'Garden Peas 300g', category: 'tinned', shape: 'can', colour: 0x2e8b57, dims: CAN },
  { id: 'corn-golden', brand: 'Golden', name: 'Sweetcorn 340g', category: 'tinned', shape: 'can', colour: 0xf2b705, dims: CAN },
  { id: 'tuna-marina', brand: 'Marina', name: 'Tuna Chunks 145g', category: 'tinned', shape: 'can', colour: 0x3aa6b9, dims: CAN },

  // --- Cereal ------------------------------------------------------------
  { id: 'flakes-harvest', brand: 'Harvest', name: 'Corn Flakes 500g', category: 'cereal', shape: 'box', colour: 0xe8d44d, dims: CEREAL_BOX },
  { id: 'wheat-crunch', brand: 'Harvest', name: 'Wheat Crunch 450g', category: 'cereal', shape: 'box', colour: 0xb5651d, dims: CEREAL_BOX },
  { id: 'oats-morn', brand: 'Morn', name: 'Porridge Oats 1kg', category: 'cereal', shape: 'box', colour: 0xd9c9a3, dims: CEREAL_BOX },
  { id: 'bran-stix', brand: 'Stix', name: 'Bran Sticks 375g', category: 'cereal', shape: 'box', colour: 0x8c5a2b, dims: CEREAL_BOX },

  // --- Pasta & Rice ------------------------------------------------------
  { id: 'penne-pasta', brand: 'Casa', name: 'Penne 500g', category: 'pasta', shape: 'bag', colour: 0x2f4f8f, dims: BAG },
  { id: 'fusilli-pasta', brand: 'Casa', name: 'Fusilli 500g', category: 'pasta', shape: 'bag', colour: 0x3f6fbf, dims: BAG },
  { id: 'basmati-pure', brand: 'Pure', name: 'Basmati Rice 1kg', category: 'pasta', shape: 'bag', colour: 0xc8a06a, dims: BAG },
  { id: 'noodles-quick', brand: 'Quick', name: 'Egg Noodles 300g', category: 'pasta', shape: 'bag', colour: 0xe0a83f, dims: BAG },

  // --- Snacks ------------------------------------------------------------
  { id: 'crisps-salt', brand: 'Crunch', name: 'Sea Salt Crisps 150g', category: 'snacks', shape: 'bag', colour: 0xd33b3b, dims: BAG },
  { id: 'crisps-cheese', brand: 'Crunch', name: 'Cheese Crisps 150g', category: 'snacks', shape: 'bag', colour: 0xf08a24, dims: BAG },
  { id: 'nuts-dry', brand: 'Grove', name: 'Roasted Nuts 200g', category: 'snacks', shape: 'bag', colour: 0x7a5230, dims: BAG },
  { id: 'crackers-thin', brand: 'Thin', name: 'Crackers 200g', category: 'snacks', shape: 'box', colour: 0xc9b458, dims: SMALL_BOX },

  // --- Drinks ------------------------------------------------------------
  { id: 'cola-fizz', brand: 'Fizz', name: 'Cola 2L', category: 'drinks', shape: 'bottle', colour: 0xa11b1b, dims: BOTTLE },
  { id: 'lemonade-fizz', brand: 'Fizz', name: 'Lemonade 2L', category: 'drinks', shape: 'bottle', colour: 0x3fa64b, dims: BOTTLE },
  { id: 'water-spring', brand: 'Spring', name: 'Still Water 1.5L', category: 'drinks', shape: 'bottle', colour: 0x4aa3d8, dims: BOTTLE },
  { id: 'orange-juice', brand: 'Grove', name: 'Orange Juice 1L', category: 'drinks', shape: 'bottle', colour: 0xe8871e, dims: BOTTLE },
];

const SKU_BY_ID = new Map<SkuId, Sku>(SKUS.map((sku) => [sku.id, sku]));

export function getSku(id: SkuId): Sku {
  const sku = SKU_BY_ID.get(id);
  if (!sku) throw new Error(`Unknown SKU "${id}"`);
  return sku;
}

const SKUS_BY_CATEGORY = new Map<CategoryId, Sku[]>();
for (const sku of SKUS) {
  const bucket = SKUS_BY_CATEGORY.get(sku.category) ?? [];
  bucket.push(sku);
  SKUS_BY_CATEGORY.set(sku.category, bucket);
}

export function skusInCategory(category: CategoryId): readonly Sku[] {
  return SKUS_BY_CATEGORY.get(category) ?? [];
}

export function categoryName(category: CategoryId): string {
  return CATEGORIES.find((c) => c.id === category)?.name ?? category;
}
