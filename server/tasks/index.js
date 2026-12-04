/**
 * server/tasks/index.js
 * ---------------------
 * Registry of task types. Every type lives in its own file and exports an
 * object with the same interface:
 *
 *   id      short identifier, the same as the client module in client/tasks/
 *   title   name shown on the task window
 *   needsNote  (optional) true: the station gets a note pinned up in another
 *           room (see assignStations in server/game.js)
 *   create(ctx) -> state
 *           A fresh puzzle. ctx = { rng, note } (note is only set for types
 *           with needsNote: { spot, room, names, numbers }).
 *   view(state) -> object
 *           What the client may see. Never contains the solution.
 *   answer(state, input) -> { status, feedback, view?, penaltyMs? }
 *           Check one answer from the player and update the state.
 *           status: 'ok' (correct step, keep going), 'wrong', or 'done' (solved).
 *           penaltyMs: the player cannot answer again for this long.
 *
 * To add a task type: create a file next to this one, import it below, and add
 * a client module with the same id in client/tasks/ (see the README).
 */

import titration from './titration.js';
import circuit from './circuit.js';
import laser from './laser.js';
import microscope from './microscope.js';
import dna from './dna.js';
import elements from './elements.js';
import pressure from './pressure.js';
import scope from './scope.js';

export const TASK_TYPES = { titration, circuit, laser, microscope, dna, elements, pressure, scope };
export const TASK_IDS = Object.keys(TASK_TYPES);

/** Small seeded random generator (mulberry32): rounds can be replayed in tests. */
export function makeRng(seed = Date.now()) {
  let a = seed >>> 0;
  const rng = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  rng.int = (n) => Math.floor(rng() * n); // 0 .. n-1
  rng.pick = (list) => list[rng.int(list.length)];
  rng.shuffle = (list) => {
    const a2 = [...list];
    for (let i = a2.length - 1; i > 0; i--) {
      const j = rng.int(i + 1);
      [a2[i], a2[j]] = [a2[j], a2[i]];
    }
    return a2;
  };
  return rng;
}
