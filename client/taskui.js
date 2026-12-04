/**
 * client/taskui.js
 * ----------------
 * The task window. The server decides everything (which task, right or wrong,
 * done); this file only shows the window, mounts the matching module from
 * client/tasks/ and forwards the player's answers.
 *
 * Every client task module has the same interface:
 *   id            same id as the server module in server/tasks/
 *   instructions  one line shown under the title (string, or function(view))
 *   mount(body, view, api) -> { update(view, result), destroy() }
 *       body   the empty <div> to draw into
 *       view   the data the server sent (never the solution)
 *       api    { send(answer), feedback(text, kind) }
 *       update is called with every server reply: result = { status, feedback, penaltyMs }
 */

import titration from './tasks/titration.js';
import circuit from './tasks/circuit.js';
import laser from './tasks/laser.js';
import microscope from './tasks/microscope.js';
import dna from './tasks/dna.js';
import elements from './tasks/elements.js';
import pressure from './tasks/pressure.js';
import scope from './tasks/scope.js';
import { STATIONS } from '/shared/map.js';

const MODULES = { titration, circuit, laser, microscope, dna, elements, pressure, scope };

export function createTaskUi({ onAnswer, onCancel, sounds }) {
  const $ = (id) => document.getElementById(id);
  const el = {
    root: $('task-overlay'),
    station: $('task-station'),
    title: $('task-title'),
    instructions: $('task-instructions'),
    body: $('task-body'),
    feedback: $('task-feedback'),
    cancel: $('task-cancel'),
  };
  let current = null; // { station, type, instance }
  let feedbackTimer = null;

  el.cancel.addEventListener('click', () => onCancel());

  function feedback(text, kind = '') {
    clearTimeout(feedbackTimer);
    el.feedback.textContent = text || '';
    el.feedback.className = `task-feedback ${kind}`;
    if (text) feedbackTimer = setTimeout(() => (el.feedback.textContent = ''), 2600);
  }

  return {
    get open() {
      return !!current;
    },
    get station() {
      return current?.station ?? null;
    },

    /** Server said: task:open { station, type, title, view }. */
    show(msg) {
      this.hide();
      const mod = MODULES[msg.type];
      if (!mod) {
        console.warn('Unknown task type', msg.type);
        onCancel();
        return;
      }
      const st = STATIONS.find((s) => s.id === msg.station);
      el.station.textContent = st ? st.name : msg.station;
      el.title.textContent = msg.title;
      el.instructions.textContent = typeof mod.instructions === 'function' ? mod.instructions(msg.view) : mod.instructions;
      el.body.replaceChildren();
      feedback('');
      const api = {
        send: (answer) => {
          sounds?.click();
          onAnswer(msg.station, answer);
        },
        feedback,
      };
      current = { station: msg.station, type: msg.type, instance: mod.mount(el.body, msg.view, api) };
      el.root.classList.remove('hidden');
    },

    /** Server said: task:update { status, feedback, view, penaltyMs }. */
    update(msg) {
      if (!current || msg.station !== current.station) return;
      if (msg.status === 'wrong') sounds?.wrong();
      else if (msg.status === 'ok') sounds?.right();
      if (msg.feedback) feedback(msg.feedback, msg.status === 'wrong' || msg.status === 'blocked' ? 'bad' : 'ok');
      current.instance.update?.(msg.view, msg);
    },

    hide() {
      if (current) current.instance.destroy?.();
      current = null;
      el.body.replaceChildren();
      el.root.classList.add('hidden');
    },
  };
}

/** Small DOM helper used by the task modules: h('div', { class: 'x', onclick }, child, ...). */
export function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (k === 'class') node.className = v;
    else if (k === 'style') Object.assign(node.style, v);
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (k.startsWith('--')) node.style.setProperty(k, v);
    else if (v !== undefined && v !== null && v !== false) node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c !== null && c !== undefined) node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return node;
}

/** Progress pips: total steps, `done` finished, the next one highlighted. */
export function progress(done, total) {
  const wrap = h('div', { class: 'task-progress' });
  for (let i = 0; i < total; i++) wrap.append(h('i', { class: i < done ? 'done' : i === done ? 'now' : '' }));
  return wrap;
}
