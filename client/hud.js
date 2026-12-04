/**
 * client/hud.js
 * -------------
 * The in-game HUD: role, round clock, objectives, stamina bar, the "press E"
 * prompt, big centre alerts and small toast notifications.
 *
 * Functions are called every frame, so text is only written to the DOM when it
 * actually changed.
 */

import { formatClock } from '/shared/config.js';

export function createHud() {
  const $ = (id) => document.getElementById(id);
  const el = {
    hud: $('hud'),
    role: $('role-chip'),
    phaseLabel: $('phase-label'),
    timer: $('timer'),
    objMain: $('objective-main'),
    objSub: $('objective-sub'),
    crosshair: $('crosshair'),
    prompt: $('prompt'),
    promptText: $('prompt-text'),
    stamina: $('stamina-bar'),
    stance: $('stance-label'),
    hint: $('hud-hint'),
    alert: $('alert'),
    alertTitle: $('alert-title'),
    alertSub: $('alert-sub'),
    toasts: $('toasts'),
    spectator: $('spectator'),
    specName: $('spectator-name'),
    specStatus: $('spectator-status'),
    vignette: $('vignette'),
    stats: $('stats'),
  };
  let statsOn = false;
  let statFrames = 0;
  let statTime = 0;
  let statWorst = 0;

  const last = new Map(); // node -> last text written
  const setText = (node, text) => {
    text = String(text);
    if (last.get(node) !== text) {
      last.set(node, text);
      node.textContent = text;
    }
  };

  let alertTimer = null;
  let staminaState = '';

  return {
    show(on) {
      el.hud.classList.toggle('hidden', !on);
    },

    setRole(text, color) {
      setText(el.role, text);
      if (color && el.role.style.color !== color) {
        el.role.style.color = color;
        el.role.style.borderColor = color;
      } else if (!color) {
        el.role.style.color = '';
        el.role.style.borderColor = '';
      }
    },

    /** label: HIDE / SEEK / LOBBY. seconds: time left, or null to show a dash. */
    setClock(label, seconds, urgent = false) {
      setText(el.phaseLabel, label);
      setText(el.timer, seconds === null ? '--:--' : formatClock(seconds));
      el.timer.classList.toggle('urgent', urgent);
    },

    setObjective(main, sub = '') {
      setText(el.objMain, main);
      setText(el.objSub, sub);
    },

    /** fraction: 0..1. stance: '', 'CROUCH' or 'SPRINT'. */
    setStamina(fraction, tired, stance) {
      el.stamina.style.width = `${Math.round(Math.max(0, Math.min(1, fraction)) * 100)}%`;
      const state = tired ? 'tired' : 'ok';
      if (state !== staminaState) {
        staminaState = state;
        el.stamina.classList.toggle('tired', tired);
      }
      setText(el.stance, tired ? 'EXHAUSTED' : stance);
    },

    setHint(text) {
      setText(el.hint, text);
    },

    /** The crosshair grows and turns gold when something is in reach. */
    setCanUse(canUse) {
      el.crosshair.classList.toggle('can-use', canUse);
    },

    setPrompt(text) {
      const has = !!text;
      el.prompt.classList.toggle('hidden', !has);
      if (has) setText(el.promptText, text);
    },

    setCrosshairVisible(on) {
      el.crosshair.classList.toggle('hidden-x', !on);
    },

    /** Big banner in the upper middle of the screen. kind: info | ok | danger */
    alert(title, sub = '', kind = 'info', ms = 2600) {
      clearTimeout(alertTimer);
      setText(el.alertTitle, title);
      setText(el.alertSub, sub);
      el.alert.className = `alert ${kind}`;
      alertTimer = setTimeout(() => el.alert.classList.add('hidden'), ms);
    },

    clearAlert() {
      clearTimeout(alertTimer);
      el.alert.classList.add('hidden');
    },

    /** Small message sliding in at the top right. kind: info | ok | danger */
    toast(text, kind = 'info', ms = 3800) {
      const node = document.createElement('div');
      node.className = `toast ${kind}`;
      node.textContent = text;
      el.toasts.appendChild(node);
      while (el.toasts.children.length > 4) el.toasts.firstChild.remove();
      setTimeout(() => node.remove(), ms);
    },

    /** F3 counter: frames per second, slowest frame, ping and graphics level. */
    setStats(on) {
      statsOn = on;
      el.stats.classList.toggle('hidden', !on);
    },

    updateStats(dt, rtt, quality) {
      if (!statsOn) return;
      statFrames++;
      statTime += dt;
      statWorst = Math.max(statWorst, dt);
      if (statTime < 0.5) return;
      const fps = Math.round(statFrames / statTime);
      el.stats.textContent = fps + ' FPS · worst ' + Math.round(statWorst * 1000) + ' ms · ping ' + Math.round(rtt) + ' ms · ' + quality;
      el.stats.classList.toggle('bad', fps < 45);
      statFrames = 0;
      statTime = 0;
      statWorst = 0;
    },

    /** Red pulse at the screen edges while the seeker is close (0 = off .. 1 = right next to you). */
    setVignette(k) {
      const pulse = k > 0 ? k * (0.75 + 0.25 * Math.sin(performance.now() / 140)) : 0;
      el.vignette.style.opacity = pulse.toFixed(3);
    },

    setSpectator(on, name, statusText) {
      el.spectator.classList.toggle('hidden', !on);
      if (on) {
        setText(el.specName, name);
        setText(el.specStatus, statusText);
      }
    },
  };
}
