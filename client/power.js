/**
 * client/power.js
 * ---------------
 * The client side of the power cuts (the rules are in server/game.js):
 *
 *   - every snapshot says which wing is dark (or none) and who is fixing it
 *   - the wing's lamps flicker and die, or stutter back on (world.setWingPower)
 *   - the sounds: the power failing / coming back at that wing's fuse box, and
 *     the clanking while a hider works the fuses (everyone can hear it)
 *   - a small lamp on every fuse box: green, or blinking red while that wing is dark
 *   - "Fix the fuses" for a hider standing at the dark wing's fuse box
 */

import * as THREE from 'three';
import { CONFIG } from '/shared/config.js';
import { WINGS, wingAt, fuseFront } from '/shared/map.js';

const FLICKER_OFF = 0.7; // seconds of flickering before a wing goes dark
const FLICKER_ON = 0.9; // seconds of stuttering when it comes back

export function createPower({ scene, world, audio }) {
  // Per wing: k = current lamp power, mode = 'on' | 'dying' | 'off' | 'waking', t = time in that mode.
  const wings = new Map(WINGS.map((w) => [w.id, { w, k: 1, mode: 'on', t: 0, flick: 0, ledMat: null }]));
  let fixClankAt = 0;

  // Status lamps on the fuse boxes.
  const ledGeo = new THREE.BoxGeometry(0.06, 0.06, 0.06);
  for (const s of wings.values()) {
    const f = s.w.fuse;
    s.ledMat = new THREE.MeshBasicMaterial({ color: 0x2bff6a });
    const led = new THREE.Mesh(ledGeo, s.ledMat);
    led.position.set(f.x + f.face[0] * 0.02, f.y + 0.2, f.z + f.face[1] * 0.02 + (s.w.id === 'centre' ? 0 : 0.18));
    scene.add(led);
  }

  const fusePos = (w) => w.fuse;

  return {
    dark: null, // id of the dark wing (from the last snapshot)
    fixer: null, // id of the player fixing it
    fixEnds: 0, // server time when the fix completes

    /**
     * Once per frame. power = the snapshot's power field ({ w, f, fe } or null);
     * listener = where the camera is (to know if the cut is in "your" wing).
     */
    update(dt, power, listener, now) {
      const dark = power?.w || null;
      this.dark = dark;
      this.fixer = power?.f || null;
      this.fixEnds = power?.fe || 0;
      const mine = wingAt(listener.x).id;
      for (const s of wings.values()) {
        const want = s.w.id === dark ? 'off' : 'on';
        // Start a transition when the wanted state changes.
        if (want === 'off' && (s.mode === 'on' || s.mode === 'waking')) {
          s.mode = 'dying';
          s.t = 0;
          const f = fusePos(s.w);
          audio.playAt('power-off', f.x, f.y, f.z);
          if (mine === s.w.id) audio.play('clunk'); // you are in it: the lights die around you
        } else if (want === 'on' && (s.mode === 'off' || s.mode === 'dying')) {
          s.mode = 'waking';
          s.t = 0;
          const f = fusePos(s.w);
          audio.playAt('power-on', f.x, f.y, f.z);
          if (mine === s.w.id) audio.play('buzz-on');
        }
        s.t += dt;
        s.flick -= dt;
        if (s.mode === 'dying') {
          // Tubes stuttering: random steps between dim and full.
          if (s.flick <= 0) {
            s.k = Math.random() < 0.55 ? 0.08 + Math.random() * 0.2 : 0.7 + Math.random() * 0.3;
            s.flick = 0.04 + Math.random() * 0.1;
            if (mine === s.w.id && Math.random() < 0.4) audio.play('crackle');
          }
          if (s.t >= FLICKER_OFF) {
            s.mode = 'off';
            s.k = 0;
          }
        } else if (s.mode === 'waking') {
          if (s.flick <= 0) {
            s.k = Math.random() < 0.5 ? 0.05 : 0.5 + Math.random() * 0.5;
            s.flick = 0.05 + Math.random() * 0.12;
          }
          if (s.t >= FLICKER_ON) {
            s.mode = 'on';
            s.k = 1;
          }
        } else if (s.mode === 'off') {
          // Now and then a dying tube blinks once in the dark.
          if (s.flick <= 0) {
            s.k = s.k > 0 ? 0 : Math.random() < 0.3 ? 0.12 : 0;
            s.flick = s.k > 0 ? 0.05 : 1.5 + Math.random() * 3;
          }
        }
        world.setWingPower(s.w.id, s.k);
        // The fuse box lamp: green, or blinking red while the wing is dark.
        const blink = Math.floor(now / 400) % 2 === 0;
        s.ledMat.color.setHex(s.mode === 'on' ? 0x2bff6a : blink ? 0xff2a1a : 0x330800);
      }
      // Someone is working the fuses: clanks and sparks from the box, heard by everyone.
      if (this.fixer && dark && now >= fixClankAt) {
        const f = fusePos(wings.get(dark).w);
        audio.playAt('fuse', f.x, f.y, f.z);
        fixClankAt = now + 450 + Math.random() * 350;
      }
    },

    /** The dark wing's fuse box, if the local player stands at it (else null). */
    fuseAt(L) {
      if (!this.dark) return null;
      const w = wings.get(this.dark).w;
      const f = fuseFront(w);
      const near = Math.hypot(L.x - f.x, L.z - f.z) <= CONFIG.power.fixDistance - 0.1 && Math.abs(L.y - (w.fuse.y - 1.3)) < 1;
      return near ? w : null;
    },

    wing(id) {
      return wings.get(id)?.w || null;
    },

    /** Everything back on at once (end of the round, back to the lobby). */
    reset() {
      this.dark = null;
      this.fixer = null;
      for (const s of wings.values()) {
        s.mode = 'on';
        s.k = 1;
        world.setWingPower(s.w.id, 1);
        s.ledMat.color.setHex(0x2bff6a);
      }
    },
  };
}
