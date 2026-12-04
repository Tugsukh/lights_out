/**
 * client/tasks/titration.js — add acid drop by drop until the flask has exactly
 * the target colour, then press Done.
 */

import { h } from '../taskui.js';

export default {
  id: 'titration',
  instructions: 'Add acid one drop at a time. Press Done when the flask matches the target colour exactly. One drop too many and you start again.',

  mount(body, view, api) {
    const liquid = h('div', { class: 'flask-liquid' });
    const flask = h('div', { class: 'flask' }, h('div', { class: 'flask-neck' }), h('div', { class: 'flask-body' }, liquid));
    const target = h('div', { class: 'swatch-big' });
    const count = h('div', { class: 'sub' });
    const drip = h('div', { class: 'drip' });
    const drop = h('button', { class: 'btn btn-primary', onclick: () => api.send({ action: 'drop' }) }, 'Add a drop');
    const done = h('button', { class: 'btn', onclick: () => api.send({ action: 'done' }) }, 'Done');
    body.append(
      h('div', { class: 'titration' },
        h('div', { class: 'burette' }, drip),
        flask,
        h('div', { class: 'titration-side' }, h('div', { class: 'sub' }, 'Target colour'), target, count, h('div', { class: 'btn-row' }, drop, done)),
      ),
    );
    function paint(v) {
      liquid.style.background = v.color;
      liquid.style.boxShadow = `0 0 28px ${v.color}`;
      target.style.background = v.target;
      count.textContent = `${v.drops} drop${v.drops === 1 ? '' : 's'} added`;
    }
    paint(view);
    return {
      update(v) {
        if (!v) return;
        drip.classList.remove('falling');
        void drip.offsetWidth;
        drip.classList.add('falling');
        paint(v);
      },
    };
  },
};
