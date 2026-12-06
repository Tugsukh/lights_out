/**
 * client/figures.js
 * -----------------
 * The bodies of the players, built from simple shapes with joints so they can
 * walk, run, crouch and look around:
 *
 *   makeHuman(color)  a hider: a faceless person in the player's colour,
 *                     with a dark visor that shows where they are looking
 *   makeMonster()     the seeker: tall, starved and hunched, bent animal legs,
 *                     long clawed hands, a narrow skull with black eye sockets,
 *                     burning eyes and a hanging jaw full of teeth (its flashlight beam comes out of the eyes).
 *                     Its head twitches; when it crouches it crawls on all fours.
 *
 * Both return the same interface:
 *   root         the THREE.Group to add to the scene (origin = between the feet)
 *   height       top of the head when standing (for the name tag)
 *   eye(crouch)  eye height, standing or crouching (for the flashlight)
 *   pose({ speed, crouch, dt, t, jawOpen })   animate one frame. speed in m/s;
 *                     jawOpen (radians) holds the monster's jaw open.
 *   setColor(hex), dispose()
 * Used by avatars.js (other players) and menu.js (the figure on the start screen).
 */

import * as THREE from 'three';

const ease = (cur, target, k) => cur + (target - cur) * k;

/** A limb segment that hangs down from its joint: a capsule below the group's origin. */
function limb(radius, length, material) {
  const g = new THREE.Group();
  const m = new THREE.Mesh(new THREE.CapsuleGeometry(radius, length, 4, 8), material);
  m.position.y = -length / 2 - radius;
  m.castShadow = true;
  g.add(m);
  g.length = length + radius * 2;
  return g;
}

/** Upper + lower segment, the lower one hanging from the end of the upper. */
function joint(parent, x, y, upper, lower) {
  upper.position.set(x, y, 0);
  parent.add(upper);
  lower.position.y = -upper.length + 0.02;
  upper.add(lower);
  return { upper, lower };
}

/* =================================================================== */
/* Human (hiders)                                                      */
/* =================================================================== */

export function makeHuman(color = 0x3d8bfd) {
  const cloth = new THREE.MeshStandardMaterial({ color, roughness: 0.6 });
  const pants = new THREE.MeshStandardMaterial({ color: 0x1f2532, roughness: 0.85 });
  const skin = new THREE.MeshStandardMaterial({ color: 0xc8ccd4, roughness: 0.55 });
  const visorMat = new THREE.MeshStandardMaterial({ color: 0x0b0d14, roughness: 0.2, metalness: 0.5 });

  const shoe = new THREE.MeshStandardMaterial({ color: 0x15171c, roughness: 0.7 });
  const part = (geo, mat, parent, x, y, z, sx = 1, sy = 1, sz = 1) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.scale.set(sx, sy, sz);
    m.castShadow = true;
    parent.add(m);
    return m;
  };
  const root = new THREE.Group();
  const hips = new THREE.Group();
  hips.position.y = 0.92;
  root.add(hips);
  // Pelvis, a narrower waist and a chest wider at the shoulders: a person, not a capsule.
  part(new THREE.CapsuleGeometry(0.11, 0.1, 4, 10), pants, hips, 0, 0.02, 0, 1, 1, 0.75).rotation.z = Math.PI / 2;
  const torso = new THREE.Group();
  hips.add(torso);
  part(new THREE.CapsuleGeometry(0.12, 0.12, 4, 10), cloth, torso, 0, 0.18, 0, 1, 1, 0.72);
  const chest = part(new THREE.CapsuleGeometry(0.15, 0.18, 4, 12), cloth, torso, 0, 0.4, 0, 1.35, 1, 0.68);
  part(new THREE.CapsuleGeometry(0.045, 0.06, 4, 8), skin, torso, 0, 0.62, 0);
  const head = new THREE.Group();
  head.position.y = 0.74;
  torso.add(head);
  part(new THREE.SphereGeometry(0.11, 18, 14), skin, head, 0, 0, 0, 0.88, 1.08, 1);
  const visor = part(new THREE.BoxGeometry(0.17, 0.045, 0.05), visorMat, head, 0, 0.015, -0.085);
  visor.castShadow = false; // the figure looks along -Z, like the camera
  const arm = (side) => {
    const j = joint(torso, side * 0.235, 0.53, limb(0.052, 0.25, cloth), limb(0.044, 0.23, skin));
    part(new THREE.SphereGeometry(0.045, 10, 8), skin, j.lower, 0, -j.lower.length - 0.02, 0, 0.75, 1.25, 0.55); // hand
    return j;
  };
  const armL = arm(-1);
  const armR = arm(1);
  const leg = (side) => {
    const j = joint(hips, side * 0.1, -0.02, limb(0.075, 0.3, pants), limb(0.06, 0.32, pants));
    const foot = new THREE.Group();
    foot.position.y = -j.lower.length + 0.03;
    j.lower.add(foot);
    part(new THREE.BoxGeometry(0.09, 0.06, 0.22), shoe, foot, 0, -0.02, -0.05);
    j.foot = foot;
    return j;
  };
  const legL = leg(-1);
  const legR = leg(1);

  let phase = 0;
  let crouchK = 0;
  return {
    kind: 'human',
    root,
    height: 1.8,
    eye: (crouch) => (crouch ? 0.62 : 1.62),
    setColor(hex) {
      cloth.color.set(hex);
    },
    pose({ speed = 0, crouch = false, dt = 1 / 60, t = 0 }) {
      const k = Math.min(1, dt * 10);
      crouchK = ease(crouchK, crouch ? 1 : 0, Math.min(1, dt * 12));
      const moving = Math.min(1, speed / 1.2);
      const run = Math.min(1, Math.max(0, (speed - 4.2) / 2.4));
      phase += dt * (crouch ? 6 : 6 + run * 5) * Math.min(1.6, speed / 3 + 0.2) * (moving > 0.05 ? 1 : 0);
      const swing = Math.sin(phase) * (0.55 + run * 0.4) * moving;
      hips.position.y = 0.92 - crouchK * 0.42 + Math.abs(Math.cos(phase)) * 0.04 * moving;
      torso.rotation.x = ease(torso.rotation.x, -(run * 0.28 + crouchK * 0.5), k); // lean forward (towards -Z)
      legL.upper.rotation.x = ease(legL.upper.rotation.x, -swing + crouchK * 1.15, k);
      legR.upper.rotation.x = ease(legR.upper.rotation.x, swing + crouchK * 1.15, k);
      legL.lower.rotation.x = ease(legL.lower.rotation.x, -(Math.max(0, Math.sin(phase)) * 0.9 * moving + crouchK * 1.7), k);
      legR.lower.rotation.x = ease(legR.lower.rotation.x, -(Math.max(0, -Math.sin(phase)) * 0.9 * moving + crouchK * 1.7), k);
      armL.upper.rotation.x = ease(armL.upper.rotation.x, swing * 0.9 + crouchK * 0.6, k);
      armR.upper.rotation.x = ease(armR.upper.rotation.x, -swing * 0.9 + crouchK * 0.6, k);
      armL.lower.rotation.x = ease(armL.lower.rotation.x, 0.25 + run * 0.9, k);
      armR.lower.rotation.x = ease(armR.lower.rotation.x, 0.25 + run * 0.9, k);
      for (const l of [legL, legR]) l.foot.rotation.x = -(l.upper.rotation.x + l.lower.rotation.x); // feet flat
      chest.scale.y = 1 + Math.sin(t * 1.6) * 0.015; // breathing
      head.rotation.y = moving < 0.1 ? Math.sin(t * 0.6) * 0.35 : 0; // looks around while standing still
    },
    dispose() {
      root.traverse((o) => o.geometry?.dispose());
      for (const m of [cloth, pants, skin, visorMat, shoe]) m.dispose();
    },
  };
}

/* =================================================================== */
/* Monster (the seeker)                                                */
/* =================================================================== */

export function makeMonster() {
  // Near-black, slightly wet skin (a faint sheen catches the flashlights), dark bone.
  const skin = new THREE.MeshStandardMaterial({ color: 0x161412, roughness: 0.42, metalness: 0.05, emissive: 0x2a0606, emissiveIntensity: 0.18 });
  const ridge = new THREE.MeshStandardMaterial({ color: 0x2a2520, roughness: 0.55 }); // ribs and spine under the skin
  const bone = new THREE.MeshStandardMaterial({ color: 0xcfc6ad, roughness: 0.45 }); // teeth and claws
  const gum = new THREE.MeshStandardMaterial({ color: 0x2a0508, roughness: 0.7, emissive: 0x3a0000, emissiveIntensity: 0.5 });
  const socketMat = new THREE.MeshBasicMaterial({ color: 0x000000 });
  const eyeMat = new THREE.MeshBasicMaterial({ color: 0xff3a1e });
  const glowTex = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.3, 'rgba(255,255,255,0.45)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
    return new THREE.CanvasTexture(c);
  })();
  const glowMat = new THREE.SpriteMaterial({ map: glowTex, color: 0xff4a24, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  const mesh = (geo, mat, parent, x = 0, y = 0, z = 0) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = true;
    parent.add(m);
    return m;
  };

  const root = new THREE.Group();
  const hips = new THREE.Group();
  hips.position.y = 1.08;
  root.add(hips);
  const pelvis = mesh(new THREE.CapsuleGeometry(0.08, 0.1, 4, 10), skin, hips);
  pelvis.rotation.z = Math.PI / 2;

  // A starved waist: just the spine and a thin strip of belly.
  const torso = new THREE.Group();
  hips.add(torso);
  mesh(new THREE.CapsuleGeometry(0.075, 0.3, 4, 10), skin, torso, 0, 0.24, 0.01);
  for (let i = 0; i < 4; i++) mesh(new THREE.SphereGeometry(0.03, 8, 6), ridge, torso, 0, 0.08 + i * 0.1, 0.075);

  // Hunched chest with ribs pressing through the skin.
  const chest = new THREE.Group();
  chest.position.y = 0.44;
  chest.rotation.x = -0.35;
  torso.add(chest);
  const ribcage = mesh(new THREE.CapsuleGeometry(0.16, 0.3, 4, 14), skin, chest, 0, 0.2, 0);
  ribcage.scale.set(1.2, 1, 0.78);
  for (let i = 0; i < 4; i++) {
    const rib = mesh(new THREE.TorusGeometry(0.16, 0.008, 4, 18, Math.PI), ridge, chest, 0, 0.09 + i * 0.065, 0);
    rib.rotation.set(Math.PI / 2 + 0.3, 0, Math.PI); // the front half, slanting down
    rib.scale.set(1.2 * 1.03, 0.78 * 1.04, 1);
  }
  for (let i = 0; i < 6; i++) mesh(new THREE.SphereGeometry(0.035, 8, 6), ridge, chest, 0, -0.02 + i * 0.09, 0.12 + Math.sin(i * 0.6) * 0.015);
  // Bony shoulders, hunched up high.
  for (const s of [-1, 1]) {
    const sh = mesh(new THREE.SphereGeometry(0.065, 10, 8), skin, chest, s * 0.21, 0.42, 0.02);
    sh.scale.set(1.3, 0.7, 1); // a bony ridge running into the collarbone
  }

  // Long neck, thrust forward.
  const neck = new THREE.Group();
  neck.position.set(0, 0.42, -0.04);
  neck.rotation.x = -0.6;
  chest.add(neck);
  mesh(new THREE.CapsuleGeometry(0.048, 0.2, 4, 8), skin, neck, 0, 0.13, 0);

  // The head: a long narrow skull, deep black eye sockets with a burning point in
  // each, and a jaw that hangs open on rows of teeth.
  const head = new THREE.Group();
  head.position.y = 0.28;
  neck.add(head);
  const skull = mesh(new THREE.SphereGeometry(0.12, 20, 16), skin, head, 0, 0, -0.04);
  skull.scale.set(0.9, 1.0, 1.5);
  const brow = mesh(new THREE.BoxGeometry(0.19, 0.03, 0.07), skin, head, 0, 0.045, -0.18);
  brow.rotation.x = -0.2;
  const eyes = [];
  for (const x of [-0.048, 0.048]) {
    const socket = mesh(new THREE.SphereGeometry(0.032, 12, 8), socketMat, head, x, 0.012, -0.19);
    socket.scale.set(1.2, 0.8, 0.5);
    socket.castShadow = false;
    const eye = mesh(new THREE.SphereGeometry(0.014, 10, 8), eyeMat, head, x, 0.012, -0.206);
    eye.castShadow = false;
    const glow = new THREE.Sprite(glowMat);
    glow.position.set(x, 0.012, -0.23);
    glow.scale.set(0.2, 0.2, 1);
    head.add(glow);
    eyes.push(eye);
  }
  // Upper teeth, along the front of the skull.
  const toothGeo = new THREE.ConeGeometry(0.011, 0.065, 5);
  for (let i = 0; i < 9; i++) {
    const x = -0.064 + i * 0.016;
    const up = mesh(toothGeo, bone, head, x, -0.07, -0.185 + x * x * 6);
    up.rotation.x = Math.PI;
    up.castShadow = false;
  }
  // The jaw hinges under the ears and drops open (negative rotation = down).
  const jaw = new THREE.Group();
  jaw.position.set(0, -0.06, -0.01);
  head.add(jaw);
  const jawMesh = mesh(new THREE.BoxGeometry(0.13, 0.035, 0.19), gum, jaw, 0, -0.02, -0.09);
  jawMesh.scale.set(1, 1, 1);
  for (let i = 0; i < 8; i++) {
    const x = -0.056 + i * 0.016;
    const t = mesh(toothGeo, bone, jaw, x, 0.02, -0.17 + x * x * 6);
    t.castShadow = false;
  }

  // Long arms, hands with four long clawed fingers.
  const arm = (side) => {
    const j = joint(chest, side * 0.26, 0.38, limb(0.042, 0.46, skin), limb(0.035, 0.5, skin));
    const hand = new THREE.Group();
    hand.position.y = -j.lower.length + 0.02;
    j.lower.add(hand);
    mesh(new THREE.BoxGeometry(0.08, 0.09, 0.035), skin, hand, 0, -0.045, 0);
    j.fingers = [];
    for (let i = 0; i < 4; i++) {
      const f = new THREE.Group();
      f.position.set(-0.03 + i * 0.02, -0.09, 0);
      f.rotation.x = 0.2;
      hand.add(f);
      mesh(new THREE.CapsuleGeometry(0.008, 0.11, 3, 5), skin, f, 0, -0.06, 0);
      const claw = mesh(new THREE.ConeGeometry(0.009, 0.08, 5), bone, f, 0, -0.16, -0.01);
      claw.rotation.x = Math.PI + 0.35; // pointing down and curling forward
      j.fingers.push(f);
    }
    return j;
  };
  const armL = arm(-1);
  const armR = arm(1);

  // Long legs, always bent like an animal ready to spring, ending in clawed feet.
  const leg = (side) => {
    const j = joint(hips, side * 0.11, -0.04, limb(0.058, 0.48, skin), limb(0.045, 0.5, skin));
    const foot = new THREE.Group();
    foot.position.y = -j.lower.length + 0.03;
    j.lower.add(foot);
    mesh(new THREE.BoxGeometry(0.07, 0.035, 0.2), skin, foot, 0, -0.02, -0.06);
    for (let i = 0; i < 3; i++) {
      const toe = mesh(new THREE.ConeGeometry(0.01, 0.07, 5), bone, foot, -0.022 + i * 0.022, -0.03, -0.18);
      toe.rotation.x = -Math.PI / 2 - 0.2;
    }
    j.foot = foot;
    return j;
  };
  const legL = leg(-1);
  const legR = leg(1);

  let phase = 0;
  let crouchK = 0;
  let twitchAt = 1;
  let twitch = { y: 0, x: 0, z: 0 };
  return {
    kind: 'monster',
    root,
    height: 2.1,
    eye: (crouch) => (crouch ? 0.85 : 1.95),
    eyes,
    materials: { skin, eyeMat, glowMat },
    setColor() {}, // the monster has no player colour
    pose({ speed = 0, crouch = false, dt = 1 / 60, t = 0, jawOpen = null }) {
      const k = Math.min(1, dt * 8);
      crouchK = ease(crouchK, crouch ? 1 : 0, Math.min(1, dt * 6));
      const moving = Math.min(1, speed / 1.0);
      const run = Math.min(1, Math.max(0, (speed - 4.2) / 2.4));
      phase += dt * (crouch ? 4.5 : 4.2 + run * 3.5) * Math.min(1.7, speed / 3 + 0.25) * (moving > 0.05 ? 1 : 0);
      const swing = Math.sin(phase) * (0.5 + run * 0.35) * moving;

      // Standing: tall, hunched, knees bent. Crouching: it drops onto all fours and crawls.
      hips.position.y = 1.08 - crouchK * 0.4 + Math.abs(Math.cos(phase)) * 0.05 * moving;
      torso.rotation.x = ease(torso.rotation.x, -(0.12 + run * 0.25 + crouchK * 1.05), k);
      const bendU = 0.45 + crouchK * 0.55;
      const bendL = 0.9 + crouchK * 1.0;
      legL.upper.rotation.x = ease(legL.upper.rotation.x, bendU - swing, k);
      legR.upper.rotation.x = ease(legR.upper.rotation.x, bendU + swing, k);
      legL.lower.rotation.x = ease(legL.lower.rotation.x, -(bendL + Math.max(0, Math.sin(phase)) * 0.45 * moving), k);
      legR.lower.rotation.x = ease(legR.lower.rotation.x, -(bendL + Math.max(0, -Math.sin(phase)) * 0.45 * moving), k);
      // Feet stay flat on the floor.
      for (const l of [legL, legR]) l.foot.rotation.x = -(l.upper.rotation.x + l.lower.rotation.x);
      // Arms: dangling and swaying when walking, reaching for the floor when crawling.
      const reach = crouchK * 1.35;
      armL.upper.rotation.x = ease(armL.upper.rotation.x, swing * 0.5 + 0.2 + reach + (crouch ? Math.sin(phase) * 0.5 * moving : 0), k);
      armR.upper.rotation.x = ease(armR.upper.rotation.x, -swing * 0.5 + 0.2 + reach - (crouch ? Math.sin(phase) * 0.5 * moving : 0), k);
      armL.upper.rotation.z = -0.14;
      armR.upper.rotation.z = 0.14;
      armL.lower.rotation.x = ease(armL.lower.rotation.x, -0.3 + crouchK * 0.2, k);
      armR.lower.rotation.x = ease(armR.lower.rotation.x, -0.3 + crouchK * 0.2, k);
      // Fingers flex slowly, as if feeling for something.
      armL.fingers.forEach((f, i) => (f.rotation.x = 0.25 + Math.sin(t * 1.7 + i * 0.6) * 0.18));
      armR.fingers.forEach((f, i) => (f.rotation.x = 0.25 + Math.sin(t * 1.5 + i * 0.6 + 2) * 0.18));
      // Twitches: jerky snaps of the head.
      if (t > twitchAt) {
        twitch = { y: (Math.random() - 0.5) * 1.1, x: (Math.random() - 0.5) * 0.5, z: (Math.random() - 0.5) * 0.9 };
        twitchAt = t + 0.15 + Math.random() * (moving > 0.3 ? 1.8 : 1.0);
      }
      const settle = Math.min(1, dt * 30);
      neck.rotation.x = ease(neck.rotation.x, -0.6 + crouchK * 0.95, k);
      // The head looks straight ahead (a little down), whatever the body does.
      const bodyPitch = torso.rotation.x + chest.rotation.x + neck.rotation.x;
      head.rotation.x = ease(head.rotation.x, -bodyPitch - 0.12 + twitch.x * 0.4, settle);
      head.rotation.y = ease(head.rotation.y, twitch.y * (moving > 0.3 ? 0.5 : 1), settle);
      head.rotation.z = ease(head.rotation.z, twitch.z * 0.5, settle);
      // Hanging open, slow hungry breaths (or wide open: jawOpen, for the jumpscare).
      jaw.rotation.x = jawOpen != null ? -jawOpen : -(0.35 + Math.max(0, Math.sin(t * 2.3)) * 0.25);
      ribcage.scale.z = 0.78 + Math.sin(t * 2.3) * 0.03;
    },
    dispose() {
      root.traverse((o) => o.geometry?.dispose());
      for (const m of [skin, ridge, bone, gum, socketMat, eyeMat, glowMat]) m.dispose();
      glowTex.dispose();
    },
  };
}
