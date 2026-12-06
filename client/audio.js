/**
 * client/audio.js
 * ---------------
 * Everything you hear, through the Web Audio API.
 *
 *   - recorded sounds (client/audio/*.ogg, all CC0, see client/audio/CREDITS.md):
 *     footsteps on concrete and on the gym's wooden floor, the monster's steps,
 *     growls and scream, lockers, the power failing and coming back
 *   - music: a dark ambience loop, and a chase track that fades in while the
 *     monster can see you (setChase)
 *   - positional sound: steps, growls and the fuse box play through an HRTF
 *     panner where they happen, muffled (low-pass) and quieter behind walls
 *   - small synthesised UI sounds (task clicks, right / wrong, unlock...), the
 *     heartbeat, and the start menu's mains hum
 *
 * The sound files load in the background; until a file is there (or if it
 * fails to load) the old synthesised version of that sound plays instead.
 *
 * Browsers only allow audio after a user gesture, so the AudioContext is
 * created / resumed on the first click or key press.
 */

import { CONFIG } from '/shared/config.js';
import { hasLineOfSight } from '/shared/physics.js';

const A = CONFIG.audio;

/** Sound files in client/audio/, by name. Several takes of one sound: name0..nameN. */
const FILES = [
  'ambience', 'chase', 'scream', 'roar', 'growl1', 'growl2', 'growl3', 'mstep', 'breath',
  'step0', 'step1', 'step2', 'step3', 'step4', 'wood0', 'wood1', 'wood2', 'wood3', 'wood4',
  'bang', 'creak', 'door-open', 'door-close', 'latch', 'power-off', 'buzz',
];

/** Music levels (before the master volume). */
const MUSIC = { ambience: 0.32, chase: 0.55, fadeIn: 0.6, fadeOut: 2.2 };

/** Wooden floors: the gym (and its stage) and the whole first floor. */
function woodAt(x, y, z) {
  if (y > 2.5) return true;
  return x > 30.3 && z > 13.1 && y > -0.5;
}

export function createAudio(occluders) {
  let ctx = null;
  let master = null;
  let musicBus = null;
  let noise = null;
  let muted = false;
  let volume = 0.8; // from the player's settings
  let musicVolume = 0.7;
  let ambientWanted = false;
  let ambient = null; // { hum, buzz, timer } while the start-menu ambience plays
  const buffers = new Map(); // name -> AudioBuffer, once loaded
  const music = { want: false, chase: false, amb: null, chs: null };

  function ensure() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = muted ? 0 : volume;
      master.connect(ctx.destination);
      musicBus = ctx.createGain();
      musicBus.gain.value = musicVolume;
      musicBus.connect(master);
      // One second of white noise, reused by the synthesised sounds.
      noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const data = noise.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      loadAll();
    }
    if (ctx.state === 'suspended') ctx.resume();
    if (ambientWanted && !ambient) startAmbient();
    syncMusic();
    return ctx;
  }
  // Unlock audio on the first gesture.
  const unlock = () => ensure();
  window.addEventListener('pointerdown', unlock);
  window.addEventListener('keydown', unlock);

  const ready = () => ctx && ctx.state === 'running' && !muted;

  /** Fetch and decode every sound file (small ones first, the music last). */
  function loadAll() {
    const order = [...FILES.filter((n) => n !== 'ambience' && n !== 'chase'), 'ambience', 'chase'];
    for (const name of order) {
      fetch(`/audio/${name}.ogg`)
        .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(r.status))))
        .then((data) => new Promise((ok, fail) => ctx.decodeAudioData(data, ok, fail)))
        .then((buf) => {
          buffers.set(name, buf);
          if (name === 'ambience' || name === 'chase') syncMusic();
        })
        .catch(() => {}); // that sound keeps its synthesised fallback
    }
  }

  /** One of several takes (step0..step4), or null if none is loaded yet. */
  function take(prefix, n) {
    const list = [];
    for (let i = 0; i < n; i++) if (buffers.has(prefix + i)) list.push(prefix + i);
    return list.length ? list[Math.floor(Math.random() * list.length)] : null;
  }

  /** Play a loaded buffer once into dest. rate < 1 plays it lower and slower. */
  function sample(name, { gain = 1, rate = 1, dest = master, at = 0, offset = 0, dur } = {}) {
    const buf = buffers.get(name);
    if (!buf) return null;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    const g = ctx.createGain();
    g.gain.value = gain;
    src.connect(g).connect(dest);
    src.start(ctx.currentTime + at, offset, dur);
    return src;
  }

  /**
   * A positional chain at (x, y, z): panner -> (low-pass if behind a wall) -> master.
   * Returns { dest, behindWall, dist } or null when it is too far to hear.
   */
  function place(x, y, z, { ref = 1.5, rolloff = 1.3, max = A.maxDistance, life = 1.5 } = {}) {
    const dist = Math.hypot(x - listenerPos.x, y - listenerPos.y, z - listenerPos.z);
    if (dist > max) return null;
    const panner = ctx.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = ref;
    panner.rolloffFactor = rolloff;
    panner.maxDistance = max;
    if (panner.positionX) {
      panner.positionX.value = x;
      panner.positionY.value = y;
      panner.positionZ.value = z;
    } else {
      panner.setPosition(x, y, z);
    }
    const behindWall = !hasLineOfSight(listenerPos.x, listenerPos.y, listenerPos.z, x, y + 0.3, z, occluders);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = behindWall ? 650 : 18000;
    const out = ctx.createGain();
    out.gain.value = behindWall ? 0.55 : 1;
    lp.connect(out).connect(panner).connect(master);
    setTimeout(() => panner.disconnect(), life * 1000);
    return { dest: lp, behindWall, dist };
  }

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

  /* ---------------------------------------------------------------- */
  /* Music                                                            */
  /* ---------------------------------------------------------------- */

  /** A looping music track with its own fader. */
  function startLoop(name) {
    const buf = buffers.get(name);
    if (!buf) return null;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const g = ctx.createGain();
    g.gain.value = 0.0001;
    src.connect(g).connect(musicBus);
    src.start();
    return { src, g };
  }

  function fade(track, to, time) {
    if (!track) return;
    const t = ctx.currentTime;
    track.g.gain.cancelScheduledValues(t);
    track.g.gain.setValueAtTime(Math.max(0.0001, track.g.gain.value), t);
    track.g.gain.setTargetAtTime(Math.max(0.0001, to), t, time / 3);
  }

  /** Bring the playing tracks in line with what is wanted (music on? chase?). */
  function syncMusic() {
    if (!ctx || ctx.state !== 'running') return;
    if (music.want && !music.amb) music.amb = startLoop('ambience');
    if (music.want && !music.chs) music.chs = startLoop('chase');
    const chase = music.want && music.chase;
    // While the chase plays, the ambience ducks under it.
    fade(music.amb, music.want ? (chase ? MUSIC.ambience * 0.25 : MUSIC.ambience) : 0, chase ? MUSIC.fadeIn : MUSIC.fadeOut);
    fade(music.chs, chase ? MUSIC.chase : 0, chase ? MUSIC.fadeIn : MUSIC.fadeOut);
  }

  /* ---------------------------------------------------------------- */
  /* Start-menu ambience                                              */
  /* ---------------------------------------------------------------- */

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
      for (let i = 0; i < n; i++) {
        const name = take('step', 5);
        if (name) sample(name, { gain: 0.5, rate: 0.9 + Math.random() * 0.15, dest: far, at: 0.1 + i * 0.52 });
        else {
          const s = ctx.currentTime + 0.1 + i * 0.52;
          burst(s, 0.09, { freq: 380, q: 1, gain: 0.09, dest: far });
          tone(65, s, 0.08, { gain: 0.07, dest: far });
        }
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

    /** Background music (the ambience loop) on / off. */
    setMusic(on) {
      if (music.want === on) return;
      music.want = on;
      if (!on) music.chase = false;
      syncMusic();
    },

    /** The chase track: on while the monster can see you. */
    setChase(on) {
      if (music.chase === on) return;
      music.chase = on;
      syncMusic();
    },

    /** Master volume 0..1 (settings panel). */
    setVolume(v) {
      volume = v;
      if (master) master.gain.value = muted ? 0 : volume;
    },

    /** Music volume 0..1, on top of the master volume (settings panel). */
    setMusicVolume(v) {
      musicVolume = v;
      if (musicBus) musicBus.gain.setTargetAtTime(Math.max(0.0001, v), ctx.currentTime, 0.05);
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
     * player's step (not positional, quieter). monster = the seeker's heavy step.
     */
    footstep(x, y, z, stance, own = false, monster = false) {
      if (!ready()) return;
      let gain = A.footstep.gain[stance] ?? A.footstep.gain.walk;
      let dest = master;
      let muffled = false;
      if (own) {
        gain *= A.footstep.ownGain;
      } else {
        const p = place(x, y + 0.05, z, { life: 0.8 });
        if (!p) return;
        dest = p.dest;
        muffled = p.behindWall;
      }
      const t = ctx.currentTime;
      if (monster) {
        // A heavy, dragging stomp, a little lower each time, with a thud under it.
        if (sample('mstep', { gain: 0.9 * gain, rate: 0.72 + Math.random() * 0.12, dest })) {
          tone(40 + Math.random() * 8, t, 0.22, { gain: 0.35 * gain, dest });
          return;
        }
        burst(t, 0.16, { freq: muffled ? 160 : 320, q: 0.8, gain: 0.6 * gain, dest });
        tone(42 + Math.random() * 10, t, 0.2, { gain: 0.6 * gain, dest });
        burst(t + 0.05, 0.03, { freq: 3800, q: 4, gain: 0.25 * gain, dest });
        return;
      }
      const name = woodAt(x, y, z) ? take('wood', 5) : take('step', 5);
      if (name && sample(name, { gain: 1.1 * gain, rate: 0.92 + Math.random() * 0.16, dest })) return;
      const freq = muffled ? 300 + Math.random() * 150 : 700 + Math.random() * 500;
      burst(t, 0.09, { freq, q: 1.1, gain: 0.5 * gain, dest });
      tone(70 + Math.random() * 20, t, 0.08, { gain: 0.35 * gain, dest }); // the heel thump
    },

    /** The monster's growl, from where it stands (muffled and quieter behind walls). */
    growl(x, y, z) {
      if (!ready()) return;
      const p = place(x, y, z, { ref: 2, rolloff: 1.1, max: 26, life: 2.5 });
      if (!p) return;
      const name = take('growl', 4); // growl1..growl3 (there is no growl0)
      if (name && sample(name, { gain: 0.9, rate: 0.8 + Math.random() * 0.15, dest: p.dest })) return;
      // Fallback: a low, rough voice from two detuned saw waves.
      const t = ctx.currentTime;
      const g = ctx.createGain();
      const len = 1.1 + Math.random() * 0.8;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.6, t + 0.25);
      g.gain.exponentialRampToValueAtTime(0.0001, t + len);
      g.connect(p.dest);
      for (const [f0, d] of [[62, 0], [64.5, 0.02]]) {
        const o = ctx.createOscillator();
        o.type = 'sawtooth';
        o.frequency.setValueAtTime(f0 * 1.15, t + d);
        o.frequency.exponentialRampToValueAtTime(f0 * 0.8, t + len);
        o.connect(g);
        o.start(t + d);
        o.stop(t + len + 0.05);
      }
      burst(t, len, { freq: 260, q: 0.6, gain: 0.22, dest: p.dest });
    },

    /**
     * A sound from a place in the world: 'fuse' (someone working a fuse box:
     * clanks and sparks, loud), 'power-off' (a wing's power failing),
     * 'power-on' (the tubes struggling back on).
     */
    playAt(name, x, y, z) {
      if (!ready()) return;
      const p = place(x, y, z, { ref: 3, rolloff: 0.9, max: 40, life: 3 });
      if (!p) return;
      const t = ctx.currentTime;
      switch (name) {
        case 'fuse':
          if (!sample('bang', { gain: 0.55, rate: 0.85 + Math.random() * 0.4, dest: p.dest })) burst(t, 0.12, { freq: 900, gain: 0.4, dest: p.dest });
          sample('latch', { gain: 0.6, rate: 0.9 + Math.random() * 0.3, dest: p.dest, at: 0.18 + Math.random() * 0.15 });
          if (Math.random() < 0.5) sample('buzz', { gain: 0.35, dest: p.dest, at: 0.3, dur: 0.25 });
          break;
        case 'power-off':
          if (!sample('power-off', { gain: 1.2, dest: p.dest })) tone(48, t, 0.6, { type: 'sine', gain: 0.45, to: 30, dest: p.dest });
          break;
        case 'power-on':
          if (!sample('buzz', { gain: 0.7, dest: p.dest })) for (let i = 0; i < 3; i++) burst(t + i * 0.14, 0.07, { freq: 3200, q: 2, gain: 0.12, dest: p.dest });
          break;
        default:
          break;
      }
    },

    /**
     * The catch jumpscare's sound. full = the scream at full blast;
     * otherwise a quieter growl.
     */
    jumpscare(full) {
      if (!ready()) return;
      if (full) {
        sample('scream', { gain: 1.6, rate: 0.85 });
        sample('roar', { gain: 1.0, rate: 0.75, at: 0.05 });
        if (!buffers.has('scream')) {
          const t = ctx.currentTime;
          burst(t, 0.6, { freq: 1800, q: 0.4, gain: 0.6 });
          tone(220, t, 0.7, { type: 'sawtooth', gain: 0.3, to: 90 });
        }
      } else if (!sample(take('growl', 4) || 'roar', { gain: 0.6, rate: 0.8 })) {
        this.play('caught');
      }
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
          sample('door-open', { gain: 0.7 });
          [784, 988, 1175, 1568].forEach((f, i) => tone(f, t + i * 0.11, 0.45, { type: 'sine', gain: 0.12 }));
          break;
        case 'caught':
          tone(140, t, 0.5, { type: 'sawtooth', gain: 0.18, to: 50 });
          burst(t, 0.25, { freq: 400, gain: 0.25 });
          break;
        case 'catch-hit':
          if (sample('roar', { gain: 0.7, rate: 1.05 })) break;
          burst(t, 0.12, { freq: 2500, q: 0.5, gain: 0.3 });
          tone(220, t, 0.3, { type: 'square', gain: 0.1, to: 440 });
          break;
        case 'swing':
          if (sample('breath', { gain: 0.5, rate: 1.2 })) break;
          burst(t, 0.18, { freq: 1800, q: 0.4, gain: 0.12, type: 'highpass' });
          break;
        case 'seek':
          if (sample('roar', { gain: 0.9, rate: 0.7 })) break;
          tone(110, t, 1.2, { type: 'sawtooth', gain: 0.12 });
          tone(165, t, 1.2, { type: 'sawtooth', gain: 0.08 });
          break;
        case 'tick':
          tone(880, t, 0.06, { type: 'square', gain: 0.05 });
          break;
        case 'escaped':
          sample('door-close', { gain: 0.6 });
          [392, 523, 659, 784].forEach((f, i) => tone(f, t + i * 0.1, 0.4, { type: 'triangle', gain: 0.12 }));
          break;
        case 'win':
          [523, 659, 784, 1046, 1318].forEach((f, i) => tone(f, t + i * 0.12, 0.5, { type: 'triangle', gain: 0.14 }));
          break;
        case 'lose':
          [392, 330, 262, 196].forEach((f, i) => tone(f, t + i * 0.16, 0.5, { type: 'triangle', gain: 0.14 }));
          break;
        case 'clunk': // the mains switching off
          if (sample('power-off', { gain: 1.2 })) break;
          tone(48, t, 0.6, { type: 'sine', gain: 0.45, to: 30 });
          burst(t, 0.12, { freq: 220, q: 0.7, gain: 0.35 });
          break;
        case 'buzz-on': // fluorescent tubes struggling back on
          if (sample('buzz', { gain: 0.5 })) break;
          for (let i = 0; i < 3; i++) burst(t + i * 0.14, 0.07, { freq: 3200, q: 2, gain: 0.12 });
          tone(120, t, 0.6, { type: 'square', gain: 0.03 });
          break;
        case 'crackle': // the sign's failing tube
          if (sample('buzz', { gain: 0.18, offset: Math.random() * 0.8, dur: 0.08 })) break;
          burst(t, 0.05, { freq: 4200, q: 3, gain: 0.05 });
          break;
        case 'locker-creak': // a metal door swinging
          if (sample('creak', { gain: 0.6, rate: 1.1 + Math.random() * 0.2 })) {
            sample('latch', { gain: 0.4, at: 0.3 });
            break;
          }
          tone(820, t, 0.35, { type: 'triangle', gain: 0.05, to: 540 });
          burst(t + 0.25, 0.06, { freq: 1600, q: 2, gain: 0.12 });
          break;
        case 'locker-bang': // the seeker yanks a door open
          if (sample('bang', { gain: 0.9, rate: 0.8 })) {
            sample('creak', { gain: 0.5, rate: 1.4 });
            break;
          }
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
