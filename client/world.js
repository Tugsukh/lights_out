/**
 * client/world.js
 * ---------------
 * Turns the data in shared/map.js into a Three.js scene: merged geometry for
 * the static map, the point lights, the local player's weak light, and the
 * player's graphics-quality setting.
 *
 * The same collision boxes the server uses (MAP.solids) are handed back to the
 * game loop, so client prediction and server validation can never disagree
 * about where the walls are.
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MAP, wingAt } from '/shared/map.js';
import { CONFIG } from '/shared/config.js';
import { createMaterials, MATERIAL_DEFS } from './materials.js';

/**
 * BoxGeometry for one map box, with UVs in metres so a texture keeps the same
 * scale on a 30 m wall and on a 20 cm chair leg, and a per-vertex tint.
 */
function boxGeometry(b) {
  const g = new THREE.BoxGeometry(b.w, b.h, b.d);
  g.translate(b.x, b.y + b.h / 2, b.z);

  // BoxGeometry face order: +x, -x, +y, -y, +z, -z (4 vertices each).
  // A face's default UVs run 0..1; scale them by the face's real size in metres.
  const spans = [
    [b.d, b.h], [b.d, b.h], // east / west
    [b.w, b.d], [b.w, b.d], // top / bottom
    [b.w, b.h], [b.w, b.h], // south / north
  ];
  const uv = g.attributes.uv;
  for (let f = 0; f < 6; f++) {
    for (let v = 0; v < 4; v++) {
      const i = f * 4 + v;
      uv.setXY(i, uv.getX(i) * spans[f][0], uv.getY(i) * spans[f][1]);
    }
  }

  // Tint: the box's own colour, or the material's default colour.
  const def = MATERIAL_DEFS[b.mat] || MATERIAL_DEFS.plain;
  const tint = new THREE.Color(b.color ?? def.color ?? 0xffffff);
  const count = g.attributes.position.count;
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    colors[i * 3] = tint.r;
    colors[i * 3 + 1] = tint.g;
    colors[i * 3 + 2] = tint.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}

export function createWorld(canvas) {
  const view = CONFIG.view;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, view.maxPixelRatio));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = view.exposure;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x04050a);
  scene.fog = new THREE.FogExp2(0x04050a, view.fogDensity);

  const camera = new THREE.PerspectiveCamera(view.fov, 1, view.near, view.far);
  scene.add(camera); // the camera carries the player's light, so it must be in the scene

  // --- Base lighting: a dim moonlit ambience so nothing is pure black -------
  const ambient = new THREE.AmbientLight(0x8fa0c8, 0.26);
  const hemi = new THREE.HemisphereLight(0x5c6c90, 0x1c1610, 0.34);
  scene.add(ambient, hemi);

  // --- Static map: one merged mesh per material ------------------------------
  const materials = createMaterials();
  const staticGroup = new THREE.Group(); // always visible
  const overheadGroup = new THREE.Group(); // roof / ceilings / upper floor
  scene.add(staticGroup, overheadGroup);

  const wingShades = {}; // wing id -> its own copy of the lamp-shade material
  const buckets = new Map();
  for (const b of MAP.boxes) {
    if (b.invisible) continue; // collision-only filler inside furniture: not drawn
    if (b.mat === 'exitDoor') continue; // the exit door is its own animated mesh (stations.js)
    const def = MATERIAL_DEFS[b.mat];
    const mat = def ? b.mat : 'wall'; // unknown material names fall back to wall
    // Lamp shades are split by wing, so one wing's shades can go dark in a power cut.
    const key = `${mat}|${b.lobbyHidden ? 1 : 0}|${mat === 'lamp' && b.wing ? b.wing : ''}`;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(b);
  }
  for (const [key, list] of buckets) {
    const [matName, hidden, wing] = key.split('|');
    const parts = list.map(boxGeometry);
    const merged = mergeGeometries(parts, false);
    for (const p of parts) p.dispose();
    const def = MATERIAL_DEFS[matName];
    let material = materials[matName];
    if (wing) {
      if (!wingShades[wing]) wingShades[wing] = material.clone();
      material = wingShades[wing];
    }
    const mesh = new THREE.Mesh(merged, material);
    mesh.castShadow = !def.noShadow;
    mesh.receiveShadow = true;
    (hidden === '1' ? overheadGroup : staticGroup).add(mesh);
  }

  // --- Map lights ------------------------------------------------------------
  const spots = []; // shadow-casting ceiling spots (switched by the graphics quality)
  for (const l of MAP.lights) {
    if (l.spot) {
      let light;
      // A downward spotlight: keeps the tall hall bright without the light
      // bleeding through walls into the neighbouring rooms.
      light = new THREE.SpotLight(l.color, l.intensity, l.distance, 1.05, 0.55, 1.6);
      light.position.set(l.x, l.y, l.z);
      light.target.position.set(l.x, 0, l.z);
      scene.add(light.target);
      light.userData.baseIntensity = l.intensity;
      light.userData.wing = wingAt(l.x).id;
      spots.push(light);
      if (view.spotShadows) {
        light.castShadow = true;
        light.shadow.mapSize.set(1024, 1024);
        light.shadow.bias = -0.0004;
      }
      scene.add(light);
    }
  }

  // --- Ceiling lamps: a small pool of point lights that follows the camera ------
  // Every light in a Three.js scene is computed for every pixel, and the building
  // has about twenty lamps. Only the ones near you can actually light what you
  // see (each has a short range), so a few lights are re-used for the nearest
  // lamps every frame. The pool size never changes during play: changing the
  // number of lights would make every material recompile its shader.
  const lamps = MAP.lights.filter((l) => !l.spot);
  let power = 1; // 0 = power cut (start menu event), 1 = normal
  // Power of each wing (in-game power cuts). The green exit-porch lamps run on
  // the emergency supply and never go out.
  const wingPower = {};
  for (const w of MAP.wings) wingPower[w.id] = 1;
  const lampWing = new Map(lamps.map((l) => [l, l.noFixture ? null : wingAt(l.x).id]));
  const lampPower = (l) => power * (lampWing.get(l) ? wingPower[lampWing.get(l)] : 1);
  function applyShades() {
    const base = MATERIAL_DEFS.lamp.emissiveIntensity ?? 1;
    materials.lamp.emissiveIntensity = base * Math.max(0.02, power);
    for (const [w, m] of Object.entries(wingShades)) m.emissiveIntensity = base * Math.max(0.02, power * wingPower[w]);
  }
  const pool = [];
  const sortBuf = lamps.map((lamp) => ({ lamp, score: 0 }));

  function setPoolSize(n) {
    while (pool.length > n) scene.remove(pool.pop().light);
    while (pool.length < n) {
      const light = new THREE.PointLight(0xffffff, 0, 1, 2);
      scene.add(light);
      pool.push({ light, lamp: null });
    }
  }

  /** Give the pool's lights to the lamps nearest the camera; new ones fade in. */
  function updateLamps(pos, dt) {
    for (const e of sortBuf) {
      const l = e.lamp;
      // Distance to the lamp minus its range: negative = the camera is inside its glow.
      e.score = Math.hypot(pos.x - l.x, pos.y - l.y, pos.z - l.z) - l.distance;
    }
    sortBuf.sort((a, b) => a.score - b.score);
    const chosen = new Set(sortBuf.slice(0, pool.length).map((e) => e.lamp));
    // Keep lights on lamps that are still chosen, so nothing flickers.
    const free = [];
    for (const slot of pool) {
      if (slot.lamp && chosen.has(slot.lamp)) chosen.delete(slot.lamp);
      else free.push(slot);
    }
    for (const lamp of chosen) {
      const slot = free.pop();
      if (!slot) break;
      slot.lamp = lamp;
      slot.light.position.set(lamp.x, lamp.y, lamp.z);
      slot.light.color.setHex(lamp.color);
      slot.light.distance = lamp.distance;
      slot.light.intensity = 0; // fades in below
    }
    for (const slot of free) slot.lamp = null;
    const k = Math.min(1, dt * 6);
    for (const slot of pool) {
      const target = slot.lamp ? slot.lamp.intensity * lampPower(slot.lamp) : 0;
      slot.light.intensity += (target - slot.light.intensity) * k;
    }
  }

  // --- The weak light every hider carries (only the local player sees it) ----
  const hl = view.hiderLight;
  const carryLight = new THREE.PointLight(hl.color, hl.intensity, hl.distance, 2);
  carryLight.position.set(0.12, -0.12, 0.05);
  camera.add(carryLight);

  function resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  window.addEventListener('resize', resize);
  resize();
  const camPos = new THREE.Vector3();
  setPoolSize(8);

  return {
    renderer,
    scene,
    camera,
    solids: MAP.solids,
    occluders: MAP.occluders,
    exitDoorSolids: MAP.exitDoorSolids,
    carryLight,
    resize,
    /** Draw a frame. While a feed (camera shader, see feed.js) is set, the picture goes through it. */
    render(dt = 0) {
      camera.updateMatrixWorld();
      updateLamps(camera.getWorldPosition(camPos), dt);
      if (this.feed) this.feed.render(scene, camera, dt);
      else renderer.render(scene, camera);
    },
    feed: null,
    /** Mains power for the lamps: 0 = power cut, 1 = normal (changes show at once). */
    setPower(k) {
      power = k;
      this.applyPower();
    },
    /** Power of one wing: 0 = cut, 1 = normal, in between = flickering (changes show at once). */
    setWingPower(id, k) {
      if (wingPower[id] === k) return;
      wingPower[id] = k;
      this.applyPower();
    },
    applyPower() {
      for (const l of spots) l.intensity = l.userData.baseIntensity * power * wingPower[l.userData.wing];
      applyShades(); // the glowing lamp shades go dark too
      for (const slot of pool) if (slot.lamp) slot.light.intensity = slot.lamp.intensity * lampPower(slot.lamp);
    },
    /**
     * Graphics quality from the player's settings: { pixelRatio, shadows }.
     * Turning shadows on/off makes every material rebuild its shader once.
     */
    setQuality(q) {
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, q.pixelRatio));
      resize();
      if (pool.length !== q.lamps) {
        setPoolSize(q.lamps);
        updateLamps(camera.getWorldPosition(camPos), 1);
      }
      // Soft shadow edges only on High; plain filtering is much cheaper.
      const type = q.allShadows ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
      const spotShadows = view.spotShadows && q.allShadows;
      const changed = renderer.shadowMap.enabled !== q.shadows || renderer.shadowMap.type !== type || spots.some((l) => l.castShadow !== spotShadows);
      renderer.shadowMap.type = type;
      for (const l of spots) l.castShadow = spotShadows;
      if (changed) {
        renderer.shadowMap.enabled = q.shadows;
        scene.traverse((o) => {
          if (!o.material) return;
          for (const m of Array.isArray(o.material) ? o.material : [o.material]) m.needsUpdate = true;
        });
      }
    },
  };
}
