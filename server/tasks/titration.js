/**
 * Titration: add acid one drop at a time until the indicator in the flask has
 * exactly the target colour, then press "Done". One drop too many, or "Done"
 * on the wrong colour, and the flask is emptied: start again.
 * Input: { action: 'drop' } or { action: 'done' }
 */

/** Indicator colour after `d` drops when the end point is at `n` drops (blue -> violet -> pink). */
export function indicatorColor(d, n) {
  const t = Math.min(1, d / n);
  const hue = Math.round(215 + (330 - 215) * t);
  const light = Math.round(46 + 10 * t);
  return `hsl(${hue}, 72%, ${light}%)`;
}

export default {
  id: 'titration',
  title: 'Titration',

  create({ rng }) {
    return { n: 7 + rng.int(7), drops: 0 }; // end point after 7..13 drops
  },

  view(s) {
    return { drops: s.drops, color: indicatorColor(s.drops, s.n), target: indicatorColor(s.n, s.n) };
  },

  answer(s, input) {
    if (input?.action === 'drop') {
      s.drops++;
      if (s.drops > s.n) {
        s.drops = 0;
        return { status: 'wrong', feedback: 'Overshot: the solution turned red. Flask emptied, start again.', view: this.view(s), penaltyMs: 1200 };
      }
      return { status: 'ok', feedback: '', view: this.view(s) };
    }
    if (input?.action === 'done') {
      if (s.drops === s.n) return { status: 'done', feedback: 'End point reached exactly.', view: this.view(s) };
      s.drops = 0;
      return { status: 'wrong', feedback: 'Not the target colour yet. Flask emptied, start again.', view: this.view(s), penaltyMs: 1200 };
    }
    return { status: 'wrong', feedback: '' };
  },
};
