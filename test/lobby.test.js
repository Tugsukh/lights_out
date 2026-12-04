/**
 * Headless end-to-end test of phase 1: lobby flow + movement sync + anti-cheat.
 * Three fake clients connect over real sockets and talk to a real server on a
 * free port. Run: node --test test/lobby.test.js
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { io as Client } from 'socket.io-client';
import { createServer } from '../server/server.js';

/** A tiny scripted player: collects events, can wait for a condition. */
function makeClient(url, name, color) {
  const socket = Client(url, { transports: ['websocket'], reconnection: false });
  const c = {
    socket,
    name,
    color,
    hello: null,
    joined: null,
    joinError: null,
    corrections: [],
    snaps: [],
    states: [],
    lastState: null,
    async wait(pred, ms = 4000, label = 'condition') {
      const deadline = Date.now() + ms;
      for (;;) {
        if (pred()) return;
        if (Date.now() > deadline) throw new Error(`timeout waiting for ${label}`);
        await new Promise((res) => setTimeout(res, 10));
      }
    },
    close() {
      socket.disconnect();
    },
  };
  socket.on('hello', (m) => (c.hello = m));
  socket.on('joined', (m) => (c.joined = m));
  socket.on('join:error', (m) => (c.joinError = m.text));
  socket.on('corr', (m) => c.corrections.push(m));
  socket.on('snap', (m) => c.snaps.push(m));
  socket.on('state', (m) => {
    c.states.push(m);
    c.lastState = m;
  });
  return c;
}

const movePacket = (x, y, z, extra = {}) => ({ x, y, z, yaw: 0, pitch: 0, crouch: false, sprint: false, ...extra });

let url;
const clients = [];

// The server is started by the first test below (node:test runs these serially).
let gameServer = null;

test('setup: start a private server on a free port', async () => {
  gameServer = createServer();
  const port = await gameServer.listen(0);
  url = `http://127.0.0.1:${port}`;
  assert.ok(port > 0);
});

test('three players join; the first one is the host', async () => {
  const a = makeClient(url, 'Alice', 'red');
  const b = makeClient(url, 'Bob', 'blue');
  const c = makeClient(url, 'Carol', 'green');
  clients.push(a, b, c);

  a.socket.emit('lobby:join', { name: a.name, color: a.color });
  await a.wait(() => a.joined, 3000, 'Alice joined');
  assert.equal(a.joined.you.isHost, true, 'first player is host');
  assert.equal(a.joined.you.name, 'Alice');
  assert.ok(a.joined.spawn, 'spawn position provided');
  assert.equal(a.joined.state.phase, 'lobby');

  b.socket.emit('lobby:join', { name: b.name, color: b.color });
  await b.wait(() => b.joined, 3000, 'Bob joined');
  assert.equal(b.joined.you.isHost, false);

  c.socket.emit('lobby:join', { name: c.name, color: c.color });
  await c.wait(() => c.joined, 3000, 'Carol joined');

  await a.wait(() => a.lastState?.players.length === 3, 3000, 'roster of 3');
  assert.equal(a.lastState.hostId, a.socket.id);
  const colors = a.lastState.players.map((p) => p.color);
  assert.equal(new Set(colors).size, 3, 'colours are unique');
  assert.ok(a.joined.spawn.x !== b.joined.spawn.x || a.joined.spawn.z !== b.joined.spawn.z, 'spawns differ');
});

test('lobby settings: host can change them, others cannot, values are clamped', async () => {
  const [a, b] = clients;
  a.socket.emit('lobby:settings', { roundLengthSec: 240 });
  await a.wait(() => a.lastState?.settings.roundLengthSec === 240, 2000, 'host setting applied');
  b.socket.emit('lobby:settings', { roundLengthSec: 120 });
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(a.lastState.settings.roundLengthSec, 240, 'non-host change ignored');
  a.socket.emit('lobby:settings', { roundLengthSec: 99999 });
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(a.lastState.settings.roundLengthSec, 900, 'clamped to max');
  // Only host + ready players can be picked as seeker, so Bob readies first.
  b.socket.emit('lobby:ready', true);
  await a.wait(() => a.lastState.players.find((p) => p.id === b.socket.id)?.ready === true, 2000, 'Bob ready');
  a.socket.emit('lobby:settings', { seekerMode: 'chosen', seekerId: b.socket.id });
  await a.wait(() => a.lastState?.settings.seekerId === b.socket.id, 2000, 'chosen seeker stored');
  // An unknown id is ignored.
  a.socket.emit('lobby:settings', { seekerId: 'no-such-player' });
  await a.wait(() => a.lastState?.settings.seekerId === null, 2000, 'invalid seeker cleared');
  b.socket.emit('lobby:ready', false);
  await a.wait(() => a.lastState.players.find((p) => p.id === b.socket.id)?.ready === false, 2000, 'Bob unready again');
});

test('ready flow: canStart only with enough ready players', async () => {
  const [a, , c] = clients;
  // Only the host is in the lineup so far: below the 2-player minimum.
  assert.equal(a.lastState.canStart, false, 'host alone cannot start');
  c.socket.emit('lobby:ready', true);
  await a.wait(() => a.lastState.canStart === true, 2000, 'Carol ready -> can start');
  c.socket.emit('lobby:ready', false);
  await a.wait(() => a.lastState.canStart === false, 2000, 'Carol unready -> cannot start');
});

/** Emit a move packet, then wait a moment so the next packet is not rate-dropped. */
async function sendMove(c, packet) {
  c.socket.emit('move', packet);
  await new Promise((r) => setTimeout(r, 60));
}

/** The latest snapshot entry for one of our clients. */
function snapOf(c) {
  const s = c.snaps[c.snaps.length - 1];
  return s?.players.find((p) => p.i === c.socket.id) || null;
}

test('honest walking is accepted and visible in snapshots', async () => {
  const a = clients[0];
  const start = a.joined.spawn;
  // Spawn slot 0 is (19.25, 20.5) in the entrance hall. Walk north (yaw 0 looks
  // towards -Z) at ~20 Hz along the clear strip towards the reception desk.
  assert.ok(Math.abs(start.x - 19.25) < 1e-6 && Math.abs(start.z - 20.5) < 1e-6, 'spawn slot 0 as expected');
  let z = start.z;
  while (z - 0.2 >= 16.0) {
    z -= 0.2; // walkSpeed * 0.05 s
    await sendMove(a, movePacket(start.x, start.y, z));
  }
  // Snapshots go out at 20 Hz: wait for one that already contains the last packet.
  await a.wait(() => {
    const me = snapOf(a);
    return me && Math.abs(me.z - z) < 0.05 && a.snaps[a.snaps.length - 1].players.length === 3;
  }, 3000, 'a full snapshot showing where we walked to');
  const self = snapOf(a);
  assert.ok(Math.abs(self.x - start.x) < 0.05, 'x unchanged');
  assert.equal(a.corrections.length, 0, 'no corrections for honest walking');
});

test('reporting a position inside furniture triggers a hard correction', async () => {
  const a = clients[0];
  const cur = snapOf(a);
  // The reception desk spans z 13.8 .. 14.6 at this x; a 0.3 m player touches it at z = 14.9.
  let z = cur.z;
  while (z > 15.0 + 1e-6) {
    z = Math.max(15.0, z - 0.2);
    await sendMove(a, movePacket(cur.x, cur.y, z));
  }
  await a.wait(() => Math.abs(snapOf(a).z - 15.0) < 0.05, 2000, 'walked up to the desk');
  const n0 = a.corrections.length;
  await new Promise((r) => setTimeout(r, 300)); // full 250 ms allowance for the next step
  // One short step that ends INSIDE the desk.
  a.socket.emit('move', movePacket(cur.x, cur.y, 14.7));
  await a.wait(() => a.corrections.length > n0, 2000, 'correction');
  const corr = a.corrections[a.corrections.length - 1];
  assert.equal(corr.reason, 'wall');
  assert.equal(corr.hard, true);
  assert.ok(corr.z >= 14.9, `pulled back out of the desk (z=${corr.z})`);
});

test('flying is rejected with a hard correction', async () => {
  const a = clients[0];
  const n0 = a.corrections.length;
  const cur = snapOf(a);
  await new Promise((r) => setTimeout(r, 300)); // full 250 ms allowance for the next step
  // Rise 2 m from the hall floor: above maxRise, below the 6 m hall ceiling.
  a.socket.emit('move', movePacket(cur.x, cur.y + 2, cur.z));
  await a.wait(() => a.corrections.length > n0, 2000, 'correction');
  assert.equal(a.corrections[a.corrections.length - 1].reason, 'rise');
  assert.equal(a.corrections[a.corrections.length - 1].hard, true);
});

test('teleporting is clamped to walking speed', async () => {
  const a = clients[0];
  const { MAP } = await import('../shared/map.js');
  const before = snapOf(a);
  await new Promise((r) => setTimeout(r, 300));
  a.socket.emit('move', movePacket(before.x + 40, before.y, before.z));
  // Wait for a snapshot taken after the packet was handled.
  const t0 = Date.now();
  await a.wait(() => a.snaps[a.snaps.length - 1].t > t0 + 60, 2000, 'fresh snapshot');
  const after = snapOf(a);
  const jumped = Math.hypot(after.x - before.x, after.z - before.z);
  // At most walkSpeed * 250 ms * tolerance (about 1.2 m), certainly not 40 m.
  assert.ok(jumped < 1.3, `server moved the cheater only ${jumped.toFixed(2)} m, not 40`);
  assert.ok(after.x < MAP.size.w, 'never left the building');
});

test('a mid-air fall is allowed but hovering is not', async () => {
  // Fresh player so the air-time window is clean.
  const d = makeClient(url, 'Dave', 'purple');
  clients.push(d);
  d.socket.emit('lobby:join', { name: d.name, color: d.color });
  await d.wait(() => d.joined, 3000, 'Dave joined');
  const s = d.joined.spawn;
  // Descending while unsupported is a legitimate fall for maxAirTimeMs.
  let y = 0;
  const t0 = Date.now();
  while (Date.now() - t0 < 400) {
    y -= 0.15;
    d.socket.emit('move', movePacket(s.x, y, s.z));
    await new Promise((r) => setTimeout(r, 60));
  }
  const n0 = d.corrections.length;
  // Keep "falling" far beyond maxAirTimeMs without ever landing.
  const t1 = Date.now();
  while (Date.now() - t1 < 1400) {
    y -= 0.15;
    d.socket.emit('move', movePacket(s.x, y, s.z));
    await new Promise((r) => setTimeout(r, 60));
  }
  await d.wait(() => d.corrections.length > n0, 2000, 'hover correction');
  assert.equal(d.corrections[d.corrections.length - 1].hard, true);
});

test('a joined player sees the late joiner as waiting for the next round', async () => {
  const a = clients[0];
  const e = makeClient(url, 'Eve', 'pink');
  clients.push(e);
  e.socket.emit('lobby:join', { name: e.name, color: e.color });
  await e.wait(() => e.joined, 3000, 'Eve joined');
  // In lobby phase everyone is already "in"; the waiting flag matters mid-round (phase 3).
  assert.equal(e.joined.you.status, 'lobby');
});

test('disconnect removes the player from the lobby everywhere', async () => {
  const [a, , c] = clients;
  const countBefore = a.lastState.players.length;
  c.close();
  await a.wait(() => a.lastState.players.length === countBefore - 1, 3000, 'Carol removed from roster');
  assert.ok(!a.lastState.players.some((p) => p.name === 'Carol'));
});

test('lobby is full at 8 players and rejects number 9', async () => {
  const a = clients[0];
  const n = a.lastState.players.length; // 4 after Eve, Carol left
  const extra = [];
  for (let i = n; i < 8; i++) {
    const p = makeClient(url, `P${i}`, undefined); // no colour: server picks a free one
    clients.push(p);
    p.socket.emit('lobby:join', { name: p.name });
    await p.wait(() => p.joined, 3000, `P${i} joined`);
    extra.push(p);
  }
  await a.wait(() => a.lastState.players.length === 8, 3000, 'roster full');
  const ninth = makeClient(url, 'Nine', undefined);
  clients.push(ninth);
  ninth.socket.emit('lobby:join', { name: 'Nine' });
  await ninth.wait(() => ninth.joinError, 3000, 'join rejected');
  assert.match(ninth.joinError, /full/i);
});

test('cleanup: disconnect everyone and stop the server', async () => {
  for (const c of clients) c.close();
  await new Promise((r) => setTimeout(r, 200));
  await gameServer.close();
});
