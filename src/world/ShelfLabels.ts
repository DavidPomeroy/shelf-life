import {
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Group,
  LinearFilter,
  Mesh,
  MeshStandardMaterial,
  Vector3,
} from 'three';
import { getSku } from '../data/skus';
import type { SlotPlacement } from './StockPreview';

/**
 * Atlas grid, one cell per slot: 16 x 16 = 256 cells.
 *
 * The shop has 248 slots, so 12 x 16 was six short and the last 56 slots simply
 * had no sticker. The grid now covers the current shop with headroom. The cell
 * size is a quality setting: 288 x 45 is about one texel per screen pixel at
 * reading distance, and `?lite=1` halves it to 192 x 32 when memory matters.
 */
const COLS = 16;
const ROWS = 16;
const FULL_CELL = { width: 288, height: 45 };
const CELL_COUNT = COLS * ROWS;

export interface LabelCell {
  readonly width: number;
  readonly height: number;
}

/** Physical sticker size in metres. 8.5:1, matching a cell's aspect. */
const LABEL_W = 0.6;
const LABEL_H = 0.07;
/** How far proud of the shelf-edge band the sticker floats. */
const LIFT = 0.012;

/**
 * Text labels for the shelf edges.
 *
 * Shape and colour cannot identify a shop's worth of products; the name on the
 * strip is what makes "where does this go?" answerable. Each slot gets a sticker
 * at the start of its shelf-edge band showing the brand and product.
 *
 * All the stickers are drawn into one canvas atlas and merged into a single
 * BufferGeometry, so the whole shop costs one draw call and one texture. The
 * stickers are deliberately narrower than their band: a band is 28:1 and text
 * mapped across that width would be stretched beyond reading.
 */
export class ShelfLabels {
  readonly group = new Group();

  /** How many slots actually got a sticker. The rest had nowhere to go. */
  readonly labelledCount: number;

  private readonly texture: CanvasTexture;
  private readonly geometry: BufferGeometry;
  private readonly material: MeshStandardMaterial;

  constructor(
    placements: readonly SlotPlacement[],
    anisotropy = 1,
    cell: LabelCell = FULL_CELL,
  ) {
    if (placements.length > CELL_COUNT) {
      console.warn(
        `[shelf-labels] ${placements.length} slots but only ${CELL_COUNT} atlas cells: ` +
          `${placements.length - CELL_COUNT} slots will be unlabelled. Raise COLS/ROWS.`,
      );
    }
    this.labelledCount = Math.min(placements.length, CELL_COUNT);

    const canvas = document.createElement('canvas');
    canvas.width = COLS * cell.width;
    canvas.height = ROWS * cell.height;

    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('[shelf-labels] no 2D canvas context');

    this.drawAtlas(ctx, placements, cell);

    this.texture = new CanvasTexture(canvas);
    this.texture.minFilter = LinearFilter;
    this.texture.magFilter = LinearFilter;
    this.texture.generateMipmaps = false;
    this.texture.anisotropy = anisotropy;

    this.geometry = buildGeometry(placements);
    this.material = new MeshStandardMaterial({
      map: this.texture,
      roughness: 0.85,
      metalness: 0,
    });

    const mesh = new Mesh(this.geometry, this.material);
    mesh.name = 'shelf-labels';
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    this.group.add(mesh);
  }

  private drawAtlas(
    ctx: CanvasRenderingContext2D,
    placements: readonly SlotPlacement[],
    cell: LabelCell,
  ): void {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);

    placements.forEach(({ slot }, index) => {
      if (index >= CELL_COUNT) return;

      const col = index % COLS;
      const row = Math.floor(index / COLS);
      const x = col * cell.width;
      const y = row * cell.height;

      const sku = getSku(slot.skuId);
      const font = (size: number) =>
        `600 ${size}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;

      // White sticker with a category-coloured spine, like a price strip.
      ctx.fillStyle = '#f4f1e8';
      ctx.fillRect(x, y, cell.width, cell.height);
      ctx.fillStyle = colourCss(sku.colour);
      ctx.fillRect(x, y, Math.max(4, Math.round(cell.width * 0.024)), cell.height);

      // Everything scales with the cell, so a lite atlas is a smaller copy of
      // the same sticker rather than a cropped one.
      const text = `${sku.brand} ${sku.name}`;
      const margin = Math.round(cell.width * 0.052);
      const available = cell.width - margin * 1.5;

      let size = Math.round(cell.height * 0.58);
      ctx.font = font(size);
      const width = ctx.measureText(text).width;
      if (width > available) {
        size = Math.floor((size * available) / width);
        ctx.font = font(size);
      }

      ctx.fillStyle = '#1b1b1b';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, x + margin, y + cell.height / 2 + 1);
    });
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
    this.texture.dispose();
  }
}

function colourCss(hex: number): string {
  return `#${hex.toString(16).padStart(6, '0')}`;
}

/**
 * One quad per slot, all in one geometry.
 *
 * Gondolas run along Z, so a label faces down the aisle: its normal is +/-X and
 * its text advances along -/+Z. Which way round that is depends on the shelf
 * side, because a sticker read from the west face is mirrored relative to one
 * read from the east.
 */
function buildGeometry(placements: readonly SlotPlacement[]): BufferGeometry {
  const count = Math.min(placements.length, CELL_COUNT);

  const positions = new Float32Array(count * 4 * 3);
  const uvs = new Float32Array(count * 4 * 2);
  const indices = new Uint32Array(count * 6);

  const up = new Vector3(0, 1, 0);
  const outward = new Vector3();
  const right = new Vector3();
  const origin = new Vector3();
  const corner = new Vector3();

  const halfW = LABEL_W / 2;
  const halfH = LABEL_H / 2;

  placements.slice(0, count).forEach(({ anchor }, i) => {
    const east = anchor.side === 1;
    // Normal is +/-X; text advances -Z on the east face, +Z on the west.
    outward.set(east ? 1 : -1, 0, 0);
    right.set(0, 0, east ? -1 : 1);

    const run = anchor.bayWidth - 0.06;
    // Anchored at the start of the run (the reader's left), not centred.
    origin
      .copy(anchor.labelPosition)
      .addScaledVector(right, -run / 2 + halfW)
      .addScaledVector(outward, LIFT);

    const col = i % COLS;
    const row = Math.floor(i / COLS);
    const u0 = col / COLS;
    const u1 = (col + 1) / COLS;
    const vTop = 1 - row / ROWS;
    const vBottom = 1 - (row + 1) / ROWS;

    const quad = [
      { sx: -1, sy: -1, u: u0, v: vBottom },
      { sx: 1, sy: -1, u: u1, v: vBottom },
      { sx: 1, sy: 1, u: u1, v: vTop },
      { sx: -1, sy: 1, u: u0, v: vTop },
    ];

    quad.forEach((point, cornerIndex) => {
      corner
        .copy(origin)
        .addScaledVector(right, point.sx * halfW)
        .addScaledVector(up, point.sy * halfH);

      const p = (i * 4 + cornerIndex) * 3;
      positions[p] = corner.x;
      positions[p + 1] = corner.y;
      positions[p + 2] = corner.z;

      const t = (i * 4 + cornerIndex) * 2;
      uvs[t] = point.u;
      uvs[t + 1] = point.v;
    });

    const base = i * 4;
    const k = i * 6;
    indices[k] = base;
    indices[k + 1] = base + 1;
    indices[k + 2] = base + 2;
    indices[k + 3] = base;
    indices[k + 4] = base + 2;
    indices[k + 5] = base + 3;
  });

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new BufferAttribute(uvs, 2));
  geometry.setIndex(new BufferAttribute(indices, 1));
  geometry.computeVertexNormals();

  return geometry;
}
