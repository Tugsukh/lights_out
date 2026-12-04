/**
 * client/tasks/circuit.js — pick one or two resistors so the bulb gets exactly
 * the current it needs (R = U / I, resistors in a row add up).
 */

import { h } from '../taskui.js';

export default {
  id: 'circuit',
  instructions: (v) => `The battery gives ${v.voltage} V and the bulb needs exactly ${v.current} A. Put one or two resistors in the circuit (R = U ÷ I; two in a row add up), then close the switch.`,

  mount(body, view, api) {
    const chosen = [];
    const slots = [h('button', { class: 'res-slot' }), h('button', { class: 'res-slot' })];
    slots.forEach((s, i) => s.addEventListener('click', () => {
      chosen.splice(i, 1);
      paint();
    }));
    const bulb = h('div', { class: 'bulb' });
    const total = h('div', { class: 'sub' });
    const parts = h('div', { class: 'res-parts' },
      view.parts.map((ohm) => h('button', {
        class: 'res-part',
        onclick: () => {
          if (chosen.length < 2) chosen.push(ohm);
          paint();
        },
      }, `${ohm} Ω`)),
    );
    const sw = h('button', { class: 'btn btn-primary', onclick: () => api.send({ parts: [...chosen] }) }, 'Close the switch');
    body.append(
      h('div', { class: 'circuit' },
        h('div', { class: 'circuit-loop' },
          h('div', { class: 'battery' }, `${view.voltage} V`),
          h('div', { class: 'wire-line' }),
          slots[0], h('div', { class: 'wire-line short' }), slots[1],
          h('div', { class: 'wire-line' }),
          bulb,
        ),
        total,
        h('div', { class: 'sub' }, 'Resistors in the drawer: click to add, click a slot to take it out.'),
        parts,
        h('div', { class: 'btn-row' }, sw),
      ),
    );
    function paint() {
      slots.forEach((s, i) => {
        s.textContent = chosen[i] !== undefined ? `${chosen[i]} Ω` : 'empty';
        s.classList.toggle('filled', chosen[i] !== undefined);
      });
      const r = chosen.reduce((a, b) => a + b, 0);
      total.textContent = r ? `Total resistance: ${r} Ω` : 'No resistor in the circuit yet.';
    }
    paint();
    return {
      update(v, res) {
        bulb.className = `bulb ${res.status === 'done' ? 'on' : res.status === 'wrong' && /pops/.test(res.feedback) ? 'popped' : ''}`;
      },
    };
  },
};
