/**
 * client/menu.js
 * --------------
 * The start menu, staged inside the game world: the camera stands in the
 * entrance hall at night, the title hangs on the wall in 3D letters and every
 * menu entry is a word floating next to a real object in the room.
 *
 *   - moving the mouse sways the camera a little; hovering a word (or its
 *     object) makes the object glow green and turns the camera towards it
 *   - clicking flies the camera up to the object and opens that entry's panel
 *     (the HTML cards in index.html); "Back" flies back to the overview
 *   - on first load the camera pulls back from a close-up of the desk
 *
 * Objects belong to an entry through the `menu` tag on their boxes in
 * shared/map.js. The 3D text uses a typeface font served from node_modules
 * (no internet needed).
 */

import * as THREE from 'three';
import { FontLoader } from 'three/addons/loaders/FontLoader.js';
import { TextGeometry } from 'three/addons/geometries/TextGeometry.js';
import { MAP } from '/shared/map.js';
import { makeMonster } from './figures.js';

const FONT_URL = '/vendor/three/fonts/helvetiker_bold.typeface.json';
const GLOW = 0x3dff6e; // hover colour of objects and words
const FLY_TIME = 0.9; // seconds for a camera flight
const HOVER_SETTLE = 0.07; // seconds the pointer must stay on/off an entry before the hover changes
const HOVER_KEEP = 0.25; // metres of extra margin that keep an entry hovered (no flicker at its edges)
const LEAN = 0.12; // how much the camera turns towards the hovered entry (0..1)

/** Where the camera rests, and what it looks at. */
const HOME = { pos: new THREE.Vector3(20.75, 1.85, 23.2), look: new THREE.Vector3(20.75, 2.0, 14.0) };
/** The intro starts close to the reception desk and pulls back. */
const INTRO = { pos: new THREE.Vector3(19.4, 1.45, 15.4), look: new THREE.Vector3(18.7, 1.0, 14.2) };

/**
 * Menu entries. label = the word; at = where the word floats; face = which
 * way it faces (yaw); focus = where the camera flies to when it is clicked.
 */
const ITEMS = [
  {
    id: 'play',
    label: 'Play',
    camera: 'CAM 2 · RECEPTION',
    size: 0.42,
    at: [18.7, 1.42, 14.75],
    face: 0.08,
    focus: { pos: [19.35, 1.65, 16.6], look: [18.7, 1.1, 14.2] },
  },
  {
    id: 'howto',
    label: 'How to play',
    camera: 'CAM 3 · NOTICE BOARD',
    size: 0.26,
    at: [18.25, 2.6, 16.75],
    face: Math.PI / 2 - 0.5,
    focus: { pos: [19.6, 1.75, 16.75], look: [17.6, 1.75, 16.6] },
  },
  {
    id: 'settings',
    label: 'Settings',
    camera: 'CAM 4 · FUSE BOX',
    size: 0.26,
    at: [23.45, 2.15, 17.7],
    face: -Math.PI / 2 + 0.5,
    focus: { pos: [22.0, 1.65, 18.6], look: [23.86, 1.45, 17.7] },
  },
  {
    id: 'credits',
    label: 'Credits',
    camera: 'CAM 5 · HALL CORNER',
    size: 0.26,
    at: [23.0, 1.75, 14.15],
    face: -0.45,
    focus: { pos: [22.3, 1.5, 15.9], look: [23.3, 0.9, 13.8] },
  },
];

const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

export function createMenu({ scene, camera, canvas, onOpen, onHover, onCamera, onPower, onEvent }) {
  const root = new THREE.Group();
  root.visible = false;
  scene.add(root);

  const items = new Map(); // id -> { def, word, wordMat, hulls, hit, center }
  let outMat = null; // material of the flickering "OUT"
  let signMat = null; // material of "LIGHTS" (goes dark in a power cut)
  let subMat = null; // "HIDE & SEEK" under the sign
  // Start-menu events: a power cut, or a figure walking past the far doorway.
  let nextEventAt = 14; // seconds of menu time
  let lastEvent = null;
  let powerCut = null; // { start } while running
  let power = 1;
  let walker = null; // { start, steps } while running
  let menuTime = 0;
  let look = 'thermal';
  let forced = null; // an event asked for by trigger()
  let flickerAt = 4; // seconds until the next flicker of OUT
  let flickerUntil = 0;
  const hitMeshes = [];
  let ready = false;
  let active = false;
  let hovered = null;
  let candidate = null; // what the mouse points at right now (hover follows it after HOVER_SETTLE)
  let candidateSince = 0;
  let opened = null; // id of the entry whose panel is open
  const mouse = new THREE.Vector2(0, 0); // -1..1
  let mouseInside = false;

  // Camera state: current pose, and a flight between two poses.
  const cur = { pos: HOME.pos.clone(), look: HOME.look.clone() };
  let flight = null; // { from, to, t, done }
  const tmpLook = new THREE.Vector3();
  const raycaster = new THREE.Raycaster();

  // A warm light near the camera so the words and the room read nicely. It stays in
  // the scene (intensity 0 when unused): adding or removing a light would make every
  // material recompile its shader, which freezes the game for a moment.
  const fill = new THREE.PointLight(0xffd9a8, 0, 9, 2);
  fill.position.set(20.75, 2.6, 21.5);
  scene.add(fill);
  // A dim lamp in the corridor beyond the far door, so the walking figure shows
  // up as a silhouette against it (same rule: always in the scene).
  const backLight = new THREE.PointLight(0xcfe0ff, 0, 6, 2);
  backLight.position.set(20.75, 2.4, 10.9);
  scene.add(backLight);

  /* -------------------------------------------------------------- */
  /* Building the 3D content                                        */
  /* -------------------------------------------------------------- */

  function textMesh(font, text, size, material, depth = 0.04) {
    const geo = new TextGeometry(text, { font, size, depth, curveSegments: 6, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.004, bevelSegments: 2 });
    geo.computeBoundingBox();
    const bb = geo.boundingBox;
    geo.translate(-(bb.max.x + bb.min.x) / 2, -(bb.max.y + bb.min.y) / 2, 0); // centred
    const mesh = new THREE.Mesh(geo, material);
    mesh.castShadow = false;
    return mesh;
  }

  /**
   * Neon outline: the object's boxes drawn again slightly bigger, from the inside
   * (inverted hull), twice: a bright thin edge and a soft wide halo.
   */
  function hullFor(id) {
    const group = new THREE.Group();
    const mat = new THREE.MeshBasicMaterial({ color: GLOW, side: THREE.BackSide, transparent: true, opacity: 0, depthWrite: false });
    const haloMat = new THREE.MeshBasicMaterial({ color: GLOW, side: THREE.BackSide, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending });
    const bounds = new THREE.Box3();
    for (const b of MAP.boxes.filter((x) => x.menu === id)) {
      // Small details (papers, a lamp, a cable) get no outline of their own: it looks busy.
      const dims = [b.w, b.h, b.d].sort((p, q) => p - q);
      if (dims[1] < 0.35) continue;
      for (const [pad, material] of [[0.045, mat], [0.12, haloMat]]) {
        const g = new THREE.BoxGeometry(b.w + pad * 2, b.h + pad * 2, b.d + pad * 2);
        const m = new THREE.Mesh(g, material);
        m.position.set(b.x, b.y + b.h / 2, b.z);
        group.add(m);
      }
      bounds.expandByPoint(new THREE.Vector3(b.x - b.w / 2, b.y, b.z - b.d / 2));
      bounds.expandByPoint(new THREE.Vector3(b.x + b.w / 2, b.y + b.h, b.z + b.d / 2));
    }
    return { group, mat, haloMat, bounds };
  }

  new FontLoader().load(
    FONT_URL,
    (font) => {
      // Title: big letters high on the hall's north wall, "OUT" in the accent colour.
      // The title is an illuminated sign: cold white tubes. "OUT" has a failing
      // tube and flickers off now and then (see update()).
      const titleMat = new THREE.MeshStandardMaterial({ color: 0xdfe9ff, roughness: 0.35, emissive: 0xe8f0ff, emissiveIntensity: 2.4 });
      signMat = titleMat;
      outMat = titleMat.clone();
      subMat = new THREE.MeshStandardMaterial({ color: 0xc9cfdc, roughness: 0.5, emissive: 0xdfe6f5, emissiveIntensity: 0.9 });
      const lights = textMesh(font, 'LIGHTS', 0.62, titleMat, 0.09);
      const out = textMesh(font, 'OUT', 0.62, outMat, 0.09);
      lights.geometry.computeBoundingBox();
      const wL = lights.geometry.boundingBox.max.x - lights.geometry.boundingBox.min.x;
      out.geometry.computeBoundingBox();
      const wO = out.geometry.boundingBox.max.x - out.geometry.boundingBox.min.x;
      const gap = 0.35;
      const total = wL + gap + wO;
      lights.position.set(20.75 - total / 2 + wL / 2, 3.65, 13.16);
      out.position.set(20.75 + total / 2 - wO / 2, 3.65, 13.16);
      const sub = textMesh(font, 'HIDE  &  SEEK', 0.17, subMat, 0.02);
      sub.position.set(20.75, 3.05, 13.14);
      root.add(lights, out, sub);

      for (const def of ITEMS) {
        const wordMat = new THREE.MeshStandardMaterial({ color: 0xf1e7cf, roughness: 0.45, emissive: 0xffe7b0, emissiveIntensity: 0.3 });
        const word = textMesh(font, def.label, def.size, wordMat);
        word.position.set(...def.at);
        word.rotation.y = def.face;
        root.add(word);
        const hull = hullFor(def.id);
        root.add(hull.group);
        // Invisible hit areas that hug the word and each part of the object. One big
        // box around both would overlap the neighbouring entries on screen.
        const hitMat = new THREE.MeshBasicMaterial({ visible: false });
        const addHit = (mesh) => {
          mesh.userData.id = def.id;
          hitMeshes.push(mesh);
        };
        word.geometry.computeBoundingBox();
        const wb = word.geometry.boundingBox;
        const wordHit = new THREE.Mesh(new THREE.PlaneGeometry(wb.max.x - wb.min.x + 0.12, wb.max.y - wb.min.y + 0.1), hitMat);
        wordHit.position.z = 0.03;
        word.add(wordHit);
        addHit(wordHit);
        for (const b of MAP.boxes.filter((x) => x.menu === def.id)) {
          const m = new THREE.Mesh(new THREE.BoxGeometry(b.w + 0.1, b.h + 0.1, b.d + 0.1), hitMat);
          m.position.set(b.x, b.y + b.h / 2, b.z);
          root.add(m);
          addHit(m);
        }
        const box = hull.bounds.clone().expandByObject(word);
        items.set(def.id, { def, word, wordMat, hull, box, keep: box.clone().expandByScalar(HOVER_KEEP), center: box.getCenter(new THREE.Vector3()), glow: 0 });
      }
      ready = true;
    },
    undefined,
    (err) => console.warn('Menu font failed to load; the start menu falls back to plain panels.', err),
  );

  /* -------------------------------------------------------------- */
  /* The figure that sometimes walks past the doorway behind the title */
  /* -------------------------------------------------------------- */

  // It is the monster (the same body the seeker has in the game, see figures.js).
  const monster = makeMonster();
  const shadow = monster.root;
  shadow.visible = false;
  root.add(shadow);
  // Walk along the corridor beyond the hall's north door, stop in the doorway
  // for a moment staring at the camera, then walk on.
  const WALK = { x0: 17.7, x1: 24.4, z: 11.75, stopX: 20.75, speed: 1.45, stopFor: 1.6 };

  /**
   * How each camera sees it. Thermal: the monster is cold, a dark shape with
   * white-hot eyes. Night vision: a faint grey body with shining eyes. VHS: a
   * black silhouette against the lit corridor, red eyes.
   */
  function shadowLook() {
    const m = monster.materials;
    if (look === 'nightvision') {
      m.skin.emissive.setHex(0x606060);
      m.skin.emissiveIntensity = 0.45;
    } else {
      m.skin.emissive.setHex(0x000000);
      m.skin.emissiveIntensity = 0;
    }
    m.eyeMat.color.setHex(look === 'vhs' ? 0xff2a14 : 0xffffff);
    m.glowMat.color.setHex(look === 'vhs' ? 0xff3a1e : 0xffffff);
  }
  shadowLook();

  function setPower(k) {
    if (k === power) return;
    power = k;
    onPower?.(k);
  }

  /** Power cut timeline (seconds): dark, then the tubes stutter back on. */
  function powerAt(e) {
    if (e < 1.2) return 0;
    if (e < 1.28) return 0.7;
    if (e < 1.5) return 0;
    if (e < 1.55) return 0.9;
    if (e < 1.75) return 0.15;
    return 1;
  }

  function updateEvents(dt) {
    menuTime += dt;
    const t = menuTime;
    if (!powerCut && !walker && !opened && !flight && t > nextEventAt) {
      // Alternate more often than not, so the same thing rarely happens twice in a row.
      const kind = forced || (lastEvent === 'shadow' ? (Math.random() < 0.75 ? 'power' : 'shadow') : lastEvent === 'power' ? (Math.random() < 0.75 ? 'shadow' : 'power') : Math.random() < 0.5 ? 'power' : 'shadow');
      forced = null;
      lastEvent = kind;
      if (kind === 'power') {
        powerCut = { start: t, buzzed: false };
        onEvent?.('clunk');
      } else {
        walker = { start: t, lastStep: WALK.x0 };
        shadow.visible = true;
      }
    }
    if (powerCut) {
      const e = t - powerCut.start;
      setPower(powerAt(e));
      if (!powerCut.buzzed && e >= 1.2) {
        powerCut.buzzed = true;
        onEvent?.('buzz');
      }
      if (e > 1.8) {
        powerCut = null;
        setPower(1);
        nextEventAt = t + 22 + Math.random() * 18;
      }
    }
    if (walker) {
      const e = t - walker.start;
      const toStop = (WALK.stopX - WALK.x0) / WALK.speed;
      let x;
      let facing = -Math.PI / 2; // walking towards +x (the figure looks along its -z)
      if (e < toStop) x = WALK.x0 + e * WALK.speed;
      else if (e < toStop + WALK.stopFor) {
        x = WALK.stopX;
        facing = Math.PI; // turned towards the camera, in the doorway
      } else x = WALK.stopX + (e - toStop - WALK.stopFor) * WALK.speed;
      const moving = facing !== Math.PI;
      shadow.position.set(x, 0, WALK.z);
      shadow.rotation.y = facing;
      monster.pose({ speed: moving ? WALK.speed : 0, crouch: false, dt, t });
      if (moving && Math.abs(x - walker.lastStep) > 0.75) {
        walker.lastStep = x;
        onEvent?.('step', { x, z: WALK.z });
      }
      if (x > WALK.x1) {
        walker = null;
        shadow.visible = false;
        nextEventAt = t + 22 + Math.random() * 18;
      }
    }
  }

  function stopEvents() {
    powerCut = null;
    walker = null;
    shadow.visible = false;
    setPower(1);
  }

  /* -------------------------------------------------------------- */
  /* Mouse                                                          */
  /* -------------------------------------------------------------- */

  canvas.addEventListener('pointermove', (e) => {
    const r = canvas.getBoundingClientRect();
    mouse.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    mouseInside = true;
  });
  canvas.addEventListener('pointerleave', () => {
    mouseInside = false;
  });
  canvas.addEventListener('click', (e) => {
    const r = canvas.getBoundingClientRect();
    mouse.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    // A click may interrupt the intro or a fly-back, but not a flight to an object.
    if (!active || opened || (flight && !flight.home) || !ready) return;
    // Use what is under the pointer right now, not the (slightly delayed) hover:
    // a quick move-and-click must open the entry that was clicked.
    raycaster.setFromCamera(mouse, camera);
    const hit = raycaster.intersectObjects(hitMeshes, false)[0];
    const id = hit ? hit.object.userData.id : hovered && raycaster.ray.intersectsBox(items.get(hovered).keep) ? hovered : null;
    if (id) open(id);
  });

  /**
   * What the pointer is on. The entry that is already hovered stays hovered while
   * the pointer is anywhere in a slightly larger box around it: otherwise the
   * camera's lean towards it would slide it out from under the pointer, unhover
   * it, lean back, hover it again... a flicker many times per second.
   */
  function pick() {
    if (!mouseInside || opened || (flight && !flight.home)) return null;
    raycaster.setFromCamera(mouse, camera);
    if (hovered && raycaster.ray.intersectsBox(items.get(hovered).keep)) return hovered;
    const hit = raycaster.intersectObjects(hitMeshes, false)[0];
    return hit ? hit.object.userData.id : null;
  }

  /* -------------------------------------------------------------- */
  /* Camera flights                                                 */
  /* -------------------------------------------------------------- */

  function flyTo(pos, look, { home = false, duration = FLY_TIME, done = null } = {}) {
    flight = { from: { pos: cur.pos.clone(), look: cur.look.clone() }, to: { pos: pos.clone(), look: look.clone() }, t: 0, duration, home, done };
  }

  function open(id) {
    const it = items.get(id);
    if (!it) return;
    opened = id;
    hovered = null;
    onHover?.(null);
    onCamera?.(id);
    flyTo(new THREE.Vector3(...it.def.focus.pos), new THREE.Vector3(...it.def.focus.look), { done: () => onOpen(id) });
  }

  return {
    get active() {
      return active;
    },
    get ready() {
      return ready;
    },
    /** Debug snapshot (handy from the browser console: __game.menu.debug). */
    get debug() {
      return { hovered, opened, flight: flight ? { t: flight.t, home: flight.home } : null, mouse: mouse.toArray(), mouseInside };
    },

    /** Show / hide the menu scene. `intro` plays the pull-back from the desk. */
    setActive(on, { intro = false } = {}) {
      if (on === active) return;
      active = on;
      root.visible = on;
      fill.intensity = on ? 9 : 0;
      backLight.intensity = on ? 7 : 0;
      if (!on) stopEvents();
      opened = null;
      hovered = null;
      candidate = null;
      if (on) {
        if (intro) {
          cur.pos.copy(INTRO.pos);
          cur.look.copy(INTRO.look);
          flyTo(HOME.pos, HOME.look, { home: true, duration: 2.6 });
        } else {
          cur.pos.copy(HOME.pos);
          cur.look.copy(HOME.look);
          flight = null;
        }
      }
      canvas.style.cursor = '';
    },

    /** Start an event now: 'power' or 'shadow' (testing: __game.menu.trigger('shadow')). */
    trigger(kind) {
      forced = kind;
      nextEventAt = 0;
    },

    /** The camera look decides how the walking figure shows up (heat on thermal). */
    setLook(id) {
      look = id;
      shadowLook();
    },

    /** Camera name of an entry (null = the overview camera). */
    cameraName(id) {
      return ITEMS.find((i) => i.id === id)?.camera || 'CAM 1 · ENTRANCE HALL';
    },

    /** Open an entry from code (keyboard shortcut, or straight to Play after a disconnect). */
    open,

    /** Close the open panel and fly back to the overview. */
    back() {
      opened = null;
      onCamera?.(null);
      flyTo(HOME.pos, HOME.look, { home: true });
    },

    update(dt, now) {
      if (!active) return;
      const t = now / 1000;

      // Hover: which word / object is under the mouse. A change only counts once it
      // has held for HOVER_SETTLE, so a pointer resting on an edge cannot flicker.
      const h = ready ? pick() : null;
      if (h !== candidate) {
        candidate = h;
        candidateSince = t;
      }
      if (candidate !== hovered && t - candidateSince >= HOVER_SETTLE) {
        hovered = candidate;
        canvas.style.cursor = hovered ? 'pointer' : '';
        onHover?.(hovered);
      }

      updateEvents(dt);

      // The failing tube of "OUT": every few seconds it stutters off for a moment.
      if (outMat) {
        if (t > flickerAt && flickerUntil < t) {
          flickerUntil = t + 0.25 + Math.random() * 0.9;
          flickerAt = flickerUntil + 3 + Math.random() * 6;
        }
        const off = t < flickerUntil && Math.sin(t * 61) + Math.sin(t * 23) > -0.4;
        outMat.emissiveIntensity = (off ? 0.05 : 2.4) * power;
        signMat.emissiveIntensity = Math.max(0.03, 2.4 * power);
        subMat.emissiveIntensity = Math.max(0.02, 0.9 * power);
        fill.intensity = (off ? 6 : 9) * power; // the room dips with it
        backLight.intensity = 7 * power;
        if (off && !this._wasOff) onEvent?.('flicker');
        this._wasOff = off;
      }

      // Glow fades in and out smoothly.
      for (const [id, it] of items) {
        const target = id === hovered || id === opened ? 1 : 0;
        it.glow += (target - it.glow) * Math.min(1, dt * 10);
        const pulse = 0.85 + 0.15 * Math.sin(t * 6);
        it.hull.mat.opacity = it.glow * 0.95 * pulse;
        it.hull.haloMat.opacity = it.glow * 0.35 * pulse;
        it.wordMat.emissive.setHex(it.glow > 0.5 ? GLOW : 0xffe7b0);
        it.wordMat.emissiveIntensity = 0.3 + it.glow * 0.9;
        it.word.position.y = it.def.at[1] + Math.sin(t * 1.3 + it.def.at[2]) * 0.025; // gentle floating
      }

      // Camera: an active flight, otherwise rest at home with a little sway.
      if (flight) {
        flight.t += dt / flight.duration;
        const k = easeInOut(Math.min(1, flight.t));
        cur.pos.lerpVectors(flight.from.pos, flight.to.pos, k);
        cur.look.lerpVectors(flight.from.look, flight.to.look, k);
        if (flight.t >= 1) {
          const done = flight.done;
          flight = null;
          done?.();
        }
      }
      camera.position.copy(cur.pos);
      tmpLook.copy(cur.look);
      if (!flight && !opened) {
        // Follow the mouse a little, and lean towards the hovered entry.
        tmpLook.x += mouse.x * 0.12; // just a hint: big moves would slide the words away from the pointer
        tmpLook.y += mouse.y * 0.06;
        if (hovered) tmpLook.lerp(items.get(hovered).center, LEAN);
        camera.position.x += Math.sin(t * 0.4) * 0.03;
        camera.position.y += Math.sin(t * 0.55) * 0.02;
      }
      // Smooth the look direction so hovering does not snap the view.
      this._look = this._look || tmpLook.clone();
      this._look.lerp(tmpLook, flight ? 1 : Math.min(1, dt * 3.5));
      camera.lookAt(this._look);
    },
  };
}
