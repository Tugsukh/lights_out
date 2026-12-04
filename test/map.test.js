/**
 * Reachability test for the map.
 *
 * A virtual player box (the same size the physics uses) is flooded from the
 * spawn through a 3D grid built from MAP.solids. The flood uses the real
 * collision helpers, so walls, doorways, stairs and furniture behave exactly
 * like they do in the game. This proves:
 *   - every room on all three levels (tunnel, ground, upstairs), every task
 *     station and every hiding cabinet can be reached on foot
 *   - the exit doors seal their porches (nobody gets out by walking into them)
 *   - with the doors open, a hider reaches every porch
 *   - crawl holes, the duct and the space under the bleachers fit a crouching
 *     player but not a standing one
 *   - the spawn slots are free, doorways are passable, nothing leaks outside
 * Run: node --test test/map.test.js
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAP, STATIONS, EXITS, HIDEABLES, W, D, TUNNEL_Y, spawnSlot } from '../shared/map.js';
import { overlapsAny, isSupported } from '../shared/physics.js';
import { CONFIG } from '../shared/config.js';

const PC = CONFIG.player;
const R = PC.radius;
const HALF = PC.standHeight / 2;
const CROUCH_HALF = PC.crouchHeight / 2;
const DOOR_SOLIDS = Object.values(MAP.exitDoorSolids);
const OPEN_SOLIDS = MAP.solids.filter((s) => !DOOR_SOLIDS.includes(s)); // every exit door open

/* ------------------------------------------------------------------ */
/* Spatial index: solids per 2 m bucket, so checks only look nearby    */
/* ------------------------------------------------------------------ */

const BUCKET = 2;
function makeIndex(solids) {
  const map = new Map();
  for (const s of solids) {
    for (let bx = Math.floor(s.x0 / BUCKET); bx <= Math.floor(s.x1 / BUCKET); bx++) {
      for (let bz = Math.floor(s.z0 / BUCKET); bz <= Math.floor(s.z1 / BUCKET); bz++) {
        const k = `${bx},${bz}`;
        if (!map.has(k)) map.set(k, []);
        map.get(k).push(s);
      }
    }
  }
  return (x0, z0, x1, z1) => {
    const out = new Set();
    for (let bx = Math.floor(x0 / BUCKET); bx <= Math.floor(x1 / BUCKET); bx++) {
      for (let bz = Math.floor(z0 / BUCKET); bz <= Math.floor(z1 / BUCKET); bz++) {
        for (const s of map.get(`${bx},${bz}`) || []) out.add(s);
      }
    }
    return [...out];
  };
}
const nearClosed = makeIndex(MAP.solids);
const nearOpen = makeIndex(OPEN_SOLIDS);

/* ------------------------------------------------------------------ */
/* Grid                                                               */
/* ------------------------------------------------------------------ */

const CELL = 0.25; // horizontal grid size (wall thickness 0.15 is caught by segment checks)
const YSTEP = 0.1; // vertical level spacing
const YMIN = -2.6; // below the tunnel floor
const X0 = -2.6;
const Z0 = -0.6;
const NX = Math.ceil((W + 3.2) / CELL); // x -2.6 .. W + 0.6
const NZ = Math.ceil((D + 3.0) / CELL); // z -0.6 .. D + 2.4 (the south porches)
const gx = (x) => Math.floor((x - X0) / CELL);
const gz = (z) => Math.floor((z - Z0) / CELL);
const gy = (y) => Math.round((y - YMIN) / YSTEP);
const wx = (i) => X0 + (i + 0.5) * CELL;
const wz = (j) => Z0 + (j + 0.5) * CELL;
const wy = (k) => YMIN + k * YSTEP;

// Sub-positions inside a cell: on stairs (0.65 m treads, 0.6 m player box) the
// box only fits in a 5 cm window against each riser, so sample finely.
const OFFSETS = [];
const STEPS_ = [0, -0.04, 0.04, -0.08, 0.08, -0.12, 0.12];
for (const ox of STEPS_) for (const oz of STEPS_) OFFSETS.push([ox, oz]);

function fits(x, y, z, near, half = HALF) {
  return !overlapsAny(x, y + half, z, R, half, R, near(x - 1, z - 1, x + 1, z + 1));
}

/**
 * Standable levels in one cell: only heights where a surface actually is (the
 * top of a nearby solid) can be standable, so only those are tested.
 * Returns Map<level, [ox, oz]>.
 */
function standableLevels(i, j, near) {
  const x = wx(i);
  const z = wz(j);
  const local = near(x - 1, z - 1, x + 1, z + 1);
  // Exact surface heights (a 0.34 m step must be tested at 0.34, not rounded to 0.3).
  const tops = new Map(); // level -> exact height
  for (const s of local) if (s.x0 < x + R + 0.12 && s.x1 > x - R - 0.12 && s.z0 < z + R + 0.12 && s.z1 > z - R - 0.12) tops.set(gy(s.y1), Math.max(tops.get(gy(s.y1)) ?? -Infinity, s.y1));
  const levels = new Map();
  for (const [k, y] of [...tops].sort((a, b) => a[0] - b[0])) {
    if (y > 6.2) continue;
    for (const [ox, oz] of OFFSETS) {
      if (overlapsAny(x + ox, y + HALF, z + oz, R, HALF, R, local)) continue;
      if (!isSupported(x + ox, y, z + oz, R, local)) continue;
      levels.set(k, [ox, oz, y]);
      break;
    }
  }
  return levels;
}

/** Straight walk from a to b with the feet at `feet`, sampled along the segment. */
function segmentClear(ax, az, bx, bz, feet, near) {
  for (const t of [0, 0.25, 0.5, 0.75, 1]) {
    if (!fits(ax + (bx - ax) * t, feet, az + (bz - az) * t, near)) return false;
  }
  return true;
}

/** Flood from the spawn over standable cells; at most one step up, half a metre down. */
function flood(near) {
  const cache = new Map();
  for (let i = 0; i < NX; i++) {
    for (let j = 0; j < NZ; j++) {
      const levels = standableLevels(i, j, near);
      if (levels.size) cache.set(`${i},${j}`, levels);
    }
  }
  const si = gx(MAP.spawn.x);
  const sj = gz(MAP.spawn.z);
  const sk = gy(MAP.spawn.y);
  const start = cache.get(`${si},${sj}`)?.get(sk);
  if (!start) throw new Error('spawn cell is not standable');
  const visited = new Set([`${si},${sj},${sk}`]);
  const queue = [[si, sj, sk, wx(si) + start[0], wz(sj) + start[1], start[2]]];
  while (queue.length) {
    const [i, j, k, px, pz, y] = queue.pop();
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const i2 = i + di;
      const j2 = j + dj;
      const levels = cache.get(`${i2},${j2}`);
      if (!levels) continue;
      for (const [k2, [ox, oz, y2]] of levels) {
        const dy = y2 - y;
        if (dy > PC.stepHeight + 0.03 || dy < -0.55) continue;
        const key = `${i2},${j2},${k2}`;
        if (visited.has(key)) continue;
        const qx = wx(i2) + ox;
        const qz = wz(j2) + oz;
        if (!segmentClear(px, pz, qx, qz, Math.max(y, y2), near)) continue;
        visited.add(key);
        queue.push([i2, j2, k2, qx, qz, y2]);
      }
    }
  }
  return visited;
}

const closed = flood(nearClosed); // exit doors shut (everyone, before unlocking)
const open = flood(nearOpen); // exit doors open (a hider who finished their tasks)

/** True when (x, z) was reached at some level near the wanted floor height. */
function reachedIn(set, x, z, floorY, tol = 0.55) {
  const i = gx(x);
  const j = gz(z);
  for (let k = gy(floorY - tol); k <= gy(floorY + tol); k++) if (set.has(`${i},${j},${k}`)) return true;
  return false;
}
const reached = (x, z, y, tol) => reachedIn(closed, x, z, y, tol);
const floorOf = (y) => (y < -0.5 ? TUNNEL_Y : y < 3 ? 0 : 3.2);

/* ------------------------------------------------------------------ */
/* Tests                                                              */
/* ------------------------------------------------------------------ */

test('every exit door solid is found in the collision list', () => {
  for (const e of EXITS) assert.ok(MAP.exitDoorSolids[e.id], `door solid of exit ${e.id}`);
});

const ROOMS = [
  ['Classroom A', 6, 5, 0],
  ['Classroom B', 23, 5, 0],
  ['Cloakroom', 15.5, 2.5, 0],
  ['IT closet', 15.5, 8.5, 0],
  ['Main corridor (west)', 4, 11.75, 0],
  ['Main corridor (east)', 26, 11.75, 0],
  ['Library', 4.5, 16.5, 0],
  ['Boiler room', 2.2, 22.6, 0],
  ['Cafeteria', 10.5, 18, 0],
  ['Cross corridor', 14.5, 21, 0],
  ['Entrance hall', 20.5, 19, 0],
  ['Restroom', 27.5, 16.5, 0],
  ['Storage room', 27.5, 22, 0],
  ['East corridor', 40, 12, 0],
  ['Chemistry lab', 34, 5, 0],
  ['Chemical store', 31.5, 1.6, 0],
  ['Physics lab', 42, 8.5, 0],
  ['Gym', 36, 20, 0],
  ['Stage', 43.2, 21, 1.0],
  ['Behind the curtains', 45.2, 21, 1.0],
  ['Bleachers, top tier', 35, 13.7, 1.6],
  ['Equipment room', 43.6, 15.5, 0],
  ['Bedroom 1 (first floor)', 4, 4, 3.2],
  ['Bedroom 2 (first floor)', 11.5, 4, 3.2],
  ['Upstairs corridor', 7, 10.5, 3.2],
  ['Stair landing', 16.5, 11.8, 3.2],
  ['Tunnel under the library', 2.4, 18, TUNNEL_Y],
  ['Tunnel under the corridor', 20, 12, TUNNEL_Y],
  ['Tunnel alcove', 26, 13.4, TUNNEL_Y],
  ['Tunnel near the gym', 45.3, 12.2, TUNNEL_Y],
];

test('every room on all three levels is reachable on foot from the spawn', () => {
  const missing = ROOMS.filter(([, x, z, y]) => !reached(x, z, y)).map(([n]) => n);
  assert.deepEqual(missing, [], 'unreachable rooms');
});

test('the staircase connects the two floors and every step is walkable', () => {
  const STEP_RISE = 3.2 / 8;
  const STEP_RUN = 5.2 / 8;
  for (let s = 2; s <= 6; s++) {
    const z = 19 - (s + 0.5) * STEP_RUN;
    assert.ok(reached(16.7, z, STEP_RISE * (s + 1), 0.25), `step ${s} reachable`);
  }
});

test('both tunnel staircases are walkable down to the tunnel floor', () => {
  for (let s = 0; s < 6; s++) {
    const y = TUNNEL_Y + 0.4 * (s + 1);
    const near = (x, z) => [-0.25, 0, 0.25].some((d) => reached(x + d, z, y, 0.25) || reached(x, z + d, y, 0.25));
    assert.ok(near(3.4 + (s + 0.5) * 0.65, 23.2), `boiler room step ${s}`);
    assert.ok(near(45.3, 13.3 + (s + 0.5) * 0.65), `equipment room step ${s}`);
  }
});

test('every task station is reachable (the player can stand next to it)', () => {
  const missing = [];
  const reach = CONFIG.tasks.useDistance - 0.4;
  for (const st of STATIONS) {
    let ok = false;
    for (let dx = -reach; dx <= reach && !ok; dx += 0.25) {
      for (let dz = -reach; dz <= reach && !ok; dz += 0.25) {
        if (Math.hypot(dx, dz) <= reach && reached(st.x + dx, st.z + dz, floorOf(st.y))) ok = true;
      }
    }
    if (!ok) missing.push(`${st.id} (${st.x}, ${st.z})`);
  }
  assert.deepEqual(missing, [], 'unreachable stations');
});

test('every locker and wardrobe can be walked up to', () => {
  const missing = [];
  for (const h of HIDEABLES) {
    const fx = h.x + h.face[0] * (h.d / 2 + 0.45);
    const fz = h.z + h.face[1] * ((h.face[0] === 0 ? h.d : h.w) / 2 + 0.45);
    const front = h.face[0] === 0 ? [h.x, h.z + h.face[1] * (h.d / 2 + 0.45)] : [h.x + h.face[0] * (h.w / 2 + 0.45), h.z];
    if (!reached(front[0], front[1], h.y, 0.3) && !reached(fx, fz, h.y, 0.3)) missing.push(h.id);
  }
  assert.deepEqual(missing, [], 'cabinets nobody can reach');
});

const inPorch = (e, x, z) => x > e.zone.x0 - 0.2 && x < e.zone.x1 + 0.2 && z > e.zone.z0 - 0.2 && z < e.zone.z1 + 0.2;

test('closed exit doors seal their porches, and nothing else leaks outside', () => {
  const outside = [];
  for (const key of closed) {
    const [i, j, k] = key.split(',').map(Number);
    const x = wx(i);
    const z = wz(j);
    if (x < -0.35 || x > W + 0.35 || z < -0.35 || z > D + 0.35) outside.push(`${x.toFixed(1)},${z.toFixed(1)},${wy(k).toFixed(1)}`);
  }
  assert.deepEqual(outside, [], 'walkable cells outside the building while the doors are shut');
});

test('with the doors open, every exit porch is reachable', () => {
  for (const e of EXITS) {
    let ok = false;
    for (const key of open) {
      const [i, j, k] = key.split(',').map(Number);
      if (inPorch(e, wx(i), wz(j)) && Math.abs(wy(k)) < 0.3 && (wx(i) < -0.35 || wz(j) > D + 0.35)) ok = true;
    }
    assert.ok(ok, `porch of exit ${e.id} reachable`);
  }
});

test('open exits lead only into their porches', () => {
  const stray = [];
  for (const key of open) {
    const [i, j, k] = key.split(',').map(Number);
    const x = wx(i);
    const z = wz(j);
    const outsideBuilding = x < -0.35 || x > W + 0.35 || z < -0.35 || z > D + 0.35;
    if (outsideBuilding && !EXITS.some((e) => inPorch(e, x, z))) stray.push(`${x.toFixed(1)},${z.toFixed(1)},${wy(k).toFixed(1)}`);
  }
  assert.deepEqual(stray, [], 'cells outside the building that are not a porch');
});

test('crawl spaces fit a crouching player but not a standing one', () => {
  const spots = [
    ['cloakroom duct entrance', 17.5, 0, 0.6],
    ['inside the duct', 23, 0, 0.55],
    ['duct exit into the chemical store', 30.15, 0, 0.6],
    ['crawl hole restroom to gym', 30.15, 0, 18.3],
    ['under the bleachers', 35, 0, 14.4],
  ];
  for (const [name, x, y, z] of spots) {
    assert.equal(overlapsAny(x, y + CROUCH_HALF, z, R, CROUCH_HALF, R, MAP.solids), null, `${name}: crouching fits`);
    assert.ok(overlapsAny(x, y + HALF, z, R, HALF, R, MAP.solids), `${name}: standing does not fit`);
  }
});

test('all eight spawn slots are free of furniture and on the floor', () => {
  for (let n = 0; n < 8; n++) {
    const s = spawnSlot(n);
    assert.equal(overlapsAny(s.x, s.y + HALF, s.z, R, HALF, R, MAP.solids), null, `spawn slot ${n} blocked`);
    assert.ok(isSupported(s.x, s.y, s.z, R, MAP.solids), `spawn slot ${n} floats`);
  }
});

test('doorways are wide and tall enough for the player box', () => {
  const ground = [
    [5.75, 10.5], [15.75, 10.5], [24.75, 10.5], [15.75, 6], [13.5, 2.75], [3.75, 13], [10.75, 13], [20.75, 13], [27, 13],
    [3.75, 19.5], [8, 16.75], [8, 21.75], [13.5, 15.75], [17.5, 20.75], [24, 15.75], [24, 21.75],
    [30.15, 11.75], [34.5, 10.5], [42, 10.5], [38, 2.0], [31.6, 2.5], [40.6, 13], [42.5, 15.25],
  ];
  for (const [x, z] of ground) assert.equal(overlapsAny(x, HALF, z, R, HALF, R, MAP.solids), null, `ground doorway at ${x},${z} blocked`);
  for (const [x, z] of [[3.75, 8], [11.75, 8]]) assert.equal(overlapsAny(x, 3.2 + HALF, z, R, HALF, R, MAP.solids), null, `upstairs doorway at ${x},${z} blocked`);
  // Exit doorways are filled by their doors: blocked when shut, free when open.
  for (const e of EXITS) {
    const { x, z } = e.door;
    assert.ok(overlapsAny(x, HALF, z, R, HALF, R, MAP.solids), `exit ${e.id} blocks while shut`);
    assert.equal(overlapsAny(x, HALF, z, R, HALF, R, MAP.solids, MAP.exitDoorSolids[e.id]), null, `exit ${e.id} passable when open`);
  }
});


