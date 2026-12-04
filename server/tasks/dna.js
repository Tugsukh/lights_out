/**
 * DNA pairing: complete the second strand. A pairs with T, C pairs with G.
 * Click the matching base for each position, left to right. A mistake gives a
 * new strand.
 * Input: { base: 'A' | 'T' | 'C' | 'G' }
 */

const PAIR = { A: 'T', T: 'A', C: 'G', G: 'C' };
const LENGTH = 8;

function strand(rng) {
  let s = '';
  for (let i = 0; i < LENGTH; i++) s += rng.pick(['A', 'T', 'C', 'G']);
  return s;
}

export default {
  id: 'dna',
  title: 'DNA pairing',

  create({ rng }) {
    return { rng, strand: strand(rng), pos: 0 };
  },

  view(s) {
    return { strand: s.strand, done: s.strand.slice(0, s.pos).split('').map((b) => PAIR[b]).join(''), pos: s.pos };
  },

  answer(s, input) {
    const base = String(input?.base || '').toUpperCase();
    if (!PAIR[base]) return { status: 'wrong', feedback: '' };
    if (base !== PAIR[s.strand[s.pos]]) {
      s.strand = strand(s.rng);
      s.pos = 0;
      return { status: 'wrong', feedback: 'Wrong pair. New strand.', view: this.view(s), penaltyMs: 900 };
    }
    s.pos++;
    if (s.pos === LENGTH) return { status: 'done', feedback: 'Strand complete.', view: this.view(s) };
    return { status: 'ok', feedback: '', view: this.view(s) };
  },
};
