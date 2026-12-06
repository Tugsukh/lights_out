/**
 * client/touch.js
 * ---------------
 * Phone and tablet controls. Phones have no mouse to capture and no keyboard,
 * so in touch mode:
 *
 *   - left half of the screen: a joystick that appears under your thumb.
 *     Push it all the way out to sprint.
 *   - right half: drag to look around
 *   - buttons on the right: USE (E: stations, lockers, fuse boxes, next player),
 *     CATCH (seeker), CROUCH (toggle), and ◀ (Q: previous player) while watching
 *   - ❚❚ at the top: pause (the same as Esc on a computer: back to the lobby panel)
 *
 * "Playing" (game.locked) is switched on by a tap instead of pointer lock.
 * Touch mode is on for touch-first devices, or forced with ?touch=1 / ?touch=0.
 */

const JOY_RADIUS = 60; // px the stick can move from its centre
const SPRINT_AT = 0.92; // pushed this far out = sprint
const DEADZONE = 0.18;
// Look acceleration: a drag faster than LOOK_ACCEL_FROM px/ms turns more per pixel,
// up to 1 + LOOK_ACCEL * LOOK_ACCEL_MAX_SPEED times (2.2x) for a quick swipe.
const LOOK_ACCEL = 0.8;
const LOOK_ACCEL_FROM = 0.15;
const LOOK_ACCEL_MAX_SPEED = 1.5;

export function isTouchDevice() {
  const forced = new URLSearchParams(location.search).get('touch');
  if (forced === '1') return true;
  if (forced === '0') return false;
  return window.matchMedia?.('(pointer: coarse)').matches && navigator.maxTouchPoints > 0;
}

/**
 * handlers: { look(dx, dy), use(), prev(), catch(), pause() }
 * Returns the state the game reads every frame ({ fwd, strafe, sprint, crouch })
 * and update(view) to show the right buttons.
 */
export function createTouch(handlers) {
  document.body.classList.add('touch');
  const root = document.getElementById('touch');
  const $ = (id) => document.getElementById(id);
  const joy = $('touch-joy');
  const knob = $('touch-knob');
  const btn = { use: $('touch-use'), catch: $('touch-catch'), crouch: $('touch-crouch'), prev: $('touch-prev'), pause: $('touch-pause') };

  const state = { fwd: 0, strafe: 0, sprint: false, crouch: false };
  let joyId = null; // touch identifier driving the stick
  let joyX = 0;
  let joyY = 0;
  let lookId = null; // touch identifier dragging the view
  let lookX = 0;
  let lookY = 0;
  let lookT = 0; // time of the last look move (ms), for the drag speed

  function setStick(dx, dy) {
    const d = Math.hypot(dx, dy);
    const k = d > JOY_RADIUS ? JOY_RADIUS / d : 1;
    dx *= k;
    dy *= k;
    knob.style.transform = `translate(${dx}px, ${dy}px)`;
    const m = Math.min(1, d / JOY_RADIUS);
    if (m < DEADZONE) {
      state.fwd = 0;
      state.strafe = 0;
    } else {
      state.fwd = -dy / JOY_RADIUS;
      state.strafe = dx / JOY_RADIUS;
    }
    state.sprint = m >= SPRINT_AT;
    joy.classList.toggle('sprint', state.sprint);
  }

  function releaseStick() {
    joyId = null;
    state.fwd = 0;
    state.strafe = 0;
    state.sprint = false;
    joy.classList.add('hidden');
    joy.classList.remove('sprint');
  }

  // The touch surface (under the buttons) handles the stick and the look drag.
  const pad = $('touch-pad');
  pad.addEventListener('touchstart', (e) => {
    e.preventDefault();
    for (const t of e.changedTouches) {
      if (t.clientX < window.innerWidth * 0.45 && joyId === null) {
        joyId = t.identifier;
        joyX = t.clientX;
        joyY = t.clientY;
        joy.style.left = `${joyX}px`;
        joy.style.top = `${joyY}px`;
        joy.classList.remove('hidden');
        setStick(0, 0);
      } else if (lookId === null) {
        lookId = t.identifier;
        lookX = t.clientX;
        lookY = t.clientY;
        lookT = e.timeStamp;
      }
    }
  }, { passive: false });
  pad.addEventListener('touchmove', (e) => {
    e.preventDefault();
    for (const t of e.changedTouches) {
      if (t.identifier === joyId) setStick(t.clientX - joyX, t.clientY - joyY);
      else if (t.identifier === lookId) {
        const dx = t.clientX - lookX;
        const dy = t.clientY - lookY;
        // Look acceleration: slow drags aim finely, quick swipes turn further.
        const dt = Math.max(4, e.timeStamp - lookT);
        const speed = Math.hypot(dx, dy) / dt; // px per ms
        const accel = 1 + LOOK_ACCEL * Math.min(LOOK_ACCEL_MAX_SPEED, Math.max(0, speed - LOOK_ACCEL_FROM));
        handlers.look(dx * accel, dy * accel);
        lookX = t.clientX;
        lookY = t.clientY;
        lookT = e.timeStamp;
      }
    }
  }, { passive: false });
  const end = (e) => {
    for (const t of e.changedTouches) {
      if (t.identifier === joyId) releaseStick();
      if (t.identifier === lookId) lookId = null;
    }
  };
  pad.addEventListener('touchend', end);
  pad.addEventListener('touchcancel', end);

  // Buttons react on touchstart (no 300 ms click delay, works while the other thumb moves).
  const tap = (el, fn) => {
    el.addEventListener('touchstart', (e) => {
      e.preventDefault();
      e.stopPropagation();
      el.classList.add('down');
      fn();
    }, { passive: false });
    el.addEventListener('touchend', () => el.classList.remove('down'));
    el.addEventListener('touchcancel', () => el.classList.remove('down'));
    el.addEventListener('click', (e) => e.preventDefault()); // a mouse on a touch laptop still works via touchstart only
  };
  tap(btn.use, () => handlers.use());
  tap(btn.prev, () => handlers.prev());
  tap(btn.catch, () => handlers.catch());
  tap(btn.pause, () => handlers.pause());
  tap(btn.crouch, () => {
    state.crouch = !state.crouch;
    btn.crouch.classList.toggle('on', state.crouch);
  });

  let last = '';
  return {
    state,

    /**
     * Show the controls that make sense right now.
     * view: { playing, role, spectating, canUse, useLabel }
     */
    update(view) {
      const key = JSON.stringify(view);
      if (key === last) return;
      last = key;
      root.classList.toggle('hidden', !view.playing && !view.spectating);
      pad.classList.toggle('hidden', !view.playing);
      const moving = view.playing && !view.spectating;
      btn.catch.classList.toggle('hidden', !(moving && view.role === 'seeker'));
      btn.crouch.classList.toggle('hidden', !moving);
      btn.prev.classList.toggle('hidden', !view.spectating);
      btn.use.classList.toggle('ready', !!view.canUse);
      btn.use.textContent = view.spectating ? '▶' : view.useLabel || 'USE';
      btn.pause.classList.toggle('hidden', !view.playing);
      if (!view.playing) releaseStick();
    },

    /** Drop the crouch toggle (new round, back to the lobby). */
    reset() {
      state.crouch = false;
      btn.crouch.classList.remove('on');
      releaseStick();
    },
  };
}
