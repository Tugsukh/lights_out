/**
 * client/tasks/microscope.js — turn the focus knob until the slide is sharp,
 * then say what kind of cell it is. The server reports how blurry the image is
 * and only tells the kind of cell once it is in focus.
 */

import { h } from '../taskui.js';

/** Small seeded random numbers, so a slide looks the same while you focus. */
function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

/** Draw a slide: plant cells (boxy, green dots), animal cells (round), bacteria (rods), or vague blobs. */
function drawSlide(ctx, kind, seed) {
  const W = ctx.canvas.width;
  const r = rng(seed);
  ctx.fillStyle = '#e9e4d2';
  ctx.fillRect(0, 0, W, W);
  if (kind === 'plant') {
    const n = 5;
    const s = W / n;
    for (let i = -1; i <= n; i++) {
      for (let j = -1; j <= n; j++) {
        const x = i * s + (j % 2) * s * 0.3 + r() * 6;
        const y = j * s + r() * 6;
        ctx.fillStyle = '#c8dca0';
        ctx.strokeStyle = '#4f7a2a';
        ctx.lineWidth = 5;
        ctx.fillRect(x + 3, y + 3, s - 6, s - 6);
        ctx.strokeRect(x + 3, y + 3, s - 6, s - 6);
        for (let k = 0; k < 6; k++) {
          ctx.fillStyle = '#3f8f2c';
          ctx.beginPath();
          ctx.ellipse(x + 10 + r() * (s - 20), y + 10 + r() * (s - 20), 5, 3, r() * 3, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = '#8a6a9a';
        ctx.beginPath();
        ctx.arc(x + s * 0.35 + r() * 10, y + s * 0.4 + r() * 10, 7, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else if (kind === 'animal') {
    for (let k = 0; k < 9; k++) {
      const x = r() * W;
      const y = r() * W;
      const rad = 34 + r() * 18;
      ctx.fillStyle = 'rgba(240, 190, 200, 0.85)';
      ctx.strokeStyle = '#b05a72';
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let a = 0; a <= Math.PI * 2 + 0.01; a += 0.4) {
        const rr = rad * (0.85 + r() * 0.3);
        ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#6b3a8a';
      ctx.beginPath();
      ctx.arc(x + r() * 8 - 4, y + r() * 8 - 4, rad * 0.28, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (kind === 'bacterium') {
    for (let k = 0; k < 26; k++) {
      const x = r() * W;
      const y = r() * W;
      const a = r() * Math.PI;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(a);
      ctx.fillStyle = '#7fae5a';
      ctx.strokeStyle = '#3e6a28';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(-18, -6, 36, 12, 6);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(18, 0);
      ctx.bezierCurveTo(26, -6, 30, 6, 38, 0);
      ctx.stroke();
      ctx.restore();
    }
  } else {
    for (let k = 0; k < 14; k++) {
      ctx.fillStyle = `rgba(150, 140, 120, ${0.25 + r() * 0.3})`;
      ctx.beginPath();
      ctx.arc(r() * W, r() * W, 20 + r() * 30, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

export default {
  id: 'microscope',
  instructions: 'Turn the focus knob until the slide is sharp, then say what you see.',

  mount(body, view, api) {
    const canvas = h('canvas', { class: 'scope-view', width: 320, height: 320 });
    const ctx = canvas.getContext('2d');
    const knob = h('input', { type: 'range', min: 0, max: 100, step: 1, value: view.focus, 'aria-label': 'Focus' });
    let pending = null;
    knob.addEventListener('input', () => {
      // Throttled: the server answers with how sharp the image is.
      clearTimeout(pending);
      pending = setTimeout(() => api.send({ focus: Number(knob.value) }), 130);
    });
    const choices = h('div', { class: 'btn-row center' },
      view.kinds.map((k) => h('button', { class: 'btn', 'data-kind': k, onclick: () => api.send({ choice: k }) }, k === 'bacterium' ? 'Bacterium' : `${k[0].toUpperCase()}${k.slice(1)} cell`)),
    );
    body.append(h('div', { class: 'microscope' }, h('div', { class: 'eyepiece' }, canvas), h('label', { class: 'focus-row' }, 'Focus', knob), choices));
    let last = null;
    function paint(v) {
      const key = `${v.kind}|${v.seed}`;
      if (key !== last) {
        drawSlide(ctx, v.kind, v.seed);
        last = key;
      }
      canvas.style.filter = `blur(${(v.blur * 0.35).toFixed(1)}px)`;
      for (const b of choices.querySelectorAll('button')) b.disabled = !v.sharp;
    }
    paint(view);
    return {
      update(v) {
        if (v) paint(v);
      },
      destroy() {
        clearTimeout(pending);
      },
    };
  },
};
