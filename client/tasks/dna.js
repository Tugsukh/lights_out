/**
 * client/tasks/dna.js — complete the DNA strand: A pairs with T, C with G.
 * Click (or type) the matching base for each position, left to right.
 */

import { h } from '../taskui.js';

const COLORS = { A: '#e5484d', T: '#f5cf3a', C: '#3d8bfd', G: '#46b35c' };

export default {
  id: 'dna',
  instructions: 'Complete the second strand from left to right. A pairs with T, C pairs with G. A wrong base gives a new strand.',

  mount(body, view, api) {
    const top = h('div', { class: 'dna-row' });
    const bottom = h('div', { class: 'dna-row' });
    const buttons = h('div', { class: 'btn-row center' },
      ['A', 'T', 'C', 'G'].map((b) => h('button', { class: 'btn dna-btn', '--c': COLORS[b], onclick: () => api.send({ base: b }) }, b)),
    );
    body.append(h('div', { class: 'dna' }, top, h('div', { class: 'dna-rungs' }), bottom, buttons));
    function paint(v) {
      top.replaceChildren(...v.strand.split('').map((b, i) => h('span', { class: `base ${i === v.pos ? 'now' : ''}`, '--c': COLORS[b] }, b)));
      bottom.replaceChildren(...v.strand.split('').map((_, i) => {
        const b = v.done[i];
        return h('span', { class: `base ${b ? '' : 'empty'}`, '--c': b ? COLORS[b] : 'transparent' }, b || '?');
      }));
    }
    paint(view);
    const onKey = (e) => {
      const k = e.key.toUpperCase();
      if (COLORS[k]) api.send({ base: k });
    };
    window.addEventListener('keydown', onKey);
    return {
      update: (v) => v && paint(v),
      destroy: () => window.removeEventListener('keydown', onKey),
    };
  },
};
