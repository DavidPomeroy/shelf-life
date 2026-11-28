import { Mesh, MeshStandardMaterial } from 'three';
import { getSku, type SkuId } from '../data/skus';
import { packGeometry } from './StockPreview';

/**
 * Builds a single visible pack of a product.
 *
 * The unit-sized shape geometries are cached in `StockPreview.packGeometry`, and
 * one material is shared per SKU, so a cage full of stock and two view models
 * cost one draw call each rather than one per pack.
 */
const materials = new Map<SkuId, MeshStandardMaterial>();

export function packMaterial(skuId: SkuId): MeshStandardMaterial {
  const cached = materials.get(skuId);
  if (cached) return cached;

  const sku = getSku(skuId);
  const material = new MeshStandardMaterial({
    color: sku.colour,
    roughness: 0.42,
    metalness: 0.04,
  });
  materials.set(skuId, material);
  return material;
}

export function createPackMesh(skuId: SkuId, castShadow = true): Mesh {
  const sku = getSku(skuId);
  const mesh = new Mesh(packGeometry(sku.shape), packMaterial(skuId));
  mesh.scale.set(sku.dims[0], sku.dims[1], sku.dims[2]);
  mesh.castShadow = castShadow;
  mesh.receiveShadow = castShadow;
  mesh.userData.skuId = skuId;
  return mesh;
}

export function disposePackMaterials(): void {
  for (const material of materials.values()) material.dispose();
  materials.clear();
}
