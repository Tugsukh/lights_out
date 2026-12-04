/**
 * Boiler pressure: four valves each push the pressure up or down by a fixed
 * amount (the gauge shows the result of every turn). Find a combination that
 * puts the needle in the green band, then lock it.
 * Input: { valve: index } or { action: 'lock' }
 */

const BAND = [45, 55];

export default {
  id: 'pressure',
  title: 'Boiler pressure',

  create({ rng }) {
    for (;;) {
      const base = 20 + rng.int(61); // 20..80
      const effects = rng.shuffle([+(10 + rng.int(16)), +(5 + rng.int(10)), -(10 + rng.int(16)), -(5 + rng.int(10))]);
      // There must be at least one solution, and the start must be outside the band.
      let solvable = false;
      for (let m = 0; m < 16; m++) {
        const p = base + effects.reduce((a, e, i) => a + (m & (1 << i) ? e : 0), 0);
        if (p >= BAND[0] && p <= BAND[1]) solvable = true;
      }
      if (!solvable || (base >= BAND[0] && base <= BAND[1])) continue;
      return { base, effects, open: [false, false, false, false] };
    }
  },

  pressure(s) {
    return s.base + s.effects.reduce((a, e, i) => a + (s.open[i] ? e : 0), 0);
  },

  view(s) {
    return { pressure: this.pressure(s), open: s.open, band: BAND };
  },

  answer(s, input) {
    if (input?.action === 'lock') {
      const p = this.pressure(s);
      if (p >= BAND[0] && p <= BAND[1]) return { status: 'done', feedback: 'Pressure stable.', view: this.view(s) };
      return { status: 'wrong', feedback: p > BAND[1] ? 'Too high: the safety valve hisses.' : 'Too low: the boiler is going cold.', view: this.view(s), penaltyMs: 800 };
    }
    const i = Number(input?.valve);
    if (!Number.isInteger(i) || i < 0 || i >= s.open.length) return { status: 'wrong', feedback: '' };
    s.open[i] = !s.open[i];
    return { status: 'ok', feedback: '', view: this.view(s) };
  },
};
