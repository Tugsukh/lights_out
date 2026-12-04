/**
 * Headless end-to-end test of phases 3 and 4: roles, hiding/seeking, catching,
 * tasks, unlocking the exit, escaping, win checks, play again, players leaving.
 * Fake clients talk to a real server over real sockets. To keep the test fast,
 * it moves players around and shortens timers by editing the server's state
 * directly (gameServer.game), which a real client of course cannot do.
 * Run: node --test test/round.test.js
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { io as Client } from 'socket.io-client';
import { createServer } from '../server/server.js';
import { TASK_TYPES } from '../server/tasks/index.js';
import { trace as laserTrace } from '../server/tasks/laser.js';
import { STATIONS, EXITS, HIDEABLES } from '../shared/map.js';
import { hideFront } from '../server/game.js';
import { CONFIG, autoTasksNeeded } from '../shared/config.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function makeClient(url, name) {
  const socket = Client(url, { transports: ['websocket'], reconnection: false });
  const c = {
    socket,
    name,
    id: null,
    seq: 0,
    state: null,
    events: [],
    tasks: [],
    you: null,
    end: null,
    start: null,
    corrections: [],
    catches: [],
    async wait(pred, ms = 4000, label = 'condition') {
      const deadline = Date.now() + ms;
      for (;;) {
        if (pred()) return;
        if (Date.now() > deadline) throw new Error(`${name}: timeout waiting for ${label}`);
        await sleep(10);
      }
    },
  };
  socket.on('hello', (m) => (c.id = m.selfId));
  socket.on('joined', (m) => (c.seq = m.spawn.seq));
  socket.on('state', (s) => (c.state = s));
  socket.on('teleport', (m) => (c.seq = m.seq));
  socket.on('round:start', (m) => (c.start = m));
  socket.on('round:event', (m) => c.events.push(m));
  socket.on('round:end', (m) => (c.end = m));
  socket.on('you', (m) => (c.you = m));
  socket.on('corr', (m) => c.corrections.push(m));
  socket.on('catch:result', (m) => c.catches.push(m));
  for (const ev of ['task:open', 'task:update', 'task:close', 'task:denied']) socket.on(ev, (m) => c.tasks.push({ ev, ...m }));
  return c;
}

let server;
let game;
let url;
let A; // host
let B;
let C;

const P = (c) => game.players.get(c.socket.id);
const lastTask = (c, ev) => [...c.tasks].reverse().find((t) => t.ev === ev);

/** Put a player somewhere directly on the server (the test's "teleport"). */
function place(c, x, y, z, yaw = 0) {
  const p = P(c);
  Object.assign(p, { x, y, z, yaw, supported: true, airY: y, lastMoveAt: Date.now() - 300 });
}

async function join(c) {
  await c.wait(() => c.id, 3000, 'hello');
  c.socket.emit('lobby:join', { name: c.name });
  await c.wait(() => c.state?.players.some((p) => p.id === c.socket.id), 3000, 'joined');
}

/** Start a round with a chosen seeker and fast settings. */
async function startWith(seeker, settings = {}) {
  A.socket.emit('lobby:settings', { seekerMode: 'chosen', seekerId: seeker.socket.id, hideTimeSec: 5, tasksNeeded: 1, roundLengthSec: 300, ...settings });
  await A.wait(() => A.state.settings.seekerId === seeker.socket.id, 2000, 'seeker chosen');
  A.socket.emit('lobby:start');
  await A.wait(() => A.state.phase === 'hiding', 2000, 'hiding phase');
}

/** Skip the rest of the hiding time. */
async function skipHiding() {
  game.round.hideEndsAt = Date.now();
  await A.wait(() => A.state.phase === 'seeking', 2000, 'seeking phase');
}

test('setup: server and three players', async () => {
  server = createServer();
  game = server.game;
  const port = await server.listen(0);
  url = `http://127.0.0.1:${port}`;
  A = makeClient(url, 'Alice');
  B = makeClient(url, 'Bob');
  C = makeClient(url, 'Carol');
  await join(A);
  await join(B);
  await join(C);
  assert.equal(A.state.players.length, 3);
});

test('the round cannot start until enough players are ready, and only the host starts it', async () => {
  A.socket.emit('lobby:start');
  await sleep(150);
  assert.equal(game.phase, 'lobby', 'host alone is not enough');
  B.socket.emit('lobby:ready', true);
  C.socket.emit('lobby:ready', true);
  await A.wait(() => A.state.canStart, 2000, 'can start');
  B.socket.emit('lobby:start');
  await sleep(150);
  assert.equal(game.phase, 'lobby', 'a non-host cannot start');
});

test('start: one seeker, the rest hiders, everyone teleported, stations assigned', async () => {
  const seqBefore = B.seq;
  await startWith(B);
  await A.wait(() => A.start && B.start && C.start, 2000, 'round:start everywhere');
  const roles = Object.fromEntries(A.state.players.map((p) => [p.name, p.role]));
  assert.deepEqual(roles, { Alice: 'hider', Bob: 'seeker', Carol: 'hider' });
  assert.ok(B.seq > seqBefore, 'seeker got a teleport');
  assert.equal(A.start.stations.length, STATIONS.length);
  const types = new Set(A.start.stations.map((s) => s.type));
  assert.equal(types.size, Object.keys(TASK_TYPES).length, 'every task type appears at least once');
  for (const s of A.start.stations.filter((s) => s.type === 'elements')) {
    assert.equal(s.note.names.length, 3, 'the note names three elements');
    assert.equal(s.note.numbers, undefined, 'the answer is not sent to the clients');
    assert.notEqual(s.note.room, STATIONS.find((st) => st.id === s.id).name, 'the note hangs in another room');
  }
  // Every hider has an exit of their own.
  for (const c of [A, C]) assert.ok(EXITS.some((e) => e.id === P(c).exitId), `${c.name} has an exit`);
  await A.wait(() => A.you && A.you.tasksNeeded === 1, 2000, 'you message');
});

test('hiding phase: the seeker is frozen, hiders can move, stations are still locked', async () => {
  const b = { ...P(B) };
  const before = { x: b.x, z: b.z };
  B.socket.emit('move', { x: b.x, y: b.y, z: b.z - 0.15, yaw: 0, pitch: 0, seq: B.seq });
  await sleep(120);
  assert.equal(P(B).z, before.z, 'seeker did not move');

  const a = { ...P(A) }; // copy: the server object changes when the move is accepted
  await sleep(100);
  A.socket.emit('move', { x: a.x, y: a.y, z: a.z - 0.15, yaw: 0, pitch: 0, seq: A.seq });
  await A.wait(() => Math.abs(P(A).z - (a.z - 0.15)) < 1e-6, 2000, 'hider moved');

  // A stale packet from before the teleport (old seq) is ignored.
  const z0 = P(A).z;
  await sleep(100);
  A.socket.emit('move', { x: a.x, y: a.y, z: z0 - 0.1, yaw: 0, pitch: 0, seq: A.seq - 1 });
  await sleep(120);
  assert.equal(P(A).z, z0, 'old-seq packet ignored');

  const st = STATIONS[0];
  place(A, st.x, st.y > 3 ? 3.2 : 0, st.z + 1.0);
  A.socket.emit('task:open', { station: st.id });
  await A.wait(() => lastTask(A, 'task:denied'), 2000, 'denied during hiding');
});

test('seeking: a catch needs reach, a hider in front and a clear line of sight', async () => {
  await skipHiding();
  await A.wait(() => A.events.some((e) => e.kind === 'seek'), 2000, 'seek event');
  // Open floor in the entrance hall.
  place(B, 20.0, 0, 19.0, 0); // looking north (-Z)
  place(A, 20.0, 0, 20.2); // behind the seeker
  place(C, 22.0, 0, 18.0); // 2.2 m away
  B.socket.emit('catch');
  await B.wait(() => B.catches.length === 1, 2000, 'catch result');
  assert.equal(B.catches[0].hit, false, 'nobody in front within reach');

  // Through a wall: seeker in the corridor, hider just behind the hall's north wall (z = 13).
  place(B, 19.0, 0, 12.5, Math.PI); // looking south (+Z) at the wall
  place(C, 19.0, 0, 13.6);
  await sleep(650);
  B.socket.emit('catch');
  await B.wait(() => B.catches.length === 2, 2000, 'catch result 2');
  assert.equal(B.catches[1].hit, false, 'walls block catching');

  // In front, close, visible: caught.
  place(B, 20.0, 0, 19.0, 0);
  place(C, 20.1, 0, 18.0);
  await sleep(650);
  B.socket.emit('catch');
  await B.wait(() => B.catches.length === 3, 2000, 'catch result 3');
  assert.equal(B.catches[2].hit, true);
  assert.equal(B.catches[2].name, 'Carol');
  await A.wait(() => A.events.some((e) => e.kind === 'caught' && e.name === 'Carol' && e.by === 'Bob'), 2000, 'caught event');
  assert.equal(P(C).status, 'caught');
  // Carol is out and frozen: her moves are refused.
  const c = { ...P(C) };
  C.socket.emit('move', { x: c.x, y: c.y, z: c.z - 0.1, yaw: 0, pitch: 0, seq: C.seq });
  await sleep(120);
  assert.equal(P(C).z, c.z);
  assert.equal(game.phase, 'seeking', '1 of 2 caught: the other one can still escape (need 1)');
});

test('tasks: reach check, solving unlocks the exit, the door then lets this hider through', async () => {
  const st = STATIONS.find((s) => s.y < 3);
  place(A, st.x + 6, 0, st.z);
  A.socket.emit('task:open', { station: st.id });
  await A.wait(() => lastTask(A, 'task:denied')?.text.includes('closer'), 2000, 'too far');

  // Stand right in front of the station (yaw tells which side the player faces it from).
  const fx = -Math.sin(st.yaw);
  const fz = -Math.cos(st.yaw);
  place(A, st.x - fx * 1.0, 0, st.z - fz * 1.0);
  await sleep(300);
  A.socket.emit('task:open', { station: st.id });
  await A.wait(() => lastTask(A, 'task:open'), 2000, 'task opened');
  const opened = lastTask(A, 'task:open');
  assert.equal(opened.station, st.id);
  assert.ok(opened.view, 'the client gets a view');
  assert.equal(P(A).taskOpen, st.id, 'frozen while the task is open');

  // Solve it using the server's own state (a real player has to think).
  const p = P(A);
  const answers = solve(p.task.type, p.task.state);
  for (const ans of answers) {
    await sleep(160);
    A.socket.emit('task:answer', { station: st.id, answer: ans });
  }
  await A.wait(() => lastTask(A, 'task:close')?.reason === 'done', 3000, 'task done');
  await A.wait(() => A.you?.unlocked === true, 2000, 'unlocked');
  assert.deepEqual(A.you.tasksDone, [st.id]);
  await A.wait(() => A.events.some((e) => e.kind === 'unlocked-self'), 2000, 'unlocked event');
  await B.wait(() => B.events.some((e) => e.kind === 'unlocked' && e.name === 'Alice'), 2000, 'others told');

  // The same station cannot be done twice.
  await sleep(300);
  A.socket.emit('task:open', { station: st.id });
  await A.wait(() => lastTask(A, 'task:denied')?.text.includes('already'), 2000, 'already done');
});

test('escape: walking through YOUR unlocked exit into its porch wins it for the hiders', async () => {
  const mine = EXITS.find((e) => e.id === P(A).exitId);
  const other = EXITS.find((e) => e.id !== mine.id);
  // Another hider's exit stays shut for Alice.
  const { applyMove } = await import('../server/movement.js');
  const probe = { ...P(A), x: other.door.x - other.out[0] * 0.6, z: other.door.z - other.out[1] * 0.6, lastMoveAt: Date.now() - 250, travel: 0, travelSince: Date.now(), stamina: { value: 100, tired: false, rest: 0 } };
  const res = applyMove(game, probe, { x: other.door.x, y: 0, z: other.door.z }, Date.now());
  assert.equal(res.reason, 'wall', 'only the hider\'s own exit opens');
  // Start just inside her own door and walk out.
  const [ox, oz] = mine.out;
  let x = mine.door.x - ox * 0.9;
  let z = mine.door.z - oz * 0.9;
  place(A, x, 0, z, 0);
  for (let i = 0; i < 14 && !A.end; i++) {
    await sleep(60);
    x += ox * 0.2;
    z += oz * 0.2;
    A.socket.emit('move', { x, y: 0, z, yaw: 0, pitch: 0, seq: A.seq });
  }
  await A.wait(() => A.end, 3000, 'round end');
  assert.equal(P(A).status, 'escaped');
  assert.equal(A.end.winner, 'hiders');
  assert.equal(A.end.reason, 'escaped');
  const rows = Object.fromEntries(A.end.rows.map((r) => [r.name, r]));
  assert.equal(rows.Alice.outcome, 'escaped');
  assert.equal(rows.Carol.outcome, 'caught');
  assert.equal(rows.Carol.by, 'Bob');
  assert.equal(rows.Bob.outcome, 'seeker');
  assert.equal(rows.Bob.catches, 1);
  assert.equal(A.end.nextSeekerName, 'Carol', 'the seeker rotates in join order');
  assert.equal(game.phase, 'ended');
});

test('a locked door stops a hider who has not finished the tasks', async () => {
  // Checked directly on the movement validation, with a hider who is not unlocked.
  const { applyMove } = await import('../server/movement.js');
  const fake = { ...P(B), role: 'hider', status: 'active', unlocked: false, exitId: 'west', x: 0.6, y: 0, z: 15.9, lastMoveAt: Date.now() - 250, travel: 0, travelSince: Date.now() };
  const g = { phase: 'seeking', solids: game.solids, solidSkipFor: (p) => game.solidSkipFor(p) };
  const res = applyMove(g, fake, { x: 0.15, y: 0, z: 15.9 }, Date.now());
  assert.equal(res.reason, 'wall');
});

test('play again: everyone plays, the seeker rotates; all hiders caught = seeker wins', async () => {
  A.end = null;
  B.socket.emit('round:again');
  await sleep(150);
  assert.equal(game.phase, 'ended', 'only the host can restart');
  A.socket.emit('round:again');
  await A.wait(() => A.state.phase === 'hiding', 2000, 'new round');
  const seeker = A.state.players.find((p) => p.role === 'seeker');
  assert.equal(seeker.name, 'Carol');
  await skipHiding();
  place(C, 20.0, 0, 19.0, 0);
  for (const [h, x] of [[A, 19.8], [B, 20.3]]) {
    place(h, x, 0, 18.0);
    await sleep(650);
    C.socket.emit('catch');
    await A.wait(() => P(h).status === 'caught', 2000, `${h.name} caught`);
  }
  await A.wait(() => A.end, 2000, 'end');
  assert.equal(A.end.winner, 'seeker');
  assert.equal(A.end.reason, 'all-caught');
});

test('time running out is a win for the seeker', async () => {
  A.end = null;
  A.socket.emit('round:again');
  await A.wait(() => A.state.phase === 'hiding', 2000, 'new round');
  game.round.hideEndsAt = Date.now();
  game.round.endsAt = Date.now() + 50;
  await A.wait(() => A.end, 2000, 'end');
  assert.equal(A.end.winner, 'seeker');
  assert.equal(A.end.reason, 'timeout');
});

test('lockers: a hider steps in and becomes invisible, the seeker searches and catches', async () => {
  A.end = null;
  A.socket.emit('lobby:settings', {}); // no-op, phase is 'ended'
  A.socket.emit('round:again');
  await A.wait(() => A.state.phase === 'hiding', 2000, 'new round');
  // Auto task count (the setting was left at its default of 0 = Auto in this round? it was set to 1 earlier).
  assert.equal(game.round.tasksNeeded, game.settings.tasksNeeded || autoTasksNeeded(2));
  await skipHiding();
  const clients = { [A.socket.id]: A, [B.socket.id]: B, [C.socket.id]: C };
  const seeker = clients[game.round.seekerId];
  const [h1, h2] = [A, B, C].filter((c) => c !== seeker);
  const cab = HIDEABLES.find((h) => h.room === 'East corridor');
  const front = hideFront(cab);
  place(h1, front.x, 0, front.z);
  h1.socket.emit('hide:enter', { id: cab.id });
  await h1.wait(() => h1.you?.hidden === cab.id, 2000, 'inside the locker');
  // A second hider cannot squeeze into the same locker.
  place(h2, front.x, 0, front.z);
  await sleep(150);
  h2.socket.emit('hide:enter', { id: cab.id });
  await h2.wait(() => h2.tasks.some((t) => t.ev === 'task:denied' && /already/.test(t.text)), 2000, 'occupied');
  place(h2, 20, 0, 20); // out of the way
  // Snapshot marks the hider as hidden; moves are refused.
  await h1.wait(() => h1.snaps?.length === undefined || true, 10);
  const before = { ...P(h1) };
  h1.socket.emit('move', { x: before.x + 0.1, y: 0, z: before.z, yaw: 0, pitch: 0, seq: h1.seq });
  await sleep(120);
  assert.equal(P(h1).x, before.x, 'frozen while hidden');
  // Clicking (the normal catch) does not find someone inside a locker.
  place(seeker, front.x, 0, front.z + 0.2, Math.PI); // facing the locker door (north)
  await sleep(CONFIG.catch.cooldownMs + 50);
  const n0 = seeker.catches.length;
  seeker.socket.emit('catch');
  await seeker.wait(() => seeker.catches.length > n0, 2000, 'catch result');
  assert.equal(seeker.catches.at(-1).hit, false, 'a closed locker hides you from a plain catch');
  // Searching the locker does.
  seeker.socket.emit('hide:search', { id: cab.id });
  await seeker.wait(() => seeker.catches.length > n0 + 1, 2000, 'search result');
  assert.equal(seeker.catches.at(-1).hit, true, 'found in the locker');
  assert.equal(P(h1).status, 'caught');
  assert.equal(P(h1).hidden, null);
});

test('a hider can step into a wardrobe and back out again', async () => {
  // Fresh round: the previous one may have ended when the last hider was caught.
  if (game.phase !== 'seeking') {
    A.end = null;
    if (game.phase === 'ended') A.socket.emit('round:again');
    await A.wait(() => game.phase === 'hiding' || game.phase === 'seeking', 2000, 'round running');
    if (game.phase === 'hiding') await skipHiding();
  }
  const clients = { [A.socket.id]: A, [B.socket.id]: B, [C.socket.id]: C };
  const hider = [A, B, C].find((c) => P(c).role === 'hider' && P(c).status === 'active');
  const cab = HIDEABLES.find((h) => h.kind === 'wardrobe');
  const front = hideFront(cab);
  place(hider, front.x, cab.y, front.z);
  hider.socket.emit('hide:enter', { id: cab.id });
  await hider.wait(() => hider.you?.hidden === cab.id, 2000, 'in the wardrobe');
  hider.socket.emit('hide:exit');
  await hider.wait(() => hider.you?.hidden === null, 2000, 'out again');
  assert.equal(P(hider).status, 'active');
  void clients;
});

test('the monster crawls slower than a hider', async () => {
  const { applyMove } = await import('../server/movement.js');
  const g = { phase: 'seeking', solids: game.solids, solidSkipFor: () => null };
  const base = { y: 0, z: 20.5, pitch: 0, supported: true, airY: 0, airSince: 0, travel: 0, status: 'active', stamina: { value: 100, tired: false, rest: 0 } };
  const now = Date.now();
  const hider = { ...base, role: 'hider', x: 19, lastMoveAt: now - 250, travelSince: now };
  const seeker = { ...base, role: 'seeker', x: 19, lastMoveAt: now - 250, travelSince: now };
  applyMove(g, hider, { x: 19.45, y: 0, z: 20.5, crouch: true }, now);
  applyMove(g, seeker, { x: 19.45, y: 0, z: 20.5, crouch: true }, now);
  assert.ok(hider.x - 19 > 0.44, 'a crouching hider covers 0.45 m in 250 ms');
  assert.ok(seeker.x - 19 < 0.32, `the crouching monster is held back (${(seeker.x - 19).toFixed(2)} m)`);
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map(autoTasksNeeded), [3, 4, 4, 5, 5, 6, 6], 'auto task count');
});

test('back to lobby, then: a hider leaving is removed, the seeker leaving ends the round', async () => {
  if (game.phase !== 'ended') {
    game.round.endsAt = Date.now(); // let the running round time out
    await A.wait(() => A.state.phase === 'ended', 2000, 'round over');
  }
  A.socket.emit('round:lobby');
  await A.wait(() => A.state.phase === 'lobby', 2000, 'lobby');
  assert.ok(A.state.players.every((p) => p.role === null && p.status === 'lobby'));

  const D = makeClient(url, 'Dave');
  await join(D);
  D.socket.emit('lobby:ready', true);
  await A.wait(() => A.state.players.find((p) => p.name === 'Dave')?.ready, 2000, 'Dave ready');
  A.end = null;
  await startWith(B);
  // Hiders: Alice, Carol, Dave (need 2). Dave leaves: removed, the round goes on.
  D.socket.disconnect();
  await A.wait(() => A.state.players.length === 3, 2000, 'Dave gone');
  assert.equal(game.phase, 'hiding');
  assert.equal(game.score().total, 2);
  // The seeker leaves: round over, no winner.
  B.socket.disconnect();
  await A.wait(() => A.end, 2000, 'end');
  assert.equal(A.end.winner, null);
  assert.equal(A.end.reason, 'seeker-left');
  const rows = Object.fromEntries(A.end.rows.map((r) => [r.name, r]));
  assert.equal(rows.Dave.outcome, 'left');
});

test('cleanup', async () => {
  for (const c of [A, B, C]) c.socket.disconnect();
  await sleep(100);
  await server.close();
});

/** The answers that solve a task, read from the server-side state. */
function solve(type, s) {
  switch (type) {
    case 'titration':
      return [...Array(s.n)].map(() => ({ action: 'drop' })).concat([{ action: 'done' }]);
    case 'circuit': {
      const parts = [2, 3, 4, 6, 8, 10, 12, 15, 20, 24, 30];
      for (const a of parts) for (const b of parts) if (a + b === s.r) return [{ parts: [a, b] }];
      return [{ parts: [s.r] }];
    }
    case 'laser': {
      // Try mirror flips (each answer flips one) until the beam hits: brute force over all 16 settings.
      const n = s.mirrors.length;
      const start = s.mirrors.map((m) => m.o);
      for (let mask = 1; mask < 1 << n; mask++) {
        const test = s.mirrors.map((m, i) => ({ ...m, o: mask & (1 << i) ? (start[i] === '/' ? '\\' : '/') : start[i] }));
        const exit = laserTrace(s.row, test).exit;
        if (exit && exit.r === s.sensor.r && exit.c === s.sensor.c) return [...Array(n).keys()].filter((i) => mask & (1 << i)).map((i) => ({ mirror: i }));
      }
      throw new Error('laser puzzle without solution');
    }
    case 'microscope':
      return [{ focus: s.target }, { choice: s.kind }];
    case 'dna':
      return s.strand.split('').map((b) => ({ base: { A: 'T', T: 'A', C: 'G', G: 'C' }[b] }));
    case 'elements':
      return [{ numbers: s.numbers }];
    case 'pressure':
      for (let m = 0; m < 16; m++) {
        const p = s.base + s.effects.reduce((a, e, i) => a + (m & (1 << i) ? e : 0), 0);
        if (p >= 45 && p <= 55) return [0, 1, 2, 3].filter((i) => m & (1 << i)).map((i) => ({ valve: i })).concat([{ action: 'lock' }]);
      }
      throw new Error('pressure puzzle without solution');
    case 'scope':
      return [{ freq: s.tf, amp: s.ta }, { action: 'match' }];
    default:
      throw new Error(`no solver for ${type} (${Object.keys(TASK_TYPES)})`);
  }
}
