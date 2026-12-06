/**
 * client/input.js
 * ---------------
 * Keyboard and mouse input (and the phone joystick, see touch.js).
 *
 *   - `axes()` / `sprint` / `crouch` describe the held movement keys.
 *   - One-shot key presses are reported as 'key' events carrying the event.code
 *     (the physical key), so the game can react to E, Q, Esc, arrows, ...
 *   - `mousedown` on a locked pointer is reported as a 'fire' event.
 *
 * Notes on browsers:
 *   - While the pointer is locked, pressing Esc leaves the lock and the page
 *     does NOT get that key press: the game reacts to the 'unlock' event.
 *   - Ctrl+W closes the tab in every major browser and cannot be blocked, so
 *     C is the recommended crouch key (Ctrl also works, as asked).
 */

export function createInput() {
  const keys = new Set();
  const bus = new EventTarget();
  let touch = null; // on-screen controls (touch.js): { fwd, strafe, sprint, crouch }

  const isLocked = () => document.pointerLockElement !== null;
  const isTyping = (e) => {
    const t = e.target;
    return t instanceof HTMLInputElement || t instanceof HTMLSelectElement || t instanceof HTMLTextAreaElement;
  };

  window.addEventListener('keydown', (e) => {
    if (e.code === 'F3') e.preventDefault(); // F3 is the game's counter, not the browser's search
    if (isTyping(e)) return; // typing a name / an answer: keys belong to the form
    // Stop the page from scrolling or moving focus while playing.
    if (isLocked() && ['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.code)) e.preventDefault();
    keys.add(e.code);
    if (!e.repeat) bus.dispatchEvent(new CustomEvent('key', { detail: e.code }));
  });

  window.addEventListener('keyup', (e) => {
    keys.delete(e.code);
  });

  // Losing focus releases every key, otherwise a player would keep running.
  const releaseAll = () => keys.clear();
  window.addEventListener('blur', releaseAll);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) releaseAll();
  });

  document.addEventListener('mousedown', (e) => {
    if (e.button === 0 && isLocked()) bus.dispatchEvent(new CustomEvent('fire'));
  });
  // Right-click has no meaning in game: keep the context menu away while playing.
  document.addEventListener('contextmenu', (e) => {
    if (isLocked()) e.preventDefault();
  });

  return {
    /** Movement intent in the player's own frame: fwd = +1 means "towards where I look". */
    axes() {
      const fwd = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0);
      const strafe = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);
      if (touch && !fwd && !strafe) return { fwd: touch.fwd, strafe: touch.strafe };
      return { fwd, strafe };
    },
    get sprint() {
      return keys.has('ShiftLeft') || keys.has('ShiftRight') || !!touch?.sprint;
    },
    get crouch() {
      return keys.has('KeyC') || keys.has('ControlLeft') || keys.has('ControlRight') || !!touch?.crouch;
    },
    /** Subscribe to one-shot key presses: onKey(code, handler). Returns an unsubscribe function. */
    onKey(code, handler) {
      const listener = (e) => {
        if (e.detail === code) handler();
      };
      bus.addEventListener('key', listener);
      return () => bus.removeEventListener('key', listener);
    },
    onFire(handler) {
      bus.addEventListener('fire', handler);
      return () => bus.removeEventListener('fire', handler);
    },
    /** Phones: read movement from the on-screen joystick too. */
    setTouch(state) {
      touch = state;
    },
    get locked() {
      return isLocked();
    },
  };
}

/**
 * Ask for pointer lock (first-person mouse look). Returns true once the lock is
 * active. Browsers only grant it from inside a user gesture (click / key press)
 * and refuse it for a moment after the player pressed Esc, so callers must have
 * a "click to continue" fallback.
 *
 * raw = ask for unadjusted (raw) mouse movement, which skips the operating
 * system's mouse acceleration. Browsers that do not support it are asked again
 * without it.
 */
export function requestPointerLock(canvas, raw = false) {
  if (document.pointerLockElement === canvas) return Promise.resolve(true);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      document.removeEventListener('pointerlockchange', onChange);
      document.removeEventListener('pointerlockerror', onError);
      resolve(ok);
    };
    const onChange = () => finish(document.pointerLockElement === canvas);
    const onError = () => finish(false);
    const timer = setTimeout(() => finish(false), 1500);
    document.addEventListener('pointerlockchange', onChange);
    document.addEventListener('pointerlockerror', onError);
    const plain = () => {
      try {
        const request = canvas.requestPointerLock();
        if (request && typeof request.catch === 'function') request.catch(() => finish(false));
      } catch {
        finish(false);
      }
    };
    if (!raw) return plain();
    try {
      const request = canvas.requestPointerLock({ unadjustedMovement: true });
      if (request && typeof request.catch === 'function') request.catch(plain);
    } catch {
      plain();
    }
  });
}
