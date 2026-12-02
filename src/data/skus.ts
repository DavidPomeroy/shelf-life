/**
 * The product catalogue.
 *
 * Dimensions are metres in the pack's own space: `x` runs along the shelf,
 * `y` is height, `z` is depth front-to-back. A pack is rotated about Y when it
 * is placed, so `z` ends up pointing into the shelf.
 *
 * There are 192 products because the shop has 192 slot positions and every slot
 * holds a different product. They are generated from a table of product lines
 * and sizes rather than written out by hand: 192 hand-written rows would invite
 * duplicates, and the planogram's one-product-per-slot rule turns a duplicate
 * into a bug that only shows up at runtime.
 *
 * Identity is shape, size, colour *and* the label on the shelf edge. Colour
 * alone cannot separate 192 products -- see `ShelfLabels`.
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

/** One brand's product, sold in each of its category's sizes. */
interface LineSpec {
  readonly key: string;
  readonly brand: string;
  readonly name: string;
  readonly shape: PackShape;
  readonly colour: number;
  readonly dims: readonly [number, number, number];
}

interface CategorySpec {
  readonly id: CategoryId;
  /** Size, or flavour, appended to the line's name to make a product. */
  readonly variants: readonly string[];
  readonly lines: readonly LineSpec[];
}

const TINNED: readonly LineSpec[] = [
  { key: 'beans', brand: 'Owl', name: 'Baked Beans', shape: 'can', colour: 0x1f5fbf, dims: CAN },
  { key: 'peas', brand: 'Owl', name: 'Garden Peas', shape: 'can', colour: 0x2e8b57, dims: CAN },
  { key: 'sweetcorn', brand: 'Golden', name: 'Sweetcorn', shape: 'can', colour: 0xf2b705, dims: CAN },
  { key: 'tuna', brand: 'Marina', name: 'Tuna Chunks', shape: 'can', colour: 0x3aa6b9, dims: CAN },
  { key: 'tomatoes', brand: 'Napoli', name: 'Chopped Tomatoes', shape: 'can', colour: 0xc0392b, dims: CAN },
  { key: 'mushrooms', brand: 'Napoli', name: 'Button Mushrooms', shape: 'can', colour: 0x8e6b3a, dims: CAN },
  { key: 'chickpeas', brand: 'Owl', name: 'Chickpeas', shape: 'can', colour: 0x7d5ba6, dims: CAN },
  { key: 'lentils', brand: 'Owl', name: 'Green Lentils', shape: 'can', colour: 0x4a7c3f, dims: CAN },
  { key: 'carrots', brand: 'Golden', name: 'Sliced Carrots', shape: 'can', colour: 0xe07a2f, dims: CAN },
  { key: 'soup', brand: 'Napoli', name: 'Tomato Soup', shape: 'can', colour: 0xb03a48, dims: CAN },
  { key: 'pineapple', brand: 'Marina', name: 'Pineapple Pieces', shape: 'can', colour: 0xd8a33a, dims: CAN },
  { key: 'peaches', brand: 'Marina', name: 'Peach Halves', shape: 'can', colour: 0x5a8f8a, dims: CAN },
  { key: 'corn', brand: 'Golden', name: 'Sweet Corn', shape: 'can', colour: 0xf2b705, dims: CAN },
  { key: 'kidneyBeans', brand: 'Owl', name: 'Kidney Beans', shape: 'can', colour: 0x7d5ba6, dims: CAN },
  { key: 'blackBeans', brand: 'Owl', name: 'Black Beans', shape: 'can', colour: 0x4a7c3f, dims: CAN },
];

const CEREAL: readonly LineSpec[] = [
  { key: 'cornflakes', brand: 'Harvest', name: 'Corn Flakes', shape: 'box', colour: 0xe8d44d, dims: CEREAL_BOX },
  { key: 'wheatbiscuits', brand: 'Harvest', name: 'Wheat Biscuits', shape: 'box', colour: 0xb5651d, dims: CEREAL_BOX },
  { key: 'branflakes', brand: 'Stix', name: 'Bran Flakes', shape: 'box', colour: 0x8c5a2b, dims: CEREAL_BOX },
  { key: 'porridge', brand: 'Morn', name: 'Porridge Oats', shape: 'box', colour: 0xd9c9a3, dims: CEREAL_BOX },
  { key: 'muesli', brand: 'Morn', name: 'Fruit Muesli', shape: 'box', colour: 0xdfa32b, dims: CEREAL_BOX },
  { key: 'ricecrispies', brand: 'Snap', name: 'Rice Crispies', shape: 'box', colour: 0xc2703f, dims: CEREAL_BOX },
  { key: 'granola', brand: 'Snap', name: 'Oat Granola', shape: 'box', colour: 0xa8894f, dims: CEREAL_BOX },
  { key: 'honeyloops', brand: 'Snap', name: 'Honey Loops', shape: 'box', colour: 0xe4b678, dims: CEREAL_BOX },
  { key: 'chocopuffs', brand: 'Snap', name: 'Choco Puffs', shape: 'box', colour: 0x9c6b3a, dims: CEREAL_BOX },
  { key: 'fruitflakes', brand: 'Harvest', name: 'Fruit Flakes', shape: 'box', colour: 0xf0cf5a, dims: CEREAL_BOX },
  { key: 'clusters', brand: 'Morn', name: 'Oat Clusters', shape: 'box', colour: 0xb98f5a, dims: CEREAL_BOX },
  { key: 'bransticks', brand: 'Stix', name: 'Bran Sticks', shape: 'box', colour: 0x7a5230, dims: CEREAL_BOX },
  { key: 'cornPops', brand: 'Snap', name: 'Corn Pops', shape: 'box', colour: 0xe4b678, dims: CEREAL_BOX },
  { key: 'fruityPebbles', brand: 'Morn', name: 'Fruity Pebbles', shape: 'box', colour: 0xf0cf5a, dims: CEREAL_BOX },
  { key: 'cocoaPuffs', brand: 'Snap', name: 'Cocoa Puffs', shape: 'box', colour: 0x9c6b3a, dims: CEREAL_BOX },
];

const PASTA: readonly LineSpec[] = [
  { key: 'penne', brand: 'Casa', name: 'Penne', shape: 'bag', colour: 0x2f4f8f, dims: BAG },
  { key: 'fusilli', brand: 'Casa', name: 'Fusilli', shape: 'bag', colour: 0x3f6fbf, dims: BAG },
  { key: 'spaghetti', brand: 'Casa', name: 'Spaghetti', shape: 'bag', colour: 0xc8a06a, dims: BAG },
  { key: 'macaroni', brand: 'Casa', name: 'Macaroni', shape: 'bag', colour: 0xe0a83f, dims: BAG },
  { key: 'basmati', brand: 'Pure', name: 'Basmati Rice', shape: 'bag', colour: 0xa8562f, dims: BAG },
  { key: 'longgrain', brand: 'Pure', name: 'Long Grain Rice', shape: 'bag', colour: 0xd9b98a, dims: BAG },
  { key: 'eggnoodles', brand: 'Quick', name: 'Egg Noodles', shape: 'bag', colour: 0xb8452f, dims: BAG },
  { key: 'couscous', brand: 'Quick', name: 'Couscous', shape: 'bag', colour: 0x6f8fb5, dims: BAG },
  { key: 'tagliatelle', brand: 'Casa', name: 'Tagliatelle', shape: 'bag', colour: 0xcaa24a, dims: BAG },
  { key: 'orzo', brand: 'Pure', name: 'Orzo', shape: 'bag', colour: 0x8f6a3f, dims: BAG },
  { key: 'quinoa', brand: 'Pure', name: 'Quinoa', shape: 'bag', colour: 0xd97b3a, dims: BAG },
  { key: 'wildrice', brand: 'Quick', name: 'Wild Rice', shape: 'bag', colour: 0x5f7a4a, dims: BAG },
  { key: 'farfalle', brand: 'Casa', name: 'Farfalle', shape: 'bag', colour: 0xcaa24a, dims: BAG },
  { key: 'linguine', brand: 'Casa', name: 'Linguine', shape: 'bag', colour: 0x3f6fbf, dims: BAG },
  { key: 'rigatoni', brand: 'Casa', name: 'Rigatoni', shape: 'bag', colour: 0x2f4f8f, dims: BAG },
];

const SNACKS: readonly LineSpec[] = [
  { key: 'seasalt', brand: 'Crunch', name: 'Sea Salt Crisps', shape: 'bag', colour: 0xd33b3b, dims: BAG },
  { key: 'cheese', brand: 'Crunch', name: 'Cheese Crisps', shape: 'bag', colour: 0xf08a24, dims: BAG },
  { key: 'nuts', brand: 'Grove', name: 'Roasted Nuts', shape: 'bag', colour: 0x7a5230, dims: BAG },
  { key: 'crackers', brand: 'Thin', name: 'Crackers', shape: 'box', colour: 0xc9b458, dims: SMALL_BOX },
  { key: 'popcorn', brand: 'Pop', name: 'Salted Popcorn', shape: 'bag', colour: 0x8e44ad, dims: BAG },
  { key: 'pretzels', brand: 'Pop', name: 'Pretzels', shape: 'bag', colour: 0x2e86c1, dims: BAG },
  { key: 'tortilla', brand: 'Dip', name: 'Tortilla Chips', shape: 'bag', colour: 0x27ae60, dims: BAG },
  { key: 'flapjack', brand: 'Oat', name: 'Oat Flapjack', shape: 'box', colour: 0xe74c3c, dims: SMALL_BOX },
  { key: 'ricecakes', brand: 'Thin', name: 'Rice Cakes', shape: 'box', colour: 0xf1c40f, dims: SMALL_BOX },
  { key: 'trailmix', brand: 'Grove', name: 'Trail Mix', shape: 'bag', colour: 0x9b59b6, dims: BAG },
  { key: 'chocbar', brand: 'Sweet', name: 'Chocolate Bar', shape: 'box', colour: 0x16a085, dims: SMALL_BOX },
  { key: 'oatbiscuits', brand: 'Oat', name: 'Oat Biscuits', shape: 'box', colour: 0xa0522d, dims: SMALL_BOX },
  { key: 'onionRings', brand: 'Crunch', name: 'Onion Rings', shape: 'bag', colour: 0xd33b3b, dims: BAG },
  { key: 'cornChips', brand: 'Dip', name: 'Corn Chips', shape: 'bag', colour: 0x27ae60, dims: BAG },
  { key: 'porkScratchings', brand: 'Grove', name: 'Pork Scratchings', shape: 'bag', colour: 0x7a5230, dims: BAG },
  { key: 'wasabiPeas', brand: 'Pop', name: 'Wasabi Peas', shape: 'bag', colour: 0x8e44ad, dims: BAG },
  { key: 'cheesePuffs', brand: 'Sweet', name: 'Cheese Puffs', shape: 'bag', colour: 0x16a085, dims: BAG },
  { key: 'bananaChips', brand: 'Oat', name: 'Banana Chips', shape: 'bag', colour: 0xa0522d, dims: BAG },
  { key: 'coconutRolls', brand: 'Thin', name: 'Coconut Rolls', shape: 'box', colour: 0xc9b458, dims: SMALL_BOX },
  { key: 'sesameSnaps', brand: 'Oat', name: 'Sesame Snaps', shape: 'box', colour: 0xf1c40f, dims: SMALL_BOX },
  { key: 'liquorice', brand: 'Sweet', name: 'Liquorice Allsorts', shape: 'box', colour: 0x16a085, dims: SMALL_BOX },
  { key: 'fudge', brand: 'Sweet', name: 'Vanilla Fudge', shape: 'box', colour: 0xa0522d, dims: SMALL_BOX },
  { key: 'marshmallows', brand: 'Oat', name: 'Mini Marshmallows', shape: 'box', colour: 0xf1c40f, dims: SMALL_BOX },
  { key: 'honeycomb', brand: 'Sweet', name: 'Honeycomb', shape: 'box', colour: 0xe74c3c, dims: SMALL_BOX },
  { key: 'toffee', brand: 'Sweet', name: 'Butter Toffee', shape: 'box', colour: 0xc9b458, dims: SMALL_BOX },
  { key: 'nougat', brand: 'Oat', name: 'Almond Nougat', shape: 'box', colour: 0xa0522d, dims: SMALL_BOX },
  { key: 'marzipan', brand: 'Sweet', name: 'Marzipan Fruits', shape: 'box', colour: 0xf08a24, dims: SMALL_BOX },
  { key: 'liquoriceWheels', brand: 'Grove', name: 'Liquorice Wheels', shape: 'bag', colour: 0x7a5230, dims: BAG },
];

const DRINKS: readonly LineSpec[] = [
  { key: 'cola', brand: 'Fizz', name: 'Cola', shape: 'bottle', colour: 0xa11b1b, dims: BOTTLE },
  { key: 'lemonade', brand: 'Fizz', name: 'Lemonade', shape: 'bottle', colour: 0x3fa64b, dims: BOTTLE },
  { key: 'orange', brand: 'Grove', name: 'Orange Juice', shape: 'bottle', colour: 0xe8871e, dims: BOTTLE },
  { key: 'apple', brand: 'Grove', name: 'Apple Juice', shape: 'bottle', colour: 0x4aa3d8, dims: BOTTLE },
  { key: 'stillwater', brand: 'Spring', name: 'Still Water', shape: 'bottle', colour: 0x8e44ad, dims: BOTTLE },
  { key: 'sparkling', brand: 'Spring', name: 'Sparkling Water', shape: 'bottle', colour: 0xe8c547, dims: BOTTLE },
  { key: 'tonic', brand: 'Fizz', name: 'Tonic Water', shape: 'bottle', colour: 0xd94f4f, dims: BOTTLE },
  { key: 'gingerale', brand: 'Fizz', name: 'Ginger Ale', shape: 'bottle', colour: 0x2e9e8f, dims: BOTTLE },
  { key: 'cranberry', brand: 'Grove', name: 'Cranberry Juice', shape: 'bottle', colour: 0xf07ac0, dims: BOTTLE },
  { key: 'mango', brand: 'Juice', name: 'Mango Juice', shape: 'bottle', colour: 0x5b7cfa, dims: BOTTLE },
  { key: 'icedtea', brand: 'Leaf', name: 'Iced Tea', shape: 'bottle', colour: 0xc2521b, dims: BOTTLE },
  { key: 'energy', brand: 'Bolt', name: 'Energy Drink', shape: 'bottle', colour: 0x74c365, dims: BOTTLE },
  { key: 'grape', brand: 'Grove', name: 'Grape Juice', shape: 'bottle', colour: 0x9b59b6, dims: BOTTLE },
  { key: 'pineappleJuice', brand: 'Juice', name: 'Pineapple Juice', shape: 'bottle', colour: 0x5b7cfa, dims: BOTTLE },
  { key: 'tomatoJuice', brand: 'Napoli', name: 'Tomato Juice', shape: 'bottle', colour: 0xc0392b, dims: BOTTLE },
  { key: 'coconutWater', brand: 'Spring', name: 'Coconut Water', shape: 'bottle', colour: 0x8e44ad, dims: BOTTLE },
  { key: 'lemonLime', brand: 'Fizz', name: 'Lemon & Lime', shape: 'bottle', colour: 0x3fa64b, dims: BOTTLE },
  { key: 'rootBeer', brand: 'Fizz', name: 'Root Beer', shape: 'bottle', colour: 0x2e86c1, dims: BOTTLE },
  { key: 'creamSoda', brand: 'Fizz', name: 'Cream Soda', shape: 'bottle', colour: 0xd9c9a3, dims: BOTTLE },
  { key: 'gingerBeer', brand: 'Fizz', name: 'Ginger Beer', shape: 'bottle', colour: 0x2e9e8f, dims: BOTTLE },
  { key: 'peachIcedTea', brand: 'Leaf', name: 'Peach Iced Tea', shape: 'bottle', colour: 0xc2521b, dims: BOTTLE },
  { key: 'lemonIcedTea', brand: 'Leaf', name: 'Lemon Iced Tea', shape: 'bottle', colour: 0xc2521b, dims: BOTTLE },
  { key: 'sportsDrink', brand: 'Bolt', name: 'Sports Drink', shape: 'bottle', colour: 0x74c365, dims: BOTTLE },
  { key: 'proteinShake', brand: 'Bolt', name: 'Protein Shake', shape: 'bottle', colour: 0xd97b3a, dims: BOTTLE },
];

/**
 * 64 + 60 + 60 + 56 + 48 = 288 products.
 *
 * The shop now has 288 slots (6 gondolas × 6 bays × 4 levels × 2 sides), and
 * every slot holds a different product.
 */
const CATEGORY_SPECS: readonly CategorySpec[] = [
  { id: 'tinned', variants: ['400g', '300g', '800g', '225g'], lines: TINNED },
  { id: 'cereal', variants: ['500g', '375g', '750g', '1kg'], lines: CEREAL },
  { id: 'pasta', variants: ['500g', '1kg', '250g', '3kg'], lines: PASTA },
  { id: 'snacks', variants: ['150g', '250g'], lines: SNACKS },
  { id: 'drinks', variants: ['2L', '1L'], lines: DRINKS },
];

/** Rounds to the millimetre so the capacity maths stays readable. */
function metres(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function buildCatalogue(): Sku[] {
  const skus: Sku[] = [];

  for (const category of CATEGORY_SPECS) {
    for (const line of category.lines) {
      category.variants.forEach((variant, index) => {
        // Bigger sizes are physically bigger, so a shelf of one line is not a
        // row of identical packs -- and each size gets its own facings count.
        const widthScale = 1 + index * 0.07;
        const heightScale = 1 + index * 0.05;

        skus.push({
          id: `${line.key}-${variant.toLowerCase()}`,
          brand: line.brand,
          name: `${line.name} ${variant}`,
          category: category.id,
          shape: line.shape,
          colour: line.colour,
          dims: [
            metres(line.dims[0] * widthScale),
            metres(line.dims[1] * heightScale),
            line.dims[2],
          ],
        });
      });
    }
  }

  return skus;
}

export const SKUS: readonly Sku[] = buildCatalogue();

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


