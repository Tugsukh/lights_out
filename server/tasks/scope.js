/**
 * Match the wave: an oscilloscope shows a target wave. Turn the frequency and
 * amplitude knobs until your wave lies exactly on it, then press "Match".
 * Input: { freq: 1..6, amp: 1..5 } (knob turns) or { action: 'match' }
 */

export default {
  id: 'scope',
  title: 'Match the wave',

  create({ rng }) {
    let freq = 1 + rng.int(6);
    let amp = 1 + rng.int(5);
    const tf = 1 + rng.int(6);
    const ta = 1 + rng.int(5);
    if (freq === tf && amp === ta) freq = (freq % 6) + 1;
    return { freq, amp, tf, ta };
  },

  view(s) {
    return { freq: s.freq, amp: s.amp, target: { freq: s.tf, amp: s.ta } };
  },

  answer(s, input) {
    if (input?.action === 'match') {
      if (s.freq === s.tf && s.amp === s.ta) return { status: 'done', feedback: 'Signal locked.', view: this.view(s) };
      return { status: 'wrong', feedback: 'The waves do not line up yet.', view: this.view(s), penaltyMs: 700 };
    }
    const f = Math.round(Number(input?.freq));
    const a = Math.round(Number(input?.amp));
    if (f >= 1 && f <= 6) s.freq = f;
    if (a >= 1 && a <= 5) s.amp = a;
    return { status: 'ok', feedback: '', view: this.view(s) };
  },
};
