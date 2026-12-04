/**
 * client/textures.js
 * ------------------
 * Procedural textures drawn on a <canvas> at start-up: no image files, no
 * downloads. Every texture covers TILE_SIZE x TILE_SIZE metres and tiles
 * seamlessly. Most of them are near-white "lightness" patterns so the box's
 * tint colour decides the final look (tint x texture).
 */

import * as THREE from 'three';

/** Metres covered by one repeat of every texture. */
export const TILE_SIZE = 2;

const SIZE = 256;

/** Small deterministic generator, so the map looks the same on every PC. */
function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function makeCanvas() {
  const c = document.createElement('canvas');
  c.width = SIZE;
  c.height = SIZE;
  return c;
}

/** Fill with fine grey grain. Returns the [r,g,b] buffer for further passes. */
function grain(ctx, base, amplitude, rand) {
  const img = ctx.createImageData(SIZE, SIZE);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const v = base + (rand() - 0.5) * amplitude;
    d[i] = d[i + 1] = d[i + 2] = v;
    d[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}

function finish(canvas) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Floor tiles: 4 x 4 tiles per repeat with darker grout. */
function drawTiles() {
  const c = makeCanvas();
  const ctx = c.getContext('2d');
  const rand = makeRng(11);
  const n = 4;
  const cell = SIZE / n;
  ctx.fillStyle = 'rgb(120,116,110)';
  ctx.fillRect(0, 0, SIZE, SIZE); // grout
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const tone = 226 + Math.floor((rand() - 0.5) * 26);
      ctx.fillStyle = `rgb(${tone},${tone - 2},${tone - 7})`;
      ctx.fillRect(x * cell + 2, y * cell + 2, cell - 4, cell - 4);
    }
  }
  // Soft speckles so big floors do not look like flat plastic.
  for (let i = 0; i < 900; i++) {
    ctx.fillStyle = `rgba(0,0,0,${rand() * 0.06})`;
    ctx.fillRect(rand() * SIZE, rand() * SIZE, 2, 2);
  }
  return finish(c);
}

/** Wall plaster: light grain with a few faint stains. */
function drawPlaster() {
  const c = makeCanvas();
  const ctx = c.getContext('2d');
  const rand = makeRng(23);
  grain(ctx, 242, 20, rand);
  for (let i = 0; i < 5; i++) {
    const x = rand() * SIZE;
    const y = rand() * SIZE;
    const r = 40 + rand() * 70;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(70,60,45,0.10)');
    g.addColorStop(1, 'rgba(70,60,45,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  return finish(c);
}

/** Wood: horizontal grain lines. */
function drawWood() {
  const c = makeCanvas();
  const ctx = c.getContext('2d');
  const rand = makeRng(37);
  for (let y = 0; y < SIZE; y++) {
    const wave = Math.sin(y * 0.19) * 10 + Math.sin(y * 0.045 + 1.3) * 16;
    const tone = Math.round(214 + wave + (rand() - 0.5) * 22);
    ctx.fillStyle = `rgb(${tone},${tone - 6},${tone - 16})`;
    ctx.fillRect(0, y, SIZE, 1);
  }
  // A couple of darker streaks and knots.
  for (let i = 0; i < 7; i++) {
    const y = rand() * SIZE;
    ctx.fillStyle = `rgba(60,35,15,${0.10 + rand() * 0.12})`;
    ctx.fillRect(0, y, SIZE, 1 + rand() * 2);
  }
  for (let i = 0; i < 3; i++) {
    const x = rand() * SIZE;
    const y = rand() * SIZE;
    ctx.strokeStyle = 'rgba(60,35,15,0.35)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(x, y, 7 + rand() * 6, 3 + rand() * 2, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  return finish(c);
}

/** Brushed metal: fine vertical streaks. */
function drawMetal() {
  const c = makeCanvas();
  const ctx = c.getContext('2d');
  const rand = makeRng(41);
  for (let x = 0; x < SIZE; x++) {
    const tone = Math.round(228 + (rand() - 0.5) * 30);
    ctx.fillStyle = `rgb(${tone},${tone},${tone + 3})`;
    ctx.fillRect(x, 0, 1, SIZE);
  }
  return finish(c);
}

/** Woven fabric: a tiny checker weave. */
function drawFabric() {
  const c = makeCanvas();
  const ctx = c.getContext('2d');
  const rand = makeRng(53);
  grain(ctx, 232, 14, rand);
  ctx.fillStyle = 'rgba(0,0,0,0.10)';
  for (let y = 0; y < SIZE; y += 4) {
    for (let x = (y / 4) % 2 ? 0 : 2; x < SIZE; x += 4) ctx.fillRect(x, y, 2, 2);
  }
  return finish(c);
}

/** Book spines on shelves: four shelf rows of coloured books. (Coloured, not a lightness map.) */
function drawBooks() {
  const c = makeCanvas();
  const ctx = c.getContext('2d');
  const rand = makeRng(67);
  const hues = [4, 18, 32, 48, 96, 150, 190, 210, 232, 262, 290, 330];
  const rows = 4;
  const rowH = SIZE / rows;
  for (let r = 0; r < rows; r++) {
    const top = r * rowH;
    ctx.fillStyle = 'rgb(28,20,14)';
    ctx.fillRect(0, top, SIZE, rowH); // dark gaps between books
    let x = 0;
    while (x < SIZE) {
      const w = 10 + rand() * 16;
      const h = rowH - 12 - rand() * 14;
      const hue = hues[Math.floor(rand() * hues.length)];
      const sat = 28 + rand() * 40;
      const light = 30 + rand() * 26;
      ctx.fillStyle = `hsl(${hue} ${sat}% ${light}%)`;
      ctx.fillRect(x, top + (rowH - h), w - 2, h);
      // a lighter label band near the top of the spine
      ctx.fillStyle = `hsla(${hue} 30% 85% / 0.35)`;
      ctx.fillRect(x, top + rowH - h + 8, w - 2, 5);
      x += w;
    }
    ctx.fillStyle = 'rgb(70,50,34)';
    ctx.fillRect(0, top + rowH - 4, SIZE, 4); // the shelf board
  }
  return finish(c);
}

/** A rug with a border and a diamond pattern. (Coloured.) */
function drawRug() {
  const c = makeCanvas();
  const ctx = c.getContext('2d');
  const rand = makeRng(71);
  grain(ctx, 236, 16, rand);
  ctx.fillStyle = 'rgba(90,30,30,0.55)';
  ctx.fillRect(0, 0, SIZE, 18);
  ctx.fillRect(0, SIZE - 18, SIZE, 18);
  ctx.fillRect(0, 0, 18, SIZE);
  ctx.fillRect(SIZE - 18, 0, 18, SIZE);
  ctx.strokeStyle = 'rgba(90,30,30,0.35)';
  ctx.lineWidth = 3;
  for (let y = -SIZE; y < SIZE * 2; y += 48) {
    for (let x = -SIZE; x < SIZE * 2; x += 48) {
      ctx.beginPath();
      ctx.moveTo(x, y + 24);
      ctx.lineTo(x + 24, y);
      ctx.lineTo(x + 48, y + 24);
      ctx.lineTo(x + 24, y + 48);
      ctx.closePath();
      ctx.stroke();
    }
  }
  return finish(c);
}

let cache = null;

/** Lazily build every texture once. */
export function getTextures() {
  if (!cache) {
    cache = {
      tile: drawTiles(),
      plaster: drawPlaster(),
      wood: drawWood(),
      metal: drawMetal(),
      fabric: drawFabric(),
      books: drawBooks(),
      rug: drawRug(),
    };
  }
  return cache;
}

/** Kept as a plain object for convenient `TEXTURES.name` access. */
export const TEXTURES = {};
for (const key of ['tile', 'plaster', 'wood', 'metal', 'fabric', 'books', 'rug']) {
  Object.defineProperty(TEXTURES, key, { get: () => getTextures()[key], enumerable: true });
}
