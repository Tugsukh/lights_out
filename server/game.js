/**
 * server/game.js
 * --------------
 * The authoritative game state: who is in the lobby, the host's settings, every
 * player's position, the current phase and the round logic. Clients never
 * change state directly; they send requests which are validated here.
 *
 * Phases: 'lobby' -> 'hiding' -> 'seeking' -> 'ended' -> (play again / lobby)
 */

import { CONFIG, PLAYER_COLORS, SETTING_DEFS, SEEKER_MODES, defaultSettings, sanitizeSettingValue, autoTasksNeeded } from '../shared/config.js';
import { MAP, STATIONS, EXITS, HIDEABLES, NOTE_SPOTS, SEEKER_SPAWN, WINGS, fuseFront, spawnSlot } from '../shared/map.js';
import { pickElements } from './tasks/elements.js';
import { hasLineOfSight, eyeHeight } from '../shared/physics.js';
import { applyMove } from './movement.js';
import { TASK_TYPES, TASK_IDS, makeRng } from './tasks/index.js';

const round3 = (v) => Math.round(v * 1000) / 1000;
const STATION_BY_ID = new Map(STATIONS.map((s) => [s.id, s]));
const HIDEABLE_BY_ID = new Map(HIDEABLES.map((h) => [h.id, h]));
const EXIT_BY_ID = new Map(EXITS.map((e) => [e.id, e]));
const WING_BY_ID = new Map(WINGS.map((w) => [w.id, w]));

/** The spot in front of a cabinet's door, where a player stands to use it. */
export function hideFront(h) {
  const half = h.face[0] === 0 ? h.d / 2 : h.w / 2;
  return { x: h.x + h.face[0] * (half + 0.45), z: h.z + h.face[1] * (half + 0.45) };
}

/** Strip control characters and cap the length (by characters, not bytes). */
export function cleanName(raw) {
  const text = String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return Array.from(text).slice(0, CONFIG.lobby.maxNameLength).join('');
}

/** Create a player record standing on spawn slot `slot`. */
function createPlayer(id, name, color, slot, status) {
  const s = spawnSlot(slot);
  const st = CONFIG.player.stamina;
  return {
    id,
    name,
    color, // palette id, e.g. 'blue'
    ready: false,
    joinedAt: Date.now(),

    // Position (feet centre) and view. Server-side values are the ones other people see.
    x: s.x,
    y: s.y,
    z: s.z,
    yaw: s.yaw,
    pitch: 0,
    crouch: false,
    sprinting: false,
    supported: true,
    airY: s.y, // height at which the current fall started
    airSince: 0,
    lastMoveAt: 0,
    travel: 0, // distance covered in the current 1-second anti-cheat window
    travelSince: 0,
    seq: 0, // teleport counter: move packets sent before the last teleport are ignored

    // Server's copy of the stamina bar, used to decide if sprinting is allowed.
    stamina: { value: st.max, tired: false, rest: 0 },

    // Round data
    role: null, // 'seeker' | 'hider' | null
    status, // 'lobby' | 'active' | 'caught' | 'escaped' | 'waiting'
    taskOpen: null, // station id while a task overlay is open (player is frozen)
    task: null, // { station, type, state, blockedUntil, lastAnswerAt } of the open task
    tasksDone: new Set(), // station ids finished this round
    unlocked: false, // finished enough tasks: the exit door lets this hider through
    lastTaskClose: 0,
    lastCatchAt: 0,
    catches: 0,
    result: null, // { outcome: 'caught' | 'escaped', time, by }
    exitId: null, // the one exit this hider may use this round
    hidden: null, // id of the locker / wardrobe this player is inside
    lastSearchAt: 0,
  };
}

export class Game {
  constructor() {
    /** @type {Map<string, object>} socket.id -> player, in join order */
    this.players = new Map();
    this.phase = 'lobby';
    this.hostId = null;
    this.settings = defaultSettings();
    this.solids = MAP.solids;
    this.occluders = MAP.occluders;
    this.io = null;
    this.timer = null;
    this.spawnCounter = 0;
    this.round = null; // round state, created by beginRound()
  }

  attach(io) {
    this.io = io;
    this.timer = setInterval(() => this.tick(), 1000 / CONFIG.server.tickRate);
  }

  detach() {
    clearInterval(this.timer);
    this.timer = null;
  }

  /* ------------------------------------------------------------------ */
  /* Queries                                                            */
  /* ------------------------------------------------------------------ */

  /** Players in join order. */
  ordered() {
    return [...this.players.values()];
  }

  get(id) {
    return this.players.get(id) || null;
  }

  get host() {
    return this.players.get(this.hostId) || null;
  }

  isHost(id) {
    return id === this.hostId && this.players.has(id);
  }

  /** Players who will take part in the next round: the host plus everyone who pressed Ready. */
  startingLineup() {
    return this.ordered().filter((p) => p.ready || p.id === this.hostId);
  }

  canStart() {
    const n = this.startingLineup().length;
    return n >= CONFIG.lobby.minPlayers && n <= CONFIG.lobby.maxPlayers;
  }

  /** The solid a player is allowed to pass through (the exit door once unlocked), or null. */
  solidSkipFor(player) {
    return player.role === 'hider' && player.unlocked ? MAP.exitDoorSolids[player.exitId] || null : null;
  }

  /** Players taking part in the current round (not the ones waiting for the next). */
  roundPlayers() {
    return this.ordered().filter((p) => p.role);
  }

  /** Seconds since the round started (for the end-screen times). */
  roundTime(now = Date.now()) {
    return this.round ? Math.max(0, (now - this.round.startedAt) / 1000) : 0;
  }

  get inRound() {
    return this.phase === 'hiding' || this.phase === 'seeking';
  }

  /* ------------------------------------------------------------------ */
  /* Lobby state broadcast to everyone                                   */
  /* ------------------------------------------------------------------ */

  publicPlayer(p) {
    return {
      id: p.id,
      name: p.name,
      color: p.color,
      ready: p.ready,
      isHost: p.id === this.hostId,
      willPlay: p.id === this.hostId || p.ready,
      inRound: this.phase !== 'lobby' && p.status !== 'waiting',
      role: this.phase === 'lobby' ? null : p.role,
      status: this.phase === 'lobby' ? 'lobby' : p.status,
    };
  }

  publicState() {
    return {
      phase: this.phase,
      hostId: this.hostId,
      settings: { ...this.settings },
      seekerId: this.round ? this.round.seekerId : null,
      canStart: this.canStart(),
      players: this.ordered().map((p) => this.publicPlayer(p)),
    };
  }

  broadcastState() {
    if (this.io) this.io.emit('state', this.publicState());
  }

  emitAll(event, data) {
    if (this.io) this.io.emit(event, data);
  }

  emitTo(id, event, data) {
    if (this.io) this.io.to(id).emit(event, data);
  }

  toast(targetIds, text, kind = 'info') {
    const ids = Array.isArray(targetIds) ? targetIds : [targetIds];
    for (const id of ids) this.emitTo(id, 'toast', { text, kind });
  }

  /* ------------------------------------------------------------------ */
  /* Joining / leaving                                                  */
  /* ------------------------------------------------------------------ */

  /**
   * Add a player to the lobby. Returns { ok, player?, error? }.
   * A player who joins while a round is running waits for the next one.
   */
  join(id, rawName, rawColor) {
    if (this.players.has(id)) return { ok: true, player: this.players.get(id) };
    if (this.players.size >= CONFIG.lobby.maxPlayers) {
      return { ok: false, error: `Lobby is full (${CONFIG.lobby.maxPlayers} players max).` };
    }
    const name = cleanName(rawName) || `Player ${this.players.size + 1}`;

    // Colours are unique in a lobby; a taken/unknown colour falls back to a free one.
    const taken = new Set(this.ordered().map((p) => p.color));
    let color = PLAYER_COLORS.find((c) => c.id === rawColor && !taken.has(c.id));
    if (!color) color = PLAYER_COLORS.find((c) => !taken.has(c.id)) || PLAYER_COLORS[0];

    const inLobbyPhase = this.phase === 'lobby';
    const player = createPlayer(id, name, color.id, this.spawnCounter++, inLobbyPhase ? 'lobby' : 'waiting');
    this.players.set(id, player);
    if (!this.hostId) this.hostId = id;
    this.broadcastState();
    return { ok: true, player };
  }

  /** Remove a player (disconnect). Handles host hand-over and mid-round rules. */
  leave(id) {
    const p = this.players.get(id);
    if (!p) return;
    this.players.delete(id);
    if (this.hostId === id) {
      this.hostId = this.ordered()[0]?.id ?? null;
      const h = this.host;
      if (h) this.toast(h.id, 'The host left. You are the host now.', 'info');
    }
    this.onPlayerLeft(p);
    if (this.players.size === 0) this.resetEmpty();
    this.broadcastState();
  }

  /** Nobody left: forget the round so the next visitor finds a fresh lobby. */
  resetEmpty() {
    this.phase = 'lobby';
    this.round = null;
    this.spawnCounter = 0;
  }

  /** Called after a player has been removed. Seeker leaves = round over; hider leaves = removed. */
  onPlayerLeft(player) {
    if (!this.round || player.status === 'waiting' || !player.role) return;
    // Keep a line for the end screen.
    this.round.left.push({
      name: player.name,
      color: player.color,
      role: player.role,
      outcome: player.result?.outcome || 'left',
      time: player.result?.time ?? this.roundTime(),
      by: player.result?.by ?? null,
      tasks: player.tasksDone.size,
      catches: player.catches,
    });
    if (!this.inRound) return;
    const everyone = this.ordered().map((p) => p.id);
    if (player.role === 'seeker') {
      this.toast(everyone, `${player.name} (the seeker) left the game.`, 'danger');
      this.endRound(null, 'seeker-left');
      return;
    }
    if (player.status === 'active') this.toast(everyone, `${player.name} left the game.`, 'info');
    this.checkWin();
  }

  setReady(id, ready) {
    const p = this.players.get(id);
    if (!p || id === this.hostId) return; // the host starts the round, no need to ready up
    p.ready = !!ready;
    this.broadcastState();
  }

  /** Host only: change lobby settings. Unknown keys and out-of-range values are ignored. */
  updateSettings(id, patch = {}) {
    if (!this.isHost(id) || this.phase !== 'lobby') return;
    for (const def of Object.values(SETTING_DEFS)) {
      if (patch[def.key] !== undefined) this.settings[def.key] = sanitizeSettingValue(def, patch[def.key]);
    }
    if (patch.seekerMode !== undefined && SEEKER_MODES.includes(patch.seekerMode)) this.settings.seekerMode = patch.seekerMode;
    if (this.settings.seekerMode === 'chosen') {
      const target = patch.seekerId === undefined ? this.settings.seekerId : patch.seekerId;
      const valid = target && this.startingLineup().some((p) => p.id === target);
      this.settings.seekerId = valid ? target : null;
    } else {
      this.settings.seekerId = null;
    }
    this.broadcastState();
  }

  /* ------------------------------------------------------------------ */
  /* Movement                                                           */
  /* ------------------------------------------------------------------ */

  /** Validate and apply a position report. Corrections are sent when the client desyncs. */
  handleMove(id, m) {
    const p = this.players.get(id);
    if (!p || !m || typeof m !== 'object') return;
    // Packets sent before the client learned about its last teleport are stale.
    if ((m.seq ?? 0) !== p.seq) return;
    const res = applyMove(this, p, m, Date.now());
    if (res.correction) {
      // `reason` says why (wall, fly, hover, ...): invaluable when debugging movement.
      this.emitTo(id, 'corr', { x: round3(p.x), y: round3(p.y), z: round3(p.z), hard: !!res.hard, reason: res.reason || (res.clamped ? 'speed' : 'desync') });
    }
    if (res.ok) this.checkEscape(p);
  }

  /** Move a player (round start, back to lobby). The client is told to jump there too. */
  teleport(p, pos, now = Date.now()) {
    p.x = pos.x;
    p.y = pos.y;
    p.z = pos.z;
    p.yaw = pos.yaw;
    p.pitch = 0;
    p.crouch = false;
    p.sprinting = false;
    p.supported = true;
    p.airY = pos.y;
    p.airSince = 0;
    p.lastMoveAt = now;
    p.travel = 0;
    p.travelSince = now;
    p.stamina = { value: CONFIG.player.stamina.max, tired: false, rest: 0 };
    p.seq++;
    this.emitTo(p.id, 'teleport', { x: pos.x, y: pos.y, z: pos.z, yaw: pos.yaw, seq: p.seq });
  }

  /* ------------------------------------------------------------------ */
  /* Rounds                                                             */
  /* ------------------------------------------------------------------ */

  /** Host pressed "Start round" in the lobby. */
  startRound(id) {
    if (!this.isHost(id) || this.phase !== 'lobby') return;
    if (!this.canStart()) {
      this.toast(id, `At least ${CONFIG.lobby.minPlayers} players must be ready.`, 'danger');
      return;
    }
    const lineup = this.startingLineup();
    let seekerId = null;
    if (this.settings.seekerMode === 'chosen' && lineup.some((p) => p.id === this.settings.seekerId)) seekerId = this.settings.seekerId;
    if (!seekerId) seekerId = lineup[Math.floor(Math.random() * lineup.length)].id;
    this.beginRound(lineup, seekerId);
  }

  /** Host pressed "Play again" on the end screen: everyone present plays, the seeker rotates. */
  playAgain(id) {
    if (!this.isHost(id) || this.phase !== 'ended') return;
    const lineup = this.ordered();
    if (lineup.length < CONFIG.lobby.minPlayers) {
      this.toast(id, `At least ${CONFIG.lobby.minPlayers} players are needed.`, 'danger');
      return;
    }
    this.beginRound(lineup, this.nextSeeker(lineup).id);
  }

  /** The player after the last seeker in join order (wraps around). */
  nextSeeker(lineup = this.ordered()) {
    const last = this.round?.seekerId;
    const all = this.ordered();
    const from = all.findIndex((p) => p.id === last); // -1 if the seeker left: starts at the first player
    for (let k = 1; k <= all.length; k++) {
      const cand = all[(from + k) % all.length];
      if (lineup.includes(cand) && cand.id !== last) return cand;
    }
    return lineup[0];
  }

  /** Host pressed "Back to lobby" on the end screen. */
  backToLobby(id) {
    if (!this.isHost(id) || this.phase !== 'ended') return;
    this.phase = 'lobby';
    this.round = null;
    let slot = 0;
    for (const p of this.ordered()) {
      p.role = null;
      p.status = 'lobby';
      this.resetRoundData(p);
      this.teleport(p, spawnSlot(slot++));
    }
    this.broadcastState();
  }

  resetRoundData(p) {
    p.taskOpen = null;
    p.task = null;
    p.tasksDone = new Set();
    p.unlocked = false;
    p.lastTaskClose = 0;
    p.lastCatchAt = 0;
    p.catches = 0;
    p.result = null;
    p.exitId = null;
    p.hidden = null;
    p.lastSearchAt = 0;
  }

  /** Random task type per station (every type at least once) and the code-lock notes. */
  assignStations(rng) {
    const extra = STATIONS.slice(TASK_IDS.length).map(() => rng.pick(TASK_IDS));
    const types = rng.shuffle([...TASK_IDS, ...extra]);
    const freeSpots = rng.shuffle(NOTE_SPOTS.map((_, i) => i));
    return STATIONS.map((st, i) => {
      const type = types[i % types.length];
      const entry = { id: st.id, type, title: TASK_TYPES[type].title, note: null };
      if (TASK_TYPES[type].needsNote) {
        // The note hangs in another room than the station.
        let k = freeSpots.findIndex((n) => NOTE_SPOTS[n].room !== st.name);
        if (k < 0) k = 0;
        const spot = freeSpots.splice(k, 1)[0];
        const els = pickElements(rng);
        entry.note = { spot, room: NOTE_SPOTS[spot].room, names: els.map((e) => e.name), numbers: els.map((e) => e.n) };
      }
      return entry;
    });
  }

  beginRound(lineup, seekerId, now = Date.now()) {
    const rng = makeRng(now);
    const hideSec = Math.min(this.settings.hideTimeSec, Math.max(0, this.settings.roundLengthSec - CONFIG.round.minSeekSec));
    this.round = {
      seekerId,
      startedAt: now,
      hideEndsAt: now + hideSec * 1000,
      endsAt: now + this.settings.roundLengthSec * 1000,
      tasksNeeded: 0, // set below, once the hiders are known
      stations: this.assignStations(rng),
      rng,
      left: [], // end-screen rows of players who left mid-round
      power: { wing: null, until: 0, nextAt: 0, last: null, fixer: null, fixEnds: 0 }, // power cuts, see updatePower()
      result: null,
    };
    let slot = 0;
    for (const p of this.ordered()) {
      this.resetRoundData(p);
      if (lineup.includes(p)) {
        p.role = p.id === seekerId ? 'seeker' : 'hider';
        p.status = 'active';
        this.teleport(p, p.role === 'seeker' ? SEEKER_SPAWN : spawnSlot(slot++), now);
      } else {
        p.role = null;
        p.status = 'waiting'; // watches this round, plays the next one
      }
    }
    // Tasks needed: the host's number, or Auto (scales with the hiders), never more than there are stations.
    const hiders = this.roundPlayers().filter((p) => p.role === 'hider');
    this.round.tasksNeeded = Math.min(STATIONS.length, this.settings.tasksNeeded || autoTasksNeeded(hiders.length));
    // Every hider gets one exit of their own, spread as evenly as possible.
    const exitOrder = rng.shuffle(EXITS.map((e) => e.id));
    hiders.forEach((p, i) => (p.exitId = exitOrder[i % exitOrder.length]));
    this.phase = 'hiding';
    this.emitAll('round:start', this.roundStartInfo());
    for (const p of this.ordered()) this.sendYou(p);
    this.broadcastState();
  }

  /** What every client needs to know about the round (also sent to late joiners). */
  roundStartInfo() {
    const r = this.round;
    if (!r) return null;
    // Notes carry the element names only; the numbers (the answer) stay on the server.
    const note = (n) => (n ? { spot: n.spot, room: n.room, names: n.names } : null);
    return { seekerId: r.seekerId, tasksNeeded: r.tasksNeeded, stations: r.stations.map((s) => ({ id: s.id, type: s.type, title: s.title, note: note(s.note) })) };
  }

  /** A player's own round progress. */
  sendYou(p) {
    this.emitTo(p.id, 'you', { tasksDone: [...p.tasksDone], unlocked: p.unlocked, tasksNeeded: this.round?.tasksNeeded ?? 0, exitId: p.exitId, hidden: p.hidden });
  }

  /** Hider counts used by the HUD and the win check. "At least half" = ceil(hiders / 2). */
  score() {
    const hiders = this.roundPlayers().filter((p) => p.role === 'hider');
    let active = 0;
    let escaped = 0;
    let caught = 0;
    for (const p of hiders) {
      if (p.status === 'active') active++;
      else if (p.status === 'escaped') escaped++;
      else if (p.status === 'caught') caught++;
    }
    return { total: hiders.length, active, escaped, caught, need: Math.ceil(hiders.length / 2) };
  }

  /** End the round as soon as the result is certain. */
  checkWin() {
    if (!this.inRound) return;
    const s = this.score();
    if (s.total === 0) return this.endRound(null, 'no-players');
    if (s.escaped >= s.need) return this.endRound('hiders', 'escaped');
    if (s.escaped + s.active < s.need) return this.endRound('seeker', s.active === 0 && s.escaped === 0 ? 'all-caught' : 'impossible');
  }

  endRound(winner, reason, now = Date.now()) {
    const r = this.round;
    if (!r || this.phase === 'ended') return;
    for (const p of this.ordered()) if (p.task) this.closeTask(p, 'ended', now);
    this.phase = 'ended';
    const rows = this.roundPlayers().map((p) => ({
      name: p.name,
      color: p.color,
      role: p.role,
      outcome: p.result?.outcome || (p.role === 'seeker' ? 'seeker' : 'survived'),
      time: p.result?.time ?? null,
      by: p.result?.by ?? null,
      tasks: p.tasksDone.size,
      catches: p.catches,
    }));
    rows.push(...r.left);
    const next = this.ordered().length >= CONFIG.lobby.minPlayers ? this.nextSeeker() : null;
    r.result = { winner, reason, durationSec: Math.round(this.roundTime(now)), rows, nextSeekerName: next?.name ?? null };
    this.emitAll('round:end', r.result);
    this.broadcastState();
  }

  /** An unlocked hider who reaches the porch outside the exit door has escaped. */
  checkEscape(p) {
    if (p.role !== 'hider' || p.status !== 'active' || !p.unlocked || !this.inRound) return;
    const exit = EXIT_BY_ID.get(p.exitId);
    if (!exit) return;
    const z = exit.zone;
    if (p.x < z.x0 || p.x > z.x1 || p.z < z.z0 || p.z > z.z1 || p.y < z.y0 || p.y > z.y1) return;
    p.status = 'escaped';
    p.result = { outcome: 'escaped', time: this.roundTime() };
    this.emitAll('round:event', { kind: 'escaped', id: p.id, name: p.name });
    this.broadcastState();
    this.checkWin();
  }

  /* ------------------------------------------------------------------ */
  /* Catching                                                           */
  /* ------------------------------------------------------------------ */

  /**
   * The seeker clicked. Server-side check: a hider within reach, inside the
   * cone in front of the seeker, and visible (no wall / furniture in between).
   */
  handleCatch(id, now = Date.now()) {
    const s = this.players.get(id);
    if (!s || s.role !== 'seeker' || s.status !== 'active' || this.phase !== 'seeking') return;
    const C = CONFIG.catch;
    if (now - s.lastCatchAt < C.cooldownMs) return;
    s.lastCatchAt = now;

    const reach = C.distance + C.latencyTolerance;
    const cosHalf = Math.cos((C.halfAngleDeg * Math.PI) / 180);
    const fx = -Math.sin(s.yaw);
    const fz = -Math.cos(s.yaw);
    const eyeY = s.y + eyeHeight(s.crouch, CONFIG.player);
    let best = null;
    let bestD = Infinity;
    for (const h of this.players.values()) {
      if (h.role !== 'hider' || h.status !== 'active' || h.hidden) continue; // inside a locker: search it instead
      const dx = h.x - s.x;
      const dz = h.z - s.z;
      const d = Math.hypot(dx, dz);
      if (d > reach || Math.abs(h.y - s.y) > C.maxHeightDiff) continue;
      if (d > 0.4 && (dx * fx + dz * fz) / d < cosHalf) continue; // behind or beside the seeker
      // Visible if the line from the seeker's eyes to the hider's feet, middle or head is clear.
      const height = h.crouch ? CONFIG.player.crouchHeight : CONFIG.player.standHeight;
      const visible = [0.25, 0.55, 0.9].some((k) => hasLineOfSight(s.x, eyeY, s.z, h.x, h.y + height * k, h.z, this.occluders));
      if (visible && d < bestD) {
        bestD = d;
        best = h;
      }
    }
    if (!best) {
      this.emitTo(id, 'catch:result', { hit: false });
      return;
    }
    best.status = 'caught';
    best.result = { outcome: 'caught', time: this.roundTime(now), by: s.name };
    s.catches++;
    if (best.task) this.closeTask(best, 'caught', now);
    this.emitTo(id, 'catch:result', { hit: true, name: best.name });
    this.emitAll('round:event', { kind: 'caught', id: best.id, name: best.name, by: s.name });
    this.broadcastState();
    this.checkWin();
  }

  /* ------------------------------------------------------------------ */
  /* Tasks                                                              */
  /* ------------------------------------------------------------------ */

  stationOf(stationId) {
    return this.round?.stations.find((s) => s.id === stationId) || null;
  }

  /** A hider pressed E next to a station. */
  openTask(id, msg, now = Date.now()) {
    const p = this.players.get(id);
    const deny = (text) => this.emitTo(id, 'task:denied', { text });
    if (!p || p.role !== 'hider' || p.status !== 'active' || !this.inRound) return;
    const station = STATION_BY_ID.get(msg?.station);
    const assigned = this.stationOf(msg?.station);
    if (!station || !assigned) return;
    if (this.phase === 'hiding' && !CONFIG.tasks.allowDuringHiding) return deny('The stations switch on when the seeker starts looking.');
    if (p.task || p.hidden) return;
    if (p.tasksDone.has(station.id)) return deny('You already finished this station.');
    if (now - p.lastTaskClose < CONFIG.tasks.reopenDelayMs) return;
    // Within reach: horizontal distance, and on the same floor.
    const d = Math.hypot(p.x - station.x, p.z - station.z);
    if (d > CONFIG.tasks.useDistance + 0.3 || Math.abs(p.y + 1.0 - station.y) > 1.8) return deny('Get closer to the station.');

    const type = TASK_TYPES[assigned.type];
    const ctx = { rng: this.round.rng, note: assigned.note };
    p.task = { station: station.id, type: assigned.type, state: type.create(ctx), blockedUntil: 0, lastAnswerAt: 0 };
    p.taskOpen = station.id;
    p.crouch = false;
    p.sprinting = false;
    this.emitTo(id, 'task:open', { station: station.id, type: assigned.type, title: type.title, view: type.view(p.task.state) });
  }

  /** One answer (a click, a typed number...) for the open task. */
  answerTask(id, msg, now = Date.now()) {
    const p = this.players.get(id);
    if (!p || !p.task || msg?.station !== p.task.station) return;
    const t = p.task;
    if (now - t.lastAnswerAt < CONFIG.tasks.answerCooldownMs) return;
    t.lastAnswerAt = now;
    if (now < t.blockedUntil) {
      this.emitTo(id, 'task:update', { station: t.station, status: 'blocked', feedback: 'Wait a moment…' });
      return;
    }
    const type = TASK_TYPES[t.type];
    const res = type.answer(t.state, msg.answer);
    if (res.penaltyMs) t.blockedUntil = now + res.penaltyMs;
    this.emitTo(id, 'task:update', { station: t.station, status: res.status, feedback: res.feedback || '', view: res.view, penaltyMs: res.penaltyMs || 0 });
    if (res.status !== 'done') return;

    p.tasksDone.add(t.station);
    this.closeTask(p, 'done', now);
    if (!p.unlocked && p.tasksDone.size >= this.round.tasksNeeded) {
      p.unlocked = true;
      this.emitTo(p.id, 'round:event', { kind: 'unlocked-self' });
      if (CONFIG.tasks.announceUnlock) {
        for (const o of this.ordered()) if (o.id !== p.id) this.emitTo(o.id, 'round:event', { kind: 'unlocked', id: p.id, name: p.name });
      }
    }
    this.sendYou(p);
  }

  cancelTask(id, now = Date.now()) {
    const p = this.players.get(id);
    if (p?.task) this.closeTask(p, 'cancel', now);
  }

  closeTask(p, reason, now = Date.now()) {
    const station = p.task?.station ?? p.taskOpen;
    p.task = null;
    p.taskOpen = null;
    p.lastTaskClose = now;
    p.lastMoveAt = now; // standing still at a task earns no movement allowance
    this.emitTo(p.id, 'task:close', { station, reason });
  }

  /* ------------------------------------------------------------------ */
  /* Lockers and wardrobes                                              */
  /* ------------------------------------------------------------------ */

  /** Standing in front of cabinet h, on its floor, close enough to use it. */
  nearCabinet(p, h) {
    const f = hideFront(h);
    return Math.hypot(p.x - f.x, p.z - f.z) <= CONFIG.hide.useDistance && Math.abs(p.y - h.y) < 0.6;
  }

  /** A hider steps into a locker / wardrobe: invisible and frozen until they step out. */
  enterHide(id, msg) {
    const p = this.players.get(id);
    const h = HIDEABLE_BY_ID.get(msg?.id);
    if (!p || !h || p.role !== 'hider' || p.status !== 'active' || !this.inRound || p.task || p.hidden) return;
    if (!this.nearCabinet(p, h)) return this.emitTo(id, 'task:denied', { text: 'Get closer to the door.' });
    if (this.ordered().some((o) => o.hidden === h.id)) return this.emitTo(id, 'task:denied', { text: 'Someone is already in there.' });
    p.hidden = h.id;
    p.crouch = false;
    p.sprinting = false;
    this.emitAll('hide:door', { id: h.id, kind: 'enter' });
    this.sendYou(p);
  }

  /** Step back out, in front of the cabinet. */
  exitHide(id) {
    const p = this.players.get(id);
    if (!p?.hidden) return;
    const h = HIDEABLE_BY_ID.get(p.hidden);
    p.hidden = null;
    p.lastMoveAt = Date.now();
    this.emitAll('hide:door', { id: h.id, kind: 'exit' });
    this.sendYou(p);
  }

  /** The seeker pulls a cabinet door open. Whoever is inside is caught. */
  searchHide(id, msg, now = Date.now()) {
    const s = this.players.get(id);
    const h = HIDEABLE_BY_ID.get(msg?.id);
    if (!s || !h || s.role !== 'seeker' || s.status !== 'active' || this.phase !== 'seeking') return;
    if (now - s.lastSearchAt < CONFIG.hide.searchCooldownMs || !this.nearCabinet(s, h)) return;
    s.lastSearchAt = now;
    const victim = this.ordered().find((o) => o.hidden === h.id && o.role === 'hider' && o.status === 'active');
    this.emitAll('hide:door', { id: h.id, kind: 'search', found: !!victim });
    if (!victim) {
      this.emitTo(id, 'catch:result', { hit: false, empty: true });
      return;
    }
    victim.hidden = null;
    victim.status = 'caught';
    victim.result = { outcome: 'caught', time: this.roundTime(now), by: s.name };
    s.catches++;
    this.sendYou(victim);
    this.emitTo(id, 'catch:result', { hit: true, name: victim.name });
    this.emitAll('round:event', { kind: 'caught', id: victim.id, name: victim.name, by: s.name });
    this.broadcastState();
    this.checkWin();
  }

  /* ------------------------------------------------------------------ */
  /* Power cuts                                                         */
  /* ------------------------------------------------------------------ */

  /**
   * Every so often one wing goes dark for a while. A hider can bring it back
   * early at that wing's fuse box: it takes a few seconds of standing there,
   * and everyone hears the clanking (the clients play it from the snapshot).
   */
  updatePower(now) {
    const pw = this.round.power;
    const C = CONFIG.power;
    if (!pw.wing) {
      if (now < pw.nextAt) return;
      // Cut a wing, never the same one twice in a row.
      const choices = WINGS.filter((w) => w.id !== pw.last);
      pw.wing = choices[Math.floor(this.round.rng() * choices.length)].id;
      pw.until = now + C.outageSec * 1000;
      pw.fixer = null;
      return;
    }
    if (pw.fixer) {
      const p = this.players.get(pw.fixer);
      if (!p || !this.canFix(p, WING_BY_ID.get(pw.wing))) pw.fixer = null; // walked off, hid, got caught...
      else if (now >= pw.fixEnds) return this.restorePower(now, p);
    }
    if (now >= pw.until) this.restorePower(now, null);
  }

  restorePower(now, by) {
    const pw = this.round.power;
    pw.last = pw.wing;
    pw.wing = null;
    pw.fixer = null;
    const C = CONFIG.power;
    pw.nextAt = now + (C.intervalSec + (this.round.rng() * 2 - 1) * C.jitterSec) * 1000;
    if (by) this.emitAll('toast', { text: `${by.name} fixed the fuses`, kind: 'ok' });
  }

  /** A hider who can work the fuse box of wing w right now. */
  canFix(p, w) {
    if (!w || p.role !== 'hider' || p.status !== 'active' || p.hidden || p.taskOpen) return false;
    const f = fuseFront(w);
    return Math.hypot(p.x - f.x, p.z - f.z) <= CONFIG.power.fixDistance && Math.abs(p.y - (w.fuse.y - 1.3)) < 1;
  }

  /** A hider pressed E at the fuse box of the dark wing. */
  fixPower(id, now = Date.now()) {
    const p = this.players.get(id);
    const pw = this.round?.power;
    if (!p || !pw?.wing || this.phase !== 'seeking' || pw.fixer) return;
    if (!this.canFix(p, WING_BY_ID.get(pw.wing))) return this.emitTo(id, 'task:denied', { text: 'Stand right at the fuse box.' });
    pw.fixer = p.id;
    pw.fixEnds = now + CONFIG.power.fixSec * 1000;
  }

  /* ------------------------------------------------------------------ */
  /* Tick                                                               */
  /* ------------------------------------------------------------------ */

  /** Timers: end of the hiding phase, end of the round. */
  updateRound(now = Date.now()) {
    const r = this.round;
    if (!r) return;
    if (this.phase === 'hiding' && now >= r.hideEndsAt) {
      this.phase = 'seeking';
      r.power.nextAt = now + CONFIG.power.firstCutSec * 1000;
      this.broadcastState();
      this.emitAll('round:event', { kind: 'seek' });
    }
    if (this.phase === 'seeking') this.updatePower(now);
    if (this.inRound && now >= r.endsAt) {
      const s = this.score();
      if (s.escaped >= s.need) this.endRound('hiders', 'escaped', now);
      else this.endRound('seeker', 'timeout', now);
    }
  }

  /** Compact description of the round for the HUD, sent with every snapshot. */
  roundInfo() {
    const r = this.round;
    if (!r || this.phase === 'lobby') return null;
    const s = this.score();
    return { startedAt: r.startedAt, hideEndsAt: r.hideEndsAt, endsAt: r.endsAt, endedAt: r.result ? r.startedAt + r.result.durationSec * 1000 : null, hiders: s.total, active: s.active, escaped: s.escaped, caught: s.caught, need: s.need };
  }

  tick() {
    this.updateRound();
    if (!this.io) return;
    this.io.emit('snap', this.snapshot(Date.now()));
  }

  /** The 20 Hz world snapshot: position/view of every player who is in the world. */
  snapshot(now) {
    const players = [];
    for (const p of this.players.values()) {
      if (p.status === 'waiting') continue;
      players.push({
        i: p.id,
        x: round3(p.x),
        y: round3(p.y),
        z: round3(p.z),
        yaw: round3(p.yaw),
        pitch: round3(p.pitch),
        c: p.crouch ? 1 : 0, // crouching
        s: p.sprinting ? 1 : 0, // sprinting
        role: p.role,
        st: p.status,
        u: p.unlocked ? 1 : 0, // can open the exit door (drawn open for everyone when they are near it)
        k: p.taskOpen ? 1 : 0, // busy with a task
        h: p.hidden ? 1 : 0, // inside a locker: no body, no footsteps
        e: p.unlocked ? EXITS.findIndex((x) => x.id === p.exitId) : -1, // which exit door opens for them
      });
    }
    const pw = this.inRound ? this.round.power : null;
    // Power: the dark wing (or null), and who is fixing it until when.
    const power = pw?.wing ? { w: pw.wing, f: pw.fixer, fe: pw.fixer ? pw.fixEnds : 0 } : null;
    return { t: now, phase: this.phase, round: this.roundInfo(), players, power };
  }
}
