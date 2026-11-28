import { DoubleSide, MeshStandardMaterial } from 'three';
import {
  makeBrushedMetalTexture,
  makeCageMeshTexture,
  makeCardboardTexture,
  makeFloorTexture,
} from '../core/textures';

/**
 * One material set for the whole shop. Materials are expensive to create and
 * each unique material is a draw-call bucket, so everything shares from here
 * and differs only in geometry.
 */
export interface ShopMaterials {
  readonly floor: MeshStandardMaterial;
  readonly wall: MeshStandardMaterial;
  readonly ceiling: MeshStandardMaterial;
  readonly lightPanel: MeshStandardMaterial;
  readonly frame: MeshStandardMaterial;
  readonly deck: MeshStandardMaterial;
  readonly plinth: MeshStandardMaterial;
  readonly cageMetal: MeshStandardMaterial;
  readonly cageMesh: MeshStandardMaterial;
  readonly cardboard: MeshStandardMaterial;
  readonly door: MeshStandardMaterial;
  readonly signage: MeshStandardMaterial;
}

/**
 * @param anisotropy `renderer.capabilities.getMaxAnisotropy()` -- keeps the
 *   floor from smearing into mush at grazing angles, which is most of what you
 *   see in first person.
 * @param floorRepeat How many times the 1.6 m tile texture repeats across the
 *   floor, as `[x, y]`.
 */
export function createShopMaterials(
  anisotropy: number,
  floorRepeat: readonly [number, number],
): ShopMaterials {
  const floorTexture = makeFloorTexture(floorRepeat[0], floorRepeat[1], anisotropy);
  const metalTexture = makeBrushedMetalTexture(anisotropy);
  const cardboardTexture = makeCardboardTexture(anisotropy);

  const cageMeshTexture = makeCageMeshTexture(3, 4, anisotropy);

  return {
    floor: new MeshStandardMaterial({
      map: floorTexture,
      roughness: 0.68,
      metalness: 0.02,
    }),
    wall: new MeshStandardMaterial({ color: 0xe6e9ed, roughness: 0.94 }),
    ceiling: new MeshStandardMaterial({ color: 0xd9dde3, roughness: 0.98 }),
    lightPanel: new MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xfff4d6,
      emissiveIntensity: 2.4,
      roughness: 0.4,
    }),
    frame: new MeshStandardMaterial({
      map: metalTexture,
      color: 0x8f99a4,
      metalness: 0.72,
      roughness: 0.42,
    }),
    deck: new MeshStandardMaterial({
      color: 0xeef1f4,
      metalness: 0.12,
      roughness: 0.55,
    }),
    plinth: new MeshStandardMaterial({
      color: 0x5b6670,
      metalness: 0.3,
      roughness: 0.68,
    }),
    cageMetal: new MeshStandardMaterial({
      map: metalTexture,
      color: 0xc3ccd6,
      metalness: 0.85,
      roughness: 0.32,
    }),
    cageMesh: new MeshStandardMaterial({
      map: cageMeshTexture,
      color: 0xdfe6ee,
      metalness: 0.6,
      roughness: 0.5,
      side: DoubleSide,
      alphaTest: 0.35,
    }),
    cardboard: new MeshStandardMaterial({
      map: cardboardTexture,
      roughness: 0.92,
      metalness: 0.0,
    }),
    door: new MeshStandardMaterial({ color: 0x2f363d, roughness: 0.8 }),
    signage: new MeshStandardMaterial({
      color: 0xffd23f,
      emissive: 0xffb300,
      emissiveIntensity: 0.45,
      roughness: 0.6,
    }),
  };
}
