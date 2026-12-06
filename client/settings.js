/**
 * client/settings.js
 * ------------------
 * Personal settings of this player (mouse sensitivity, volume, graphics
 * quality), saved in the browser's localStorage so they survive a reload.
 * They only affect this screen; round rules are the host's lobby settings.
 */

const KEY = 'lightsout.settings.v2'; // v2: graphics default changed to Auto

/**
 * Graphics levels. shadows = any shadows at all; allShadows = also the hall's
 * ceiling spots and other players' flashlights (otherwise only your own).
 * lamps = how many ceiling lamps light the scene at once (the nearest ones).
 * 'auto' starts on High and steps down while the frame rate stays low.
 */
export const QUALITY = {
  auto: { label: 'Auto' },
  low: { label: 'Low', pixelRatio: 0.75, shadows: false, allShadows: false, lamps: 4 },
  medium: { label: 'Medium', pixelRatio: 1.0, shadows: true, allShadows: false, lamps: 6 },
  high: { label: 'High', pixelRatio: 1.25, shadows: true, allShadows: true, lamps: 8 },
};
/**
 * The same levels on phones and tablets: their screens pack 2-3 pixels into every
 * point, so they need a higher pixel ratio to look sharp, and their GPUs pay much
 * more for shadows and extra lamps. No shadows on Medium / Low.
 */
export const QUALITY_TOUCH = {
  auto: { label: 'Auto' },
  low: { label: 'Low', pixelRatio: 1.25, shadows: false, allShadows: false, lamps: 3 },
  medium: { label: 'Medium', pixelRatio: 1.6, shadows: false, allShadows: false, lamps: 5 },
  high: { label: 'High', pixelRatio: 2.0, shadows: true, allShadows: false, lamps: 6 },
};
/** Camera looks of the start menu and the game (the shader grades are in feed.js). */
export const LOOK_CHOICES = { vhs: 'VHS tape', thermal: 'Thermal', nightvision: 'Night vision' };

export const QUALITY_STEPS = ['high', 'medium', 'low']; // what Auto steps through

/** Auto quality: step down when the average frame rate stays under minFps. */
export const AUTO_QUALITY = { minFps: 48, windowSec: 4, graceSec: 3 };

// camFx: the camera look (lens, colour grade, grain) also covers the game, not only the start menu.
// music: music volume on top of the main volume. scare: the full jumpscare when caught (off = milder).
const DEFAULTS = { sensitivity: 1.0, volume: 0.8, music: 0.7, quality: 'auto', rawMouse: true, showFps: false, look: 'vhs', camFx: true, scare: true };
// Bumped when the default camera look changes: saved settings from before switch to the new default once.
const LOOK_DEFAULT_VERSION = 2; // 2: VHS tape became the default (was Thermal)

export function loadSettings(touch = false) {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || '{}');
    // Phones: the camera look stays on the start menu but is off in game by default (it costs a full extra pass).
    const s = { ...DEFAULTS, camFx: !touch, ...saved };
    s.sensitivity = Math.min(3, Math.max(0.2, Number(s.sensitivity) || DEFAULTS.sensitivity));
    s.volume = Math.min(1, Math.max(0, Number(s.volume)));
    if (!Number.isFinite(s.volume)) s.volume = DEFAULTS.volume;
    s.music = Math.min(1, Math.max(0, Number(s.music)));
    if (!Number.isFinite(s.music)) s.music = DEFAULTS.music;
    s.scare = s.scare !== false;
    if (!QUALITY[s.quality]) s.quality = DEFAULTS.quality;
    s.rawMouse = s.rawMouse !== false;
    s.showFps = !!s.showFps;
    s.camFx = s.camFx !== false;
    if (!LOOK_CHOICES[s.look] || (saved.lookVersion || 1) < LOOK_DEFAULT_VERSION) s.look = DEFAULTS.look;
    s.lookVersion = LOOK_DEFAULT_VERSION;
    return s;
  } catch {
    return { ...DEFAULTS, camFx: !touch };
  }
}

export function saveSettings(s) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // Private mode / storage disabled: settings just do not persist.
  }
}
