import {
  BoxGeometry,
  Mesh,
  type Material,
  type Object3D,
} from 'three';
import type { BoxShape } from '../core/Physics';

/**
 * Shared geometry and mesh building blocks.
 *
 * Every prop in the shop is assembled from axis-aligned boxes, so caching
 * geometry by size keeps the allocations down and makes the shelf and cage
 * builders read like a flat-pack instruction leaflet.
 */

const geometryCache = new Map<string, BoxGeometry>();

export function boxGeometry(w: number, h: number, d: number): BoxGeometry {
  const key = `${w.toFixed(3)}x${h.toFixed(3)}x${d.toFixed(3)}`;
  let geometry = geometryCache.get(key);
  if (!geometry) {
    geometry = new BoxGeometry(w, h, d);
    geometryCache.set(key, geometry);
  }
  return geometry;
}

export interface BoxOptions {
  /** Receives the directional light's shadow. Default true. */
  receiveShadow?: boolean;
  /** Casts a shadow. Default true. */
  castShadow?: boolean;
  /** Y rotation in radians. */
  rotateY?: number;
}

/**
 * Adds a box mesh to `parent`. Position is the centre of the box.
 */
export function addBox(
  parent: Object3D,
  material: Material,
  size: readonly [number, number, number],
  position: readonly [number, number, number],
  options: BoxOptions = {},
): Mesh {
  const mesh = new Mesh(boxGeometry(size[0], size[1], size[2]), material);
  mesh.position.set(position[0], position[1], position[2]);
  mesh.castShadow = options.castShadow ?? true;
  mesh.receiveShadow = options.receiveShadow ?? true;
  if (options.rotateY) mesh.rotation.y = options.rotateY;
  parent.add(mesh);
  return mesh;
}

/** Builds a `BoxShape` collider that matches a box added with `addBox`. */
export function boxShape(
  size: readonly [number, number, number],
  position: readonly [number, number, number],
): BoxShape {
  return {
    center: { x: position[0], y: position[1], z: position[2] },
    half: { x: size[0] / 2, y: size[1] / 2, z: size[2] / 2 },
  };
}

/** Frees every cached geometry. Called on teardown. */
export function disposeBoxGeometry(): void {
  for (const geometry of geometryCache.values()) geometry.dispose();
  geometryCache.clear();
}
