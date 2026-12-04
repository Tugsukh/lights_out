/**
 * client/stations.js
 * ------------------
 * Everything in the world that belongs to the round rather than to the
 * building:
 *   - the task stations: a wall panel or a desk monitor with a glowing screen
 *     (locked = dark blue, available = bright cyan, done by you = dim grey)
 *   - the notes naming the elements for element-lock stations
 *   - the three exit doors, each swinging open for the hiders who may use it
 *   - the doors of the lockers and wardrobes players hide in
 *
 * Stations are not solid (they are decoration on walls / desks), so they do
 * not need to exist on the server's collision list.
 */

import * as THREE from 'three';
import { CONFIG } from '/shared/config.js';
import { STATIONS, NOTE_SPOTS, EXITS, HIDEABLES } from '/shared/map.js';

const SCREEN = {
  locked: { color: 0x1d3150, glow: 0.25, halo: 0.12 },
  open: { color: 0x3fe0ff, glow: 2.2, halo: 0.55 },
  done: { color: 0x2a2f33, glow: 0.12, halo: 0.0 },
};

/** A soft round glow texture for the halo sprites. */
function haloTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 4, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.35, 'rgba(255,255,255,0.35)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** A text label as a sprite (station name above the device). */
function labelSprite(text, sub) {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const g = c.getContext('2d');
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = 'bold 50px "Segoe UI", system-ui, sans-serif';
  g.lineWidth = 8;
  g.strokeStyle = 'rgba(0,0,0,0.85)';
  g.strokeText(text, 256, 44);
  g.fillStyle = '#bff4ff';
  g.fillText(text, 256, 44);
  if (sub) {
    g.font = '36px "Segoe UI", system-ui, sans-serif';
    g.strokeText(sub, 256, 98);
    g.fillStyle = '#e8e4d8';
    g.fillText(sub, 256, 98);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
  sprite.scale.set(1.2, 0.3, 1);
  return sprite;
}

/** The paper note naming three elements, as a canvas texture. */
function noteTexture(names) {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 192;
  const g = c.getContext('2d');
  g.fillStyle = '#efe6c8';
  g.fillRect(0, 0, 256, 192);
  g.strokeStyle = 'rgba(80,110,170,0.35)';
  g.lineWidth = 2;
  for (let y = 40; y < 192; y += 26) {
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(256, y);
    g.stroke();
  }
  g.fillStyle = '#2b2a33';
  g.textAlign = 'center';
  g.font = 'italic 26px "Segoe Print", "Comic Sans MS", cursive';
  g.fillText('lock code =', 128, 32);
  g.font = 'bold 34px "Segoe Print", "Comic Sans MS", cursive';
  names.forEach((n, i) => g.fillText(`${i + 1}. ${n}`, 128, 80 + i * 40));
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export function createStations(scene) {
  const halo = haloTexture();
  const caseMat = new THREE.MeshStandardMaterial({ color: 0x2b2f36, roughness: 0.6, metalness: 0.3 });
  const items = new Map(); // station id -> { st, group, screen, haloSprite, label, state }

  for (const st of STATIONS) {
    const group = new THREE.Group();
    group.position.set(st.x, st.y, st.z);
    // The player looks at the device with yaw st.yaw, so the screen faces the opposite way.
    group.rotation.y = st.yaw;
    const screenMat = new THREE.MeshStandardMaterial({ color: 0x050608, emissive: SCREEN.locked.color, emissiveIntensity: SCREEN.locked.glow, roughness: 0.3 });
    let screen;
    if (st.mount === 'desk') {
      // Monitor on a stand. Local +Z points towards the player.
      const base = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.02, 0.16), caseMat);
      base.position.set(0, 0.01, 0);
      const neck = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.14, 0.04), caseMat);
      neck.position.set(0, 0.09, -0.02);
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.34, 0.05), caseMat);
      body.position.set(0, 0.32, -0.02);
      screen = new THREE.Mesh(new THREE.PlaneGeometry(0.44, 0.28), screenMat);
      screen.position.set(0, 0.32, 0.007);
      group.add(base, neck, body, screen);
    } else {
      // Wall panel with a bracket reaching back to the wall.
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.44, 0.08), caseMat);
      body.position.set(0, 0.22, 0);
      const bracket = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.3, 0.34), caseMat);
      bracket.position.set(0, 0.22, -0.2);
      screen = new THREE.Mesh(new THREE.PlaneGeometry(0.46, 0.32), screenMat);
      screen.position.set(0, 0.24, 0.041);
      group.add(bracket, body, screen);
    }
    const haloSprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: halo, color: SCREEN.locked.color, transparent: true, opacity: SCREEN.locked.halo, depthWrite: false, blending: THREE.AdditiveBlending }));
    haloSprite.position.set(0, 0.3, 0.12);
    haloSprite.scale.set(1.3, 1.0, 1);
    group.add(haloSprite);
    scene.add(group);
    items.set(st.id, { st, group, screen, screenMat, haloSprite, label: null, state: 'locked', type: null });
  }

  // --- notes for code locks ---------------------------------------------------
  const notes = [];
  function clearNotes() {
    for (const n of notes) {
      scene.remove(n);
      n.material.map.dispose();
      n.material.dispose();
    }
    notes.length = 0;
  }

  // --- exit doors ---------------------------------------------------------------
  // Each hinges at one end of its doorway and swings outwards, onto its porch.
  const handleMat = new THREE.MeshStandardMaterial({ color: 0xc9c2a8, metalness: 0.8, roughness: 0.3 });
  const exitDoors = new Map(); // exit id -> { pivot, mat, lockMat, open }
  for (const e of EXITS) {
    const dd = e.door;
    const alongZ = e.out[0] !== 0; // the door leaf runs along z (west wall) or along x (south wall)
    const pivot = new THREE.Group();
    pivot.position.set(alongZ ? dd.x : dd.x - dd.w / 2, dd.y, alongZ ? dd.z - dd.d / 2 : dd.z);
    const mat = new THREE.MeshStandardMaterial({ color: 0x1e5c38, roughness: 0.5, emissive: 0x2fbe6a, emissiveIntensity: 0.35 });
    const leaf = new THREE.Mesh(new THREE.BoxGeometry(alongZ ? dd.w * 0.5 : dd.w, dd.h, alongZ ? dd.d : dd.d * 0.5), mat);
    leaf.position.set(alongZ ? 0 : dd.w / 2, dd.h / 2, alongZ ? dd.d / 2 : 0);
    leaf.castShadow = true;
    leaf.receiveShadow = true;
    const handle = new THREE.Mesh(new THREE.BoxGeometry(alongZ ? 0.26 : 0.14, 0.05, alongZ ? 0.14 : 0.26), handleMat);
    handle.position.set(alongZ ? 0 : dd.w - 0.2, 1.0 - dd.h / 2, alongZ ? dd.d - 0.2 : 0);
    leaf.add(handle);
    pivot.add(leaf);
    scene.add(pivot);
    // Lock light above the door, inside: red = not your exit / locked, green = open for you.
    const lockMat = new THREE.MeshBasicMaterial({ color: 0xff3030 });
    const lock = new THREE.Mesh(new THREE.BoxGeometry(alongZ ? 0.06 : 0.3, 0.14, alongZ ? 0.3 : 0.06), lockMat);
    lock.position.set(dd.x - e.out[0] * 0.25, dd.h + 0.25, dd.z - e.out[1] * 0.25);
    scene.add(lock);
    const sign = labelSprite('EXIT', e.name);
    sign.position.set(dd.x - e.out[0] * 0.4, dd.h + 0.62, dd.z - e.out[1] * 0.4);
    sign.material.color.set(0x9affb0);
    scene.add(sign);
    exitDoors.set(e.id, { pivot, mat, lockMat, open: 0 });
  }

  // --- locker and wardrobe doors ---------------------------------------------------
  // A thin panel in front of each cabinet, hinged at one side. It swings open when
  // someone climbs in or out, and stays open a moment when the seeker searches.
  const lockerMat = new THREE.MeshStandardMaterial({ color: 0x66786f, roughness: 0.55, metalness: 0.45 });
  const wardrobeMat = new THREE.MeshStandardMaterial({ color: 0x5c3f26, roughness: 0.8 });
  const cabinets = new Map(); // id -> { h, pivot, open, until }
  for (const h of HIDEABLES) {
    const [fx, fz] = h.face;
    const across = fx === 0 ? h.w : h.d; // door width along the cabinet's front
    const depth = fx === 0 ? h.d : h.w;
    const pivot = new THREE.Group();
    // Hinge on the left edge, seen from the front.
    const hx = h.x + fx * (depth / 2 + 0.012) + (fx === 0 ? -fz * (across / 2) : 0);
    const hz = h.z + fz * (depth / 2 + 0.012) + (fz === 0 ? fx * (across / 2) : 0);
    pivot.position.set(hx, h.y, hz);
    pivot.rotation.y = Math.atan2(fx, fz); // local +z = the door's facing direction
    const panel = new THREE.Mesh(new THREE.BoxGeometry(across - 0.04, h.h - 0.06, 0.025), h.kind === 'locker' ? lockerMat : wardrobeMat);
    panel.position.set(across / 2 - 0.02, (h.h - 0.06) / 2 + 0.03, 0);
    panel.castShadow = true;
    pivot.add(panel);
    scene.add(pivot);
    cabinets.set(h.id, { h, pivot, open: 0, until: 0 });
  }
  const exitSign = [...exitDoors.values()][0];

  const tmp = new THREE.Vector3();

  return {
    /** A new round: show each station's task name and pin up the code notes. */
    setRound(info) {
      clearNotes();
      for (const item of items.values()) {
        if (item.label) {
          item.group.remove(item.label);
          item.label.material.map.dispose();
          item.label.material.dispose();
          item.label = null;
        }
        item.type = null;
      }
      if (!info) return;
      for (const s of info.stations) {
        const item = items.get(s.id);
        if (!item) continue;
        item.type = s.type;
        item.title = s.title;
        item.label = labelSprite(s.title, item.st.name); // the task, and the room it is in
        item.label.position.set(0, 0.85, 0.1);
        item.group.add(item.label);
        if (s.note) {
          const spot = NOTE_SPOTS[s.note.spot];
          const mesh = new THREE.Mesh(new THREE.PlaneGeometry(0.34, 0.255), new THREE.MeshStandardMaterial({ map: noteTexture(s.note.names), roughness: 0.95, emissive: 0xffffff, emissiveIntensity: 0.06, emissiveMap: null }));
          mesh.position.set(spot.x + spot.face[0] * 0.01, spot.y, spot.z + spot.face[1] * 0.01);
          mesh.lookAt(spot.x + spot.face[0], spot.y, spot.z + spot.face[1]);
          mesh.rotation.z += (Math.random() - 0.5) * 0.12; // pinned up a little crooked
          scene.add(mesh);
          notes.push(mesh);
        }
      }
    },

    /**
     * Per frame. `available` = this player could use stations right now (a hider
     * in the seeking phase); `done` = Set of station ids this player finished.
     */
    update(dt, { available, done, viewer, showLabels }) {
      const t = performance.now() / 1000;
      for (const item of items.values()) {
        const state = done.has(item.st.id) ? 'done' : available ? 'open' : 'locked';
        if (state !== item.state) {
          item.state = state;
          const s = SCREEN[state];
          item.screenMat.emissive.set(s.color);
          item.haloSprite.material.color.set(s.color);
        }
        const s = SCREEN[state];
        const pulse = state === 'open' ? 0.85 + 0.15 * Math.sin(t * 3 + item.st.x) : 1;
        item.screenMat.emissiveIntensity = s.glow * pulse;
        item.haloSprite.material.opacity = s.halo * pulse;
        if (item.label) {
          // Labels only appear up close, so they never give away a station through a wall.
          item.group.getWorldPosition(tmp);
          const near = viewer && tmp.distanceTo(viewer) < 5;
          item.label.visible = !!(showLabels && near);
        }
      }
    },

    /** The closest station within reach of `pos` (feet position), or null. */
    nearest(pos) {
      let best = null;
      let bestD = CONFIG.tasks.useDistance;
      for (const item of items.values()) {
        const st = item.st;
        if (Math.abs(pos.y + 1.0 - st.y) > 1.8) continue; // another floor
        const d = Math.hypot(pos.x - st.x, pos.z - st.z);
        if (d < bestD) {
          bestD = d;
          best = item;
        }
      }
      return best ? { id: best.st.id, label: best.st.label, title: best.title, type: best.type, state: best.state } : null;
    },

    /**
     * Exit doors: `myExit` is this player's exit (its light turns green and it
     * pulses once `unlockedForMe`), `open` = Set of exit ids to swing open now.
     */
    updateDoors(dt, { myExit, unlockedForMe, open }) {
      const pulse = 0.9 + 0.3 * Math.sin(performance.now() / 250);
      for (const [id, d] of exitDoors) {
        const target = open.has(id) ? 1 : 0;
        d.open += Math.sign(target - d.open) * Math.min(Math.abs(target - d.open), dt * 1.8);
        d.pivot.rotation.y = -1.75 * (1 - (1 - d.open) * (1 - d.open)); // ease out
        const mine = id === myExit && unlockedForMe;
        d.lockMat.color.set(mine ? 0x40ff70 : 0xff3030);
        d.mat.emissiveIntensity = mine ? pulse : 0.35;
      }
      // Cabinet doors
      const now = performance.now();
      for (const c of cabinets.values()) {
        const target = now < c.until ? 1 : 0;
        c.open += (target - c.open) * Math.min(1, dt * (target ? 9 : 5));
        c.pivot.rotation.y = Math.atan2(c.h.face[0], c.h.face[1]) - c.open * 1.9;
      }
    },

    /** Something happened at a cabinet: 'enter' / 'exit' (quick swing) or 'search' (yanked open). */
    cabinetEvent(id, kind) {
      const c = cabinets.get(id);
      if (c) c.until = performance.now() + (kind === 'search' ? 1400 : 550);
    },

    /** The locker / wardrobe whose door `pos` (feet) stands in front of, or null. */
    nearestCabinet(pos) {
      let best = null;
      let bestD = CONFIG.hide.useDistance;
      for (const c of cabinets.values()) {
        const h = c.h;
        if (Math.abs(pos.y - h.y) > 0.6) continue;
        const half = h.face[0] === 0 ? h.d / 2 : h.w / 2;
        const fx = h.x + h.face[0] * (half + 0.45);
        const fz = h.z + h.face[1] * (half + 0.45);
        const d = Math.hypot(pos.x - fx, pos.z - fz);
        if (d < bestD) {
          bestD = d;
          best = h;
        }
      }
      return best;
    },

    /** The player is inside cabinet `id` (or null): its door panel is hidden so the eye sees out through the slits. */
    setInside(id) {
      for (const [cid, c] of cabinets) c.pivot.visible = cid !== id;
    },

    /** Where the camera sits inside a cabinet: eye height, just behind the door, looking out. */
    insideView(id) {
      const h = cabinets.get(id)?.h;
      if (!h) return null;
      const half = h.face[0] === 0 ? h.d / 2 : h.w / 2;
      return {
        x: h.x + h.face[0] * (half - 0.12),
        y: h.y + 1.55,
        z: h.z + h.face[1] * (half - 0.12),
        yaw: Math.atan2(-h.face[0], -h.face[1]), // camera yaw that looks along the door's facing
      };
    },

    exitSign,
  };
}
