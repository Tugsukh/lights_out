/**
 * client/game.js
 * --------------
 * The client's orchestrator. It owns the local player's predicted movement,
 * feeds the server with position reports, moves the other players' avatars,
 * drives camera / HUD / menus / sound and decides which overlay is on screen.
 *
 * Division of work with the server:
 *   - the client simulates its OWN movement every frame (so it feels instant)
 *     and reports the result 20 times a second
 *   - the server checks every report (speed, walls, rules) and sends a 'corr'
 *     message when the client is wrong
 *   - everything else (who is the seeker, timers, catches, tasks, results)
 *     arrives as messages from the server and is only displayed here
 */

import * as THREE from 'three';
import { PointerLockControls } from 'three/addons/controls/PointerLockControls.js';
import { CONFIG } from '/shared/config.js';
import { EXITS } from '/shared/map.js';
import { hasLineOfSight } from '/shared/physics.js';
import { createPlayerState, movePlayer, raycast, overlapsAny } from '/shared/physics.js';
import { createNet } from './net.js';
import { createInput, requestPointerLock } from './input.js';
import { createWorld } from './world.js';
import { AvatarManager } from './avatars.js';
import { createHud } from './hud.js';
import { createScreens } from './screens.js';
import { createFlashlights } from './flashlight.js';
import { createStations } from './stations.js';
import { createTaskUi } from './taskui.js';
import { createAudio } from './audio.js';
import { createPower } from './power.js';
import { createJumpscare } from './jumpscare.js';
import { createTouch, isTouchDevice } from './touch.js';
import { createMenu } from './menu.js';
import { createCctv } from './cctv.js';
import { createFeed, LOOKS } from './feed.js';
import { loadSettings, saveSettings, QUALITY, QUALITY_TOUCH, QUALITY_STEPS, AUTO_QUALITY } from './settings.js';

const round3 = (v) => Math.round(v * 1000) / 1000;
const PC = CONFIG.player;
const SEND_INTERVAL = 1000 / CONFIG.net.sendRateHz;
const EXIT_BY_ID = new Map(EXITS.map((e) => [e.id, e]));

export class ClientGame {
  constructor(canvas) {
    this.canvas = canvas;

    // --- building blocks ------------------------------------------------------
    this.net = createNet();
    this.input = createInput();
    // Phones and tablets: on-screen joystick and buttons instead of mouse + keyboard (touch.js).
    this.touchMode = isTouchDevice();
    this.world = createWorld(canvas);
    this.controls = new PointerLockControls(this.world.camera, canvas);
    this.controls.pointerSpeed = PC.mouseSensitivity;
    this.avatars = new AvatarManager(this.world.scene);
    this.flash = createFlashlights(this.world.scene, this.world.camera, this.world.occluders);
    this.stations = createStations(this.world.scene);
    this.audio = createAudio(this.world.occluders);
    this.hud = createHud();
    this.screens = createScreens({
      onJoin: (name, color) => this.join(name, color),
      onReadyToggle: () => this.toggleReady(),
      onWalk: () => this.lock(),
      onStart: () => this.startRound(),
      onSettings: (patch) => this.net.socket.emit('lobby:settings', patch),
      onClickToPlay: () => this.lock(),
      onBlackoutLock: () => this.lock(),
      onAgain: () => this.net.socket.emit('round:again'),
      onLobby: () => this.net.socket.emit('round:lobby'),
      onMenuBack: () => this.menuBack(),
      onPersonalSettings: (s) => this.applyPersonalSettings(s, true),
    });
    this.menu = createMenu({
      scene: this.world.scene,
      camera: this.world.camera,
      canvas,
      onOpen: (id) => {
        this.menuPanel = id;
        this.refreshUi();
      },
      // Start-menu events: power cut and the figure walking past.
      onPower: (k) => {
        this.world.setPower(k);
        this.audio.setAmbientPower(k);
      },
      onEvent: (name, data) => {
        if (name === 'clunk') this.audio.play('clunk');
        else if (name === 'buzz') this.audio.play('buzz-on');
        else if (name === 'flicker') this.audio.play('crackle');
        else if (name === 'step') this.audio.footstep(data.x, 0, data.z, 'walk', false, true); // the monster's heavy step
      },
      // Flying to an object = switching to another security camera.
      onCamera: (id) => {
        this.cctv.glitch();
        this.cctv.setLabel(this.menu.cameraName(id));
      },
      onHover: (id) => {
        // A soft tick when a new entry lights up (never more than a few per second).
        const now = performance.now();
        if (id && now - (this.lastHoverSound || 0) > 250) {
          this.lastHoverSound = now;
          this.audio.play('click');
        }
      },
    });
    this.feed = createFeed(this.world.renderer, { resScale: this.touchMode ? 1 : 0.8 });
    if (this.touchMode) {
      this.touch = createTouch({
        look: (dx, dy) => this.touchLook(dx, dy),
        use: () => this.onUseKey(+1),
        prev: () => this.onUseKey(-1),
        catch: () => this.tryCatch(),
        pause: () => this.unlock(),
      });
      this.input.setTouch(this.touch.state);
      document.querySelector('#click-to-play .click-title').textContent = 'TAP TO PLAY';
      document.getElementById('blackout-lock').textContent = 'Tap when ready';
      document.querySelector('.lobby-hint-card').innerHTML = 'Tap the pause button (top left) to bring this menu back while walking around.';
    }
    this.power = createPower({ scene: this.world.scene, world: this.world, audio: this.audio });
    this.scare = createJumpscare({ camera: this.world.camera, carryLight: this.world.carryLight, feed: this.feed, audio: this.audio });
    this.cctv = createCctv(this.feed);
    this.cctv.setLabel('CAM 1 · ENTRANCE HALL');
    // Camera look of the start menu: from the settings, or ?look=vhs|thermal|nightvision in the address (for trying).
    const askedLook = new URLSearchParams(location.search).get('look');
    this.lookOverride = LOOKS[askedLook] ? askedLook : null;
    if (this.lookOverride) this.setLook(this.lookOverride); // otherwise the saved setting (applyPersonalSettings)
    this.menuPanel = null; // open start-menu panel: 'play' | 'howto' | 'settings' | 'credits' | null
    this.applyPersonalSettings(loadSettings(this.touchMode), false);
    try {
      this.screens.join.setName(localStorage.getItem('lightsout.name') || '');
    } catch {
      // storage disabled
    }
    this.taskUi = createTaskUi({
      onAnswer: (station, answer) => this.net.socket.emit('task:answer', { station, answer }),
      onCancel: () => this.cancelTask(),
      sounds: { click: () => this.audio.play('click'), right: () => this.audio.play('right'), wrong: () => this.audio.play('wrong') },
    });

    // --- state ----------------------------------------------------------------
    this.selfId = null;
    this.joinInfo = null; // { name, color }, reused if the connection drops
    this.joined = false;
    this.phase = 'lobby';
    this.state = null; // last lobby state from the server
    this.self = { role: null, status: 'lobby' };
    this.local = null; // physics state of the local player (predicted)
    this.seq = 0; // teleport counter, echoed in every move packet
    this.eye = PC.eyeStand; // smoothed camera height above the feet
    this.locked = false;
    this.lastSnap = null;
    this.lastSend = 0;
    this.lastFrame = 0;
    this.crashed = false;
    this.euler = new THREE.Euler(0, 0, 0, 'YXZ');

    this.roundSetup = null; // round:start info { seekerId, tasksNeeded, stations }
    this.you = { tasksDone: new Set(), unlocked: false, tasksNeeded: 0, exitId: null, hidden: null };
    this.endResult = null;
    this.poses = new Map(); // id -> interpolated pose of the visible remote players (this frame)
    this.spectateId = null; // whom a caught / escaped / waiting player is watching
    this.nearStation = null;
    this.lastCatch = 0;
    this.stepDist = 0; // distance walked since the last own footstep
    this.remoteSteps = new Map(); // id -> { x, z, dist }
    this.nextBeat = 0;
    this.lastCountdown = null;
    this.camLook = new THREE.Vector3();
    this.tmpDir = new THREE.Vector3();

    this.setupFullscreen();
    this.bindNet();
    this.bindControls();
    this.refreshUi(); // apply the initial overlays and start the menu (with its intro)

    // Dev/debug handle: lets you poke at the client from the browser console
    // (e.g. `__game.local` for the predicted position). Harmless in normal play.
    window.__game = this;

    requestAnimationFrame(this.loop);
  }

  /* ================================================================== */
  /* Network                                                            */
  /* ================================================================== */

  bindNet() {
    const { socket } = this.net;
    // Runs on the first connection and on every automatic reconnection.
    socket.on('connect', () => {
      this.screens.disconnected(false);
      if (this.joinInfo) socket.emit('lobby:join', this.joinInfo);
    });
    socket.on('hello', (m) => {
      this.selfId = m.selfId;
      this.screens.join.update(m.state);
    });
    socket.on('joined', (m) => this.onJoined(m));
    socket.on('join:error', (m) => this.screens.join.error(m.text));
    socket.on('state', (s) => this.applyState(s));
    socket.on('snap', (s) => this.onSnap(s));
    socket.on('corr', (c) => this.onCorrection(c));
    socket.on('teleport', (m) => this.onTeleport(m));
    socket.on('toast', (m) => this.toast(m.text, m.kind));
    socket.on('round:start', (m) => this.onRoundStart(m));
    socket.on('round:event', (m) => this.onRoundEvent(m));
    socket.on('round:end', (m) => this.onRoundEnd(m));
    socket.on('you', (m) => {
      const wasHidden = this.you.hidden;
      this.you = { tasksDone: new Set(m.tasksDone), unlocked: m.unlocked, tasksNeeded: m.tasksNeeded, exitId: m.exitId, hidden: m.hidden || null };
      this.onHiddenChanged(wasHidden, this.you.hidden);
    });
    socket.on('hide:door', (m) => {
      this.stations.cabinetEvent(m.id, m.kind);
      this.audio.play(m.kind === 'search' ? 'locker-bang' : 'locker-creak');
    });
    socket.on('catch:result', (m) => {
      if (m.empty) this.hud.toast('Empty.', 'info', 1200);
      if (m.hit) {
        this.audio.play('catch-hit');
        this.hud.alert(`Caught ${m.name}!`, '', 'ok', 1800);
      }
    });
    socket.on('task:open', (m) => {
      if (document.pointerLockElement) document.exitPointerLock(); // the mouse is needed for the task
      this.taskUi.show(m);
      this.refreshUi();
    });
    socket.on('task:update', (m) => this.taskUi.update(m));
    socket.on('task:close', (m) => this.onTaskClosed(m));
    socket.on('task:denied', (m) => this.hud.toast(m.text, 'info', 2200));
    socket.on('disconnect', () => {
      this.screens.disconnected(true);
      this.taskUi.hide();
    });
  }

  bindControls() {
    this.controls.addEventListener('lock', () => {
      this.locked = true;
      this.refreshUi();
    });
    this.controls.addEventListener('unlock', () => {
      this.locked = false;
      this.refreshUi();
    });
    // Esc while the pointer is NOT captured (a task is open) arrives as a key press.
    this.input.onKey('Escape', () => {
      if (this.taskUi.open) this.cancelTask();
      else if (!this.joined && this.menuPanel) this.menuBack();
    });
    this.input.onKey('KeyE', () => this.onUseKey(+1));
    this.input.onKey('KeyQ', () => this.onUseKey(-1));
    this.input.onKey('F3', () => this.applyPersonalSettings({ ...this.personal, showFps: !this.personal.showFps }, true, true));
    this.input.onKey('KeyM', () => this.toast(this.audio.toggleMute() ? 'Sound off (M)' : 'Sound on (M)', 'info'));
    this.input.onFire(() => this.tryCatch());
  }

  join(name, color) {
    this.joinInfo = { name, color };
    try {
      localStorage.setItem('lightsout.name', name);
    } catch {
      // storage disabled
    }
    this.net.socket.emit('lobby:join', this.joinInfo);
  }

  /** Start-menu camera look: 'nightvision' | 'vhs' | 'thermal'. */
  setLook(id) {
    this.look = id;
    this.cctv.setLook(id);
    this.menu.setLook(id);
  }

  /** Close the open start-menu panel and fly back to the overview. */
  menuBack() {
    if (!this.menuPanel) return;
    this.menuPanel = null;
    this.menu.back();
    this.refreshUi();
  }

  /** Personal settings: mouse sensitivity, volume, graphics quality. */
  applyPersonalSettings(s, save, refreshPanel = false) {
    const qualityChanged = !this.personal || this.personal.quality !== s.quality;
    this.personal = s;
    this.controls.pointerSpeed = PC.mouseSensitivity * s.sensitivity;
    this.audio.setVolume(s.volume);
    this.audio.setMusicVolume(s.music);
    if (qualityChanged) {
      // Auto starts on High and steps down by itself (see updateAutoQuality).
      this.autoLevel = this.touchMode ? 1 : 0; // phones start on Medium
      this.fpsSamples = [];
      this.autoGraceUntil = performance.now() / 1000 + AUTO_QUALITY.graceSec;
      this.setQualityLevel(s.quality === 'auto' ? QUALITY_STEPS[this.autoLevel] : s.quality);
    }
    this.hud.setStats(s.showFps);
    if (this.cctv && !this.lookOverride && s.look !== this.look) this.setLook(s.look);
    if (save) saveSettings(s);
    if (!save || refreshPanel) this.screens.personalSettings(s);
    if (save) this.refreshUi(); // e.g. "Camera look in game" switched while playing
  }

  setQualityLevel(id) {
    this.qualityLevel = id;
    const q = (this.touchMode ? QUALITY_TOUCH : QUALITY)[id];
    this.world.setQuality(q);
    this.flash.setRemoteShadows(q.allShadows);
  }

  /** Auto graphics: if the frame rate stays low for a few seconds, step down one level. */
  updateAutoQuality(dt) {
    const now = performance.now() / 1000;
    this.fpsSamples.push({ t: now, dt });
    while (this.fpsSamples.length && this.fpsSamples[0].t < now - AUTO_QUALITY.windowSec) this.fpsSamples.shift();
    if (this.personal.quality !== 'auto' || now < this.autoGraceUntil || document.hidden) return;
    if (this.autoLevel >= QUALITY_STEPS.length - 1) return;
    const span = this.fpsSamples.reduce((a, x) => a + x.dt, 0);
    if (span < AUTO_QUALITY.windowSec * 0.9) return;
    // The typical (median) frame, so a one-off hiccup (loading, a camera switch)
    // never counts as a slow computer.
    const sorted = this.fpsSamples.map((x) => x.dt).sort((p, q) => p - q);
    const fps = 1 / Math.max(1e-3, sorted[Math.floor(sorted.length / 2)]);
    if (fps >= AUTO_QUALITY.minFps) {
      this.autoSlowSince = null;
      return;
    }
    // Only step down when it stays slow for another full window (no knee-jerk drops).
    if (this.autoSlowSince == null) this.autoSlowSince = now;
    if (now - this.autoSlowSince < AUTO_QUALITY.windowSec) return;
    this.autoSlowSince = null;
    this.autoLevel++;
    this.setQualityLevel(QUALITY_STEPS[this.autoLevel]);
    this.fpsSamples = [];
    this.autoGraceUntil = now + AUTO_QUALITY.graceSec; // give the new level time to settle
    this.hud.toast('Graphics lowered to ' + QUALITY[this.qualityLevel].label + ' for a smoother picture (change it in Settings).', 'info', 4500);
  }

  toggleReady() {
    const me = this.state?.players.find((p) => p.id === this.selfId);
    this.net.socket.emit('lobby:ready', !me?.ready);
  }

  /** Host only: ask the server to begin a round (the server decides who seeks). */
  startRound() {
    this.net.socket.emit('lobby:start');
    this.lock(); // the click on "Start" also captures the mouse right away
  }

  onJoined(m) {
    this.joined = true;
    this.autoGraceUntil = performance.now() / 1000 + AUTO_QUALITY.graceSec; // joining stutters for a moment
    this.fpsSamples = [];
    this.screens.disconnected(false);
    const s = m.spawn;
    this.local = createPlayerState(s.x, s.y, s.z, s.yaw, PC);
    this.seq = s.seq ?? 0;
    this.eye = PC.eyeStand;
    this.world.camera.rotation.set(0, s.yaw, 0, 'YXZ');
    this.self = { role: m.you.role, status: m.you.status };
    this.applyState(m.state);
  }

  /** The lobby state: who is in, who is host, settings, phase. Sent on every change. */
  applyState(s) {
    const prevPhase = this.phase;
    const prevStatus = this.self.status;
    this.state = s;
    this.phase = s.phase;
    const me = s.players.find((p) => p.id === this.selfId) || null;
    if (me) this.self = { role: me.role, status: me.status };
    this.avatars.syncRoster(s.players, this.selfId);
    this.screens.lobby.render(s, this.selfId);
    this.screens.join.update(s);
    if (prevPhase !== s.phase) this.onPhaseChanged(prevPhase, s.phase);
    if (prevStatus !== this.self.status && (this.self.status === 'caught' || this.self.status === 'escaped')) {
      this.unlock();
    }
    this.refreshUi();
  }

  onPhaseChanged(from, to) {
    if (to === 'hiding') {
      this.endResult = null;
      this.spectateId = null;
      this.lastCountdown = null;
      if (this.self.role === 'seeker') this.hud.alert('You are the SEEKER', `Wait until the hiders have hidden. Then find them: ${this.touchMode ? 'tap CATCH' : 'click'} to catch.`, 'danger', 4200);
      else if (this.self.role === 'hider') this.hud.alert('You are a HIDER', 'Hide now! The stations switch on when the seeker starts looking.', 'ok', 4200);
      else this.hud.alert('A round is running', 'You play in the next one. Q / E switch who you watch.', 'info', 4200);
    }
    if (to === 'ended') {
      this.taskUi.hide();
      this.unlock(); // the end screen needs the mouse
    }
    if (to === 'lobby') {
      this.endResult = null;
      this.roundSetup = null;
      this.stations.setRound(null);
      this.you = { tasksDone: new Set(), unlocked: false, tasksNeeded: 0, exitId: null, hidden: null };
      this.onHiddenChanged(true, null);
    }
  }

  onSnap(snap) {
    this.lastSnap = snap;
    this.avatars.ingest(snap.players, snap.t);
  }

  /** The server rejected where we said we were: move back to where it says. */
  onCorrection(c) {
    const L = this.local;
    if (!L) return;
    const d = Math.hypot(c.x - L.x, c.y - L.y, c.z - L.z);
    if (c.hard || d > CONFIG.net.correctionGlideMax) {
      // Teleport, wall breach, or simply too far off: jump there.
      this.glide = null;
      L.x = c.x;
      L.y = c.y;
      L.z = c.z;
      L.vy = 0;
      L.grounded = true;
    } else if (d > CONFIG.net.correctionSnapDistance) {
      // A small speed correction: slide there over a few frames instead of jumping.
      const total = CONFIG.net.correctionGlideMs / 1000;
      this.glide = { dx: c.x - L.x, dz: c.z - L.z, left: total, total };
    }
  }

  /** The server moved us (round start, back to lobby). */
  onTeleport(m) {
    this.seq = m.seq;
    if (!this.local) return;
    this.local = createPlayerState(m.x, m.y, m.z, m.yaw, PC);
    this.world.camera.rotation.set(0, m.yaw, 0, 'YXZ');
    this.eye = PC.eyeStand;
  }

  onRoundStart(m) {
    this.roundSetup = m;
    this.stations.setRound(m);
    this.you = { tasksDone: new Set(), unlocked: false, tasksNeeded: m.tasksNeeded, exitId: null, hidden: null };
    this.onHiddenChanged(true, null);
    this.endResult = null;
  }

  onRoundEvent(e) {
    const me = e.id === this.selfId;
    switch (e.kind) {
      case 'seek':
        this.audio.play('seek');
        if (this.self.role === 'seeker' && this.self.status === 'active') this.hud.alert('GO!', `Find the hiders. ${this.touchMode ? 'Tap CATCH' : 'Click'} when one is right in front of you.`, 'danger', 3000);
        else if (this.self.role === 'hider' && this.self.status === 'active') this.hud.alert('The seeker is coming', `Stations are on: find the glowing screens and ${this.touchMode ? 'tap USE' : 'press E'}.`, 'danger', 3500);
        break;
      case 'caught':
        if (me) {
          this.scare.trigger(this.personal?.scare !== false); // the monster's face (Settings: milder)
          this.hud.alert('CAUGHT', `${e.by} found you. Q / E switch who you watch.`, 'danger', 4000);
          this.taskUi.hide();
        } else {
          this.audio.play('toast');
          this.toast(`${e.name} was caught by ${e.by}`, 'danger');
        }
        break;
      case 'escaped':
        if (me) {
          this.audio.play('escaped');
          this.hud.alert('YOU ESCAPED!', 'Now watch the others.', 'ok', 4000);
        } else {
          this.audio.play('toast');
          this.toast(`${e.name} escaped through the exit!`, 'ok');
        }
        break;
      case 'unlocked-self':
        this.audio.play('unlock');
        this.hud.alert('Door unlocked!', `Your way out: ${EXIT_BY_ID.get(this.you.exitId)?.hint || 'the green exit door'}.`, 'ok', 5000);
        break;
      case 'unlocked':
        this.toast(`${e.name} unlocked the exit door`, this.self.role === 'seeker' ? 'danger' : 'ok');
        break;
      default:
        break;
    }
  }

  onRoundEnd(result) {
    this.endResult = result;
    this.taskUi.hide();
    const mySide = this.self.role === 'seeker' ? 'seeker' : this.self.role === 'hider' ? 'hiders' : null;
    if (result.winner && mySide) this.audio.play(result.winner === mySide ? 'win' : 'lose');
    this.screens.end.render(result, this.isHost, false);
    this.refreshUi();
  }

  onTaskClosed(m) {
    const wasOpen = this.taskUi.open;
    this.taskUi.hide();
    if (m.reason === 'done') {
      this.audio.play('done');
      const done = this.you.tasksDone.size + 1;
      if (!this.you.unlocked && done < this.you.tasksNeeded) this.hud.alert('Task complete', `${done} / ${this.you.tasksNeeded}`, 'ok', 1800);
    }
    this.refreshUi();
    // Grab the mouse again right away when the browser allows it; otherwise "click to play" shows.
    if (wasOpen && this.isActive && this.inRound) this.lock(true);
  }

  /* ================================================================== */
  /* Actions                                                            */
  /* ================================================================== */

  /** Stepping into / out of a cabinet: show or hide the "peeking through the slits" overlay. */
  onHiddenChanged(was, now) {
    document.getElementById('hide-overlay')?.classList.toggle('hidden', !now);
    this.stations.setInside(now);
    if (now && !was) {
      // Face out of the door.
      const v = this.stations.insideView(now);
      if (v) this.world.camera.rotation.set(0, v.yaw, 0, 'YXZ');
    }
    if (was && !now && this.local) {
      // Back out in front of the cabinet: the server never moved us, so neither does the client.
      this.world.camera.rotation.set(0, this.local.yaw, 0, 'YXZ');
    }
  }

  /** E: use a station (hider) / next player to watch (spectator). Q: previous player. */
  onUseKey(dir) {
    if (this.isSpectating) {
      this.cycleSpectate(dir);
      return;
    }
    if (dir < 0 || !this.canControl()) return;
    if (!this.inRound) return;
    // Lockers and wardrobes: step in / out (hider), pull the door open (seeker).
    if (this.you.hidden) {
      this.net.socket.emit('hide:exit');
      return;
    }
    const cab = this.nearCabinet;
    if (cab && this.self.role === 'hider') {
      this.net.socket.emit('hide:enter', { id: cab.id });
      return;
    }
    if (cab && this.self.role === 'seeker') {
      if (this.phase === 'seeking') this.net.socket.emit('hide:search', { id: cab.id });
      return;
    }
    if (this.self.role !== 'hider') return;
    if (this.nearFuse && this.phase === 'seeking') {
      if (!this.power.fixer) this.net.socket.emit('power:fix');
      return;
    }
    const st = this.nearStation;
    if (!st) return;
    if (st.state === 'done') this.hud.toast('You already finished this station.', 'info', 1800);
    else if (st.state === 'locked') this.hud.toast('The stations switch on when the seeker starts looking.', 'info', 2200);
    else this.net.socket.emit('task:open', { station: st.id });
  }

  /** Seeker clicked: ask the server to tag whoever is in front (the server decides). */
  tryCatch() {
    if (!this.canControl() || this.self.role !== 'seeker' || this.phase !== 'seeking') return;
    const now = performance.now();
    if (now - this.lastCatch < CONFIG.catch.cooldownMs) return;
    this.lastCatch = now;
    this.audio.play('swing');
    this.net.socket.emit('catch');
  }

  cancelTask() {
    if (!this.taskUi.open) return;
    this.net.socket.emit('task:cancel');
    this.taskUi.hide();
    this.lock(true); // the Cancel click / Esc press is a user gesture: capture the mouse again
    this.refreshUi();
  }

  toast(text, kind = 'info') {
    this.hud.toast(text, kind);
  }

  /* ================================================================== */
  /* UI state                                                           */
  /* ================================================================== */

  get isHost() {
    return this.state?.hostId === this.selfId;
  }

  get inRound() {
    return this.phase === 'hiding' || this.phase === 'seeking';
  }

  /** This player currently has a body in the world that may walk around. */
  get isActive() {
    return this.joined && (this.phase === 'lobby' || (this.inRound && this.self.status === 'active'));
  }

  get isCountingSeeker() {
    return this.phase === 'hiding' && this.self.role === 'seeker' && this.self.status === 'active';
  }

  /** Caught, escaped, or waiting for the next round while one is running. */
  get isSpectating() {
    return this.joined && this.inRound && this.self.status !== 'active';
  }

  /** True when the local player's keys should move the character. */
  canControl() {
    return this.locked && this.isActive && !this.isCountingSeeker && !this.taskUi.open;
  }

  async lock(quiet = false) {
    if (this.touchMode) {
      // No mouse to capture: "playing" is just a switch. Go full screen, sideways, if the phone lets us.
      this.locked = true;
      const el = document.documentElement;
      if (!document.fullscreenElement && el.requestFullscreen) {
        el.requestFullscreen({ navigationUI: 'hide' })
          .then(() => screen.orientation?.lock?.('landscape'))
          .catch(() => {});
      }
      this.refreshUi();
      return;
    }
    const ok = await requestPointerLock(this.canvas, this.personal?.rawMouse);
    if (!ok && !quiet) this.hud.toast('Click the screen to capture the mouse.', 'info', 2500);
    this.refreshUi();
  }

  /** The full-screen button: shown wherever the browser supports full screen (not on iPhones). */
  setupFullscreen() {
    const btn = document.getElementById('fs-btn');
    const el = document.documentElement;
    const request = el.requestFullscreen || el.webkitRequestFullscreen;
    const exit = document.exitFullscreen || document.webkitExitFullscreen;
    const current = () => document.fullscreenElement || document.webkitFullscreenElement;
    this.fullscreenSupported = !!request && (document.fullscreenEnabled ?? document.webkitFullscreenEnabled ?? true);
    if (!this.fullscreenSupported) return;
    const sync = () => {
      const on = !!current();
      btn.classList.toggle('on', on);
      btn.title = on ? 'Leave full screen' : 'Full screen';
      btn.setAttribute('aria-label', btn.title);
    };
    const toggle = (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (current()) {
        exit.call(document)?.catch?.(() => {});
      } else {
        const p = request.call(el, { navigationUI: 'hide' });
        if (!p?.then) return; // old Safari: no promise
        p.then(() => {
          // Phones: also turn the picture sideways when the browser allows it.
          if (this.touchMode) return screen.orientation?.lock?.('landscape');
        }).catch(() => {
          if (!current()) this.hud.toast('The browser did not allow full screen here (try F11).', 'info', 2600);
        });
      }
    };
    // touchstart on phones: it works while the other thumb is on the joystick.
    btn.addEventListener(this.touchMode ? 'touchstart' : 'click', toggle, { passive: false });
    document.addEventListener('fullscreenchange', sync);
    document.addEventListener('webkitfullscreenchange', sync);
    sync();
  }

  /** Stop playing: free the mouse (computer) or pause the touch controls (phone). */
  unlock() {
    if (document.pointerLockElement) document.exitPointerLock();
    if (this.touchMode && this.locked) {
      this.locked = false;
      this.touch.reset();
      this.refreshUi();
    }
  }

  /** Touch drag on the right half of the screen: turn and look up / down. */
  touchLook(dx, dy) {
    if (!this.canControl()) return; // (looking around also works inside a locker)
    const k = 0.0036 * (this.personal?.sensitivity || 1); // a little lower than before: touch.js adds acceleration on quick swipes
    const e = this.euler;
    e.setFromQuaternion(this.world.camera.quaternion, 'YXZ');
    e.y -= dx * k;
    e.x = Math.max(-1.5, Math.min(1.5, e.x - dy * k));
    this.world.camera.quaternion.setFromEuler(e);
  }

  /** Work out which overlay has to be on top of the 3D view. */
  refreshUi() {
    const s = this.screens;
    const joined = this.joined;
    const task = this.taskUi.open;
    const counting = this.isCountingSeeker;
    const ended = joined && this.phase === 'ended';

    // Not joined yet: the 3D start menu runs (the intro plays the first time only).
    if (!joined !== this.menu.active) {
      this.menu.setActive(!joined, { intro: !this.menuShown });
      this.menuShown = true;
      if (joined) this.menuPanel = null;
    }
    s.menuPanel(joined ? null : this.menuPanel);
    this.cctv.show(!joined);
    this.audio.setAmbient(!joined);
    this.audio.setMusic(true); // the ambience loop (the chase track comes and goes, see updateChase)
    // The camera look runs on the menu, and in the game too unless turned off in Settings.
    this.feed.setInGame(joined);
    this.world.feed = !joined || this.personal?.camFx !== false ? this.feed : null;
    s.menuHint(!joined && !this.menuPanel, this.menu.ready ? (this.touchMode ? 'Tap something in the hall' : 'Point at something in the hall and click') : 'Loading…');
    s.lobby.show(joined && this.phase === 'lobby' && !this.locked && !task);
    s.end.show(ended && !!this.endResult);
    if (ended && this.endResult) s.end.render(this.endResult, this.isHost, false);
    s.blackout.show(counting);
    if (counting) s.blackout.setLocked(this.locked);

    const needClick = this.inRound && joined && !this.locked && !task && !counting && this.self.status === 'active';
    s.clickToPlay.show(needClick, this.clickText());
    this.hud.show(joined && !ended && !counting);
    this.hud.setCrosshairVisible(this.canControl());
    // Full-screen button: everywhere on phones; on a computer only while the mouse is free.
    document.getElementById('fs-btn').classList.toggle('hidden', !this.fullscreenSupported || (!this.touchMode && this.locked));
    document.body.classList.toggle('playing', this.locked); // phones: the button moves next to the pause button
  }

  clickText() {
    if (this.touchMode) return this.clickTextRaw().replace(/Click/g, 'Tap').replace(/click/g, 'tap');
    return this.clickTextRaw();
  }

  clickTextRaw() {
    if (this.phase === 'hiding') return this.self.role === 'seeker' ? 'Get ready to seek.' : 'The seeker is counting. Click and go hide!';
    if (this.phase === 'seeking') return this.self.role === 'seeker' ? 'Go and find them. Click to play.' : 'The seeker is on the loose. Click to play.';
    return 'Click to continue.';
  }

  /* ================================================================== */
  /* Main loop                                                          */
  /* ================================================================== */

  loop = (now) => {
    if (this.crashed) return;
    requestAnimationFrame(this.loop);
    const dt = Math.min((now - (this.lastFrame || now)) / 1000, 0.1);
    this.lastFrame = now;
    try {
      this.step(dt, now);
    } catch (err) {
      // A bug must not spam the console 60 times a second: stop and show it once.
      this.crashed = true;
      console.error(err);
      this.screens.fatal(err);
    }
  };

  step(dt, now) {
    this.updateAutoQuality(dt);
    this.hud.updateStats(dt, this.net.rtt(), QUALITY[this.qualityLevel]?.label || '');
    if (!this.joined || !this.local) {
      // Start menu. Players already in the lobby stand around in the hall.
      this.poses = this.avatars.update(this.net.now() - CONFIG.net.interpDelayMs, dt, null, this.state?.phase || 'lobby');
      this.menu.update(dt, now);
      // The start menu has sound too (footsteps of the walking figure, ambience).
      const cam = this.world.camera;
      cam.getWorldDirection(this.tmpDir);
      this.audio.setListener(cam.position.x, cam.position.y, cam.position.z, this.tmpDir.x, this.tmpDir.y, this.tmpDir.z);
      if (!this.menuHintReady && this.menu.ready) {
        this.menuHintReady = true;
        this.refreshUi();
      }
      this.world.render(dt);
      return;
    }
    this.stepLocal(dt);
    this.maybeSend(now);
    // Remote players are drawn interpDelayMs in the past, between two snapshots.
    const renderTime = this.net.now() - CONFIG.net.interpDelayMs;
    this.poses = this.avatars.update(renderTime, dt, this.self.role, this.phase);
    this.updateSpectateTarget();
    if (!this.scare.active) this.updateCamera(dt); // the caught hider's view holds still for the jumpscare
    this.updateLights();
    this.updateWorldObjects(dt);
    this.updatePower(dt);
    this.updateSound(dt);
    this.updateHud();
    if (this.touch) this.updateTouch();
    this.scare.update(dt);
    this.world.render(dt);
  }

  /** Predict the local player's movement for this frame. */
  stepLocal(dt) {
    const L = this.local;
    this.applyGlide(dt);
    L.crouchFactor = this.self.role === 'seeker' && this.inRound ? PC.seekerCrouchFactor : 1; // the monster crawls slowly
    if (this.canControl() && !this.you.hidden) {
      this.euler.setFromQuaternion(this.world.camera.quaternion, 'YXZ');
      L.yaw = this.euler.y;
      L.sprint = this.input.sprint;
      L.crouch = this.input.crouch;
      const axes = this.input.axes();
      const x0 = L.x;
      const z0 = L.z;
      // Small fixed steps keep collision stable whatever the frame rate.
      for (let left = dt; left > 1e-6; left -= 1 / 60) movePlayer(L, axes, Math.min(left, 1 / 60), this.world.solids, PC, this.solidSkip());
      // Own footsteps.
      if (L.grounded) {
        this.stepDist += Math.hypot(L.x - x0, L.z - z0);
        const stance = L.crouched ? 'crouch' : L.sprinting ? 'sprint' : 'walk';
        if (this.stepDist >= CONFIG.audio.footstep.stride[stance]) {
          this.stepDist = 0;
          this.audio.footstep(L.x, L.y, L.z, stance, true);
        }
      }
    } else {
      L.sprint = false;
      L.moving = false;
      L.sprinting = false;
    }
  }

  /** Move a little further along a pending soft correction, never into a wall. */
  applyGlide(dt) {
    const g = this.glide;
    if (!g) return;
    const k = Math.min(dt, g.left) / g.total;
    g.left -= dt;
    const L = this.local;
    const half = L.half;
    const nx = L.x + g.dx * k;
    const nz = L.z + g.dz * k;
    if (overlapsAny(nx, L.y + half, nz, PC.radius, half, PC.radius, this.world.solids, this.solidSkip())) {
      this.glide = null; // blocked: the next server report sorts it out
      return;
    }
    L.x = nx;
    L.z = nz;
    if (g.left <= 0) this.glide = null;
  }

  /** The solid the local player may pass through (the exit door once unlocked), or null. */
  solidSkip() {
    return this.self.role === 'hider' && this.you.unlocked && this.inRound ? this.world.exitDoorSolids[this.you.exitId] || null : null;
  }

  /** Report our position at a fixed rate (only while we actually control the player). */
  maybeSend(now) {
    if (now - this.lastSend < SEND_INTERVAL || !this.canControl() || this.you.hidden) return;
    this.lastSend = now;
    const L = this.local;
    this.euler.setFromQuaternion(this.world.camera.quaternion, 'YXZ');
    this.net.socket.emit('move', {
      x: round3(L.x),
      y: round3(L.y),
      z: round3(L.z),
      yaw: round3(L.yaw),
      pitch: round3(this.euler.x),
      crouch: L.crouched, // the real stance: we may still be crouched under a table
      sprint: L.sprint,
      seq: this.seq,
    });
  }

  /* ---------------------------------------------------------------- */
  /* Spectator                                                        */
  /* ---------------------------------------------------------------- */

  /** Players a spectator can watch: everyone still in the game. */
  spectateCandidates() {
    const out = [];
    for (const p of this.state?.players || []) {
      if (p.id === this.selfId || p.status !== 'active') continue;
      if (this.poses.has(p.id)) out.push(p);
    }
    return out;
  }

  updateSpectateTarget() {
    if (!this.isSpectating) {
      this.spectateId = null;
      return;
    }
    const list = this.spectateCandidates();
    if (!list.some((p) => p.id === this.spectateId)) this.spectateId = list[0]?.id ?? null;
  }

  cycleSpectate(dir) {
    const list = this.spectateCandidates();
    if (list.length === 0) return;
    const i = list.findIndex((p) => p.id === this.spectateId);
    this.spectateId = list[(i + dir + list.length) % list.length].id;
  }

  updateCamera(dt) {
    const cam = this.world.camera;
    const target = this.spectateId ? this.poses.get(this.spectateId) : null;
    if (this.isSpectating && target) {
      // Third person: a little behind and above the watched player, pulled in before walls.
      const eye = target.eye ?? (target.c ? PC.eyeCrouch : PC.eyeStand);
      const hx = target.x;
      const hy = target.y + eye + 0.25;
      const hz = target.z;
      const pitch = Math.max(-0.6, Math.min(0.5, target.pitch || 0));
      const bx = Math.sin(target.yaw) * Math.cos(pitch);
      const by = 0.35 - Math.sin(pitch);
      const bz = Math.cos(target.yaw) * Math.cos(pitch);
      const len = Math.hypot(bx, by, bz);
      const want = 2.6;
      const hit = raycast(hx, hy, hz, bx / len, by / len, bz / len, want, this.world.occluders);
      const dist = Math.max(0.3, hit - 0.25);
      const px = hx + (bx / len) * dist;
      const py = hy + (by / len) * dist;
      const pz = hz + (bz / len) * dist;
      const k = Math.min(1, dt * 10);
      cam.position.lerp({ x: px, y: py, z: pz }, k);
      this.camLook.lerp({ x: hx - bx * 2, y: hy - 0.3 + Math.sin(pitch) * 2, z: hz - bz * 2 }, k);
      cam.lookAt(this.camLook);
      return;
    }
    if (this.isSpectating) return; // nobody left to watch: keep the camera where it is
    if (this.you.hidden) {
      // Inside a locker / wardrobe: the eye sits behind the door; the mouse still looks around.
      const v = this.stations.insideView(this.you.hidden);
      if (v) cam.position.set(v.x, v.y, v.z);
      return;
    }
    const L = this.local;
    const eyeTarget = L.crouched ? PC.eyeCrouch : PC.eyeStand;
    this.eye += (eyeTarget - this.eye) * Math.min(1, dt * PC.eyeLerp);
    cam.position.set(L.x, L.y + this.eye, L.z);
    this.camLook.set(L.x, L.y + this.eye, L.z);
    // A little extra field of view while sprinting.
    const fov = L.sprinting ? CONFIG.view.sprintFov : CONFIG.view.fov;
    if (Math.abs(cam.fov - fov) > 0.05) {
      cam.fov += (fov - cam.fov) * Math.min(1, dt * 6);
      cam.updateProjectionMatrix();
    }
  }

  /** Flashlights and the weak hider light. */
  updateLights() {
    const seeking = this.inRound;
    const iAmSeeker = this.self.role === 'seeker' && this.self.status === 'active';
    this.flash.setOwn(seeking && iAmSeeker && !this.isCountingSeeker);
    let seekerPose = null;
    if (this.inRound) for (const pose of this.poses.values()) if (pose.role === 'seeker' && pose.st === 'active') seekerPose = pose;
    this.flash.setRemote(seekerPose);
    // Hiders (and everyone in the lobby) carry a weak light; the seeker uses the flashlight.
    this.world.carryLight.intensity = !this.isSpectating && !(this.inRound && iAmSeeker) ? CONFIG.view.hiderLight.intensity : 0;
  }

  updateWorldObjects(dt) {
    const L = this.local;
    const hider = this.self.role === 'hider' && this.self.status === 'active';
    const available = this.inRound && hider && (this.phase === 'seeking' || CONFIG.tasks.allowDuringHiding);
    this.stations.update(dt, {
      available,
      done: this.you.tasksDone,
      viewer: this.world.camera.position,
      showLabels: this.inRound && this.self.role === 'hider',
    });
    this.nearStation = this.inRound && hider ? this.stations.nearest(L) : null;

    this.nearCabinet = this.inRound && this.self.status === 'active' && !this.you.hidden ? this.stations.nearestCabinet(L) : null;

    // An exit door swings open when a hider who may use it walks up (seen by everyone).
    const unlockedForMe = this.inRound && hider && this.you.unlocked;
    const open = new Set();
    const near = (e, x, z) => Math.hypot(x - e.door.x, z - e.door.z) < 3;
    const mine = EXIT_BY_ID.get(this.you.exitId);
    if (unlockedForMe && mine && near(mine, L.x, L.z)) open.add(mine.id);
    if (this.inRound) {
      for (const pose of this.poses.values()) {
        const e = EXITS[pose.e];
        if (e && pose.st === 'active' && near(e, pose.x, pose.z)) open.add(e.id);
      }
    }
    this.stations.updateDoors(dt, { myExit: this.you.exitId, unlockedForMe, open });
  }

  /** Phone controls: which buttons show, and what the USE button says. */
  updateTouch() {
    const role = this.self.role;
    const cab = this.nearCabinet;
    const label = this.you.hidden ? 'OUT' : this.nearFuse ? 'FIX' : cab ? (role === 'seeker' ? 'OPEN' : 'HIDE') : 'USE';
    const canUse = !!(this.you.hidden || this.nearFuse || cab || this.nearStation?.state === 'open');
    this.touch.update({ playing: this.canControl(), role, spectating: this.isSpectating, canUse, useLabel: label });
  }

  /** Power cuts: lamps, sounds, the fuse box prompt, and a heads-up when a wing goes dark. */
  updatePower(dt) {
    const power = this.inRound ? this.lastSnap?.power || null : null;
    this.power.update(dt, power, this.world.camera.position, performance.now());
    const dark = this.power.dark;
    if (dark !== this.lastDark) {
      if (dark && this.self.status === 'active') {
        const w = this.power.wing(dark);
        if (this.self.role === 'hider') this.hud.toast(`Power cut: ${w.name}. Its fuse box is in the ${w.fuse.room}.`, 'danger', 4500);
        else this.hud.toast(`Power cut: ${w.name}. Fixing the fuses makes noise…`, 'danger', 4000);
      }
      this.lastDark = dark;
    }
    const hider = this.self.role === 'hider' && this.self.status === 'active' && !this.you.hidden;
    this.nearFuse = hider && this.inRound ? this.power.fuseAt(this.local) : null;
  }

  /**
   * Is the chase on? A hider: the monster can see you, close by and facing
   * you. The seeker: a hider is in view. It stays on for a few seconds after.
   */
  updateChase(t) {
    const A = CONFIG.audio;
    let seen = false;
    const L = this.local;
    if (this.inRound && this.phase === 'seeking' && this.self.status === 'active' && !this.you.hidden && L) {
      const myEye = L.y + this.eye;
      for (const pose of this.poses.values()) {
        if (pose.st !== 'active' || pose.h) continue;
        const dx = pose.x - L.x;
        const dz = pose.z - L.z;
        const d = Math.hypot(dx, dz);
        if (d > A.chaseDistance) continue;
        if (this.self.role === 'hider' && pose.role === 'seeker') {
          // Its facing (yaw 0 = looking towards -z) must point at you.
          const facing = (-Math.sin(pose.yaw) * -dx + -Math.cos(pose.yaw) * -dz) / Math.max(d, 0.01);
          if (d > 2.5 && facing < 0.35) continue;
        } else if (this.self.role === 'seeker' && pose.role === 'hider') {
          const f = this.tmpDir;
          if ((f.x * dx + f.z * dz) / Math.max(d, 0.01) < 0.5) continue; // not in front of you
        } else continue;
        if (hasLineOfSight(L.x, myEye, L.z, pose.x, pose.y + (pose.eye || 1.6), pose.z, this.world.occluders)) {
          seen = true;
          break;
        }
      }
    }
    if (seen) this.chaseUntil = t + A.chaseHoldSec;
    this.audio.setChase(t < (this.chaseUntil || 0) && this.inRound);
  }

  /* ---------------------------------------------------------------- */
  /* Sound                                                            */
  /* ---------------------------------------------------------------- */

  updateSound(dt) {
    const cam = this.world.camera;
    const f = this.tmpDir; // also used by updateChase (what the seeker is looking at)
    cam.getWorldDirection(f);
    this.audio.setListener(cam.position.x, cam.position.y, cam.position.z, f.x, f.y, f.z);

    // Other players' footsteps, from how far their avatars moved this frame.
    for (const [id, pose] of this.poses) {
      let r = this.remoteSteps.get(id);
      if (!r) {
        r = { x: pose.x, z: pose.z, dist: 0 };
        this.remoteSteps.set(id, r);
      }
      const d = Math.hypot(pose.x - r.x, pose.z - r.z);
      r.x = pose.x;
      r.z = pose.z;
      if (d > 1.0 || pose.k) continue; // a teleport, or busy with a task
      r.dist += d;
      const stance = pose.c ? 'crouch' : pose.s ? 'sprint' : 'walk';
      if (r.dist >= CONFIG.audio.footstep.stride[stance] * (pose.role === 'seeker' ? 1.3 : 1)) {
        r.dist = 0;
        this.audio.footstep(pose.x, pose.y, pose.z, stance, false, pose.role === 'seeker' && this.inRound);
      }
    }
    for (const id of this.remoteSteps.keys()) if (!this.poses.has(id)) this.remoteSteps.delete(id);

    // Heartbeat: a hider hears their heart when the seeker is close.
    const L = this.local;
    this.heartK = 0;
    if (this.inRound && this.self.role === 'hider' && this.self.status === 'active') {
      for (const pose of this.poses.values()) {
        if (pose.role !== 'seeker') continue;
        const d = Math.hypot(pose.x - L.x, pose.y - L.y, pose.z - L.z);
        if (d < CONFIG.audio.heartbeatDistance) this.heartK = 1 - d / CONFIG.audio.heartbeatDistance;
      }
    }
    const t = performance.now() / 1000;
    this.updateChase(t);
    // The monster growls now and then; you hear it from wherever it is (muffled through walls).
    if (this.inRound && this.phase === 'seeking' && t >= (this.nextGrowl || 0)) {
      for (const pose of this.poses.values()) {
        if (pose.role === 'seeker' && pose.st === 'active') this.audio.growl(pose.x, pose.y + (pose.eye || 1.9), pose.z);
      }
      this.nextGrowl = t + 6 + Math.random() * 8;
    }
    if (this.heartK > 0 && t >= this.nextBeat) {
      const a = CONFIG.audio;
      this.audio.heartbeat(this.heartK);
      // The monster is close: the picture tears with every heartbeat.
      if (this.heartK > 0.4) this.feed.glitch(0.12 + 0.4 * (this.heartK - 0.4));
      this.nextBeat = t + a.heartbeatIntervalFar + (a.heartbeatIntervalNear - a.heartbeatIntervalFar) * this.heartK;
    }
  }

  /* ---------------------------------------------------------------- */
  /* HUD                                                              */
  /* ---------------------------------------------------------------- */

  updateHud() {
    const hud = this.hud;
    const L = this.local;
    const info = this.lastSnap?.round || null;
    const now = this.net.now();
    hud.setVignette(this.heartK || 0);

    if (this.phase === 'lobby' || !info) {
      hud.setRole('LOBBY', 'var(--accent)');
      hud.setClock('LOBBY', null);
      hud.setObjective(this.isHost ? 'Waiting for you to start' : 'Waiting for the host', '');
      hud.setSpectator(false);
      hud.setStamina(L.stamina.value / PC.stamina.max, L.stamina.tired, L.crouched ? 'CROUCH' : L.sprinting ? 'SPRINT' : '');
      hud.setHint('WASD move · Shift sprint · C crouch · Esc lobby');
      hud.setPrompt(null);
      hud.setCanUse(false);
      return;
    }

    // Clock: hiding countdown, then the time left in the round.
    const hiding = this.phase === 'hiding';
    const left = ((hiding ? info.hideEndsAt : info.endsAt) - now) / 1000;
    hud.setClock(hiding ? 'HIDE' : 'SEEK', this.phase === 'ended' ? 0 : left, !hiding && left < 30);
    if (this.isCountingSeeker) {
      this.screens.blackout.setCount(left);
      const sec = Math.ceil(left);
      if (sec !== this.lastCountdown && sec <= 5 && sec > 0) this.audio.play('tick');
      this.lastCountdown = sec;
    }

    const role = this.self.role;
    const status = this.self.status;
    if (role === 'seeker') hud.setRole('SEEKER', 'var(--danger)');
    else if (role === 'hider') hud.setRole(status === 'active' ? 'HIDER' : status.toUpperCase(), status === 'active' ? 'var(--ok)' : 'var(--muted)');
    else hud.setRole('WATCHING', 'var(--muted)');

    const tally = `${info.escaped} escaped · ${info.caught} caught · ${info.need} must escape`;
    if (role === 'seeker') {
      hud.setObjective(`Hiders remaining: ${info.active}`, tally);
    } else if (role === 'hider' && status === 'active') {
      const exit = EXIT_BY_ID.get(this.you.exitId);
      if (this.you.unlocked) hud.setObjective('Door unlocked!', `Your exit: ${exit ? exit.hint : 'the green door'}`);
      else hud.setObjective(`Tasks ${this.you.tasksDone.size} / ${this.you.tasksNeeded}`, hiding ? `Hide! Your exit later: ${exit ? exit.name : '?'}` : `Find glowing stations and ${this.touchMode ? 'tap USE' : 'press E'} · your exit: ${exit ? exit.name : '?'}`);
    } else {
      hud.setObjective(`Hiders remaining: ${info.active}`, tally);
    }

    // Spectator bar.
    if (this.isSpectating) {
      const target = this.state?.players.find((p) => p.id === this.spectateId);
      const why = status === 'caught' ? 'You were caught.' : status === 'escaped' ? 'You escaped!' : 'You play in the next round.';
      hud.setSpectator(true, target ? target.name : 'nobody', target ? why : `${why} Nobody left to watch.`);
    } else {
      hud.setSpectator(false);
    }

    hud.setStamina(L.stamina.value / PC.stamina.max, L.stamina.tired, L.crouched ? 'CROUCH' : L.sprinting ? 'SPRINT' : '');

    // "Press E" prompt next to a station.
    const st = this.nearStation;
    const cab = this.nearCabinet;
    const what = (k) => (k === 'locker' ? 'locker' : 'wardrobe');
    if (this.you.hidden && this.canControl()) {
      hud.setPrompt('Step out');
      hud.setCanUse(true);
    } else if (this.nearFuse && this.canControl() && this.phase === 'seeking') {
      const left = (this.power.fixEnds - this.net.now()) / 1000;
      if (this.power.fixer === this.selfId) hud.setPrompt(`Fixing the fuses… ${Math.max(0, left).toFixed(1)} s · stay here`);
      else if (this.power.fixer) hud.setPrompt('Someone is fixing the fuses');
      else hud.setPrompt('Fix the fuses (noisy!)');
      hud.setCanUse(!this.power.fixer);
    } else if (cab && this.canControl() && (role === 'hider' || this.phase === 'seeking')) {
      hud.setPrompt(role === 'seeker' ? `Search the ${what(cab.kind)}` : `Hide in the ${what(cab.kind)}`);
      hud.setCanUse(true);
    } else if (st && this.canControl()) {
      if (st.state === 'done') hud.setPrompt(`${st.label} · done`);
      else if (st.state === 'locked') hud.setPrompt(`${st.label} · locked until the seeking starts`);
      else hud.setPrompt(`${st.label} · ${st.title || 'Use'}`);
      hud.setCanUse(st.state === 'open');
    } else {
      hud.setPrompt(null);
      hud.setCanUse(false);
    }

    if (this.touch) return hud.setHint(''); // phone: the on-screen buttons say what they do
    if (this.isSpectating) hud.setHint('Q / E switch player · M sound');
    else if (role === 'seeker') hud.setHint('WASD move · Shift sprint · C crawl · Click catch · E search lockers · M sound');
    else if (this.you.hidden) hud.setHint('E step out · mouse look around · M sound');
    else hud.setHint('WASD move · Shift sprint · C crouch · E use / hide · M sound');
  }
}

