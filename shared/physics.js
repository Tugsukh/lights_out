/**
 * shared/physics.js
 * -----------------
 * Deterministic, dependency-free physics shared by BOTH sides:
 *   - client: predicts the local player's movement every frame
 *   - server: validates reported movement (anti-cheat) and does line-of-sight raycasts
 *
 * Nothing here may import Three.js, the DOM or Node built-ins.
 *
 * A solid is an axis-aligned box: { x0, y0, z0, x1, y1, z1 }.
 * A player is an upright box `radius` wide/deep and `height` tall.
 * A player position (x, y, z) is the centre of the FEET.
 *
 * The optional `skip` argument found everywhere is one solid to ignore.
 * It is how an unlocked exit door stops blocking the hider who unlocked it.
 */

export const EPS = 1e-4;
const MAX_FALL_SPEED = 30;

/** Map box {x, y, z, w, h, d, ...} (x/z = centre, y = bottom) -> AABB. */
export function boxToAabb(b) {
  return {
    x0: b.x - b.w / 2,
    x1: b.x + b.w / 2,
    y0: b.y,
    y1: b.y + b.h,
    z0: b.z - b.d / 2,
    z1: b.z + b.d / 2,
  };
}

/** Collision boxes of a map (everything that is not flagged noCollide). */
export function makeSolids(boxes) {
  return boxes.filter((b) => !b.noCollide).map(boxToAabb);
}

/**
 * Boxes that block sight: the collision boxes, minus the ones flagged seeThrough
 * (railings), plus walk-through ones flagged occludeOnly (curtains).
 */
export function makeOccluders(boxes) {
  return boxes.filter((b) => (!b.noCollide || b.occludeOnly) && !b.seeThrough).map(boxToAabb);
}

/** True if the player box at (cx, cy, cz) overlaps any solid. Touching does not count. */
export function overlapsAny(cx, cy, cz, rx, ry, rz, solids, skip = null) {
  for (let i = 0; i < solids.length; i++) {
    const s = solids[i];
    if (s === skip) continue;
    if (
      cx + rx > s.x0 + EPS &&
      cx - rx < s.x1 - EPS &&
      cy + ry > s.y0 + EPS &&
      cy - ry < s.y1 - EPS &&
      cz + rz > s.z0 + EPS &&
      cz - rz < s.z1 - EPS
    ) {
      return s;
    }
  }
  return null;
}

/**
 * Move the box p (centre [x, y, z], half extents r) along ONE axis by d,
 * stopping at the first solid in the way. Mutates p and returns the distance
 * actually moved, which is shorter than d when something blocked the way.
 *
 * Solids that merely touch the box on the sides are ignored, so seams between
 * two adjacent floor slabs or wall segments never catch the player.
 */
export function clipAxis(p, r, axis, d, solids, skip = null) {
  if (d === 0) return 0;
  const b = (axis + 1) % 3;
  const c = (axis + 2) % 3;
  const lo = ['x0', 'y0', 'z0'];
  const hi = ['x1', 'y1', 'z1'];
  let best = d;
  for (let i = 0; i < solids.length; i++) {
    const s = solids[i];
    if (s === skip) continue;
    if (p[b] + r[b] <= s[lo[b]] + EPS || p[b] - r[b] >= s[hi[b]] - EPS) continue;
    if (p[c] + r[c] <= s[lo[c]] + EPS || p[c] - r[c] >= s[hi[c]] - EPS) continue;
    if (d > 0) {
      // Moving towards +axis: only solids whose near face is at/ahead of us.
      if (s[lo[axis]] >= p[axis] + r[axis] - EPS) {
        const gap = s[lo[axis]] - (p[axis] + r[axis]);
        if (gap < best) best = gap;
      }
    } else if (s[hi[axis]] <= p[axis] - r[axis] + EPS) {
      const gap = s[hi[axis]] - (p[axis] - r[axis]);
      if (gap > best) best = gap;
    }
  }
  p[axis] += best;
  return best;
}

/**
 * Horizontal move with automatic step-up: when blocked and standing on the
 * ground, try the same move up to `step` higher and keep the result if it made
 * more progress. This is what makes stairs and low curbs walkable.
 */
function moveAxis(p, r, axis, d, solids, step, canStep, skip) {
  const from = p[axis];
  const moved = clipAxis(p, r, axis, d, solids, skip);
  if (moved === d || !canStep) return;
  const blockedAt = p[axis];

  const q = [p[0], p[1], p[2]];
  clipAxis(q, r, 1, step, solids, skip); // rise as far as possible (<= step)
  clipAxis(q, r, axis, d, solids, skip); // try the move again from up there
  const rise = q[1] - p[1];
  if (rise <= 0) return;
  const dropped = clipAxis(q, r, 1, -rise, solids, skip); // settle back down
  const gained = Math.abs(q[axis] - from) > Math.abs(blockedAt - from) + 1e-4;
  // Only accept if we came back down onto something instead of hanging in the air.
  if (gained && dropped < -1e-6) {
    p[0] = q[0];
    p[1] = q[1];
    p[2] = q[2];
  }
}

/** Create the movement state for a player standing at (x, y, z) looking at yaw. */
export function createPlayerState(x, y, z, yaw = 0, pcfg) {
  return {
    x,
    y,
    z,
    yaw,
    crouch: false, // key state
    sprint: false, // key state
    vy: 0,
    grounded: true,
    half: pcfg.standHeight / 2, // current half-height (changes with stance)
    crouched: false, // effective stance (may stay crouched when there is no head room)
    moving: false,
    sprinting: false,
    stamina: { value: pcfg.stamina.max, tired: false, rest: 0 },
  };
}

/** Stamina bar logic, shared so client HUD and server validation agree. */
export function tickStamina(st, sprinting, dt, pcfg) {
  const c = pcfg.stamina;
  if (sprinting) {
    st.value = Math.max(0, st.value - c.sprintDrain * dt);
    st.rest = 0;
    if (st.value <= 0) st.tired = true; // must recover before sprinting again
  } else {
    st.rest += dt;
    if (st.rest >= c.regenDelay) st.value = Math.min(c.max, st.value + c.regen * dt);
    if (st.tired && st.value >= c.recoverAt) st.tired = false;
  }
}

/**
 * Advance a player by dt seconds.
 *
 *   s      state from createPlayerState() (mutated in place, also returned)
 *   input  { fwd: -1..1, strafe: -1..1 }  in the player's own frame of reference
 *   solids collision boxes
 *   pcfg   CONFIG.player
 *
 * Call with a small dt (<= 1/30 s); sub-step in the caller for larger frames.
 */
export function movePlayer(s, input, inputDt, solids, pcfg, skip = null) {
  const dt = Math.min(inputDt, 1 / 20);
  const rad = pcfg.radius;
  const standHalf = pcfg.standHeight / 2;
  const crouchHalf = pcfg.crouchHeight / 2;

  // 1. Stance: crouching is instant, standing up needs free head room.
  if (s.crouch) {
    s.half = crouchHalf;
  } else if (s.half < standHalf) {
    if (!overlapsAny(s.x, s.y + standHalf, s.z, rad, standHalf, rad, solids, skip)) s.half = standHalf;
  }
  s.crouched = s.half < standHalf;

  // 2. Stamina gates sprinting.
  const fwd = input.fwd || 0;
  const strafe = input.strafe || 0;
  const wantsMove = fwd !== 0 || strafe !== 0;
  const sprinting = !!(s.sprint && wantsMove && !s.crouched && !s.stamina.tired && s.stamina.value > 0);
  const speed = s.crouched ? pcfg.crouchSpeed * (s.crouchFactor ?? 1) : sprinting ? pcfg.sprintSpeed : pcfg.walkSpeed;
  s.sprinting = sprinting;

  // 3. Horizontal movement, one axis at a time (that is what gives free wall sliding).
  const r = [rad, s.half, rad];
  const p = [s.x, s.y + s.half, s.z]; // centre of the player box
  const ox = p[0];
  const oz = p[2];
  if (wantsMove) {
    // Camera yaw 0 looks down -Z. forward = (-sin, -cos), right = (cos, -sin).
    const sy = Math.sin(s.yaw);
    const cy = Math.cos(s.yaw);
    let dx = -sy * fwd + cy * strafe;
    let dz = -cy * fwd - sy * strafe;
    const len = Math.hypot(dx, dz);
    if (len > 1e-6) {
      dx /= len; // normalise so diagonals are not faster
      dz /= len;
      moveAxis(p, r, 0, dx * speed * dt, solids, pcfg.stepHeight, s.grounded, skip);
      moveAxis(p, r, 2, dz * speed * dt, solids, pcfg.stepHeight, s.grounded, skip);
    }
  }
  s.moving = Math.hypot(p[0] - ox, p[2] - oz) > 1e-5;

  // 4. Vertical: stick to the ground when walking down, fall when there is nothing below.
  if (s.grounded) {
    const drop = clipAxis(p, r, 1, -pcfg.stepHeight, solids, skip);
    if (drop <= -pcfg.stepHeight) {
      p[1] -= drop; // nothing within stepping distance: undo the probe and fall
      s.grounded = false;
      s.vy = 0;
    }
  }
  if (!s.grounded) {
    s.vy = Math.max(s.vy - pcfg.gravity * dt, -MAX_FALL_SPEED);
    const dy = s.vy * dt;
    if (clipAxis(p, r, 1, dy, solids, skip) !== dy) {
      if (dy < 0) s.grounded = true; // landed
      s.vy = 0;
    }
  }

  s.x = p[0];
  s.y = p[1] - s.half;
  s.z = p[2];
  tickStamina(s.stamina, sprinting, dt, pcfg);
  return s;
}

/** True if a solid surface sits directly under the player's feet. */
export function isSupported(x, yFeet, z, radius, solids, skip = null) {
  const inset = 0.05; // ignore surfaces that only touch the very edge of the footprint
  for (let i = 0; i < solids.length; i++) {
    const s = solids[i];
    if (s === skip) continue;
    if (s.y1 > yFeet - 0.08 && s.y1 <= yFeet + 0.02 && x + radius - inset > s.x0 && x - radius + inset < s.x1 && z + radius - inset > s.z0 && z - radius + inset < s.z1) {
      return true;
    }
  }
  return false;
}

/**
 * Ray vs. solids (slab method). Returns the distance to the first hit, or
 * maxDist when the ray reaches that far without hitting anything.
 * The direction must be normalised.
 */
export function raycast(ox, oy, oz, dx, dy, dz, maxDist, solids) {
  let best = maxDist;
  for (let i = 0; i < solids.length; i++) {
    const s = solids[i];
    let tmin = 0;
    let tmax = best;
    // X slab
    if (Math.abs(dx) < 1e-9) {
      if (ox <= s.x0 || ox >= s.x1) continue;
    } else {
      let t1 = (s.x0 - ox) / dx;
      let t2 = (s.x1 - ox) / dx;
      if (t1 > t2) { const t = t1; t1 = t2; t2 = t; }
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) continue;
    }
    // Y slab
    if (Math.abs(dy) < 1e-9) {
      if (oy <= s.y0 || oy >= s.y1) continue;
    } else {
      let t1 = (s.y0 - oy) / dy;
      let t2 = (s.y1 - oy) / dy;
      if (t1 > t2) { const t = t1; t1 = t2; t2 = t; }
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) continue;
    }
    // Z slab
    if (Math.abs(dz) < 1e-9) {
      if (oz <= s.z0 || oz >= s.z1) continue;
    } else {
      let t1 = (s.z0 - oz) / dz;
      let t2 = (s.z1 - oz) / dz;
      if (t1 > t2) { const t = t1; t1 = t2; t2 = t; }
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) continue;
    }
    if (tmin > 1e-4 && tmin < best) best = tmin; // ignore a box the origin is inside/on
  }
  return best;
}

/** True when nothing blocks the straight segment from A to B. */
export function hasLineOfSight(ax, ay, az, bx, by, bz, occluders) {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-6) return true;
  return raycast(ax, ay, az, dx / len, dy / len, dz / len, len, occluders) >= len - 1e-3;
}

/** Unit view direction for a yaw/pitch pair (same convention as the Three.js camera). */
export function viewDirection(yaw, pitch) {
  const cp = Math.cos(pitch);
  return [-Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp];
}

/** Eye (camera) height for a stance. */
export function eyeHeight(crouched, pcfg) {
  return crouched ? pcfg.eyeCrouch : pcfg.eyeStand;
}
