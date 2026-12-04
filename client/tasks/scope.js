/**
 * client/tasks/scope.js — oscilloscope: turn the frequency and amplitude knobs
 * until your wave lies on the target wave, then press Match.
 */

import { h } from '../taskui.js';

export default {
  id: 'scope',
  instructions: 'Turn the knobs until your bright wave lies exactly on the faint target wave, then press Match.',

  mount(body, view, api) {
    const canvas = h('canvas', { class: 'osc', width: 480, height: 220 });
    const ctx = canvas.getContext('2d');
    let state = view;
    let t = 0;
    let raf = 0;
    const knob = (label, key, min, max) => {
      const out = h('span', { class: 'knob-value' });
      const set = (d) => {
        const v = Math.max(min, Math.min(max, state[key] + d));
        if (v === state[key]) return;
        state = { ...state, [key]: v };
        api.send({ freq: state.freq, amp: state.amp });
        paintKnobs();
      };
      const row = h('div', { class: 'knob' }, h('span', {}, label), h('button', { class: 'btn btn-small', onclick: () => set(-1), 'aria-label': `${label} down` }, '−'), out, h('button', { class: 'btn btn-small', onclick: () => set(1), 'aria-label': `${label} up` }, '+'));
      row.out = out;
      row.key = key;
      return row;
    };
    const knobs = [knob('Frequency', 'freq', 1, 6), knob('Amplitude', 'amp', 1, 5)];
    function paintKnobs() {
      for (const k of knobs) k.out.textContent = String(state[k.key]);
    }
    body.append(h('div', { class: 'oscilloscope' }, canvas, h('div', { class: 'knobs' }, knobs), h('div', { class: 'btn-row center' }, h('button', { class: 'btn btn-primary', onclick: () => api.send({ action: 'match' }) }, 'Match'))));
    paintKnobs();

    function wave(freq, amp, color, width, glow) {
      const W = canvas.width;
      const H = canvas.height;
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.shadowColor = color;
      ctx.shadowBlur = glow;
      ctx.beginPath();
      for (let x = 0; x <= W; x += 3) {
        const y = H / 2 - Math.sin((x / W) * Math.PI * 2 * freq + t) * amp * (H / 12);
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.shadowBlur = 0;
    }
    function frame() {
      const W = canvas.width;
      const H = canvas.height;
      ctx.fillStyle = '#04140c';
      ctx.fillRect(0, 0, W, H);
      ctx.strokeStyle = 'rgba(80, 255, 160, 0.12)';
      ctx.lineWidth = 1;
      for (let x = 0; x <= W; x += W / 10) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, H);
        ctx.stroke();
      }
      for (let y = 0; y <= H; y += H / 6) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(W, y);
        ctx.stroke();
      }
      wave(state.target.freq, state.target.amp, 'rgba(120, 255, 180, 0.35)', 6, 0);
      wave(state.freq, state.amp, '#7dffb0', 2.5, 12);
      t += 0.04;
      raf = requestAnimationFrame(frame);
    }
    frame();
    return {
      update(v) {
        if (v) state = v;
        paintKnobs();
      },
      destroy() {
        cancelAnimationFrame(raf);
      },
    };
  },
};
