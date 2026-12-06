/**
 * shared/map.js
 * -------------
 * The map as pure data, read by BOTH sides:
 *   - server: collision boxes (movement validation), occluders (line of sight)
 *   - client: builds the Three.js scene, lights, stations, lockers and exit doors
 *
 * Format of one box:  { x, y, z, w, h, d, mat, ...flags }
 *   x, z = centre, y = BOTTOM edge (so furniture stands on the floor at y = 0)
 *   w, h, d = full size in metres
 *   mat = material key for the renderer (see client/materials.js)
 *   color = optional hex tint
 *   noCollide = players walk through it (decorations: books, windows, lamps)
 *   occludeOnly = players walk through it, but it blocks line of sight (curtains)
 *   invisible = solid, but not drawn (collision filler inside furniture)
 *   seeThrough = solid, but does not block line of sight (railings)
 *   lobbyHidden = everything above the ground floor (ceilings, upper storey)
 *   wing = lamp shades only: the wing whose power they follow
 *   menu = id of the start-menu item this box belongs to (the object glows when
 *          its menu word is hovered, see client/menu.js)
 *
 * The building is an old schoolhouse, 46 x 24 m, on three levels.
 *
 *   Ground floor (y = 0)    x-range     z-range     doors
 *   Classroom A             0 .. 13.5   0 .. 10.5   corridor, cloakroom
 *   Cloakroom              13.5 .. 17.5  0 .. 6      classroom A, IT closet, crawl duct
 *   IT closet              13.5 .. 17.5  6 .. 10.5   corridor, cloakroom
 *   Classroom B            17.5 .. 30   0 .. 10.5   corridor (crawl duct along its north wall)
 *   Main corridor           0 .. 46    10.5 .. 13   (open to the cross corridor)
 *   Library                  0 .. 8    13 .. 19.5   corridor, boiler room, cafeteria, WEST EXIT
 *   Boiler room              0 .. 8    19.5 .. 24   library, cafeteria, stairs down to the tunnel
 *   Cafeteria                8 .. 13.5 13 .. 24     corridor, cross corridor, library, boiler, LOADING DOCK
 *   Cross corridor + stairs 13.5 .. 17.5 13 .. 24   corridor, cafeteria, entrance hall
 *   Entrance hall (tall)    17.5 .. 24  13 .. 24    corridor, cross corridor, restroom, storage
 *   Restroom                24 .. 30   13 .. 19     corridor, hall, storage, crawl hole into the gym
 *   Storage room            24 .. 30   19 .. 24     hall, restroom
 *   -- east wing (new) --
 *   Chemistry lab          30 .. 38     0 .. 10.5   corridor, physics lab, chemical store
 *   Physics lab            38 .. 46     0 .. 10.5   corridor, chemistry lab
 *   Gym (tall)             30 .. 46    13 .. 24     corridor, equipment room, GYM FIRE EXIT
 *   Equipment room       42.5 .. 46    13 .. 17.5   gym, stairs down to the tunnel
 *
 *   First floor (over the west wing, y = 3.2): two bedrooms and an upstairs
 *   corridor, reached by the staircase in the cross corridor.
 *
 *   Maintenance tunnel (y = -2.4): from the boiler room stairs, north under the
 *   library, then east under the corridors to the stairs in the equipment room.
 *
 * Coordinates: x runs east, z runs south, the origin is the north-west corner.
 */

import { makeSolids, makeOccluders } from './physics.js';

/* ------------------------------------------------------------------ */
/* Dimensions                                                         */
/* ------------------------------------------------------------------ */

export const W = 46; // exterior size, x: 0 .. W
export const OLD_W = 30; // the old building's east wall (now inside, between the old part and the new wing)
export const D = 24; // exterior size, z: 0 .. D
export const GH = 3.2; // ground floor: top of the ceiling slabs
export const FH = 3.0; // first floor wall height
export const FLOOR_Y = 3.2; // upstairs walking level (top of the slabs)
export const TOP = FLOOR_Y + FH; // 6.2: top of the exterior walls
export const TUNNEL_Y = -2.4; // walking level of the maintenance tunnel
const UNDER = FLOOR_Y - 0.2; // underside of the first-floor slab
export const T = 0.15; // interior wall thickness
export const ET = 0.3; // exterior wall thickness
export const DOOR_W = 1.5; // doorway width
export const DOOR_H = 2.1; // doorway height
export const TABLE_Y = 0.9; // height of desk / table tops (must clear crouchHeight)
export const CRAWL_H = 1.0; // height of crawl holes and ducts (only a crouching player fits)

/** Door centres, so walls and furniture can never disagree about where they are. */
const DOOR = {
  classACorridor: 5.75, // x on wall z = 10.5
  classACloak: 2.75, // z on wall x = 13.5
  cloakIt: 15.75, // x on wall z = 6
  itCorridor: 15.75, // x on wall z = 10.5
  classBCorridor: 24.75, // x on wall z = 10.5
  libCorridor: 3.75, // x on wall z = 13
  libBoiler: 3.75, // x on wall z = 19.5
  libCaf: 16.75, // z on wall x = 8
  boilerCaf: 21.75, // z on wall x = 8
  cafCorridor: 10.75, // x on wall z = 13
  cafCross: 15.75, // z on wall x = 13.5
  hallCorridor: 20.75, // x on wall z = 13
  hallCross: 20.75, // z on wall x = 17.5 (south of the stairs)
  hallRestroom: 15.75, // z on wall x = 24
  hallStorage: 21.75, // z on wall x = 24
  restroomCorridor: 27, // x on wall z = 13
  bed1Corridor: 3.75, // x on wall z = 8 (first floor)
  bed2Corridor: 11.75, // x on wall z = 8 (first floor)
  eastCorridor: 11.75, // z on wall x = 30 (old building -> new wing)
  chem: 34.5, // x on wall z = 10.5
  physics: 42, // x on wall z = 10.5
  labs: 2.0, // z on wall x = 38 (chemistry <-> physics)
  chemStore: 31.6, // x on wall z = 2.5
  gym: 40.6, // x on wall z = 13 (wide double door, east of the bleachers)
  equipment: 15.25, // z on wall x = 42.5
  ductCloak: 0.6, // z on wall x = 17.5: crawl duct entrance in the cloakroom
  ductChem: 0.6, // z on wall x = 30: crawl duct exit in the chemical store
  ventGym: 18.3, // z on wall x = 30: crawl hole from the restroom's last stall into the gym
  exitWest: 15.9, // z on the west exterior wall (library)
  exitDock: 12.3, // x on the south exterior wall (cafeteria)
  exitGym: 36, // x on the south exterior wall (gym)
};

const boxes = [];

// First-floor furniture is authored as if standing on the floor; `lift` raises it.
let lift = 0;
// Everything above the ground floor is hidden in the lobby's overview camera.
let upper = false;

/** Author one box. */
export function box(x, y, z, w, h, d, mat = 'wall', extra = {}) {
  const b = { x, y: y + lift, z, w, h, d, mat, lobbyHidden: upper, ...extra };
  boxes.push(b);
  return b;
}

/**
 * Wall along X at fixed z, from x0 to x1, with openings: [{ at, w, h }].
 * An opening is a doorway (h = DOOR_H, the default) or a low crawl hole (h = CRAWL_H).
 */
function wallX(z, x0, x1, { doors = [], y0 = 0, h = GH, mat = 'wall', t = T, hidden = false } = {}) {
  const sorted = [...doors].sort((a, b) => a.at - b.at);
  let cursor = x0;
  for (const door of sorted) {
    const w = door.w ?? DOOR_W;
    const dh = door.h ?? DOOR_H;
    const a = door.at - w / 2;
    const b = door.at + w / 2;
    if (a > cursor) box((cursor + a) / 2, y0, z, a - cursor, h, t, mat, { lobbyHidden: hidden });
    box(door.at, y0 + dh, z, w, h - dh, t, mat, { lobbyHidden: hidden }); // above the opening
    cursor = b;
  }
  if (x1 > cursor) box((cursor + x1) / 2, y0, z, x1 - cursor, h, t, mat, { lobbyHidden: hidden });
}

/** Wall along Z at fixed x, from z0 to z1, with openings: [{ at, w, h }]. */
function wallZ(x, z0, z1, { doors = [], y0 = 0, h = GH, mat = 'wall', t = T, hidden = false } = {}) {
  const sorted = [...doors].sort((a, b) => a.at - b.at);
  let cursor = z0;
  for (const door of sorted) {
    const w = door.w ?? DOOR_W;
    const dh = door.h ?? DOOR_H;
    const a = door.at - w / 2;
    const b = door.at + w / 2;
    if (a > cursor) box(x, y0, (cursor + a) / 2, t, h, a - cursor, mat, { lobbyHidden: hidden });
    box(x, y0 + dh, door.at, t, h - dh, w, mat, { lobbyHidden: hidden }); // above the opening
    cursor = b;
  }
  if (z1 > cursor) box(x, y0, (cursor + z1) / 2, t, h, z1 - cursor, mat, { lobbyHidden: hidden });
}

/** Ceiling / roof slab over an area. */
function ceiling(x0, z0, x1, z1, y0) {
  box((x0 + x1) / 2, y0, (z0 + z1) / 2, x1 - x0, 0.2, z1 - z0, 'ceiling', { lobbyHidden: true });
}

/** Floor slab of the upper storey (its underside is the ceiling below). */
function slab(x0, z0, x1, z1) {
  box((x0 + x1) / 2, FLOOR_Y - 0.2, (z0 + z1) / 2, x1 - x0, 0.2, z1 - z0, 'floorWood', { lobbyHidden: true });
  // Painted ceiling skin on the underside, so the rooms below do not look up at floorboards.
  box((x0 + x1) / 2, FLOOR_Y - 0.205, (z0 + z1) / 2, x1 - x0, 0.004, z1 - z0, 'ceiling', { lobbyHidden: true, noCollide: true });
}

/**
 * The ground-floor slab (y -0.2 .. 0) over a rectangle, with rectangular holes
 * left open (stairwells down to the tunnel). The rectangle is cut on a grid
 * through every hole edge; each grid cell outside the holes becomes a box.
 */
function groundSlab(x0, z0, x1, z1, holes) {
  const xs = [...new Set([x0, x1, ...holes.flatMap((h) => [h.x0, h.x1])])].sort((a, b) => a - b);
  const zs = [...new Set([z0, z1, ...holes.flatMap((h) => [h.z0, h.z1])])].sort((a, b) => a - b);
  for (let i = 0; i < xs.length - 1; i++) {
    // Merge the cells of one column into runs, to keep the box count small.
    let runStart = null;
    for (let j = 0; j <= zs.length - 1; j++) {
      const cx = (xs[i] + xs[i + 1]) / 2;
      const cz = j < zs.length - 1 ? (zs[j] + zs[j + 1]) / 2 : NaN;
      const inHole = j === zs.length - 1 || holes.some((h) => cx > h.x0 && cx < h.x1 && cz > h.z0 && cz < h.z1);
      if (!inHole && runStart === null) runStart = zs[j];
      if (inHole && runStart !== null) {
        box(cx, -0.2, (runStart + zs[j]) / 2, xs[i + 1] - xs[i], 0.2, zs[j] - runStart, 'floor');
        runStart = null;
      }
    }
  }
}

/** A desk with two side panels: a crouching player fits underneath. */
function desk(cx, cz, { w = 1.2, d = 0.7, rot = false } = {}) {
  const topW = rot ? d : w;
  const topD = rot ? w : d;
  box(cx, TABLE_Y, cz, topW, 0.06, topD, 'wood');
  if (rot) {
    box(cx, 0, cz - (w / 2 - 0.04), d, TABLE_Y, 0.08, 'woodDark');
    box(cx, 0, cz + (w / 2 - 0.04), d, TABLE_Y, 0.08, 'woodDark');
  } else {
    box(cx - (w / 2 - 0.04), 0, cz, 0.08, TABLE_Y, d, 'woodDark');
    box(cx + (w / 2 - 0.04), 0, cz, 0.08, TABLE_Y, d, 'woodDark');
  }
}

/**
 * A lab bench: a worktop on two end panels, with a cupboard back on the north
 * side, so a crouching player fits underneath but can only get in from the south.
 */
function labBench(cx, cz, w = 2.6) {
  const d = 0.85;
  box(cx, TABLE_Y, cz, w, 0.06, d, 'plain', { color: 0x2e3238 }); // dark resin worktop
  box(cx - w / 2 + 0.04, 0, cz, 0.08, TABLE_Y, d, 'woodDark', { color: 0x6b6f76 });
  box(cx + w / 2 - 0.04, 0, cz, 0.08, TABLE_Y, d, 'woodDark', { color: 0x6b6f76 });
  box(cx, 0, cz - d / 2 + 0.04, w, TABLE_Y, 0.08, 'woodDark', { color: 0x6b6f76 }); // cupboard back
}

/** A chair. */
function chair(cx, cz) {
  box(cx, 0, cz, 0.42, 0.46, 0.42, 'woodDark', { color: 0x8a6844 });
  box(cx, 0.46, cz - 0.18, 0.42, 0.45, 0.06, 'woodDark', { color: 0x8a6844 }); // backrest
}

/** A bookshelf: thin boards and books to look at, one invisible solid box to collide with. */
function shelf(cx, cz, w, rot = false, h = 2.2) {
  const d = 0.4;
  const W_ = rot ? d : w; // size along x
  const D_ = rot ? w : d; // size along z
  box(cx, 0, cz, W_, h, D_, 'woodDark', { invisible: true }); // collision filler
  const along = (a, b) => (rot ? [a, b] : [b, a]); // (across, along) -> (dx, dz) for thin boards
  // Back panel and two sides
  {
    const [dx, dz] = along(0.04, w);
    box(cx, 0, cz + D_ / 2 - 0.02, dx, h, dz, 'woodDark', { noCollide: true });
  }
  for (const s of [-1, 1]) {
    const [dx, dz] = along(d, 0.04);
    box(cx + s * (W_ / 2 - 0.02), 0, cz, rot ? dz : dx, h, rot ? dx : dz, 'woodDark', { noCollide: true });
  }
  // Shelf boards with books between them
  const levels = Math.max(1, Math.round((h - 0.06) / 0.56));
  const step = (h - 0.06) / levels;
  for (let i = 0; i <= levels; i++) {
    const [dx, dz] = along(d, w);
    box(cx, i * step, cz, dx, 0.05, dz, 'woodDark', { noCollide: true });
    if (i < levels) {
      const [bx, bz] = along(d - 0.1, w - 0.1);
      box(cx, i * step + 0.05, cz, bx, step - 0.05, bz, 'books', { noCollide: true });
    }
  }
}

/* ------------------------------------------------------------------ */
/* Hiding places a player can climb into (lockers, wardrobes)          */
/* ------------------------------------------------------------------ */

/**
 * HIDEABLES: [{ id, kind, x, y, z, w, d, h, face: [nx, nz], room }]
 *   (x, y, z) = centre of the cabinet's floor, face = the side its door is on.
 * A hider standing in front presses E to step inside (see server/game.js);
 * the seeker presses E in front of it to pull the door open.
 */
export const HIDEABLES = [];
const FACES = { n: [0, -1], s: [0, 1], e: [1, 0], w: [-1, 0] };

/** A metal locker (0.7 wide, 0.55 deep, 2 m tall) standing against a wall, door facing `face`. */
function locker(cx, cz, face, room) {
  const [nx, nz] = FACES[face];
  const along = nx === 0; // door on the north/south side: the locker runs along x
  const w = along ? 0.7 : 0.55;
  const d = along ? 0.55 : 0.7;
  box(cx, 0, cz, w, 2.0, d, 'metal', { color: 0x5d6e66 });
  // Vent slits on the door (decoration).
  for (const y of [1.55, 1.65, 1.75]) box(cx + nx * (along ? 0 : d / 2 + 0.006), y, cz + nz * (along ? w / 2 + 0.006 : 0), along ? 0.4 : 0.012, 0.03, along ? 0.012 : 0.4, 'plain', { color: 0x1a1d1c, noCollide: true });
  HIDEABLES.push({ id: `locker-${HIDEABLES.length + 1}`, kind: 'locker', x: cx, y: lift, z: cz, w: along ? 0.7 : 0.55, d: along ? 0.55 : 0.7, h: 2.0, face: [nx, nz], room });
}

/** Wardrobe cabinet. `rot` turns it to run along z. `face` = door side (only for hideable ones). */
function wardrobe(cx, cz, rot = false, face = null, room = null) {
  box(cx, 0, cz, rot ? 0.6 : 1.8, 2.0, rot ? 1.8 : 0.6, 'woodDark', { color: 0x6b4a2e });
  if (face) {
    HIDEABLES.push({ id: `wardrobe-${HIDEABLES.length + 1}`, kind: 'wardrobe', x: cx, y: lift, z: cz, w: rot ? 0.6 : 1.8, d: rot ? 1.8 : 0.6, h: 2.0, face: FACES[face], room });
  }
}

/** Bed with a solid base. */
function bed(cx, cz) {
  box(cx, 0, cz, 2.0, 0.5, 1.0, 'woodDark');
  box(cx, 0.5, cz, 1.9, 0.18, 0.9, 'fabric', { color: 0x7a8aa5 });
  box(cx, 0.68, cz, 0.5, 0.1, 0.9, 'paper', { color: 0xd8d4c4 }); // pillow
}

/* ------------------------------------------------------------------ */
/* Windows: glowing night panes on the inside face of exterior walls  */
/* ------------------------------------------------------------------ */

/** windowX: on a north/south wall. side: 'n' (wall at z = 0) or 's' (wall at z = D). */
function windowX(side, cx, w, y0, h) {
  box(cx, y0, side === 'n' ? 0.035 : D - 0.035, w, h, 0.07, 'window', { noCollide: true });
}
/** windowZ: on a west/east wall. side: 'w' (wall at x = 0) or 'e' (wall at x = W). */
function windowZ(side, cz, d, y0, h) {
  box(side === 'w' ? 0.035 : W - 0.035, y0, cz, 0.07, h, d, 'window', { noCollide: true });
}

/* ================================================================== */
/* Stairwells down to the tunnel (holes in the ground slab)            */
/* ================================================================== */

// Boiler room: the stairs run along x, top step at the east end, bottom at the west end.
const BOILER_STAIRS = { x0: 3.4, x1: 7.3, z0: 22.6, z1: 23.8 };
// Equipment room: the stairs run along z, top step at the south end, bottom at the north end.
const GYM_STAIRS = { x0: 44.7, x1: 45.9, z0: 13.3, z1: 17.2 };
// The floor holes reach a little past the low end of each staircase, so nobody
// bumps their head on the slab edge when climbing off the bottom step.
const BOILER_HOLE = { ...BOILER_STAIRS, x0: BOILER_STAIRS.x0 - 0.3 };
const GYM_HOLE = { ...GYM_STAIRS, z0: 13.1 };
const TUNNEL_STEPS = 6;
const TSTEP_RISE = -TUNNEL_Y / TUNNEL_STEPS; // 0.4
const TSTEP_RUN = 0.65;

/* ================================================================== */
/* Exterior shell (full height, one storey tall everywhere)            */
/* ================================================================== */

groundSlab(-ET, -ET, W + ET, D + ET, [BOILER_HOLE, GYM_HOLE]);
wallX(-ET / 2, -ET, W + ET, { t: ET, h: TOP }); // north
wallX(D + ET / 2, -ET, W + ET, { t: ET, h: TOP, doors: [{ at: DOOR.exitDock }, { at: DOOR.exitGym }] }); // south, with two exits
wallZ(-ET / 2, -ET, D + ET, { t: ET, h: TOP, doors: [{ at: DOOR.exitWest }] }); // west, with the library exit
wallZ(W + ET / 2, -ET, D + ET, { t: ET, h: TOP }); // east
ceiling(-ET, -ET, W + ET, D + ET, TOP - 0.2); // roof over everything

/* ================================================================== */
/* Ground floor: interior walls                                       */
/* ================================================================== */

// North side of the main corridor (z = 10.5)
// Walls under the first floor stop at the slab's underside (UNDER), so their tops
// never poke through the upstairs floorboards.
wallX(10.5, 0, 13.5, { doors: [{ at: DOOR.classACorridor }], h: UNDER }); // classroom A
wallX(10.5, 13.5, 17.5, { doors: [{ at: DOOR.itCorridor }], h: UNDER }); // IT closet
wallX(10.5, 17.5, OLD_W, { doors: [{ at: DOOR.classBCorridor }] }); // classroom B
// Cloakroom / IT closet
wallX(6, 13.5, 17.5, { doors: [{ at: DOOR.cloakIt }], h: UNDER });
wallZ(13.5, 0, 10.5, { doors: [{ at: DOOR.classACloak }], h: UNDER }); // classroom A | cloakroom + IT
wallZ(17.5, 0, 10.5, { doors: [{ at: DOOR.ductCloak, w: 1.0, h: CRAWL_H }] }); // cloakroom + IT | classroom B (duct entrance)
// South side of the main corridor (z = 13). The cross corridor joins openly.
wallX(13, 0, 8, { doors: [{ at: DOOR.libCorridor }], h: UNDER }); // library
wallX(13, 8, 13.5, { doors: [{ at: DOOR.cafCorridor }], h: UNDER }); // cafeteria
wallX(13, 17.5, 24, { doors: [{ at: DOOR.hallCorridor }] }); // entrance hall
wallX(13, 24, OLD_W, { doors: [{ at: DOOR.restroomCorridor }] }); // restroom
// West wing
wallX(19.5, 0, 8, { doors: [{ at: DOOR.libBoiler }] }); // library | boiler room
wallZ(8, 13, 24, { doors: [{ at: DOOR.libCaf }, { at: DOOR.boilerCaf }] }); // library + boiler | cafeteria
// Cross corridor and entrance hall
wallZ(13.5, 13, 24, { doors: [{ at: DOOR.cafCross }] }); // cafeteria | cross corridor
wallZ(17.5, 13, 24, { doors: [{ at: DOOR.hallCross }] }); // cross corridor | entrance hall
wallZ(24, 13, 24, { doors: [{ at: DOOR.hallRestroom }, { at: DOOR.hallStorage }] }); // hall | restroom + storage
wallX(19, 24, OLD_W); // restroom | storage (solid: the stall row stands against it)

// The old building's east wall, now between the old part and the new wing.
// It stays as thick as an outside wall; the gym side is full height.
wallZ(OLD_W + ET / 2, 0, 13, { t: ET, h: GH, doors: [{ at: DOOR.ductChem, w: 1.0, h: CRAWL_H }, { at: DOOR.eastCorridor }] });
wallZ(OLD_W + ET / 2, 13, D, { t: ET, h: TOP, doors: [{ at: DOOR.ventGym, w: 0.9, h: CRAWL_H }] });

// East wing
const EAST = OLD_W + ET; // 30.3: inside face of the old east wall
wallX(10.5, EAST, W, { doors: [{ at: DOOR.chem }, { at: DOOR.physics }] }); // labs | east corridor
wallX(13, EAST, W, { doors: [{ at: DOOR.gym, w: 2.4 }] }); // east corridor | gym
wallZ(38, 0, 10.5, { doors: [{ at: DOOR.labs }] }); // chemistry | physics
wallX(2.5, EAST, 32.6, { doors: [{ at: DOOR.chemStore, w: 1.2 }] }); // chemical store
wallZ(32.6, 0, 2.5);
wallZ(42.5, 13, 17.5, { doors: [{ at: DOOR.equipment }] }); // gym | equipment room
wallX(17.5, 42.5, W);

/* ------------------------------------------------------------------ */
/* Upper tier: the cross corridor, the hall and the gym are 6 m tall,  */
/* so the walls around them continue above the neighbouring ceilings. */
/* ------------------------------------------------------------------ */

upper = true;
wallZ(13.5, 13, 24, { y0: GH, h: TOP - GH, hidden: true });
wallZ(17.5, 0, 24, { y0: GH, h: TOP - GH, hidden: true });
wallX(13, 17.5, 24, { y0: GH, h: TOP - GH, hidden: true });
wallZ(24, 13, 24, { y0: GH, h: TOP - GH, hidden: true });
wallX(13, EAST, W, { y0: GH, h: TOP - GH, hidden: true }); // gym, north wall
wallZ(42.5, 13, 17.5, { y0: GH, h: TOP - GH, hidden: true }); // gym, around the equipment room
wallX(17.5, 42.5, W, { y0: GH, h: TOP - GH, hidden: true });
upper = false;

/* ================================================================== */
/* Ground floor: ceilings of the single-storey rooms                  */
/* ================================================================== */

ceiling(0, 13, 8, 19.5, GH - 0.2); // library
ceiling(0, 19.5, 8, D, GH - 0.2); // boiler room
ceiling(8, 13, 13.5, D, GH - 0.2); // cafeteria
ceiling(17.5, 0, OLD_W, 13, GH - 0.2); // classroom B + corridor
ceiling(24, 13, OLD_W, D, GH - 0.2); // restroom + storage
ceiling(13.5, 13, 17.5, D, 6.0); // cross corridor (tall)
ceiling(17.5, 13, 24, D, 6.0); // entrance hall (tall)
ceiling(EAST, 0, W, 13, GH - 0.2); // labs + east corridor
ceiling(42.5, 13, W, 17.5, GH - 0.2); // equipment room

/* ================================================================== */
/* Staircase: in the cross corridor, climbing northwards              */
/* x 15.8 .. 17.4, from the floor at z = 19 up to the landing at 3.2  */
/* Eight steps of 0.4 m rise and 0.65 m tread: the tread must be      */
/* deeper than the player box (0.6 m) or standing on it would clip    */
/* into the next riser, and the rise must stay under stepHeight.      */
/* ================================================================== */

const STEPS = 8;
const STEP_RISE = FLOOR_Y / STEPS;
const STEP_RUN = 5.2 / STEPS;
const STAIR_X = 16.6;
for (let i = 0; i < STEPS; i++) {
  const z = 19 - (i + 0.5) * STEP_RUN;
  box(STAIR_X, 0, z, 1.6, STEP_RISE * (i + 1), STEP_RUN + 0.01, 'floorWood', { color: 0x8a7256 });
  // Railing on the open (west) side, one segment per step so it follows the slope.
  box(15.8, STEP_RISE * (i + 1), z, 0.08, 1.0, STEP_RUN + 0.01, 'metal', { seeThrough: true });
}

/* ================================================================== */
/* First floor                                                        */
/* ================================================================== */

slab(0, 0, 8, 8); // bedroom 1
slab(8, 0, 15.8, 8); // bedroom 2
slab(0, 8, 15.8, 13.5); // upstairs corridor
slab(15.8, 10.5, 17.5, 13.7); // stair landing
ceiling(15.8, 0, 17.5, 13.7, GH - 0.2); // closes the strip beside the landing

lift = FLOOR_Y;
upper = true;
wallX(8, 0, 15.8, { doors: [{ at: DOOR.bed1Corridor }, { at: DOOR.bed2Corridor }], h: FH }); // bedrooms | corridor
wallZ(8, 0, 8, { h: FH }); // bedroom 1 | bedroom 2
wallZ(15.8, 0, 10.5, { h: FH }); // bedroom 2 | landing
wallX(13.5, 0, 15.8, { h: FH }); // upstairs corridor, south wall
wallX(10.5, 15.8, 17.5, { h: TOP - FLOOR_Y }); // landing, north wall
ceiling(0, 0, 15.8, 13.5, 6.0); // roof of the first floor
ceiling(15.8, 0, 17.5, 13.7, 6.0);

// Bedroom 1: two beds, a wardrobe you can hide in, a nightstand
bed(1.5, 2.0);
bed(1.5, 5.0);
wardrobe(6.6, 1.0, false, 's', 'Bedroom 1');
box(5.0, 0, 6.7, 0.7, 0.55, 0.7, 'woodDark');
box(4.3, 0, 6.6, 2.2, 0.02, 2.4, 'rug', { noCollide: true });
// Bedroom 2: two beds, a wardrobe you can hide in, a desk
bed(9.5, 2.0);
bed(12.5, 2.0);
wardrobe(14.8, 6.0, false, 'n', 'Bedroom 2');
desk(9.3, 6.8);
chair(9.3, 5.9);
// Upstairs corridor: console table and a plant
box(3.0, 0, 12.9, 1.6, 0.8, 0.4, 'woodDark');
box(10.0, 0, 12.9, 0.5, 0.8, 0.5, 'plastic', { color: 0x3f7f46 });
box(10.0, 0.8, 12.9, 0.36, 0.4, 0.36, 'plant', { noCollide: true });
windowX('n', 11, 2.2, 0.8, 1.4); // bedroom 2
windowZ('w', 5, 2.0, 0.8, 1.4); // bedroom 1
lift = 0;
upper = false;

/* ================================================================== */
/* Maintenance tunnel (y = -2.4)                                      */
/* ================================================================== */

/*
 * Three straight parts: A runs north from the boiler room stairs (under the
 * library), B runs east under the corridors, C runs south to the stairs in the
 * equipment room. Walls go from the tunnel floor up to the ground slab, whose
 * underside is the tunnel ceiling (2.2 m clearance).
 */
const TY = TUNNEL_Y;
const TW_H = -0.2 - (TY - 0.2); // wall height: from below the tunnel floor to the slab
const tunnelWallX = (z, x0, x1) => box((x0 + x1) / 2, TY - 0.2, z, x1 - x0, TW_H, T, 'wallCool', { color: 0x6e7470 });
const tunnelWallZ = (x, z0, z1) => box(x, TY - 0.2, (z0 + z1) / 2, T, TW_H, z1 - z0, 'wallCool', { color: 0x6e7470 });
const tunnelFloor = (x0, z0, x1, z1) => box((x0 + x1) / 2, TY - 0.2, (z0 + z1) / 2, x1 - x0, 0.2, z1 - z0, 'floor', { color: 0x6a665e });

tunnelFloor(1.4, 11, 3.4, 23.8); // A
tunnelFloor(3.4, 11, 45.9, 13); // B
tunnelFloor(44.7, 13, 45.9, GYM_STAIRS.z0); // C (the stairs start at z 13.3)
// Alcoves: dark niches in the south wall of part B.
const ALCOVES = [12, 26, 38];
for (const ax of ALCOVES) tunnelFloor(ax - 0.6, 13, ax + 0.6, 13.8);

// Walls of A
tunnelWallZ(1.325, 10.925, 23.875); // west
tunnelWallX(23.875, 1.25, BOILER_STAIRS.x0); // south end (the stairwell continues east)
tunnelWallZ(3.475, 13.075, BOILER_STAIRS.z0 - 0.075); // east, up to the stairwell
// Walls of B
tunnelWallX(10.925, 1.25, 46.05); // north
{
  // South wall of B, between part A, the alcoves and part C.
  const stops = [3.4, ...ALCOVES.flatMap((ax) => [ax - 0.6, ax + 0.6]), 44.7];
  for (let i = 0; i < stops.length; i += 2) tunnelWallX(13.075, stops[i], stops[i + 1]);
  for (const ax of ALCOVES) {
    tunnelWallX(13.875, ax - 0.675, ax + 0.675);
    tunnelWallZ(ax - 0.675, 13.0, 13.875);
    tunnelWallZ(ax + 0.675, 13.0, 13.875);
  }
}
// Walls of C (and of the equipment room stairwell below the floor)
tunnelWallZ(45.975, 10.85, GYM_STAIRS.z1 + 0.075); // east
tunnelWallZ(44.625, 13.0, GYM_STAIRS.z1 + 0.075); // west
tunnelWallX(GYM_STAIRS.z1 + 0.075, 44.55, 46.05); // south end
// Boiler stairwell, below the floor
tunnelWallX(BOILER_STAIRS.z0 - 0.075, 3.475, BOILER_STAIRS.x1 + 0.075); // north
tunnelWallX(BOILER_STAIRS.z1 + 0.075, BOILER_STAIRS.x0, BOILER_STAIRS.x1 + 0.075); // south
tunnelWallZ(BOILER_STAIRS.x1 + 0.075, BOILER_STAIRS.z0 - 0.15, BOILER_STAIRS.z1 + 0.15); // east end

// Boiler room stairs: down westwards. Step 0 is the lowest (west end).
for (let i = 0; i < TUNNEL_STEPS; i++) {
  const x = BOILER_STAIRS.x0 + (i + 0.5) * TSTEP_RUN;
  const top = TY + TSTEP_RISE * (i + 1);
  box(x, TY, (BOILER_STAIRS.z0 + BOILER_STAIRS.z1) / 2, TSTEP_RUN + 0.01, top - TY, BOILER_STAIRS.z1 - BOILER_STAIRS.z0, 'floor', { color: 0x77726a });
}
// Railings around the boiler stairwell at floor level: along the north edge (the
// top step stays open so you can step on from the side) and across the low end.
box((BOILER_HOLE.x0 + BOILER_STAIRS.x1 - TSTEP_RUN) / 2, 0, BOILER_STAIRS.z0 - 0.04, BOILER_STAIRS.x1 - TSTEP_RUN - BOILER_HOLE.x0, 1.0, 0.08, 'metal', { seeThrough: true });
box(BOILER_HOLE.x0 - 0.04, 0, (BOILER_STAIRS.z0 + BOILER_STAIRS.z1) / 2, 0.08, 1.0, BOILER_STAIRS.z1 - BOILER_STAIRS.z0, 'metal', { seeThrough: true });

// Equipment room stairs: down northwards. Step 0 is the lowest (north end).
for (let i = 0; i < TUNNEL_STEPS; i++) {
  const z = GYM_STAIRS.z0 + (i + 0.5) * TSTEP_RUN;
  const top = TY + TSTEP_RISE * (i + 1);
  box((GYM_STAIRS.x0 + GYM_STAIRS.x1) / 2, TY, z, GYM_STAIRS.x1 - GYM_STAIRS.x0, top - TY, TSTEP_RUN + 0.01, 'floor', { color: 0x77726a });
}
// Railing along the west edge (open next to the top step, at the south end).
box(GYM_STAIRS.x0 - 0.04, 0, (GYM_HOLE.z0 + GYM_STAIRS.z1 - TSTEP_RUN) / 2, 0.08, 1.0, GYM_STAIRS.z1 - TSTEP_RUN - GYM_HOLE.z0, 'metal', { seeThrough: true });

// Pipes along the tunnel ceiling (decoration).
box(23.6, -0.55, 11.25, 44.4, 0.16, 0.16, 'metal', { color: 0x7a5a3e, noCollide: true });
box(23.6, -0.5, 11.55, 44.4, 0.1, 0.1, 'metal', { color: 0x5d6168, noCollide: true });

/* ================================================================== */
/* Exits: each a door with a small lit porch outside                  */
/* ================================================================== */

/**
 * EXITS: each hider is given ONE of these each round (server/game.js).
 *   door = the door's box (same numbers as the 'exitDoor' box below); it swings
 *          outwards around a hinge at one end (client/stations.js)
 *   zone = stepping into this box (the porch) means that hider has escaped
 *   out  = the direction "outside" (unit vector), for the door swing
 */
export const EXITS = [
  {
    id: 'west',
    name: 'Library door',
    room: 'Library',
    hint: 'the green door on the west wall of the library',
    door: { x: 0.15, y: 0, z: DOOR.exitWest, w: 0.32, h: DOOR_H, d: 1.42 },
    zone: { x0: -2.2, y0: -0.5, z0: DOOR.exitWest - 1.0, x1: -0.35, y1: 2.5, z1: DOOR.exitWest + 1.0 },
    out: [-1, 0],
  },
  {
    id: 'dock',
    name: 'Loading dock',
    room: 'Cafeteria',
    hint: 'the roller door behind the serving counter in the cafeteria',
    door: { x: DOOR.exitDock, y: 0, z: D + 0.15, w: 1.42, h: DOOR_H, d: 0.32 },
    zone: { x0: DOOR.exitDock - 1.0, y0: -0.5, z0: D + 0.35, x1: DOOR.exitDock + 1.0, y1: 2.5, z1: D + 2.2 },
    out: [0, 1],
  },
  {
    id: 'gym',
    name: 'Gym fire exit',
    room: 'Gym',
    hint: 'the fire exit on the south wall of the gym',
    door: { x: DOOR.exitGym, y: 0, z: D + 0.15, w: 1.42, h: DOOR_H, d: 0.32 },
    zone: { x0: DOOR.exitGym - 1.0, y0: -0.5, z0: D + 0.35, x1: DOOR.exitGym + 1.0, y1: 2.5, z1: D + 2.2 },
    out: [0, 1],
  },
];

for (const e of EXITS) {
  const dd = e.door;
  box(dd.x, dd.y, dd.z, dd.w, dd.h, dd.d, 'exitDoor');
  // Porch: floor, three walls, a ceiling. 2.4 wide, 2.0 deep, outside the doorway.
  const [ox, oz] = e.out;
  const cx = dd.x + ox * 1.3 + (ox !== 0 ? -0.15 * ox : 0);
  const cz = dd.z + oz * 1.3 + (oz !== 0 ? -0.15 * oz : 0);
  if (ox !== 0) {
    box(cx, -0.2, dd.z, 2.0, 0.2, 2.4, 'floor');
    box(cx, 0, dd.z - 1.125, 2.0, 2.6, 0.15, 'wallCool');
    box(cx, 0, dd.z + 1.125, 2.0, 2.6, 0.15, 'wallCool');
    box(cx + ox * 0.925, 0, dd.z, 0.15, 2.6, 2.4, 'wallCool');
    box(cx, 2.6, dd.z, 2.0, 0.15, 2.4, 'ceiling', { lobbyHidden: true });
  } else {
    box(dd.x, -0.2, cz, 2.4, 0.2, 2.0, 'floor');
    box(dd.x - 1.125, 0, cz, 0.15, 2.6, 2.0, 'wallCool');
    box(dd.x + 1.125, 0, cz, 0.15, 2.6, 2.0, 'wallCool');
    box(dd.x, 0, cz + oz * 0.925, 2.4, 2.6, 0.15, 'wallCool');
    box(dd.x, 2.6, cz, 2.4, 0.15, 2.0, 'ceiling', { lobbyHidden: true });
  }
}

/* ================================================================== */
/* Furniture — ground floor                                           */
/* ================================================================== */

// --- Classroom A: four columns of desks, teacher's desk, a cabinet ---
for (const row of [2.5, 5.2, 7.9]) {
  for (const col of [2.2, 5.0, 7.8, 10.6]) {
    desk(col, row);
    chair(col, row + 0.75);
  }
}
desk(11.8, 1.0, { w: 1.8, d: 0.8 }); // teacher's desk
wardrobe(12.9, 5.2, true); // cabinet against the east wall
box(0.9, 0, 9.6, 0.8, 1.0, 0.8, 'metal', { color: 0x7d848b }); // old radiator
windowX('n', 3, 2.4, 0.9, 1.6);
windowX('n', 8, 2.4, 0.9, 1.6);

// --- Classroom B: a few desks, stacked chairs, crates, and the crawl duct ---
desk(21.5, 2.2, { rot: true });
desk(21.5, 4.0, { rot: true });
desk(23.5, 2.2, { rot: true });
chair(25.4, 5.0);
chair(25.4, 5.6);
chair(26.0, 5.3);
wardrobe(29.4, 4.6, true);
box(28.8, 0, 8.4, 1.1, 1.1, 1.1, 'wood');
box(28.8, 1.1, 8.4, 0.8, 0.8, 0.8, 'wood');
windowX('n', 22, 2.6, 0.9, 1.6);
windowX('n', 25.5, 2.0, 0.9, 1.6);
// Crawl duct along the north wall, from the cloakroom to the chemical store:
// a sheet-metal box 1 m high; only a crouching player fits inside.
box((17.575 + OLD_W) / 2, CRAWL_H - 0.05, 0.61, OLD_W - 17.575, 0.1, 1.22, 'metal', { color: 0x8a9196 }); // top
box((17.575 + OLD_W) / 2, 0, 1.16, OLD_W - 17.575, CRAWL_H + 0.05, 0.12, 'metal', { color: 0x8a9196 }); // inner side

// --- Library: shelf rows with a clear aisle along the west wall to the exit ---
shelf(3.0, 15.4, 2.8);
shelf(3.0, 17.4, 2.8);
shelf(6.55, 15.4, 2.3);
shelf(6.55, 17.4, 2.3);
desk(5.8, 18.75, { w: 2.0, d: 0.9 }); // reading table (clear of the doors)
chair(5.8, 17.9);
desk(5.8, 14.0, { w: 2.0, d: 0.9 });
chair(5.8, 14.9);
desk(0.75, 14.2, { w: 1.1, d: 0.6 }); // librarian's terminal, north of the exit
windowZ('w', 18.2, 2.0, 0.9, 1.6);

// --- Boiler room: boiler, pipe, crates, and the stairs down to the tunnel ---
box(1.4, 0, 21.0, 1.2, 2.0, 1.2, 'metal', { color: 0x8a5a3a });
box(1.4, 2.0, 21.0, 0.5, 0.7, 0.5, 'metal', { color: 0x8a5a3a });
box(1.4, 2.7, 20.3, 0.3, 0.3, 1.4, 'metal', { color: 0x77503a });
box(4.6, 0, 20.4, 0.9, 0.9, 0.9, 'wood');
box(5.6, 0, 20.4, 0.9, 0.9, 0.9, 'wood');
box(5.1, 0.9, 20.4, 0.9, 0.9, 0.9, 'wood');
box(7.4, 0, 20.3, 0.9, 1.4, 0.9, 'metal');

// --- Cafeteria: two long tables with benches, serving counter ---
for (const z of [16.5, 20.5]) {
  box(11.0, TABLE_Y, z, 2.8, 0.06, 1.0, 'wood'); // table top
  box(9.75, 0, z, 0.1, TABLE_Y, 0.9, 'metal'); // legs
  box(12.25, 0, z, 0.1, TABLE_Y, 0.9, 'metal');
  box(11.0, 0, z - 0.85, 2.6, 0.46, 0.3, 'woodDark'); // benches
  box(11.0, 0, z + 0.85, 2.6, 0.46, 0.3, 'woodDark');
}
box(9.6, 0, 23.45, 3.2, 1.0, 0.7, 'metal', { color: 0x9aa2ab }); // serving counter
box(9.6, 1.0, 23.45, 3.2, 0.08, 0.7, 'metal');

// --- Cloakroom: benches, a row of lockers you can hide in, the duct entrance ---
box(14.8, 0, 1.3, 2.0, 0.46, 0.4, 'wood');
box(14.6, 0, 3.6, 1.6, 0.46, 0.4, 'wood');
for (const z of [2.2, 2.95, 3.7, 4.45]) locker(17.15, z, 'w', 'Cloakroom');

// --- IT closet: server racks with a gap between them (cold blue corner) ---
box(14.2, 0, 7.0, 0.7, 2.0, 1.6, 'metal', { color: 0x3a4148 });
box(14.2, 0, 9.2, 0.7, 2.0, 1.2, 'metal', { color: 0x3a4148 });
desk(16.6, 9.8, { w: 1.1, d: 0.6 });

// --- Restroom: sink counter, three stalls you can step into ---
box(29.6, 0, 14.0, 0.7, 0.85, 2.8, 'wallTile'); // sink counter, shallow so the mirror panel above it is in reach
box(29.6, 0.85, 14.0, 0.7, 0.08, 2.8, 'metal');
for (const x of [26.2, 27.2, 28.2, 29.2]) box(x, 0, 18.25, 0.08, 2.0, 1.3, 'wallTile');
for (const x of [26.7, 27.7, 28.7]) box(x, 0, 18.6, 0.4, 0.42, 0.5, 'plain', { color: 0xe8e8e0 });

// --- Storage room: racks and boxes (the dark corner) ---
shelf(29.4, 21.5, 3.0, true, 1.8);
shelf(27.3, 20.0, 2.6, false, 1.8);
box(28.0, 0, 22.8, 1.0, 0.9, 1.0, 'wood');
box(28.0, 0.9, 22.8, 0.7, 0.7, 0.7, 'wood');
box(24.6, 0, 23.2, 0.9, 0.8, 0.9, 'metal');

// --- Entrance hall: reception desk, benches, planter ---
box(18.7, 0, 14.2, 2.0, 1.05, 0.8, 'woodDark', { menu: 'play' });
box(18.7, 1.05, 14.2, 2.0, 0.06, 0.8, 'wood', { menu: 'play' });
box(22.6, 0, 22.8, 2.0, 0.45, 0.5, 'fabric', { color: 0x5a6b4f });
box(18.7, 0, 22.8, 2.0, 0.45, 0.5, 'fabric', { color: 0x5a6b4f });
box(23.3, 0, 13.8, 0.7, 0.9, 0.7, 'plastic', { color: 0x3f7f46, menu: 'credits' }); // planter (in the corner, clear of the doors)
box(23.3, 0.9, 13.8, 0.5, 0.5, 0.5, 'plant', { noCollide: true, menu: 'credits' });
// Notice board on the west wall and a fuse box on the east wall (start-menu objects)
box(17.6, 1.2, 16.6, 0.05, 1.1, 1.7, 'woodDark', { noCollide: true, menu: 'howto' });
box(17.64, 1.27, 16.6, 0.03, 0.96, 1.56, 'fabric', { noCollide: true, color: 0xb08a5a, menu: 'howto' });
for (const [z, y, c] of [[16.1, 1.85, 0xe8e2cc], [16.65, 1.6, 0xf2d27a], [17.1, 1.9, 0xcfe3f0], [16.35, 1.42, 0xe8e2cc], [17.0, 1.45, 0xf0b8b8]]) {
  box(17.665, y - 0.15, z, 0.01, 0.3, 0.24, 'paper', { noCollide: true, color: c, menu: 'howto' });
}
box(23.86, 1.0, 17.7, 0.12, 0.8, 0.6, 'metal', { noCollide: true, color: 0x6f7780, menu: 'settings' });
box(23.79, 1.25, 17.7, 0.02, 0.06, 0.06, 'lamp', { noCollide: true, menu: 'settings' });
box(23.86, 1.8, 17.7, 0.06, 1.4, 0.06, 'metal', { noCollide: true, color: 0x55595e, menu: 'settings' }); // cable up to the ceiling
windowX('s', 20.5, 3.0, 1.2, 2.2); // tall windows
windowX('s', 20.5, 3.0, 3.8, 1.8);

/* ================================================================== */
/* Furniture — east wing                                              */
/* ================================================================== */

// --- East corridor: lockers along the north wall ---
for (const x of [31.0, 31.7, 32.4]) locker(x, 10.85, 's', 'East corridor');
for (const x of [36.6, 37.3, 38.0, 38.7]) locker(x, 10.85, 's', 'East corridor');
for (const x of [44.6, 45.3]) locker(x, 10.85, 's', 'East corridor');

// --- Chemistry lab: three rows of benches, a fume hood, the chemical store ---
for (const z of [3.7, 6.0, 8.3]) {
  labBench(31.9, z);
  labBench(35.6, z);
}
box(35.0, 0, 0.45, 2.2, 0.9, 0.8, 'metal', { color: 0x9aa2ab }); // fume hood base
box(35.0, 0.9, 0.45, 2.2, 1.4, 0.8, 'glass', { noCollide: true }); // its glass front
box(35.0, 2.3, 0.45, 2.2, 0.5, 0.8, 'metal', { color: 0x9aa2ab, noCollide: true });
box(35.0, 0.9, 0.12, 2.2, 1.4, 0.15, 'metal', { color: 0x6f767c }); // back wall of the hood
box(30.6, 0, 2.1, 0.6, 1.6, 0.5, 'woodDark', { color: 0x6b6f76 }); // shelf in the store
locker(32.25, 1.0, 'w', 'Chemical store');
box(31.2, 1.0, 2.1, 0.5, 0.25, 0.4, 'plastic', { color: 0x4d9fd0, noCollide: true }); // bottles on the shelf
windowX('n', 33.5, 2.4, 1.2, 1.4);

// --- Physics lab: benches, an optics table you can crouch under ---
labBench(40.6, 3.4);
labBench(40.6, 6.4);
desk(44.6, 5.0, { w: 4.0, d: 1.2, rot: true }); // optics table
box(44.6, TABLE_Y + 0.06, 3.4, 0.3, 0.3, 0.3, 'metal', { color: 0x30343a, noCollide: true }); // laser
box(44.6, TABLE_Y + 0.06, 6.4, 0.08, 0.35, 0.3, 'glass', { noCollide: true }); // lens
windowZ('e', 5.0, 2.4, 1.0, 1.4);
windowX('n', 42, 2.4, 1.2, 1.4);

// --- Gym: bleachers you can crawl under, a stage with curtains ---
// A varnished sports floor with painted court lines (looks only, it lies on the slab).
box(36.25, 0, 18.5, 12.5, 0.005, 11, 'floorWood', { color: 0xb08250, noCollide: true });
const LINE = { color: 0xe6e0cf, noCollide: true };
box(36.25, 0.005, 18.5, 0.07, 0.003, 9.4, 'plain', LINE); // centre line
for (const z of [13.8, 23.2]) box(36.25, 0.005, z, 11.0, 0.003, 0.07, 'plain', LINE); // side lines
for (const x of [30.75, 41.75]) box(x, 0.005, 18.5, 0.07, 0.003, 9.4, 'plain', LINE); // end lines
box(36.25, 0.005, 18.5, 1.8, 0.003, 0.07, 'plain', LINE); // centre mark
// Bleachers rise towards the north wall, four tiers of 0.4 m. Each tier is a thin
// board with a riser in front, so the space under the top tiers is hollow:
// crawl in from either end.
for (let i = 0; i < 4; i++) {
  const z1 = 16.3 - 0.75 * i;
  const z0 = z1 - 0.75;
  const top = 0.4 * (i + 1);
  if (i === 0) box(35, 0, (z0 + z1) / 2, 8, top, 0.75, 'wood', { color: 0x8d6a45 });
  else {
    box(35, top - 0.08, (z0 + z1) / 2, 8, 0.08, 0.75, 'wood', { color: 0x8d6a45 }); // seat board
    box(35, top - 0.4, z1 - 0.04, 8, 0.32, 0.08, 'woodDark', { color: 0x5a432c }); // riser below its front edge
  }
}
// Stage in the south-east corner, steps up on its west side.
box(44.25, 0, 21.0, 3.5, 1.0, 6.0, 'floorWood', { color: 0x6e4a2e });
box(42.175, 0, 21.0, 0.65, 0.67, 2.0, 'floorWood', { color: 0x6e4a2e }); // upper step, next to the stage
box(41.525, 0, 21.0, 0.65, 0.34, 2.0, 'floorWood', { color: 0x6e4a2e }); // lower step
// Curtains across the stage: you can walk through them, but nobody sees through.
for (const z of [18.6, 19.8, 21.0, 22.2, 23.4]) box(44.0, 1.0, z, 0.08, 4.4, 1.25, 'fabric', { color: 0x7a1c22, noCollide: true, occludeOnly: true });
windowX('s', 32.5, 2.6, 3.4, 2.0);
windowX('s', 40.0, 2.6, 3.4, 2.0);

// --- Equipment room: mats, a ball cage, lockers, stairs down to the tunnel ---
box(43.2, 0, 13.65, 1.1, 1.1, 1.1, 'fabric', { color: 0x2f5aa8 }); // stack of gym mats in the corner
for (const x of [42.95, 43.65]) locker(x, 17.15, 'n', 'Equipment room');

/* ================================================================== */
/* Wings and fuse boxes (power cuts)                                  */
/* ================================================================== */

/**
 * During the seeking phase the power fails in one wing at a time (server/game.js).
 * A wing is a strip of the map along x (every level: tunnel and first floor too).
 * Each wing has a fuse box on a wall where a hider can bring the power back early.
 *   fuse = centre of the box's front face (y = its middle); face = the way it faces
 */
export const WINGS = [
  { id: 'west', name: 'West wing', x0: -Infinity, x1: 13.5, fuse: { x: 8.195, y: 1.3, z: 19.0, face: [1, 0], room: 'Cafeteria' } },
  { id: 'centre', name: 'Old building', x0: 13.5, x1: OLD_W, fuse: { x: 23.8, y: 1.4, z: 17.7, face: [-1, 0], room: 'Entrance hall' } },
  { id: 'east', name: 'East wing', x0: OLD_W, x1: Infinity, fuse: { x: EAST + 0.12, y: 1.3, z: 20.0, face: [1, 0], room: 'Gym' } },
];

/** The wing a point lies in. */
export function wingAt(x) {
  return WINGS.find((w) => x >= w.x0 && x < w.x1) || WINGS[0];
}

/** The spot in front of a fuse box, where a hider stands to fix it. */
export function fuseFront(w) {
  return { x: w.fuse.x + w.fuse.face[0] * 0.7, z: w.fuse.z + w.fuse.face[1] * 0.7 };
}

// West and east fuse boxes (the old building's box is the one in the entrance hall,
// see "Entrance hall" above): a grey cabinet with a cable up to the ceiling.
for (const w of WINGS) {
  if (w.id === 'centre') continue;
  const f = w.fuse;
  const along = f.face[0] !== 0; // on a wall that runs along z
  const cx = f.x - f.face[0] * 0.06; // the box is 0.12 deep, its back on the wall
  const cz = f.z - f.face[1] * 0.06;
  box(cx, f.y - 0.4, cz, along ? 0.12 : 0.6, 0.8, along ? 0.6 : 0.12, 'metal', { noCollide: true, color: 0x6f7780 });
  box(cx, f.y + 0.4, cz, 0.06, (w.id === 'east' ? TOP : GH) - f.y - 0.4, 0.06, 'metal', { noCollide: true, color: 0x55595e });
}

/* ================================================================== */
/* Lights                                                             */
/* ================================================================== */

/**
 * { x, y, z, color, intensity, distance } in three.js physical units.
 * `spot: true` makes a downward spotlight with shadows instead of a plain
 * point light: used in the tall hall so its bright lamps do not leak through
 * the walls into the neighbouring rooms. `ceil` = height of the ceiling the
 * lamp hangs from (for the cord); `noFixture` = no lamp drawn.
 * Only the lamps nearest the camera are lit at any moment (client/world.js).
 */
export const LIGHTS = [
  // Main corridor: pools of light
  { x: 4, y: GH - 0.3, z: 11.75, color: 0xffe2b8, intensity: 26, distance: 12 },
  { x: 12.5, y: GH - 0.3, z: 11.75, color: 0xffe2b8, intensity: 22, distance: 11 },
  { x: 26, y: GH - 0.3, z: 11.75, color: 0xffe2b8, intensity: 26, distance: 12 },
  { x: 34, y: GH - 0.3, z: 11.75, color: 0xffe2b8, intensity: 22, distance: 11 },
  { x: 42, y: GH - 0.3, z: 11.75, color: 0xffd9a0, intensity: 16, distance: 10 },
  // Classrooms
  { x: 4.5, y: GH - 0.3, z: 5, color: 0xffe2b8, intensity: 30, distance: 13 },
  { x: 10.5, y: GH - 0.3, z: 4, color: 0xffe2b8, intensity: 22, distance: 11 },
  { x: 23, y: GH - 0.3, z: 5, color: 0xffe2b8, intensity: 26, distance: 12 },
  // West wing
  { x: 4, y: GH - 0.3, z: 16.2, color: 0xffd9a0, intensity: 22, distance: 11 }, // library
  { x: 11, y: GH - 0.3, z: 18.5, color: 0xffe2b8, intensity: 26, distance: 12 }, // cafeteria
  { x: 3.8, y: GH - 0.3, z: 21.6, color: 0xff9a5a, intensity: 8, distance: 7 }, // boiler room, dim
  // Cross corridor (the pocket behind the stairs stays dark)
  { x: 14.7, y: GH - 0.3, z: 15.5, color: 0xffe2b8, intensity: 12, distance: 9 },
  // Small rooms
  { x: 15.5, y: GH - 0.3, z: 3, color: 0xffe2b8, intensity: 14, distance: 8 }, // cloakroom
  { x: 15.5, y: GH - 0.3, z: 8.5, color: 0x7ab0ff, intensity: 10, distance: 8 }, // IT closet, cold
  { x: 27, y: GH - 0.3, z: 16, color: 0xdfe8ff, intensity: 18, distance: 10 }, // restroom, cold
  { x: 27.5, y: GH - 0.3, z: 22, color: 0x9aff9a, intensity: 6, distance: 7 }, // storage, dim
  // Entrance hall: tall, brighter, shadowed so it stays inside the hall
  { x: 20.75, y: 5.7, z: 16.5, color: 0xffe2b8, intensity: 95, distance: 14, spot: true },
  { x: 20.75, y: 5.7, z: 21.5, color: 0xffe2b8, intensity: 80, distance: 13, spot: true },
  // East wing
  { x: 34, y: GH - 0.3, z: 5.5, color: 0xe6f4ff, intensity: 24, distance: 12 }, // chemistry, cold white
  { x: 31.4, y: GH - 0.3, z: 1.2, color: 0x9fd8ff, intensity: 5, distance: 5 }, // chemical store, dim
  { x: 42, y: GH - 0.3, z: 5.5, color: 0xe6f4ff, intensity: 22, distance: 12 }, // physics
  { x: 34, y: 5.4, z: 18.5, color: 0xffe9c9, intensity: 70, distance: 16, ceil: 6.0 }, // gym
  { x: 40, y: 5.4, z: 16.0, color: 0xffe9c9, intensity: 55, distance: 15, ceil: 6.0 },
  { x: 38, y: 5.4, z: 22.0, color: 0xffe9c9, intensity: 45, distance: 14, ceil: 6.0 },
  { x: 44.6, y: 4.6, z: 21.0, color: 0xff5a3a, intensity: 10, distance: 7, ceil: 6.0 }, // stage, red
  { x: 43.6, y: GH - 0.3, z: 15.2, color: 0xffd9a0, intensity: 6, distance: 6 }, // equipment room, dim
  // Tunnel: a few red work lamps, darkness in between
  { x: 2.4, y: -0.6, z: 18, color: 0xff6a40, intensity: 5, distance: 7, ceil: -0.2 },
  { x: 14, y: -0.6, z: 12, color: 0xff6a40, intensity: 5, distance: 7, ceil: -0.2 },
  { x: 30, y: -0.6, z: 12, color: 0xff6a40, intensity: 5, distance: 7, ceil: -0.2 },
  { x: 44, y: -0.6, z: 12, color: 0xff6a40, intensity: 5, distance: 7, ceil: -0.2 },
  // First floor
  { x: 4, y: 5.9, z: 4, color: 0xffd9a0, intensity: 18, distance: 10, upper: true }, // bedroom 1
  { x: 12, y: 5.9, z: 4, color: 0xffd9a0, intensity: 18, distance: 10, upper: true }, // bedroom 2
  { x: 7, y: 5.9, z: 10.75, color: 0xffe2b8, intensity: 20, distance: 11, upper: true }, // upstairs corridor
  // Exit porches: a green "way out" glow
  ...EXITS.map((e) => ({ x: e.door.x + e.out[0] * 1.3, y: 2.3, z: e.door.z + e.out[1] * 1.3, color: 0x8affa0, intensity: 7, distance: 6, noFixture: true })),
];

/** Lamp fixtures (decor) under every light: a cord up to the ceiling and a shade. */
for (const l of LIGHTS) {
  if (l.spot || l.noFixture) continue;
  const ceil = l.ceil ?? (l.upper ? 6.0 : GH);
  box(l.x, l.y + 0.05, l.z, 0.03, ceil - l.y - 0.05, 0.03, 'plain', { color: 0x222222, noCollide: true, lobbyHidden: l.upper || ceil > GH });
  box(l.x, l.y - 0.08, l.z, 0.5, 0.12, 0.5, 'lamp', { noCollide: true, lobbyHidden: !!l.upper || ceil > GH, wing: wingAt(l.x).id });
}
for (const l of LIGHTS.filter((l) => l.spot)) {
  box(l.x, l.y + 0.1, l.z, 0.03, 0.3, 0.03, 'plain', { color: 0x222222, noCollide: true, lobbyHidden: true });
  box(l.x, l.y - 0.1, l.z, 0.9, 0.2, 0.9, 'lamp', { noCollide: true, lobbyHidden: true, wing: wingAt(l.x).id });
}

/* ================================================================== */
/* Task stations                                                      */
/* ================================================================== */

/**
 * Task stations: a hider presses E near one to open its task.
 *   (x, y, z) = centre of the device; y is its bottom edge (0 = on the floor,
 *   higher = standing on a desk / counter / a wall bracket).
 *   yaw = which way the player looks at it (0 north, PI south, PI/2 west, -PI/2 east).
 *   mount = 'desk' (device sits on furniture) or 'wall' (on a bracket).
 *   label = short name shown in the world above the station.
 */
export const STATIONS = [
  { id: 'classroom-a', name: 'Classroom A', x: 11.8, y: TABLE_Y + 0.06, z: 1.0, yaw: 0, mount: 'desk', label: 'Teacher PC' },
  { id: 'classroom-b', name: 'Classroom B', x: 27.0, y: CRAWL_H + 0.05, z: 0.75, yaw: 0, mount: 'desk', label: 'Duct control' },
  { id: 'library', name: 'Library', x: 0.75, y: TABLE_Y + 0.06, z: 14.2, yaw: Math.PI / 2, mount: 'desk', label: 'Library PC' },
  { id: 'cafeteria', name: 'Cafeteria', x: 9.6, y: 1.08, z: 23.45, yaw: Math.PI, mount: 'desk', label: 'Cash register' },
  { id: 'boiler', name: 'Boiler room', x: 0.3, y: 1.1, z: 22.6, yaw: Math.PI / 2, mount: 'wall', label: 'Pressure panel' },
  { id: 'cloakroom', name: 'Cloakroom', x: 14.2, y: 1.0, z: 5.75, yaw: Math.PI, mount: 'wall', label: 'Locker terminal' },
  { id: 'it-closet', name: 'IT closet', x: 17.3, y: 1.1, z: 7.6, yaw: -Math.PI / 2, mount: 'wall', label: 'Sequencer' },
  { id: 'restroom', name: 'Restroom', x: 29.75, y: 1.2, z: 14.2, yaw: -Math.PI / 2, mount: 'wall', label: 'Mirror panel' },
  { id: 'storage', name: 'Storage room', x: 26.0, y: 1.2, z: 23.7, yaw: Math.PI, mount: 'wall', label: 'Stock terminal' },
  { id: 'bedroom-1', name: 'Bedroom 1', x: 4.2, y: FLOOR_Y + 1.1, z: 0.3, yaw: 0, mount: 'wall', label: 'Telescope panel' },
  { id: 'chem-bench', name: 'Chemistry lab', x: 31.9, y: TABLE_Y + 0.06, z: 3.55, yaw: 0, mount: 'desk', label: 'Titration rig' },
  { id: 'chem-scope', name: 'Chemistry lab', x: 35.6, y: TABLE_Y + 0.06, z: 8.15, yaw: 0, mount: 'desk', label: 'Microscope' },
  { id: 'physics-bench', name: 'Physics lab', x: 40.6, y: TABLE_Y + 0.06, z: 3.25, yaw: 0, mount: 'desk', label: 'Circuit board' },
  { id: 'optics', name: 'Physics lab', x: 44.25, y: TABLE_Y + 0.06, z: 5.0, yaw: -Math.PI / 2, mount: 'desk', label: 'Optics table' },
  { id: 'gym', name: 'Equipment room', x: 43.4, y: 1.2, z: 13.3, yaw: 0, mount: 'wall', label: 'Scoreboard control' },
  { id: 'tunnel', name: 'Tunnel', x: 24.0, y: TUNNEL_Y + 1.0, z: 11.2, yaw: 0, mount: 'wall', label: 'Pump panel' },
];

/* ================================================================== */
/* Spawn and the exported map                                         */
/* ================================================================== */

/**
 * Notes with the code for a "code lock" task are pinned to walls. Each round
 * the server picks one of these spots for every code-lock station, always in
 * another room than the station itself. (x, y, z) = centre of the note,
 * face = which way the paper faces (unit vector on the x/z plane).
 */
export const NOTE_SPOTS = [
  { room: 'Classroom A', x: 0.02, y: 1.45, z: 6.0, face: [1, 0] },
  { room: 'Classroom B', x: 17.58, y: 1.6, z: 5.0, face: [1, 0] },
  { room: 'Library', x: 6.8, y: 1.5, z: 13.08, face: [0, 1] },
  { room: 'Boiler room', x: 6.4, y: 1.45, z: 19.58, face: [0, 1] },
  { room: 'Cafeteria', x: 13.42, y: 1.45, z: 21.0, face: [-1, 0] },
  { room: 'Cloakroom', x: 13.58, y: 1.45, z: 4.6, face: [1, 0] },
  { room: 'IT closet', x: 17.0, y: 1.45, z: 6.08, face: [0, 1] },
  { room: 'Restroom', x: 24.08, y: 1.45, z: 17.6, face: [1, 0] },
  { room: 'Storage room', x: 25.0, y: 1.45, z: 19.08, face: [0, 1] },
  { room: 'Entrance hall', x: 23.92, y: 1.45, z: 19.9, face: [-1, 0] },
  { room: 'Bedroom 2', x: 14.2, y: FLOOR_Y + 1.45, z: 7.92, face: [0, -1] },
  { room: 'Upstairs corridor', x: 7.5, y: FLOOR_Y + 1.45, z: 8.08, face: [0, 1] },
  { room: 'Chemistry lab', x: 37.92, y: 1.5, z: 7.0, face: [-1, 0] },
  { room: 'Physics lab', x: 38.08, y: 1.5, z: 8.5, face: [1, 0] },
  { room: 'Gym', x: 30.32, y: 1.6, z: 21.5, face: [1, 0] },
  { room: 'Tunnel', x: 20.0, y: TUNNEL_Y + 1.4, z: 11.02, face: [0, 1] },
];

/** Everyone starts in the entrance hall, facing the corridor (north). */
export const SPAWN = { x: 20.75, y: 0, z: 20.5, yaw: 0 };
/** The seeker counts in the north of the hall, facing the corridor, away from the hiders. */
export const SEEKER_SPAWN = { x: 21.5, y: 0, z: 15.3, yaw: 0 };

export const MAP = {
  name: 'The old school',
  size: { w: W, d: D },
  boxes,
  lights: LIGHTS,
  spawn: SPAWN,
  stations: STATIONS,
  exits: EXITS,
  hideables: HIDEABLES,
  noteSpots: NOTE_SPOTS,
  wings: WINGS,
};

/** Spawn position for the n-th player: a 4 x 2 grid around the spawn point. */
export function spawnSlot(index) {
  const s = MAP.spawn;
  const col = index % 4;
  const row = Math.floor(index / 4);
  return { x: s.x + (col - 1.5) * 1.0, y: s.y, z: s.z + row * 1.0, yaw: s.yaw };
}

MAP.solids = makeSolids(boxes);
MAP.occluders = makeOccluders(boxes);
/**
 * Each exit door's collision box, found in the solid list so it can be skipped
 * for the hider who was given that exit and has finished their tasks.
 */
MAP.exitDoorSolids = {};
for (const e of EXITS) {
  const dd = e.door;
  MAP.exitDoorSolids[e.id] = MAP.solids.find((s) => Math.abs(s.x0 - (dd.x - dd.w / 2)) < 1e-6 && Math.abs(s.z0 - (dd.z - dd.d / 2)) < 1e-6 && Math.abs(s.y1 - dd.h) < 1e-6) || null;
}
