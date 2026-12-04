/**
 * Light the bulb: the battery voltage and the current the bulb needs are given.
 * Put one or two resistors in the circuit so that the total resistance is
 * exactly right (Ohm's law: R = U / I; resistors in a row add up).
 * Input: { parts: [ohms, ohms?] }
 */

const PARTS = [2, 3, 4, 6, 8, 10, 12, 15, 20, 24, 30];
const CURRENTS = [0.25, 0.5, 1, 1.5, 2];
const VOLTAGES = [6, 9, 12, 18, 24];

export default {
  id: 'circuit',
  title: 'Light the bulb',

  create({ rng }) {
    // Pick a voltage and current whose resistance can be built from 1 or 2 parts.
    for (;;) {
      const u = rng.pick(VOLTAGES);
      const i = rng.pick(CURRENTS);
      const r = u / i;
      if (!Number.isInteger(r) || r < 4 || r > 50) continue;
      const pairs = [];
      for (const a of PARTS) for (const b of PARTS) if (a <= b && a + b === r) pairs.push([a, b]);
      if (PARTS.includes(r) && pairs.length === 0) continue; // must need two parts: more interesting
      if (pairs.length === 0) continue;
      return { u, i, r };
    }
  },

  view(s) {
    return { voltage: s.u, current: s.i, parts: PARTS };
  },

  answer(s, input) {
    const parts = Array.isArray(input?.parts) ? input.parts.map(Number).filter((p) => PARTS.includes(p)).slice(0, 2) : [];
    if (parts.length === 0) return { status: 'wrong', feedback: 'Put at least one resistor in the circuit.' };
    const total = parts.reduce((a, b) => a + b, 0);
    if (total === s.r) return { status: 'done', feedback: `${total} Ω: the bulb glows steadily.`, view: this.view(s) };
    const flowing = s.u / total;
    const feedback = flowing > s.i ? `${total} Ω lets ${flowing.toFixed(2)} A through: the bulb pops!` : `${total} Ω lets only ${flowing.toFixed(2)} A through: the bulb stays dark.`;
    return { status: 'wrong', feedback, view: this.view(s), penaltyMs: 900 };
  },
};
