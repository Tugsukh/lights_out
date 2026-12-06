/**
 * client/jumpscare.js
 * -------------------
 * What a hider sees the moment they are caught.
 *
 *   full: the monster's face lunges out of the dark into the camera, jaw wide,
 *         with a scream, a torn picture and a red flash, then the screen
 *         drops to black for a moment
 *   mild: (Settings → "Jumpscare when caught" off) a short glitch, a dark red
 *         flash and a growl; no face, no scream
 *
 * The face is a second copy of the monster figure hung in front of the camera
 * and lit by the player's own carry light (turned up for the moment), so the
 * scene's light count never changes (that would recompile every shader).
 */

import * as THREE from 'three';
import { makeMonster } from './figures.js';

const FULL_SEC = 1.25; // lunge + hold, then the black-out fades
const LUNGE_SEC = 0.22;

export function createJumpscare({ camera, carryLight, feed, audio }) {
  const flash = document.getElementById('scare-flash');
  let monster = null;
  let eyeOffset = null; // eye position relative to the figure's root
  let t = -1; // seconds since the scare started, -1 = idle
  let full = true;

  function build() {
    monster = makeMonster();
    monster.root.visible = false;
    monster.root.rotation.y = Math.PI; // figures face -z; turn it to face the camera
    camera.add(monster.root);
    // Where its eyes are, so the face can be put right in front of the lens.
    monster.pose({ dt: 1, t: 0 });
    monster.root.updateMatrixWorld(true);
    const a = monster.eyes[0].getWorldPosition(new THREE.Vector3());
    const b = monster.eyes[1].getWorldPosition(new THREE.Vector3());
    eyeOffset = monster.root.worldToLocal(a.add(b).multiplyScalar(0.5));
  }

  function showFlash(cls) {
    if (!flash) return;
    flash.className = 'scare-flash';
    void flash.offsetWidth; // restart the CSS animation
    flash.classList.add(cls);
  }

  return {
    get active() {
      return t >= 0 && full && t < FULL_SEC;
    },

    /** Play it. fullScare = the setting; false = the milder version. */
    trigger(fullScare) {
      full = fullScare;
      audio.jumpscare(full);
      if (!full) {
        feed.glitch(0.6);
        showFlash('mild');
        t = -1;
        return;
      }
      if (!monster) build();
      t = 0;
      monster.root.visible = true;
      monster.materials.skin.emissiveIntensity = 0.6;
      feed.glitch(1);
      showFlash('full');
    },

    update(dt) {
      if (t < 0 || !monster) return;
      t += dt;
      if (t >= FULL_SEC) {
        t = -1;
        monster.root.visible = false;
        return;
      }
      // Lunge from 2.4 m to 0.3 m in front of the eyes (ease-in: it accelerates at you),
      // then hold there, shaking.
      const k = Math.min(1, t / LUNGE_SEC);
      const dist = 2.4 - 2.1 * k * k;
      const shake = t > LUNGE_SEC ? 0.025 : 0.01;
      const r = monster.root;
      // The root is turned 180° (local x, z flip): this puts its eyes at (0, 0, -dist).
      r.position.set(eyeOffset.x + (Math.random() - 0.5) * shake, -eyeOffset.y - 0.05 + (Math.random() - 0.5) * shake, -dist + eyeOffset.z);
      r.rotation.z = (Math.random() - 0.5) * 0.06;
      monster.pose({ dt, t: performance.now() / 1000, jawOpen: 0.55 + 0.35 * k });
      if (t > LUNGE_SEC && Math.random() < dt * 8) feed.glitch(0.5 + Math.random() * 0.5);
      // The carry light (on the camera) lights the face, flickering.
      carryLight.intensity = 6 + Math.random() * 5;
    },
  };
}
