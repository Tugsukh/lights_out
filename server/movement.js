/**
 * server/movement.js
 * ------------------
 * Server-side validation of the positions clients report ("basic anti-cheat").
 *
 * The client simulates its own movement for a responsive feel and reports the
 * result 20 times a second. The server never trusts that report blindly:
 *   1. frozen players (seeker while counting, players doing a task, spectators)
 *      cannot move at all
 *   2. horizontal distance per packet and per second is capped by the speed the
 *      player's stance and stamina allow
 *   3. the player box may never end up inside a wall or a piece of furniture
 *   4. vertical movement must look like walking on surfaces, stairs or falling
 * A rejected packet leaves the server position untouched and the client gets a
 * 'corr' message telling it where it really is.
 */

import { CONFIG } from '../shared/config.js';
import { overlapsAny, isSupported, tickStamina } from '../shared/physics.js';

const AC = CONFIG.antiCheat;
const PC = CONFIG.player;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/** True when the rules say this player must not move right now. */
export function isFrozen(game, p) {
  if (game.phase === 'lobby') return false;
  if (game.phase === 'ended') return true;
  if (p.status !== 'active') return true; // waiting for the next round, caught, escaped
  if (game.phase === 'hiding' && p.role === 'seeker') return true; // the seeker is still counting
  if (p.taskOpen) return true; // a task overlay is open: standing still is the risk
  if (p.hidden) return true; // inside a locker or wardrobe
  return false;
}

/**
 * Validate one movement packet. Returns { ok } or { ok: false, reason, correction, hard }.
 * `hard` marks a correction the client must always apply (teleport / wall breach);
 * soft corrections are only applied when the client is noticeably off.
 */
export function applyMove(game, p, m, now) {
  if (isFrozen(game, p)) {
    // A packet that was already in flight when the freeze began is harmless; only
    // pull the client back if it is really far away.
    if (isNum(m.x) && isNum(m.y) && isNum(m.z)) {
      const d = Math.hypot(m.x - p.x, m.y - p.y, m.z - p.z);
      if (d > 1.0) return { ok: false, reason: 'frozen', correction: true, hard: true };
    }
    return { ok: false, reason: 'frozen' };
  }
  if (!isNum(m.x) || !isNum(m.y) || !isNum(m.z)) return { ok: false, reason: 'malformed' };

  // Packets that arrive too quickly are dropped; the next one carries the distance anyway.
  if (now - p.lastMoveAt < AC.minPacketGapMs) return { ok: false, reason: 'rate' };

  // How long the client had to cover the reported distance. Clamped both ways so
  // neither packet floods nor long pauses can be turned into extra speed.
  const elapsed = Math.min(Math.max(now - p.lastMoveAt, AC.minPacketGapMs), AC.maxElapsedMs) / 1000;

  const dx = m.x - p.x;
  const dy = m.y - p.y;
  const dz = m.z - p.z;
  const horiz = Math.hypot(dx, dz);

  // --- 2. speed by stance and stamina -------------------------------------
  const crouch = !!m.crouch;
  const sprintWanted = !!m.sprint && !crouch && !p.stamina.tired;
  const crawl = PC.crouchSpeed * (p.role === 'seeker' ? PC.seekerCrouchFactor : 1);
  const maxSpeed = crouch ? crawl : sprintWanted ? PC.sprintSpeed : PC.walkSpeed;

  let nx = m.x;
  let ny = m.y;
  let nz = m.z;
  let clamped = 0;

  // Per packet: distance must fit the time that passed.
  const allow = maxSpeed * elapsed * AC.speedTolerance + 0.01;
  if (horiz > allow) {
    const k = allow / horiz;
    nx = p.x + dx * k;
    nz = p.z + dz * k;
    clamped = horiz - allow;
  }

  // Per second: average speed is capped no matter how the packets are timed.
  if (now - p.travelSince >= 1000) {
    p.travelSince = now;
    p.travel = 0;
  }
  let h2 = Math.hypot(nx - p.x, nz - p.z);
  const budget = PC.sprintSpeed * AC.secondBudget + 0.5 - p.travel;
  if (h2 > budget) {
    const k = h2 > 0 ? budget / h2 : 0;
    nx = p.x + (nx - p.x) * k;
    nz = p.z + (nz - p.z) * k;
    clamped = Math.max(clamped, h2 - budget);
    h2 = Math.max(0, budget);
  }
  p.travel += h2;

  // --- 3. never inside a solid ---------------------------------------------
  const skip = game.solidSkipFor(p);
  const half = (crouch ? PC.crouchHeight : PC.standHeight) / 2;
  if (overlapsAny(nx, ny + half, nz, PC.radius, half, PC.radius, game.solids, skip)) {
    return { ok: false, reason: 'wall', correction: true, hard: true };
  }

  // --- 4. vertical movement must be plausible -------------------------------
  const rise = ny - p.y;
  if (rise > AC.maxRise) return { ok: false, reason: 'rise', correction: true, hard: true };
  const supported = isSupported(nx, ny, nz, PC.radius, game.solids, skip);
  if (!supported) {
    if (p.supported) {
      p.airY = p.y; // just walked off an edge: remember the take-off height
      p.airSince = now;
    }
    if (rise > 0.03) return { ok: false, reason: 'fly', correction: true, hard: true }; // only stairs lift you up
    if (ny > p.airY + 0.03) return { ok: false, reason: 'fly', correction: true, hard: true };
    if (now - p.airSince > AC.maxAirTimeMs) return { ok: false, reason: 'hover', correction: true, hard: true };
    if (-dy > AC.maxFallSpeed * elapsed) return { ok: false, reason: 'sink', correction: true, hard: true };
  }

  // --- accept ---------------------------------------------------------------
  const moved = h2 > 1e-3;
  p.x = nx;
  p.y = ny;
  p.z = nz;
  p.supported = supported;
  p.crouch = crouch;
  p.sprinting = sprintWanted && moved;
  p.yaw = isNum(m.yaw) ? m.yaw : p.yaw;
  p.pitch = isNum(m.pitch) ? Math.max(-Math.PI / 2, Math.min(Math.PI / 2, m.pitch)) : p.pitch;
  p.lastMoveAt = now;
  // Keep the server's stamina copy in step with the client (it drains a little
  // slower on purpose so an honest client is never the one being clamped).
  tickStamina(p.stamina, sprintWanted && moved, elapsed * AC.staminaDrainFactor, PC);

  // A big clamp means someone is moving far too fast: pull them back.
  if (clamped > 0.3) return { ok: true, clamped, correction: true, hard: false };
  return { ok: true, clamped };
}
