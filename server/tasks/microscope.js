/**
 * Microscope: turn the focus knob until the specimen is sharp (the server says
 * how blurry it is), then say what you see: a plant cell, an animal cell or a
 * bacterium. A wrong guess brings a new slide.
 * Input: { focus: 0..100 } or { choice: 'plant' | 'animal' | 'bacterium' }
 */

const KINDS = ['plant', 'animal', 'bacterium'];
const SHARP = 4; // within this many focus steps the image is sharp
/** A focus target well away from where the knob starts (50). */
const newTarget = (rng) => (rng() < 0.5 ? 8 + rng.int(28) : 65 + rng.int(28));

export default {
  id: 'microscope',
  title: 'Microscope',

  create({ rng }) {
    return { rng, kind: rng.pick(KINDS), target: newTarget(rng), focus: 50, seed: rng.int(1e6) };
  },

  view(s) {
    const blur = Math.abs(s.focus - s.target);
    const sharp = blur <= SHARP;
    // The kind of cell is only sent once the image is in focus.
    return { focus: s.focus, blur: Math.min(40, blur), sharp, kind: sharp ? s.kind : null, seed: s.seed, kinds: KINDS };
  },

  answer(s, input) {
    if (input?.focus !== undefined) {
      const f = Math.round(Number(input.focus));
      if (Number.isFinite(f)) s.focus = Math.max(0, Math.min(100, f));
      return { status: 'ok', feedback: '', view: this.view(s) };
    }
    if (!KINDS.includes(input?.choice)) return { status: 'wrong', feedback: '' };
    if (Math.abs(s.focus - s.target) > SHARP) return { status: 'wrong', feedback: 'Focus first: you cannot tell what it is yet.', view: this.view(s) };
    if (input.choice === s.kind) return { status: 'done', feedback: `Yes, a ${s.kind === 'bacterium' ? 'bacterium' : `${s.kind} cell`}.`, view: this.view(s) };
    s.kind = s.rng.pick(KINDS);
    s.target = newTarget(s.rng);
    s.seed = s.rng.int(1e6);
    return { status: 'wrong', feedback: 'Wrong. A new slide is in: focus again.', view: this.view(s), penaltyMs: 1200 };
  },
};
