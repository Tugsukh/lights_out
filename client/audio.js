/**
 * client/audio.js
 * ---------------
 * All sound is synthesised with the Web Audio API at runtime: no sound files.
 *
 *   - positional footsteps: every step is a short filtered noise burst played
 *     through an HRTF panner at the walker's feet, so you hear where it comes
 *     from. Steps behind a wall are muffled (low-pass) and quieter.
 *   - the heartbeat hiders hear when the seeker is close
 *   - small UI sounds (task clicks, right / wrong, door unlocked, caught...)
 *
 * Browsers only allow audio after a user gesture, so the AudioContext is
 * created / resumed on the first click or key press.
 */

import { CONFIG } from '/shared/config.js';
import { hasLineOfSight } from '/shared/physics.js';

const A = CONFIG.audio;

export function createAudio(occluders) {
  let ctx = null;
  let master = null;
  let noise = null;
  let muted = false;
  let volume = 0.8; // from the player's settings
  let ambientWanted = false;
  let ambient = null; // { hum, buzz, timer } while the start-menu ambience plays

  function ensure() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = muted ? 0 : volume;
      master.connect(ctx.destination);
      // One second of white noise, reused by every footstep.
      noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const data = noise.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    }
    if (ctx.state === 'suspended') ctx.resume();
    if (ambientWanted && !ambient) startAmbient();
    return ctx;
  }
  // Unlock audio on the first gesture.
  const unlock = () => ensure();
  window.addEventListener('pointerdown', unlock);
  window.addEventListener('keydown', unlock);

  const ready = () => ctx && ctx.state === 'running' && !muted;

  /** A tone with a quick attack and exponential decay. */
  function tone(freq, start, dur, { type = 'sine', gain = 0.2, to = null, dest = master } = {}) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, start);
    if (to) o.frequency.exponentialRampToValueAtTime(to, start + dur);
    g.gain.setValueAtTime(0.0001, start);
    g.gain.exponentialRampToValueAtTime(gain, start + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    o.connect(g).connect(dest);
    o.start(start);
    o.stop(start + dur + 0.05);
  }

  /** A burst of filtered noise. */
  function burst(start, dur, { freq = 900, q = 0.9, gain = 0.3, type = 'bandpass', dest = master } = {}) {
    const src = ctx.createBufferSource();
    src.buffer = noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, start);
    g.gain.exponentialRampToValueAtTime(gain, start + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    src.connect(f).connect(g).connect(dest);
    src.start(start, Math.random() * 0.8, dur + 0.05);
  }

  /**
   * Start-menu ambience: mains hum, a buzzing fluorescent tube and now and then
   * footsteps somewhere far away in the building.
   */
  function startAmbient() {
    const t = ctx.currentTime;
    const humGain = ctx.createGain();
    humGain.gain.setValueAtTime(0.0001, t);
    humGain.gain.exponentialRampToValueAtTime(0.05, t + 1.5);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 170;
    const h1 = ctx.createOscillator();
    h1.type = 'sawtooth';
    h1.frequency.value = 50;
    const h2 = ctx.createOscillator();
    h2.frequency.value = 100;
    h1.connect(lp);
    h2.connect(lp);
    lp.connect(humGain).connect(master);
    const buzzGain = ctx.createGain();
    buzzGain.gain.value = 0.008;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 2200;
    bp.Q.value = 3;
    const b1 = ctx.createOscillator();
    b1.type = 'square';
    b1.frequency.value = 120;
    b1.connect(bp).connect(buzzGain).connect(master);
    h1.start(t);
    h2.start(t);
    b1.start(t);
    // Distant footsteps: a short walk somewhere every 10-20 seconds, panned left or right.
    const walk = () => {
      if (!ambient) return;
      const pan = ctx.createStereoPanner();
      pan.pan.value = Math.random() * 1.6 - 0.8;
      const far = ctx.createBiquadFilter();
      far.type = 'lowpass';
      far.frequency.value = 500;
      far.connect(pan).connect(master);
      const n = 4 + Math.floor(Math.random() * 5);
      const start = ctx.currentTime + 0.1;
      for (let i = 0; i < n; i++) {
        burst(start + i * 0.52, 0.09, { freq: 380, q: 1, gain: 0.09, dest: far });
        tone(65, start + i * 0.52, 0.08, { gain: 0.07, dest: far });
      }
      setTimeout(() => pan.disconnect(), (n * 0.52 + 1) * 1000);
      ambient.timer = setTimeout(walk, 10000 + Math.random() * 10000);
    };
    ambient = { humGain, buzzGain, oscs: [h1, h2, b1], timer: setTimeout(walk, 6000) };
  }

  function stopAmbient() {
    if (!ambient) return;
    clearTimeout(ambient.timer);
    const t = ctx.currentTime;
    ambient.humGain.gain.setTargetAtTime(0.0001, t, 0.2);
    ambient.buzzGain.gain.setTargetAtTime(0.0001, t, 0.2);
    for (const o of ambient.oscs) o.stop(t + 1);
    ambient = null;
  }

  const listenerPos = { x: 0, y: 0, z: 0 };

  return {
    /** Mute / unmute everything (M key). */
    toggleMute() {
      muted = !muted;
      if (master) master.gain.value = muted ? 0 : volume;
      return muted;
    },

    /** Start-menu ambience on/off (starts on the first click or key press if audio is still locked). */
    setAmbient(on) {
      ambientWanted = on;
      if (!ctx || ctx.state !== 'running') return;
      if (on && !ambient) startAmbient();
      if (!on) stopAmbient();
    },

    /** Power cut: the hum and the tube go quiet with the lights. */
    setAmbientPower(k) {
      if (!ambient) return;
      const t = ctx.currentTime;
      ambient.humGain.gain.setTargetAtTime(Math.max(0.0001, 0.05 * k), t, 0.03);
      ambient.buzzGain.gain.setTargetAtTime(Math.max(0.0001, 0.008 * k), t, 0.02);
    },

    /** Master volume 0..1 (settings panel). */
    setVolume(v) {
      volume = v;
      if (master) master.gain.value = muted ? 0 : volume;
    },

    /** Put the listener at the camera, looking along (fx, fy, fz). */
    setListener(x, y, z, fx, fy, fz) {
      listenerPos.x = x;
      listenerPos.y = y;
      listenerPos.z = z;
      if (!ctx) return;
      const l = ctx.listener;
      if (l.positionX) {
        const t = ctx.currentTime;
        l.positionX.setTargetAtTime(x, t, 0.02);
        l.positionY.setTargetAtTime(y, t, 0.02);
        l.positionZ.setTargetAtTime(z, t, 0.02);
        l.forwardX.setTargetAtTime(fx, t, 0.02);
        l.forwardY.setTargetAtTime(fy, t, 0.02);
        l.forwardZ.setTargetAtTime(fz, t, 0.02);
        l.upX.value = 0;
        l.upY.value = 1;
        l.upZ.value = 0;
      } else {
        l.setPosition(x, y, z);
        l.setOrientation(fx, fy, fz, 0, 1, 0);
      }
    },

    /**
     * One footstep. stance: 'walk' | 'sprint' | 'crouch'. own = the local
     * player's step (not positional, quieter).
     */
    footstep(x, y, z, stance, own = false, monster = false) {
      if (!ready()) return;
      const t = ctx.currentTime;
      let gain = A.footstep.gain[stance] ?? A.footstep.gain.walk;
      let dest = master;
      let freq = 700 + Math.random() * 500;
      if (own) {
        gain *= A.footstep.ownGain;
      } else {
        const dist = Math.hypot(x - listenerPos.x, y - listenerPos.y, z - listenerPos.z);
        if (dist > A.maxDistance) return;
        const panner = ctx.createPanner();
        panner.panningModel = 'HRTF';
        panner.distanceModel = 'inverse';
        panner.refDistance = 1.5;
        panner.rolloffFactor = 1.3;
        panner.maxDistance = A.maxDistance;
        if (panner.positionX) {
          panner.positionX.value = x;
          panner.positionY.value = y + 0.05;
          panner.positionZ.value = z;
        } else {
          panner.setPosition(x, y + 0.05, z);
        }
        // Behind a wall: muffled and quieter.
        if (!hasLineOfSight(listenerPos.x, listenerPos.y, listenerPos.z, x, y + 0.4, z, occluders)) {
          freq = 300 + Math.random() * 150;
          gain *= 0.55;
        }
        panner.connect(master);
        dest = panner;
        setTimeout(() => panner.disconnect(), 600);
      }
      if (monster) {
        // The monster: a heavy, dragging step with a click of claws on the floor.
        burst(t, 0.16, { freq: freq * 0.45, q: 0.8, gain: 0.6 * gain, dest });
        tone(42 + Math.random() * 10, t, 0.2, { gain: 0.6 * gain, dest });
        burst(t + 0.05, 0.03, { freq: 3800, q: 4, gain: 0.25 * gain, dest });
        return;
      }
      burst(t, 0.09, { freq, q: 1.1, gain: 0.5 * gain, dest });
      tone(70 + Math.random() * 20, t, 0.08, { gain: 0.35 * gain, dest }); // the heel thump
    },

    /** The monster's growl, from where it stands (muffled and quieter behind walls). */
    growl(x, y, z) {
      if (!ready()) return;
      const dist = Math.hypot(x - listenerPos.x, y - listenerPos.y, z - listenerPos.z);
      if (dist > 26) return;
      const t = ctx.currentTime;
      const panner = ctx.createPanner();
      panner.panningModel = 'HRTF';
      panner.distanceModel = 'inverse';
      panner.refDistance = 2;
      panner.rolloffFactor = 1.1;
      if (panner.positionX) {
        panner.positionX.value = x;
        panner.positionY.value = y;
        panner.positionZ.value = z;
      } else panner.setPosition(x, y, z);
      const behindWall = !hasLineOfSight(listenerPos.x, listenerPos.y, listenerPos.z, x, y, z, occluders);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = behindWall ? 420 : 1400;
      lp.connect(panner).connect(master);
      const g = ctx.createGain();
      const len = 1.1 + Math.random() * 0.8;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(behindWall ? 0.35 : 0.6, t + 0.25);
      g.gain.exponentialRampToValueAtTime(0.0001, t + len);
      g.connect(lp);
      // A low, rough voice: a detuned pair of saw waves, wobbling, plus breathy noise.
      for (const [f0, d] of [[62, 0], [64.5, 0.02]]) {
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.setValueAtTime(f0 * 1.15, t + d);
        o.frequency.exponentialRampToValueAtTime(f0 * 0.8, t + len);
        const lfo = ctx.createOscillator();
        const lfoGain = ctx.createGain();
        lfo.frequency.value = 9 + Math.random() * 6;
        lfoGain.gain.value = 6;
        lfo.connect(lfoGain).connect(o.frequency);
        o.connect(g);
        o.start(t + d);
        lfo.start(t + d);
        o.stop(t + len + 0.05);
        lfo.stop(t + len + 0.05);
      }
      burst(t, len, { freq: 260, q: 0.6, gain: behindWall ? 0.12 : 0.22, dest: lp });
      setTimeout(() => panner.disconnect(), (len + 0.3) * 1000);
    },

    /** One heartbeat ("lub-dub"). strength 0..1 sets the volume. */
    heartbeat(strength = 1) {
      if (!ready()) return;
      const t = ctx.currentTime;
      const g = 0.25 + 0.45 * strength;
      tone(58, t, 0.16, { gain: g, to: 40 });
      tone(52, t + 0.17, 0.2, { gain: g * 0.75, to: 36 });
    },

    /** Short UI and game sounds. */
    play(name) {
      if (!ready()) return;
      const t = ctx.currentTime;
      switch (name) {
        case 'click':
          tone(1200, t, 0.04, { type: 'square', gain: 0.04 });
          break;
        case 'right':
          tone(660, t, 0.1, { type: 'triangle', gain: 0.12 });
          tone(990, t + 0.08, 0.14, { type: 'triangle', gain: 0.12 });
          break;
        case 'wrong':
          tone(180, t, 0.28, { type: 'sawtooth', gain: 0.09, to: 110 });
          break;
        case 'done':
          [523, 659, 784, 1046].forEach((f, i) => tone(f, t + i * 0.08, 0.22, { type: 'triangle', gain: 0.13 }));
          break;
        case 'unlock':
          [784, 988, 1175, 1568].forEach((f, i) => tone(f, t + i * 0.11, 0.45, { type: 'sine', gain: 0.16 }));
          break;
        case 'caught':
          tone(140, t, 0.5, { type: 'sawtooth', gain: 0.18, to: 50 });
          burst(t, 0.25, { freq: 400, gain: 0.25 });
          break;
        case 'catch-hit':
          burst(t, 0.12, { freq: 2500, q: 0.5, gain: 0.3 });
          tone(220, t, 0.3, { type: 'square', gain: 0.1, to: 440 });
          break;
        case 'swing':
          burst(t, 0.18, { freq: 1800, q: 0.4, gain: 0.12, type: 'highpass' });
          break;
        case 'seek':
          tone(110, t, 1.2, { type: 'sawtooth', gain: 0.12 });
          tone(165, t, 1.2, { type: 'sawtooth', gain: 0.08 });
          break;
        case 'tick':
          tone(880, t, 0.06, { type: 'square', gain: 0.05 });
          break;
        case 'escaped':
          [392, 523, 659, 784].forEach((f, i) => tone(f, t + i * 0.1, 0.4, { type: 'triangle', gain: 0.14 }));
          break;
        case 'win':
          [523, 659, 784, 1046, 1318].forEach((f, i) => tone(f, t + i * 0.12, 0.5, { type: 'triangle', gain: 0.14 }));
          break;
        case 'lose':
          [392, 330, 262, 196].forEach((f, i) => tone(f, t + i * 0.16, 0.5, { type: 'triangle', gain: 0.14 }));
          break;
        case 'clunk': // the mains switching off
          tone(48, t, 0.6, { type: 'sine', gain: 0.45, to: 30 });
          burst(t, 0.12, { freq: 220, q: 0.7, gain: 0.35 });
          break;
        case 'buzz-on': // fluorescent tubes struggling back on
          for (let i = 0; i < 3; i++) burst(t + i * 0.14, 0.07, { freq: 3200, q: 2, gain: 0.12 });
          tone(120, t, 0.6, { type: 'square', gain: 0.03 });
          break;
        case 'crackle': // the sign's failing tube
          burst(t, 0.05, { freq: 4200, q: 3, gain: 0.05 });
          break;
        case 'locker-creak': // a metal door swinging
          tone(820, t, 0.35, { type: 'triangle', gain: 0.05, to: 540 });
          burst(t + 0.25, 0.06, { freq: 1600, q: 2, gain: 0.12 });
          break;
        case 'locker-bang': // the seeker yanks a door open
          burst(t, 0.12, { freq: 900, q: 0.8, gain: 0.45 });
          tone(140, t, 0.3, { type: 'square', gain: 0.12, to: 70 });
          break;
        case 'toast':
          tone(1046, t, 0.08, { type: 'sine', gain: 0.06 });
          break;
        default:
          break;
      }
    },
  };
}
