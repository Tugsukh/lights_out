/**
 * client/avatars.js
 * -----------------
 * The other players, as seen on this screen: a jointed figure (a human for a
 * hider, the monster for the seeker, see figures.js) with a name tag, moved
 * smoothly by interpolating between the 20 Hz server snapshots.
 *
 * The server only tells us where everybody was every 50 ms. Drawing them
 * exactly there would look stuttery, so every avatar is rendered about
 * 100 ms in the past (net.interpDelayMs), where two snapshots always bracket
 * the moment we want to show and we can blend between them.
 */

import * as THREE from 'three';
import { CONFIG, PLAYER_COLORS } from '/shared/config.js';
import { makeHuman, makeMonster } from './figures.js';

const TAG_W = 2.0;
const TAG_H = 0.625; // canvas is 512 x 160

export function colorHex(colorId) {
  return (PLAYER_COLORS.find((c) => c.id === colorId) || PLAYER_COLORS[0]).hex;
}

/** Wrap an angle difference into [-PI, PI] so 359 degrees -> 1 degree is a short turn. */
function shortAngle(d) {
  return ((d + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
}

function drawTag(canvas, name, color, isSeeker) {
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';

  // Name in the player's colour, with a dark outline so it reads on any wall.
  ctx.font = 'bold 62px "Segoe UI", system-ui, sans-serif';
  const shown = name.length > 14 ? `${name.slice(0, 13)}…` : name;
  ctx.lineWidth = 10;
  ctx.strokeStyle = 'rgba(0,0,0,0.9)';
  ctx.strokeText(shown, canvas.width / 2, 56);
  ctx.fillStyle = isSeeker ? '#ff6a5a' : color;
  ctx.fillText(shown, canvas.width / 2, 56);

  if (isSeeker) {
    // A red pill so everyone instantly recognises who is "it".
    ctx.font = 'bold 34px "Segoe UI", system-ui, sans-serif';
    const w = ctx.measureText('SEEKER').width + 44;
    const x = canvas.width / 2 - w / 2;
    const y = 100;
    ctx.fillStyle = 'rgba(190,25,35,0.95)';
    ctx.beginPath();
    ctx.roundRect(x, y, w, 48, 24);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.fillText('SEEKER', canvas.width / 2, y + 25);
  }
}

export class Avatar {
  constructor(scene, info) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.samples = []; // { t, x, y, z, yaw, pitch, c, s, ... }
    this.group.visible = false;
    this.figure = null;
    this.speed = 0; // smoothed speed of the drawn figure, m/s (drives the walk cycle)
    this.lastPos = null;

    this.tagCanvas = document.createElement('canvas');
    this.tagCanvas.width = 512;
    this.tagCanvas.height = 160;
    this.tagTexture = new THREE.CanvasTexture(this.tagCanvas);
    this.tagTexture.colorSpace = THREE.SRGBColorSpace;
    this.tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.tagTexture, transparent: true, depthWrite: false }));
    this.tag.scale.set(TAG_W, TAG_H, 1);
    this.tag.center.set(0.5, 0);
    this.group.add(this.tag);

    this.info = null;
    this.setInfo(info);
    scene.add(this.group);
  }

  /** Swap the body: the monster for the seeker, a human for everyone else. */
  buildFigure(isSeeker, color) {
    if (this.figure) {
      this.group.remove(this.figure.root);
      this.figure.dispose();
    }
    this.figure = isSeeker ? makeMonster() : makeHuman(colorHex(color));
    this.group.add(this.figure.root);
  }

  /** Roster info: { name, color, role, status }. Redraws the tag / body only when something changed. */
  setInfo(info) {
    const prev = this.info;
    const name = info.name ?? prev?.name ?? '?';
    const color = info.color ?? prev?.color;
    const isSeeker = info.role === 'seeker';
    if (!prev || prev.isSeeker !== isSeeker) this.buildFigure(isSeeker, color);
    else if (prev.color !== color) this.figure.setColor(colorHex(color));
    if (!prev || prev.name !== name || prev.color !== color || prev.isSeeker !== isSeeker) {
      drawTag(this.tagCanvas, name, colorHex(color), isSeeker);
      this.tagTexture.needsUpdate = true;
    }
    this.info = { name, color, role: info.role ?? null, status: info.status ?? null, isSeeker };
  }

  /** Feed one snapshot entry for this player. */
  push(s) {
    const last = this.samples[this.samples.length - 1];
    if (last && s.t < last.t) return; // out of order: ignore
    this.samples.push(s);
    if (this.samples.length > 40) this.samples.shift();
  }

  /** Position/orientation at server time `t`, blended between the two nearest snapshots. */
  sampleAt(t) {
    const b = this.samples;
    const n = b.length;
    if (n === 0) return null;
    if (n === 1) return b[0];
    let i = n - 2;
    while (i > 0 && b[i].t > t) i--;
    const a = b[i];
    const c = b[i + 1];
    if (t >= c.t) {
      // Snapshots are late: keep gliding in the same direction for a short while only.
      const over = t - c.t;
      if (over > CONFIG.net.maxExtrapolateMs || c.st !== 'active') return c;
      const span = c.t - a.t || 50;
      return {
        ...c,
        x: c.x + ((c.x - a.x) / span) * over,
        y: c.y + ((c.y - a.y) / span) * over,
        z: c.z + ((c.z - a.z) / span) * over,
      };
    }
    if (t <= a.t) return a;
    const k = (t - a.t) / (c.t - a.t);
    return {
      ...c,
      x: a.x + (c.x - a.x) * k,
      y: a.y + (c.y - a.y) * k,
      z: a.z + (c.z - a.z) * k,
      yaw: a.yaw + shortAngle(c.yaw - a.yaw) * k,
      pitch: a.pitch + (c.pitch - a.pitch) * k,
    };
  }

  update(renderTime, dt) {
    while (this.samples.length > 2 && this.samples[1].t < renderTime - 600) this.samples.shift();
    const s = this.sampleAt(renderTime);
    if (!s) {
      this.group.visible = false;
      return null;
    }
    // How fast the drawn figure moves (a teleport does not count as running).
    if (this.lastPos && dt > 0) {
      const d = Math.hypot(s.x - this.lastPos.x, s.z - this.lastPos.z);
      const v = d < 2 ? d / dt : 0;
      this.speed += (v - this.speed) * Math.min(1, dt * 8);
    }
    this.lastPos = { x: s.x, z: s.z };
    this.group.position.set(s.x, s.y, s.z);
    this.group.rotation.y = s.yaw;
    this.figure.pose({ speed: s.k ? 0 : this.speed, crouch: !!s.c, dt, t: performance.now() / 1000 });
    this.tag.position.y = this.figure.height * (s.c ? 0.55 : 1) + 0.22;
    return s;
  }

  /** Eye height of this body right now (the seeker's flashlight shines from the monster's eyes). */
  eyeHeight(crouch) {
    return this.figure.eye(crouch);
  }

  setVisible(on) {
    this.group.visible = on;
  }

  setTagVisible(on) {
    this.tag.visible = on;
  }

  /** How far this player moved per second between the last two snapshots (m/s). */
  speedFromSnaps() {
    const b = this.samples;
    const n = b.length;
    if (n < 2) return 0;
    const a = b[n - 2];
    const c = b[n - 1];
    const ms = c.t - a.t;
    if (ms <= 0) return 0;
    return (Math.hypot(c.x - a.x, c.y - a.y, c.z - a.z) / ms) * 1000;
  }

  dispose() {
    this.scene.remove(this.group);
    this.figure?.dispose();
    this.tag.material.map.dispose();
    this.tag.material.dispose();
  }
}

/** Owns one Avatar per remote player and keeps them in step with the lobby roster. */
export class AvatarManager {
  constructor(scene) {
    this.scene = scene;
    this.avatars = new Map(); // player id -> Avatar
  }

  /** Create/remove avatars so there is exactly one for every other player. */
  syncRoster(players, selfId) {
    const seen = new Set();
    for (const p of players) {
      if (p.id === selfId) continue;
      seen.add(p.id);
      let avatar = this.avatars.get(p.id);
      if (!avatar) {
        avatar = new Avatar(this.scene, p);
        this.avatars.set(p.id, avatar);
      }
      avatar.setInfo(p);
    }
    for (const [id, avatar] of this.avatars) {
      if (!seen.has(id)) {
        avatar.dispose();
        this.avatars.delete(id);
      }
    }
  }

  /** Feed one server snapshot. */
  ingest(list, t) {
    // Every entry is stamped with the snapshot time (server clock) for interpolation.
    for (const s of list) this.avatars.get(s.i)?.push({ ...s, t });
  }

  /** Move every avatar to `renderTime` (server clock in ms). Returns { id: pose } for the visible ones. */
  update(renderTime, dt, viewerRole, phase) {
    const poses = new Map();
    for (const [id, avatar] of this.avatars) {
      const pose = avatar.update(renderTime, dt);
      if (!pose) continue;
      const inRound = phase !== 'lobby';
      // Only players who are still in the game have a body; someone inside a locker has none.
      const visible = (!inRound || pose.st === 'active') && !pose.h;
      avatar.setVisible(visible);
      // Hiders' name tags are hidden from the seeker: reading a tag through a
      // doorway would give away hiding spots from far away.
      avatar.setTagVisible(!(inRound && viewerRole === 'seeker' && pose.role === 'hider'));
      if (visible) poses.set(id, { ...pose, eye: avatar.eyeHeight(!!pose.c) });
    }
    return poses;
  }
}
