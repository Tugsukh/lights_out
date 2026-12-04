/**
 * client/tasks/laser.js — click mirrors to flip them and bounce the laser into
 * the sensor. The server traces the beam and sends its path back.
 */

import { h } from '../taskui.js';

const CELL = 64;

export default {
  id: 'laser',
  instructions: 'Click a mirror to flip it. Bounce the laser (left) into the sensor on the edge.',

  mount(body, view, api) {
    const n = view.size;
    const size = CELL * (n + 2); // one empty ring around the grid for the laser and the sensor
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', `0 0 ${size} ${size}`);
    svg.setAttribute('class', 'laser-svg');
    body.append(h('div', { class: 'laser' }, svg));
    const center = (r, c) => [CELL * (c + 1.5), CELL * (r + 1.5)];
    const el = (tag, attrs) => {
      const e = document.createElementNS(ns, tag);
      for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
      return e;
    };

    function paint(v) {
      svg.replaceChildren();
      // Grid
      svg.append(el('rect', { x: CELL, y: CELL, width: CELL * n, height: CELL * n, class: 'laser-board' }));
      for (let i = 1; i < n; i++) {
        svg.append(el('line', { x1: CELL * (i + 1), y1: CELL, x2: CELL * (i + 1), y2: CELL * (n + 1), class: 'laser-grid' }));
        svg.append(el('line', { x1: CELL, y1: CELL * (i + 1), x2: CELL * (n + 1), y2: CELL * (i + 1), class: 'laser-grid' }));
      }
      // Laser emitter on the left, sensor on the edge
      const [, ly] = center(v.row, -1);
      svg.append(el('rect', { x: CELL * 0.25, y: ly - 14, width: CELL * 0.7, height: 28, rx: 4, class: 'laser-emitter' }));
      const [sx, sy] = center(v.sensor.r, v.sensor.c);
      const hit = v.exit && v.exit.r === v.sensor.r && v.exit.c === v.sensor.c;
      svg.append(el('circle', { cx: sx, cy: sy, r: 16, class: `laser-sensor ${hit ? 'hit' : ''}` }));
      // Beam: from the emitter through the traced cells to where it leaves the grid
      const pts = [[CELL * 0.95, ly], ...v.beam.map(([r, c]) => center(r, c))];
      if (v.exit) pts.push(center(v.exit.r, v.exit.c));
      svg.append(el('polyline', { points: pts.map((p) => p.join(',')).join(' '), class: 'laser-beam' }));
      // Mirrors (clickable)
      v.mirrors.forEach((m, i) => {
        const [cx, cy] = center(m.r, m.c);
        const g = el('g', { class: 'laser-mirror', tabindex: 0, role: 'button', 'aria-label': `Mirror ${i + 1}` });
        g.append(el('rect', { x: cx - CELL / 2 + 3, y: cy - CELL / 2 + 3, width: CELL - 6, height: CELL - 6, class: 'laser-hit' }));
        const d = CELL * 0.36;
        g.append(el('line', m.o === '/' ? { x1: cx - d, y1: cy + d, x2: cx + d, y2: cy - d } : { x1: cx - d, y1: cy - d, x2: cx + d, y2: cy + d }));
        g.addEventListener('click', () => api.send({ mirror: i }));
        g.addEventListener('keydown', (e) => e.key === 'Enter' && api.send({ mirror: i }));
        svg.append(g);
      });
    }
    paint(view);
    return { update: (v) => v && paint(v) };
  },
};
