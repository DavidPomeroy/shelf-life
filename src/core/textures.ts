import { CanvasTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, SRGBColorSpace } from 'three';

/**
 * Procedural textures. Everything the shop needs visually is drawn on a canvas
 * at startup, so the project has zero binary asset dependencies until we decide
 * to upgrade to authored models.
 *
 * Textures are generated once and shared, so these functions must be cheap.
 */

const TILE_COLOURS = ['#c9ced5', '#d3d8de', '#c3c9d1', '#ced4da'];

/**
 * Supermarket vinyl floor: a 2x2 grid of slightly different tiles with grout
 * lines and a soft speckle, so the large flat floor has scale cues for motion.
 */
export function makeFloorTexture(
  repeatX: number,
  repeatY: number,
  anisotropy = 1,
): CanvasTexture {
  const size = 256;
  const { ctx, canvas } = createCanvas(size);
  const half = size / 2;

  for (let ty = 0; ty < 2; ty += 1) {
    for (let tx = 0; tx < 2; tx += 1) {
      ctx.fillStyle = TILE_COLOURS[(ty * 2 + tx) % TILE_COLOURS.length] as string;
      ctx.fillRect(tx * half, ty * half, half, half);
    }
  }

  // Grout.
  ctx.strokeStyle = 'rgba(120, 128, 138, 0.55)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(half, 0);
  ctx.lineTo(half, size);
  ctx.moveTo(0, half);
  ctx.lineTo(size, half);
  ctx.stroke();

  // Speckle. Seeded so the texture is identical on every load.
  const rand = mulberry32(0x5eed);
  ctx.fillStyle = 'rgba(90, 98, 110, 0.16)';
  for (let i = 0; i < 900; i += 1) {
    const x = rand() * size;
    const y = rand() * size;
    ctx.fillRect(x, y, 1.2, 1.2);
  }

  return finish(canvas, repeatX, repeatY, anisotropy);
}

/**
 * Corrugated cardboard for the boxes sitting in the roll cage. Horizontal
 * flutes plus a strip of packing tape down the middle.
 */
export function makeCardboardTexture(anisotropy = 1): CanvasTexture {
  const size = 128;
  const { ctx, canvas } = createCanvas(size);

  ctx.fillStyle = '#b98a5a';
  ctx.fillRect(0, 0, size, size);

  const rand = mulberry32(0xc0ffee);
  for (let y = 0; y < size; y += 3) {
    ctx.fillStyle = `rgba(90, 58, 28, ${0.05 + rand() * 0.07})`;
    ctx.fillRect(0, y, size, 1);
  }

  // Tape.
  ctx.fillStyle = 'rgba(232, 226, 210, 0.55)';
  ctx.fillRect(size * 0.42, 0, size * 0.16, size);
  ctx.fillStyle = 'rgba(150, 142, 122, 0.35)';
  ctx.fillRect(size * 0.42, 0, 1, size);
  ctx.fillRect(size * 0.58 - 1, 0, 1, size);

  return finish(canvas, 1, 1, anisotropy);
}

/**
 * The wire-mesh sides of a roll cage: opaque bars on a transparent background,
 * used with `alphaTest` so there is no transparency sorting to worry about.
 */
export function makeCageMeshTexture(repeatX = 3, repeatY = 4, anisotropy = 1): CanvasTexture {
  const size = 64;
  const cell = 8;
  const { ctx, canvas } = createCanvas(size);

  ctx.clearRect(0, 0, size, size);
  ctx.strokeStyle = '#cfd6de';
  ctx.lineWidth = 1.6;

  ctx.beginPath();
  for (let i = 0; i <= size; i += cell) {
    ctx.moveTo(i + 0.5, 0);
    ctx.lineTo(i + 0.5, size);
    ctx.moveTo(0, i + 0.5);
    ctx.lineTo(size, i + 0.5);
  }
  ctx.stroke();

  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.repeat.set(repeatX, repeatY);
  texture.anisotropy = anisotropy;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  return texture;
}

/** Brushed metal for the shelving frame and cage tubing. */
export function makeBrushedMetalTexture(anisotropy = 1): CanvasTexture {
  const size = 128;
  const { ctx, canvas } = createCanvas(size);

  ctx.fillStyle = '#9aa2ab';
  ctx.fillRect(0, 0, size, size);

  const rand = mulberry32(0xbeef);
  for (let i = 0; i < 420; i += 1) {
    const y = rand() * size;
    ctx.fillStyle = `rgba(${rand() > 0.5 ? 255 : 60}, ${rand() > 0.5 ? 255 : 60}, ${rand() > 0.5 ? 255 : 70}, ${rand() * 0.06})`;
    ctx.fillRect(0, y, size, 1);
  }

  return finish(canvas, 1, 1, anisotropy);
}

// --- helpers ---------------------------------------------------------------

function createCanvas(size: number): {
  ctx: CanvasRenderingContext2D;
  canvas: HTMLCanvasElement;
} {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas context unavailable');
  return { ctx, canvas };
}

function finish(
  canvas: HTMLCanvasElement,
  repeatX: number,
  repeatY: number,
  anisotropy: number,
): CanvasTexture {
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.repeat.set(repeatX, repeatY);
  texture.anisotropy = anisotropy;
  texture.minFilter = LinearMipmapLinearFilter;
  return texture;
}

/** Tiny deterministic PRNG so generated textures are stable across loads. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
