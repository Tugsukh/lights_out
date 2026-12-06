/**
 * Power cuts (server/game.js updatePower): one wing at a time goes dark during
 * the seeking phase, comes back by itself, or early when a hider stays at its
 * fuse box for CONFIG.power.fixSec.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { Game } from '../server/game.js';
import { CONFIG } from '../shared/config.js';
import { WINGS, fuseFront, wingAt } from '../shared/map.js';

function startedGame() {
  const g = new Game(); // no io attached: emits go nowhere
  g.join('a', 'Ann', 'blue');
  g.join('b', 'Bob', 'red');
  g.join('c', 'Cid', 'green');
  for (const id of ['a', 'b', 'c']) g.setReady(id, true);
  const lineup = g.ordered();
  g.beginRound(lineup, 'a');
  return g;
}

test('every wing has a fuse box, standing room in front of it, inside its own wing', () => {
  assert.equal(WINGS.length, 3);
  for (const w of WINGS) {
    const f = fuseFront(w);
    assert.equal(wingAt(w.fuse.x + w.fuse.face[0] * 0.01).id, w.id, `${w.id} fuse box lies in its wing`);
    assert.ok(Number.isFinite(f.x) && Number.isFinite(f.z));
  }
});

test('power cuts: one wing goes dark during seeking, then comes back by itself', () => {
  const g = startedGame();
  const C = CONFIG.power;
  let now = g.round.hideEndsAt;
  g.updateRound(now); // seeking starts
  assert.equal(g.phase, 'seeking');
  assert.equal(g.snapshot(now).power, null, 'no cut right away');
  now += C.firstCutSec * 1000;
  g.updateRound(now);
  const cut = g.snapshot(now).power;
  assert.ok(cut && WINGS.some((w) => w.id === cut.w), 'a wing went dark');
  now += C.outageSec * 1000;
  g.updateRound(now);
  assert.equal(g.snapshot(now).power, null, 'back on after the outage');
  // The next cut is a different wing.
  now = g.round.power.nextAt;
  g.updateRound(now);
  assert.notEqual(g.snapshot(now).power.w, cut.w);
});

test('power cuts: a hider at the fuse box fixes it early; walking off cancels', () => {
  const g = startedGame();
  const C = CONFIG.power;
  let now = g.round.hideEndsAt;
  g.updateRound(now);
  now += C.firstCutSec * 1000;
  g.updateRound(now);
  const wing = WINGS.find((w) => w.id === g.round.power.wing);
  const hider = g.players.get('b');
  const f = fuseFront(wing);

  // Too far away: refused.
  g.fixPower('b', now);
  assert.equal(g.round.power.fixer, null);
  // The seeker cannot fix it.
  const seeker = g.players.get('a');
  Object.assign(seeker, { x: f.x, y: 0, z: f.z });
  g.fixPower('a', now);
  assert.equal(g.round.power.fixer, null);

  Object.assign(hider, { x: f.x, y: 0, z: f.z });
  g.fixPower('b', now);
  assert.equal(g.round.power.fixer, 'b');
  assert.equal(g.snapshot(now).power.f, 'b', 'everyone sees who is fixing (for the noise)');
  // Walks away half way: cancelled, still dark.
  hider.x += 3;
  g.updateRound(now + 1000);
  assert.equal(g.round.power.fixer, null);
  assert.equal(g.round.power.wing, wing.id);
  // Back, and stays for the whole time: power restored.
  hider.x -= 3;
  now += 2000;
  g.fixPower('b', now);
  g.updateRound(now + C.fixSec * 1000 - 100);
  assert.equal(g.round.power.wing, wing.id, 'not yet');
  g.updateRound(now + C.fixSec * 1000);
  assert.equal(g.round.power.wing, null, 'fixed');
});
