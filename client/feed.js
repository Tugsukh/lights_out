/**
 * client/feed.js
 * --------------
 * The "camera feed" post-process: the 3D scene is rendered
 * into a texture, then drawn through one full-screen shader that behaves like
 * a real cheap camera instead of stripes laid on top of the picture:
 *
 *   - barrel lens distortion with rounded, black screen corners
 *   - colour fringing that grows towards the edges
 *   - a colour grade that gives the camera its character (see LOOKS)
 *   - scanlines, grain, vignette
 *   - a "switch" glitch: torn lines and static, used when the camera changes
 *
 * Only one extra full-screen pass, rendered at a reduced resolution, so it is
 * cheap even on laptop graphics. It runs on the start menu and, unless the
 * player turns it off in Settings, in the game too. In the game it is toned
 * down (IN_GAME) so you can still see where you are going, and it glitches
 * when the monster is close.
 */

import * as THREE from 'three';

/**
 * The camera characters. mode picks the colour grade in the shader:
 *   0 night vision (green phosphor), 1 VHS tape (warm, bleeding colour),
 *   2 thermal (false-colour heat map).
 * gameGain: how much brighter the picture is while playing, so dark rooms stay readable.
 */
export const LOOKS = {
  nightvision: { mode: 0, label: 'Night vision', lens: 0.16, chroma: 0.0025, scan: 0.22, grain: 0.11, vignette: 1.15, gameGain: 1.35 },
  vhs: { mode: 1, label: 'VHS tape', lens: 0.1, chroma: 0.0035, scan: 0.12, grain: 0.07, vignette: 0.85, gameGain: 1.2 },
  thermal: { mode: 2, label: 'Thermal', lens: 0.13, chroma: 0.0015, scan: 0.1, grain: 0.05, vignette: 0.9, gameGain: 1.0 },
};

/**
 * In the game the lens, fringing, scanlines, grain and vignette are weaker than
 * on the menu, and the picture is brighter (each look's gameGain).
 */
const IN_GAME = { lens: 0.6, chroma: 0.7, scan: 0.55, grain: 0.7, vignette: 0.65 };

const vertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  uniform sampler2D tScene;
  uniform vec2 uRes;
  uniform float uTime;
  uniform int uMode;
  uniform float uLens;
  uniform float uChroma;
  uniform float uScan;
  uniform float uGrain;
  uniform float uVignette;
  uniform float uGlitch;
  uniform float uGain;
  varying vec2 vUv;

  uniform float uExposure;

  // Filmic tone curve (the same idea as the game's normal renderer), so lamps roll off softly.
  vec3 toneMap(vec3 x) {
    x *= uExposure;
    return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
  }

  float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

  // Barrel distortion: the middle bulges towards you like a fisheye lens.
  vec2 lens(vec2 uv) {
    vec2 c = uv - 0.5;
    float r2 = dot(c, c);
    return 0.5 + c * (1.0 + uLens * r2 + uLens * 0.6 * r2 * r2) / (1.0 + uLens * 0.32);
  }

  // Thermal palette: cold black-violet, purple, magenta, orange, yellow, white-hot.
  vec3 heat(float t) {
    t = clamp(t, 0.0, 1.0);
    vec3 c0 = vec3(0.02, 0.0, 0.07);
    vec3 c1 = vec3(0.22, 0.03, 0.55);
    vec3 c2 = vec3(0.80, 0.07, 0.42);
    vec3 c3 = vec3(1.00, 0.42, 0.02);
    vec3 c4 = vec3(1.00, 0.86, 0.12);
    vec3 c5 = vec3(1.00, 1.00, 0.92);
    if (t < 0.2) return mix(c0, c1, t / 0.2);
    if (t < 0.45) return mix(c1, c2, (t - 0.2) / 0.25);
    if (t < 0.65) return mix(c2, c3, (t - 0.45) / 0.2);
    if (t < 0.85) return mix(c3, c4, (t - 0.65) / 0.2);
    return mix(c4, c5, (t - 0.85) / 0.15);
  }

  void main() {
    vec2 uv = vUv;

    // Tape tracking: a slow band that rolls down the picture and shoves lines sideways (VHS only).
    if (uMode == 1) {
      float band = fract(uTime * 0.045);
      float d = abs(uv.y - band);
      float push = smoothstep(0.06, 0.0, d);
      uv.x += push * 0.006 * sin(uv.y * 240.0 + uTime * 30.0);
      uv.x += 0.0007 * sin(uv.y * 8.0 + uTime * 1.3);
    }
    // Camera switch: torn lines.
    if (uGlitch > 0.0) {
      float row = floor(uv.y * 48.0);
      float tear = (hash(vec2(row, floor(uTime * 24.0))) - 0.5) * 0.12 * uGlitch;
      uv.x += tear * step(0.55, hash(vec2(row * 1.7, floor(uTime * 18.0))));
    }

    vec2 luv = lens(uv);
    // Outside the lens: the black, rounded edge of the screen.
    vec2 edge = smoothstep(vec2(0.0), vec2(0.012), luv) * smoothstep(vec2(0.0), vec2(0.012), 1.0 - luv);
    float inside = edge.x * edge.y;

    // Colour fringing: red and blue sampled a little apart, more at the edges.
    vec2 off = (luv - 0.5) * uChroma * (1.0 + 6.0 * dot(luv - 0.5, luv - 0.5)) * 3.0;
    vec3 col;
    col.r = texture2D(tScene, luv + off).r;
    col.g = texture2D(tScene, luv).g;
    col.b = texture2D(tScene, luv - off).b;

    // The scene texture holds raw (linear, unclipped) light: tone-map it here, once.
    col = toneMap(col);
    col *= uGain;
    float lum = dot(col, vec3(0.299, 0.587, 0.114));

    if (uMode == 0) {
      // Night vision: green phosphor, crushed blacks, blooming highlights.
      // Deep blacks, and the camera's own infrared lamp lights the middle of the picture.
      float ir = mix(0.5, 1.3, smoothstep(0.85, 0.0, length(luv - 0.5) * 1.7));
      float l = pow(clamp(lum * 1.35 * ir, 0.0, 1.0), 1.6);
      col = vec3(0.08, 1.0, 0.38) * l + vec3(0.55, 1.0, 0.75) * pow(l, 4.0) * 0.6;
    } else if (uMode == 1) {
      // VHS: warmer, more saturated, colour smeared to the right, lifted blacks.
      vec3 smear = toneMap(texture2D(tScene, luv - vec2(0.004, 0.0)).rgb) * 0.5 + toneMap(texture2D(tScene, luv - vec2(0.009, 0.0)).rgb) * 0.3;
      col = mix(col, (col + smear) / 1.8, 0.35);
      float g = dot(col, vec3(0.333));
      col = mix(vec3(g), col, 1.45);
      col *= vec3(1.08, 0.97, 0.9);
      col = col * 1.1 + 0.035;
    } else {
      // Thermal: brightness becomes heat; glowing words and lamps go white-hot.
      // Most of the building is cold; only lamps, glowing words and people run hot.
      col = heat(pow(clamp(lum * 1.2, 0.0, 1.0), 1.75));
    }

    // Scanlines (screen pixels, so they stay sharp at any resolution).
    float sl = 0.5 + 0.5 * sin(gl_FragCoord.y * 3.14159 / 1.6);
    col *= 1.0 - uScan * sl;
    // Grain, stronger during a camera switch.
    float n = hash(gl_FragCoord.xy + fract(uTime * 7.0) * 113.0);
    col += (n - 0.5) * (uGrain + uGlitch * 0.5);
    // Vignette.
    vec2 c = luv - 0.5;
    col *= 1.0 - uVignette * smoothstep(0.18, 0.72, dot(c, c) * 1.9);

    gl_FragColor = vec4(max(col, 0.0) * inside, 1.0);
    #include <colorspace_fragment>
  }
`;

export function createFeed(renderer, { resScale = 0.8 } = {}) {
  // Half-float keeps the bright lamps and glowing words above 1.0 until the shader tone-maps them.
  const target = new THREE.WebGLRenderTarget(16, 16, { type: THREE.HalfFloatType });
  const material = new THREE.ShaderMaterial({
    uniforms: {
      tScene: { value: target.texture },
      uRes: { value: new THREE.Vector2(1, 1) },
      uTime: { value: 0 },
      uMode: { value: 0 },
      uLens: { value: 0.15 },
      uChroma: { value: 0.003 },
      uScan: { value: 0.15 },
      uGrain: { value: 0.08 },
      uVignette: { value: 1 },
      uGlitch: { value: 0 },
      uGain: { value: 1 },
      uExposure: { value: renderer.toneMappingExposure },
    },
    vertexShader,
    fragmentShader,
    depthTest: false,
    depthWrite: false,
    toneMapped: false, // done inside the shader, before the colour grade
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  const postScene = new THREE.Scene();
  postScene.add(quad);
  const postCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const size = new THREE.Vector2();
  let glitch = 0;
  const RES_SCALE = resScale; // computers: drawn a little smaller (the lens blur hides it); phones: full size, it is already small
  let lookId = 'nightvision';
  let inGame = false;

  function apply() {
    const look = LOOKS[lookId] || LOOKS.nightvision;
    const k = inGame ? { ...IN_GAME, gain: look.gameGain } : { lens: 1, chroma: 1, scan: 1, grain: 1, vignette: 1, gain: 1 };
    const u = material.uniforms;
    u.uMode.value = look.mode;
    u.uLens.value = look.lens * k.lens;
    u.uChroma.value = look.chroma * k.chroma;
    u.uScan.value = look.scan * k.scan;
    u.uGrain.value = look.grain * k.grain;
    u.uVignette.value = look.vignette * k.vignette;
    u.uGain.value = k.gain;
  }

  return {
    setLook(id) {
      lookId = id;
      apply();
    },

    /** true while playing (toned-down strength), false on the start menu. */
    setInGame(on) {
      if (on === inGame) return;
      inGame = on;
      apply();
    },

    glitch(amount = 1) {
      glitch = Math.max(glitch, amount);
    },

    /** Draw `scene` through the camera feed. */
    render(scene, camera, dt) {
      renderer.getDrawingBufferSize(size);
      const w = Math.max(16, Math.round(size.x * RES_SCALE));
      const h = Math.max(16, Math.round(size.y * RES_SCALE));
      if (target.width !== w || target.height !== h) target.setSize(w, h);
      glitch = Math.max(0, glitch - dt * 2.6);
      const u = material.uniforms;
      u.uTime.value = performance.now() / 1000;
      u.uRes.value.set(size.x, size.y);
      u.uGlitch.value = glitch;
      renderer.setRenderTarget(target);
      renderer.render(scene, camera);
      renderer.setRenderTarget(null);
      renderer.render(postScene, postCamera);
    },
  };
}
