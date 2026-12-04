/**
 * client/tasks/elements.js — the code is the atomic numbers of the three
 * elements named on a note pinned up in another room.
 */

import { h } from '../taskui.js';
import { ELEMENTS } from '/shared/elements.js';

export default {
  id: 'elements',
  instructions: (v) => `A note in the ${v.noteRoom} names three elements. Enter their atomic numbers in the same order. The table below has them all.`,

  mount(body, view, api) {
    const inputs = [];
    for (let i = 0; i < view.count; i++) {
      inputs.push(h('input', { type: 'text', inputmode: 'numeric', maxlength: 2, class: 'el-input', 'aria-label': `Element ${i + 1}` }));
    }
    inputs.forEach((inp, i) => inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') submit();
      else if (/^[0-9]$/.test(e.key) && inp.value.length >= 1 && i < inputs.length - 1) setTimeout(() => inputs[i + 1].focus(), 0);
    }));
    const submit = () => api.send({ numbers: inputs.map((i) => i.value.trim()) });
    const table = h('div', { class: 'ptable' },
      ELEMENTS.map((e) => h('div', { class: 'pcell' }, h('span', { class: 'pnum' }, String(e.n)), h('b', {}, e.symbol), h('span', { class: 'pname' }, e.name))),
    );
    body.append(
      h('div', { class: 'elements' },
        h('div', { class: 'el-inputs' }, inputs, h('button', { class: 'btn btn-primary', onclick: submit }, 'Unlock')),
        table,
      ),
    );
    setTimeout(() => inputs[0].focus(), 30);
    return {
      update(v, res) {
        if (res.status === 'wrong' && res.penaltyMs) {
          for (const i of inputs) i.value = '';
          inputs[0].focus();
        }
      },
    };
  },
};
