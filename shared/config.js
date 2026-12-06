/**
 * shared/config.js
 * ----------------
 * The ONE place for every tunable game constant: speeds, distances, timers,
 * networking rates, sound and rendering options. It is imported by both the
 * server (Node) and the client (browser), so it must stay plain ESM with no
 * platform-specific imports.
 *
 * Units: metres and seconds (milliseconds where the name says "Ms").
 */

/** Colours players can pick from in the lobby (also used for their avatar). */
export const PLAYER_COLORS = [
  { id: 'red',    hex: '#e5484d' },
  { id: 'orange', hex: '#f78b2b' },
  { id: 'yellow', hex: '#f5cf3a' },
  { id: 'green',  hex: '#46b35c' },
  { id: 'teal',   hex: '#27b3c9' },
  { id: 'blue',   hex: '#3d8bfd' },
  { id: 'purple', hex: '#9a6ae0' },
  { id: 'pink',   hex: '#e35aa5' },
];

export const CONFIG = {
  server: {
    port: 3000,
    tickRate: 20, // game snapshots per second
    maxMoveRateHz: 20, // movement packets per second the server accepts from one client
  },

  lobby: {
    minPlayers: 2,
    maxPlayers: 8,
    maxNameLength: 16,
  },

  player: {
    radius: 0.3, // collision half-width / half-depth of the player box
    standHeight: 1.8,
    crouchHeight: 0.8, // must be lower than the clearance under tables
    eyeStand: 1.62,
    eyeCrouch: 0.62,
    walkSpeed: 4.0,
    sprintSpeed: 6.8,
    crouchSpeed: 1.8,
    seekerCrouchFactor: 0.55, // the monster crawls slower than a hider (vents, the tunnel, under furniture)
    stepHeight: 0.42, // tallest ledge that can simply be walked up (stairs, curbs)
    gravity: 20,
    mouseSensitivity: 1.0, // multiplier on PointerLockControls' default speed
    eyeLerp: 14, // how quickly the camera height follows stance changes
    stamina: {
      max: 100,
      sprintDrain: 20, // per second while sprinting
      regen: 18, // per second while not sprinting
      regenDelay: 1.0, // seconds of rest before stamina starts coming back
      recoverAt: 25, // once exhausted, sprint unlocks again at this value
    },
  },

  /** Server-side movement validation ("basic anti-cheat"). */
  antiCheat: {
    speedTolerance: 1.15, // allowed distance = speed * elapsed * tolerance
    minPacketGapMs: 40, // packets closer together than this are dropped
    maxElapsedMs: 250, // a single packet never earns more allowance than this
    secondBudget: 1.15, // average speed per second may exceed sprintSpeed by this factor
    maxRise: 0.5, // most a player may move up in one packet (stairs)
    maxFallSpeed: 30, // terminal velocity, m/s
    maxAirTimeMs: 1500, // no legitimate fall in the map lasts longer than this
    staminaDrainFactor: 0.8, // server stamina drains slower, so a honest client is never clamped
  },

  net: {
    sendRateHz: 20, // how often the client reports its own position
    interpDelayMs: 100, // remote players are drawn this far in the past
    maxExtrapolateMs: 120, // brief network hiccup: keep guessing for at most this long
    pingIntervalMs: 2000,
    correctionSnapDistance: 0.3, // server corrections smaller than this are ignored
    correctionGlideMax: 1.2, // corrections up to this far glide in; bigger ones jump
    correctionGlideMs: 150, // how long a gliding correction takes
  },

  /** Tagging a hider (server-side distance + facing cone + raycast). */
  /** Lockers and wardrobes a hider can step into. */
  hide: {
    useDistance: 1.3, // how close you must stand to a cabinet's door
    searchCooldownMs: 900, // the seeker cannot rip doors open faster than this
  },

  catch: {
    distance: 1.5,
    latencyTolerance: 0.35, // extra metres allowed because the seeker sees hiders ~100 ms in the past
    maxHeightDiff: 1.6, // no catching through a floor / from the stairs above
    halfAngleDeg: 65, // the hider must be inside this cone in front of the seeker
    cooldownMs: 600,
  },

  tasks: {
    useDistance: 2.2, // how close a hider must stand to a station to use it
    allowDuringHiding: false, // stations stay locked while the seeker is counting
    reopenDelayMs: 250, // after cancelling, a station can be reopened after this
    answerCooldownMs: 120, // minimum time between two answers on the same task
    wrongAttemptPenaltyMs: 1500, // wrong key / wrong code: no new attempt for this long
    announceUnlock: true, // tell everyone when a hider unlocks the exit door
  },

  round: {
    minSeekSec: 30, // the hiding phase is shortened if it would leave less seeking time than this
  },

  power: {
    // During the seeking phase the power fails in one wing at a time (see WINGS in shared/map.js).
    firstCutSec: 30, // seconds into the seeking phase before the first cut
    intervalSec: 70, // average time from one cut to the next
    jitterSec: 15, // +/- this much at random
    outageSec: 25, // how long a wing stays dark if nobody fixes it
    fixSec: 4, // a hider standing at the wing's fuse box brings the power back after this long (noisy!)
    fixDistance: 1.4, // how close to the front of the fuse box a hider must stay while fixing
  },

  audio: {
    heartbeatDistance: 8, // hiders hear their heart when the seeker is this close
    heartbeatIntervalFar: 1.0, // seconds between beats at heartbeatDistance
    heartbeatIntervalNear: 0.42, // seconds between beats when the seeker is next to you
    footstep: {
      stride: { walk: 1.9, sprint: 2.4, crouch: 1.4 }, // metres travelled per footstep
      gain: { walk: 0.5, sprint: 1.0, crouch: 0.07 }, // how loud each stance is
      ownGain: 0.35, // your own footsteps are quieter than everyone else's
    },
    maxDistance: 30,
    chaseDistance: 18, // the chase music starts when the monster has line of sight to you within this range
    chaseHoldSec: 4, // and keeps playing this long after the line of sight breaks
  },

  view: {
    fov: 75,
    sprintFov: 82,
    near: 0.05,
    far: 90,
    fogDensity: 0.02,
    exposure: 0.95,
    maxPixelRatio: 1.5,
    flashlightShadows: true, // the seeker's flashlight casts shadows (costs some GPU time)
    spotShadows: true, // the hall's ceiling spotlights cast shadows too
    hiderLight: { color: 0xffe2b8, intensity: 5, distance: 7 }, // the weak light hiders carry
    flashlight: {
      color: 0xfff0d2,
      intensity: 110, // seeker's own flashlight
      remoteIntensity: 55, // the same flashlight as seen by the other players
      distance: 26,
      angleDeg: 26,
      penumbra: 0.6,
    },
    beamOpacity: 0.45, // visibility of the seeker's light cone in the world
  },
};

/**
 * Host-editable round settings. Shared by the lobby UI (to build the inputs),
 * the server (to validate) and the client (to display). Times in seconds.
 */
export const SETTING_DEFS = {
  roundLengthSec: { key: 'roundLengthSec', label: 'Round length', min: 60, max: 900, step: 15, def: 300, unit: 'min' },
  hideTimeSec: { key: 'hideTimeSec', label: 'Hiding time', min: 5, max: 120, step: 5, def: 30, unit: 's' },
  // 0 = automatic: scales with the number of hiders (see autoTasksNeeded below).
  tasksNeeded: { key: 'tasksNeeded', label: 'Tasks needed to escape', min: 0, max: 10, step: 1, def: 0, unit: 'tasks' },
};

export const SEEKER_MODES = ['random', 'chosen'];

/**
 * Tasks each hider must finish when the host leaves "Tasks needed" on Auto:
 * 1 hider 3, 2-3 hiders 4, 4-5 hiders 5, 6-7 hiders 6.
 */
export function autoTasksNeeded(hiders) {
  return Math.min(7, 3 + Math.floor(Math.max(1, hiders) / 2));
}

/** Fresh lobby settings with default values. */
export function defaultSettings() {
  const s = { seekerMode: 'random', seekerId: null };
  for (const def of Object.values(SETTING_DEFS)) s[def.key] = def.def;
  return s;
}

/** Clamp one setting value to its allowed range (returns a number). */
export function sanitizeSettingValue(def, value) {
  const n = Math.round(Number(value) / def.step) * def.step;
  if (!Number.isFinite(n)) return def.def;
  return Math.min(def.max, Math.max(def.min, n));
}

/** Format seconds as m:ss. */
export function formatClock(seconds) {
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
