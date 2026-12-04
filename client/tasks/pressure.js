/**
 * client/tasks/pressure.js — open and close four valves until the pressure
 * needle sits in the green band, then lock it.
 */

import { h } from '../taskui.js';

export default {
  id: 'pressure',
  instructions: 'Each valve pushes the pressure up or down. Find a combination that puts the needle in the green band, then lock it.',

  mount(body, view, api) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 240 140');
    svg.setAttribute('class', 'gauge');
    const el = (tag, attrs) => {
      const e = document.createElementNS(ns, tag);
      for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
      return e;
    };
    // Angle for a pressure 0..100 on a half circle (left = 0, right = 100).
    const pt = (p, r) => {
      const a = Math.PI * (1 - Math.max(0, Math.min(100, p)) / 100);
      return [120 + Math.cos(a) * r, 120 - Math.sin(a) * r];
    };
    const arc = (p0, p1, r) => {
      const [x0, y0] = pt(p0, r);
      const [x1, y1] = pt(p1, r);
      return `M${x0},${y0} A${r},${r} 0 0 1 ${x1},${y1}`;
    };
    svg.append(el('path', { d: arc(0, 100, 96), class: 'gauge-track' }));
    svg.append(el('path', { d: arc(view.band[0], view.band[1], 96), class: 'gauge-band' }));
    for (let p = 0; p <= 100; p += 10) {
      const [x0, y0] = pt(p, 84);
      const [x1, y1] = pt(p, 96);
      svg.append(el('line', { x1: x0, y1: y0, x2: x1, y2: y1, class: 'gauge-tick' }));
    }
    const needle = el('line', { x1: 120, y1: 120, x2: 120, y2: 30, class: 'gauge-needle' });
    svg.append(needle, el('circle', { cx: 120, cy: 120, r: 7, class: 'gauge-hub' }));
    const value = h('div', { class: 'gauge-value' });
    const valves = view.open.map((_, i) => h('button', { class: 'valve', onclick: () => api.send({ valve: i }) }, h('span', { class: 'wheel' }), `Valve ${i + 1}`));
    body.append(h('div', { class: 'pressure' }, svg, value, h('div', { class: 'valves' }, valves), h('div', { class: 'btn-row center' }, h('button', { class: 'btn btn-primary', onclick: () => api.send({ action: 'lock' }) }, 'Lock pressure'))));
    function paint(v) {
      const [x, y] = pt(v.pressure, 84);
      needle.setAttribute('x2', x);
      needle.setAttribute('y2', y);
      const ok = v.pressure >= v.band[0] && v.pressure <= v.band[1];
      value.textContent = `${v.pressure} kPa`;
      value.classList.toggle('ok', ok);
      valves.forEach((b, i) => b.classList.toggle('open', v.open[i]));
    }
    paint(view);
    return { update: (v) => v && paint(v) };
  },
};
