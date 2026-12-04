/**
 * client/cctv.js
 * --------------
 * The security-camera screen of the start menu. The picture itself (lens
 * warp, colour grade, scanlines, grain) is the shader in feed.js; this file
 * runs the on-screen display on top of it: corner brackets, camera name, the
 * blinking REC dot, the date, and the extras of each camera look
 * (night-vision readout, VHS PLAY marker, thermal scale).
 *
 * The look is set as data-look on #cctv, and style.css styles each one.
 */

export function createCctv(feed) {
  const $ = (id) => document.getElementById(id);
  const root = $('cctv');
  const cam = $('cctv-cam');
  const date = $('cctv-date');
  let visible = false;
  // A camcorder-style date (tonight's real date).
  const d = new Date();
  date.textContent = `${d.toLocaleString('en', { month: 'short' }).toUpperCase()} ${String(d.getDate()).padStart(2, '0')} ${d.getFullYear()}`;

  return {
    show(on) {
      if (on === visible) return;
      visible = on;
      root.classList.toggle('hidden', !on);
    },

    setLook(id) {
      root.dataset.look = id;
      feed.setLook(id);
    },

    /** Camera name shown at the top left, e.g. "CAM 2 · RECEPTION". */
    setLabel(text) {
      if (cam.textContent !== text) cam.textContent = text;
    },

    /** Torn picture and static for a moment (camera switch). */
    glitch() {
      feed.glitch(1);
      root.classList.remove('switching');
      void root.offsetWidth; // restart the CSS animation
      root.classList.add('switching');
    },

  };
}
