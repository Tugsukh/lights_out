/**
 * Laser mirrors: a laser enters a grid from the left. Mirrors in some cells
 * bounce it 90°; click a mirror to flip it between "/" and "\". Get the beam
 * into the sensor on the edge of the grid.
 * Input: { mirror: index }
 */

const SIZE = 5;
const DIRS = { E: [0, 1], W: [0, -1], N: [-1, 0], S: [1, 0] };
// How a beam turns on each mirror: '/' sends east -> north, '\' sends east -> south, ...
const TURN = {
  '/': { E: 'N', N: 'E', W: 'S', S: 'W' },
  '\\': { E: 'S', S: 'E', W: 'N', N: 'W' },
};

/** Follow the beam. Returns { cells: [[r, c], ...], exit: { r, c, dir } | null, hits }. */
export function trace(row, mirrors) {
  const at = new Map(mirrors.map((m, i) => [`${m.r},${m.c}`, i]));
  let r = row;
  let c = 0;
  let dir = 'E';
  const cells = [];
  const seen = new Set();
  let hits = 0;
  while (r >= 0 && r < SIZE && c >= 0 && c < SIZE) {
    const key = `${r},${c},${dir}`;
    if (seen.has(key)) return { cells, exit: null, hits }; // a loop
    seen.add(key);
    cells.push([r, c]);
    const mi = at.get(`${r},${c}`);
    if (mi !== undefined) {
      dir = TURN[mirrors[mi].o][dir];
      hits++;
    }
    r += DIRS[dir][0];
    c += DIRS[dir][1];
  }
  return { cells, exit: { r, c, dir }, hits };
}

export default {
  id: 'laser',
  title: 'Laser mirrors',

  create({ rng }) {
    for (;;) {
      const row = rng.int(SIZE);
      const mirrors = [];
      const used = new Set();
      while (mirrors.length < 4) {
        const r = rng.int(SIZE);
        const c = 1 + rng.int(SIZE - 1);
        if (used.has(`${r},${c}`)) continue;
        used.add(`${r},${c}`);
        mirrors.push({ r, c, o: rng() < 0.5 ? '/' : '\\' });
      }
      const solved = trace(row, mirrors);
      // The solution must bounce at least twice and must not leave through the laser's own side.
      if (!solved.exit || solved.hits < 2 || (solved.exit.c < 0 && solved.exit.r === row)) continue;
      const sensor = { r: solved.exit.r, c: solved.exit.c };
      // Scramble: flip mirrors until the beam misses the sensor.
      const start = mirrors.map((m) => ({ ...m }));
      for (let k = 0; k < 10; k++) {
        const t = trace(row, start).exit;
        if (!t || t.r !== sensor.r || t.c !== sensor.c) break;
        const m = rng.pick(start);
        m.o = m.o === '/' ? '\\' : '/';
      }
      const t = trace(row, start).exit;
      if (t && t.r === sensor.r && t.c === sensor.c) continue;
      return { row, mirrors: start, sensor };
    }
  },

  view(s) {
    const beam = trace(s.row, s.mirrors);
    return { size: SIZE, row: s.row, mirrors: s.mirrors, sensor: s.sensor, beam: beam.cells, exit: beam.exit };
  },

  answer(s, input) {
    const i = Number(input?.mirror);
    if (!Number.isInteger(i) || !s.mirrors[i]) return { status: 'wrong', feedback: '' };
    s.mirrors[i].o = s.mirrors[i].o === '/' ? '\\' : '/';
    const t = trace(s.row, s.mirrors).exit;
    if (t && t.r === s.sensor.r && t.c === s.sensor.c) return { status: 'done', feedback: 'Beam on the sensor.', view: this.view(s) };
    return { status: 'ok', feedback: '', view: this.view(s) };
  },
};
