/**
 * Element lock: a note pinned up in another room names three elements. The
 * code is their atomic numbers, in order; the periodic table is in the task
 * window. The server picks the elements when the round starts (see
 * assignStations in server/game.js) and the note is drawn in the 3D world.
 * Input: { numbers: [n1, n2, n3] }
 */

import { CONFIG } from '../../shared/config.js';
import { ELEMENTS } from '../../shared/elements.js';

/** Three different elements for one note. */
export function pickElements(rng) {
  return rng.shuffle(ELEMENTS).slice(0, 3);
}

export default {
  id: 'elements',
  title: 'Element lock',
  needsNote: true,

  create({ note }) {
    return { numbers: note.numbers, noteRoom: note.room };
  },

  view(s) {
    return { count: s.numbers.length, noteRoom: s.noteRoom };
  },

  answer(s, input) {
    const typed = Array.isArray(input?.numbers) ? input.numbers.map((n) => Number(n)) : [];
    if (typed.length !== s.numbers.length || typed.some((n) => !Number.isInteger(n))) return { status: 'wrong', feedback: 'Fill in all three atomic numbers.' };
    if (typed.every((n, i) => n === s.numbers[i])) return { status: 'done', feedback: 'Unlocked.', view: this.view(s) };
    return { status: 'wrong', feedback: 'Access denied.', view: this.view(s), penaltyMs: CONFIG.tasks.wrongAttemptPenaltyMs };
  },
};
