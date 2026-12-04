/**
 * client/materials.js
 * -------------------
 * Material library for the map. Each `mat` key used in shared/map.js maps to one
 * definition here; all boxes sharing a material are merged into a single mesh.
 *
 * A definition's `color` is the default tint. A box may override it with its own
 * `color`; tints are stored as vertex colours, so tinted boxes still share the
 * same material and draw call. `map` names a procedural texture (textures.js).
 */

import * as THREE from 'three';
import { TEXTURES, TILE_SIZE } from './textures.js';

export const MATERIAL_DEFS = {
  plain: { color: 0x9a9890, roughness: 0.9 },
  floor: { color: 0x9a968c, roughness: 0.78, map: 'tile' },
  floorWood: { color: 0x9a744d, roughness: 0.72, map: 'wood' },
  wall: { color: 0xb9b2a3, roughness: 0.95, map: 'plaster' },
  wallCool: { color: 0x96a3b0, roughness: 0.92, map: 'plaster' },
  wallTile: { color: 0xa9c4cf, roughness: 0.45, map: 'tile' },
  ceiling: { color: 0x57544f, roughness: 1 },
  wood: { color: 0x9c7449, roughness: 0.78, map: 'wood' },
  woodDark: { color: 0x5f4329, roughness: 0.8, map: 'wood' },
  metal: { color: 0xa4acb4, roughness: 0.42, metalness: 0.55, map: 'metal' },
  fabric: { color: 0x8a5a58, roughness: 1, map: 'fabric' },
  plastic: { color: 0x4d7fb8, roughness: 0.5 },
  paper: { color: 0xcfc7b0, roughness: 1 },
  plant: { color: 0x3f7f46, roughness: 1 },
  lamp: { color: 0x2a2a2a, emissive: 0xfff1d6, emissiveIntensity: 3.5 },
  exitDoor: { color: 0x1e5c38, roughness: 0.5, emissive: 0x2fbe6a, emissiveIntensity: 0.85 },
  glass: { color: 0xbfe3ff, roughness: 0.08, transparent: true, opacity: 0.22, noShadow: true },
  window: { color: 0x1c2740, emissive: 0x5f7fb8, emissiveIntensity: 0.9, noCollide: true },
  books: { color: 0xffffff, roughness: 0.9, map: 'books' },
  rug: { color: 0xffffff, roughness: 1, map: 'rug' },
};

/** Build the real THREE materials once. Returns { key: MeshStandardMaterial }. */
export function createMaterials() {
  const textures = TEXTURES;
  const mats = {};
  for (const [key, def] of Object.entries(MATERIAL_DEFS)) {
    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: def.roughness ?? 0.9,
      metalness: def.metalness ?? 0,
    });
    if (def.emissive) {
      mat.emissive = new THREE.Color(def.emissive);
      mat.emissiveIntensity = def.emissiveIntensity ?? 1;
    }
    if (def.transparent) {
      mat.transparent = true;
      mat.opacity = def.opacity ?? 0.3;
      mat.depthWrite = false;
    }
    if (def.map && textures[def.map]) {
      const tex = textures[def.map];
      tex.repeat.set(1 / TILE_SIZE, 1 / TILE_SIZE); // UVs are in metres, see world.js
      mat.map = tex;
    }
    mats[key] = mat;
  }
  return mats;
}
