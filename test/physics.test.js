// Unit tests for shared/physics.js (no server or browser needed). Run: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createPlayerState,
  movePlayer,
  makeSolids,
  overlapsAny,
  isSupported,
  hasLineOfSight,
  raycast,
  boxToAabb,
} from '../shared/physics.js';
import { CONFIG } from '../shared/config.js';

const P = CONFIG.player;

/** Map box shorthand: centre x/z, bottom y. */
const box = (x, y, z, w, h, d) => ({ x, y, z, w, h, d });

/** Drive a player for `seconds` with a fixed input, like the client game loop does (sub-stepped). */
function drive(state, input, seconds, solids) {
  let left = seconds;
  while (left > 1e-9) {
    const dt = Math.min(left, 1 / 60);
    movePlayer(state, input, dt, solids, P);
    left -= dt;
  }
  return state;
}

/** A sealed room with a floor, and whatever extra boxes are passed in. */
function room(extra = [], w = 12, d = 12, wallHeight = 3) {
  const walls = [
    box(w / 2, 0, -0.15, w + 0.3, wallHeight, 0.3),
    box(w / 2, 0, d + 0.15, w + 0.3, wallHeight, 0.3),
    box(-0.15, 0, d / 2, 0.3, wallHeight, d),
    box(w + 0.15, 0, d / 2, 0.3, wallHeight, d),
  ];
  return makeSolids([box(w / 2, -0.2, d / 2, w, 0.2, d), ...walls, ...extra]);
}

function start(x, z, yaw = 0) {
  return createPlayerState(x, 0, z, yaw, P);
}

test('walking on a flat floor keeps the feet on the ground and covers walkSpeed per second', () => {
  const s = start(6, 6);
  drive(s, { fwd: 1 }, 1, room());
  assert.ok(Math.abs(s.z - (6 - P.walkSpeed)) < 0.01, `moved ${6 - s.z}m`);
  assert.ok(Math.abs(s.y) < 1e-6, 'stays on the floor');
  assert.ok(s.grounded);
});

test('sprinting is faster and crouching is slower', () => {
  const solids = room([], 30, 30);
  // "sprint" and "crouch" are key state held on the player, not in the input object.
  const walk = drive(start(15, 20), { fwd: 1 }, 1, solids);
  const sprinter = start(15, 20);
  sprinter.sprint = true;
  drive(sprinter, { fwd: 1 }, 1, solids);
  assert.equal(sprinter.sprinting, true);
  const croucher = start(15, 20);
  croucher.crouch = true;
  drive(croucher, { fwd: 1 }, 1, solids);
  // Crouching while holding the sprint key must still be the slow crouch speed.
  const both = start(15, 20);
  both.crouch = true;
  both.sprint = true;
  drive(both, { fwd: 1 }, 1, solids);
  for (const s of [walk, sprinter, croucher, both]) assert.ok(Math.abs(s.x - 15) < 0.01, 'moves straight');
  assert.ok(Math.abs(walk.z - (20 - P.walkSpeed)) < 0.01, `walk ${20 - walk.z}`);
  assert.ok(Math.abs(sprinter.z - (20 - P.sprintSpeed)) < 0.01, `sprint ${20 - sprinter.z}`);
  assert.ok(Math.abs(croucher.z - (20 - P.crouchSpeed)) < 0.01, `crouch ${20 - croucher.z}`);
  assert.ok(Math.abs(both.z - (20 - P.crouchSpeed)) < 0.01, `crouch+sprint ${20 - both.z}`);
});

test('a wall stops the player at arm\'s length (radius) from its face', () => {
  const solids = room();
  const s = drive(start(6, 6, Math.PI), { fwd: 1 }, 3, solids); // yaw = PI looks towards +Z
  assert.ok(Math.abs(s.z - (12 - P.radius)) < 0.01, `z=${s.z}`);
  assert.ok(!overlapsAny(s.x, s.y + s.half, s.z, P.radius, s.half, P.radius, solids));
});

test('sliding along a wall: a diagonal move into a wall still travels sideways', () => {
  const s = start(6, 10.5, Math.PI); // facing the south wall, hugging it
  drive(s, { fwd: 1, strafe: 1 }, 1, room());
  assert.ok(Math.abs(s.z - (12 - P.radius)) < 0.01, 'pressed against the wall');
  assert.ok(Math.abs(s.x - 6) > 2.5, `slid ${Math.abs(s.x - 6)}m along the wall`);
});

test('diagonal input is not faster than straight input', () => {
  const solids = room([], 30, 30);
  const straight = start(15, 20, 0);
  const diag = start(15, 20, 0);
  drive(straight, { fwd: 1 }, 1, solids);
  drive(diag, { fwd: 1, strafe: 1 }, 1, solids);
  const a = Math.hypot(straight.x - 15, straight.z - 20);
  const b = Math.hypot(diag.x - 15, diag.z - 20);
  assert.ok(Math.abs(a - b) < 0.01, `${a} vs ${b}`);
});

test('stairs made of 0.22 m steps can be walked up and down without leaving the ground', () => {
  const steps = [];
  const STEP_RISE = 0.22;
  const STEP_RUN = 0.3;
  const N = 14;
  for (let i = 0; i < N; i++) steps.push(box(2 + (i + 0.5) * STEP_RUN, 0, 6, STEP_RUN, STEP_RISE * (i + 1), 2));
  steps.push(box(9.1, 0, 6, 5.8, STEP_RISE * N, 2)); // top landing, reaching to the east wall
  const solids = room(steps, 12, 12, 6); // tall walls: the landing is higher than a normal wall
  const s = start(1, 6, -Math.PI / 2); // yaw -90deg looks towards +X
  let airborneFrames = 0;
  for (let i = 0; i < 600; i++) {
    movePlayer(s, { fwd: 1 }, 1 / 60, solids, P);
    if (!s.grounded) airborneFrames++;
    if (i === 240) s.yaw = Math.PI / 2; // at the top: turn around and walk down
  }
  assert.ok(Math.abs(s.y) < 0.01, `back on the floor at the bottom (y=${s.y})`);
  assert.ok(s.x < 1.2, `came back down and walked on to the west wall (x=${s.x})`);
});

test('a ledge taller than stepHeight is not climbable', () => {
  const solids = room([box(6, 0, 6, 4, 0.8, 4)]);
  const s = drive(start(6, 2, Math.PI), { fwd: 1 }, 2, solids);
  assert.ok(s.z < 6 - 2 - P.radius + 0.05, `stopped at z=${s.z}`);
  assert.ok(Math.abs(s.y) < 1e-6, 'still on the floor');
});

test('crouching fits under a table, standing does not, and you cannot stand up inside it', () => {
  const table = [box(6, 0.92, 6, 2, 0.05, 1.2), box(5.05, 0, 6, 0.1, 0.92, 1.2), box(6.95, 0, 6, 0.1, 0.92, 1.2)];
  const solids = room(table);
  // Standing: the table top is in the way.
  const stand = drive(start(6, 3.5, Math.PI), { fwd: 1 }, 1.5, solids);
  assert.ok(stand.z < 6 - 0.6 - P.radius + 0.02, `blocked at z=${stand.z}`);
  // Crouched: walks right under the table.
  const crouch = start(6, 3.5, Math.PI);
  crouch.crouch = true;
  drive(crouch, { fwd: 1 }, 1.4, solids); // 1.8 m/s: about 2.5 m of crawling
  assert.ok(Math.abs(crouch.z - 6) < 0.05, `under the table at z=${crouch.z}`);
  assert.ok(crouch.crouched);
  // Releasing crouch under the table must NOT pop the head through the top.
  crouch.crouch = false;
  drive(crouch, { fwd: 1 }, 0.2, solids);
  assert.ok(crouch.crouched, 'forced to stay crouched while under the table');
  assert.ok(!overlapsAny(crouch.x, crouch.y + crouch.half, crouch.z, P.radius, crouch.half, P.radius, solids));
  // Once clear of the table the player stands back up.
  drive(crouch, { fwd: 1 }, 1.5, solids);
  assert.ok(!crouch.crouched, 'stood up after leaving the table');
  assert.ok(Math.abs(crouch.y) < 1e-6);
});

test('walking off a ledge ends in a landing on the lower floor, never inside a solid', () => {
  const solids = room([box(3, 0, 6, 6, 1.0, 6)]); // a 1 m high platform in the west half
  const s = start(3, 6, -Math.PI / 2);
  s.y = 1.0; // start on top of it
  let sawAirborne = false;
  for (let i = 0; i < 240; i++) {
    movePlayer(s, { fwd: 1 }, 1 / 60, solids, P);
    if (!s.grounded) sawAirborne = true;
    assert.ok(!overlapsAny(s.x, s.y + s.half, s.z, P.radius, s.half, P.radius, solids), 'never inside a solid');
  }
  assert.ok(sawAirborne, 'there was a fall');
  assert.ok(Math.abs(s.y) < 1e-6 && s.grounded, `landed on the floor (y=${s.y})`);
  assert.ok(s.x > 6.5);
});

test('sprinting into a thin wall at a low frame rate never tunnels through it', () => {
  const solids = room([box(6, 0, 6, 12, 3, 0.2)]); // 20 cm wall across the room
  const s = start(6, 4.5, Math.PI);
  s.sprint = true;
  for (let i = 0; i < 200; i++) {
    // 10 fps frame, sub-stepped exactly like the client does (1/30 s steps)
    for (let k = 0; k < 3; k++) movePlayer(s, { fwd: 1 }, 1 / 30, solids, P);
    assert.ok(s.z < 6, `z=${s.z}`);
  }
  assert.ok(Math.abs(s.z - (6 - 0.1 - P.radius)) < 0.01);
});

test('random flailing never puts the player inside a solid or below the floor', () => {
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const clutter = [];
  for (let i = 0; i < 40; i++) {
    const b = box(1 + rnd() * 10, 0, 1 + rnd() * 10, 0.4 + rnd() * 2, 0.1 + rnd() * 2.5, 0.4 + rnd() * 2);
    // Keep the starting spot on the platform clear so the test never begins inside a box.
    const nearStart = Math.abs(b.x - 4) < b.w / 2 + 1.2 && Math.abs(b.z - 8) < b.d / 2 + 1.2 && b.h > 1.1;
    if (!nearStart) clutter.push(b);
  }
  clutter.push(box(4, 0, 8, 6, 1.1, 3), box(4, 0, 4, 6, 0.95, 0.08));
  const solids = room(clutter);
  const s = start(4, 8);
  s.y = 1.1; // begin on top of the platform to exercise falling
  assert.equal(overlapsAny(s.x, s.y + s.half, s.z, P.radius, s.half, P.radius, solids), null, 'test starts outside solids');
  for (let i = 0; i < 40000; i++) {
    if (i % 7 === 0) s.yaw = rnd() * Math.PI * 2;
    if (i % 31 === 0) s.sprint = rnd() < 0.5;
    if (i % 53 === 0) s.crouch = rnd() < 0.4;
    movePlayer(s, { fwd: rnd() < 0.85 ? 1 : 0, strafe: rnd() < 0.4 ? (rnd() < 0.5 ? 1 : -1) : 0 }, rnd() < 0.1 ? 1 / 20 : 1 / 60, solids, P);
    const hit = overlapsAny(s.x, s.y + s.half, s.z, P.radius, s.half, P.radius, solids);
    assert.equal(hit, null, `step ${i}: inside a solid at ${JSON.stringify(s)}`);
    assert.ok(s.y > -0.001 && s.y < 4, `step ${i}: y=${s.y}`);
    assert.ok(Number.isFinite(s.x + s.y + s.z));
  }
});

test('isSupported and hasLineOfSight behave across a floor, a platform and a wall', () => {
  const solids = room([box(3, 0, 6, 6, 1.0, 6), box(8.5, 0, 8.5, 3, 3, 0.2)]);
  assert.ok(isSupported(6, 0, 3, P.radius, solids));
  assert.ok(isSupported(3, 1.0, 6, P.radius, solids));
  assert.ok(!isSupported(8, 1.0, 6, P.radius, solids), 'nothing 1 m up over there');
  // From the floor on one side of the wall to the other: blocked.
  assert.equal(hasLineOfSight(6, 1.6, 8.5, 10, 1.6, 8.5, solids), false);
  // Above the wall (3 m tall, start higher is impossible, so use a short box): open.
  const low = room([box(8.5, 0, 8.5, 3, 1.0, 0.2)]);
  assert.equal(hasLineOfSight(6, 1.6, 8.5, 10, 1.6, 8.5, low), true);
  assert.equal(hasLineOfSight(6, 0.5, 8.5, 10, 0.5, 8.5, low), false);
  assert.equal(raycast(6, 1.6, 8.5, 1, 0, 0, 10, solids), 1); // the wall's near face is at x = 7
  assert.equal(raycast(11.5, 1.6, 8.5, 1, 0, 0, 3, solids), 0.5); // the room's east wall
});

test('stamina drains while sprinting, locks sprinting when empty, and recovers after a rest', () => {
  const solids = room([], 400, 400);
  const s = createPlayerState(200, 0, 200, 0, P);
  s.sprint = true;
  drive(s, { fwd: 1 }, 2, solids);
  const after2s = s.stamina.value;
  assert.ok(after2s < 70 && after2s > 55, `stamina after 2 s of sprinting: ${after2s}`);
  drive(s, { fwd: 1 }, 2.9, solids);
  assert.equal(s.stamina.tired, false, 'still sprinting after 4.9 s');
  drive(s, { fwd: 1 }, 1, solids);
  assert.equal(s.stamina.value, 0, 'the bar is empty after about 5 s of sprinting');
  assert.equal(s.stamina.tired, true);
  assert.equal(s.sprinting, false, 'no more sprinting while tired even with the key held');
  // The bar only restocks after regenDelay seconds without sprinting (0.9 s rested so far).
  drive(s, { fwd: 1 }, 0.05, solids);
  assert.equal(s.stamina.value, 0, 'still empty just before the regen delay is over');
  // Tired players walk at walking speed.
  const z0 = s.z;
  drive(s, { fwd: 1 }, 1, solids);
  const speedNow = (z0 - s.z) / 1;
  assert.ok(Math.abs(speedNow - P.walkSpeed) < 0.05, `walking speed while tired: ${speedNow}`);
  assert.ok(s.stamina.value > 10, `regenerating now: ${s.stamina.value}`);
  assert.equal(s.sprinting, false, 'and cannot sprint again before reaching recoverAt');
  // Release the key: now the bar fills up and the "tired" lock opens at recoverAt.
  s.sprint = false;
  drive(s, { fwd: 1 }, 3, solids);
  assert.ok(s.stamina.value >= P.stamina.recoverAt, `recovered to ${s.stamina.value}`);
  assert.equal(s.stamina.tired, false);
  // Holding sprint again works, with no speed left over from before.
  s.sprint = true;
  drive(s, { fwd: 1 }, 0.2, solids);
  assert.equal(s.sprinting, true, 'sprinting again once the key is held and stamina is back');
  // Standing still does not drain.
  drive(s, {}, 1, solids);
  assert.ok(s.stamina.value > P.stamina.recoverAt);
});

test('boxToAabb converts centre/bottom boxes to min/max form', () => {
  assert.deepEqual(boxToAabb({ x: 1, y: 2, z: 3, w: 4, h: 5, d: 6 }), { x0: -1, x1: 3, y0: 2, y1: 7, z0: 0, z1: 6 });
});
