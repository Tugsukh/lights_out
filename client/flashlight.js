/**
 * client/flashlight.js
 * --------------------
 * The seeker's flashlight, in two versions:
 *   - own:    a spotlight fixed to the camera, used when THIS player is the seeker
 *   - remote: the same light coming from the monster's eyes, as seen by
 *             everyone else, plus a faint visible light cone so hiders can see
 *             the beam sweep around a corner before the seeker appears.
 *
 * Both lights exist from the start and are switched on/off with their
 * intensity: changing the number of lights in a Three.js scene makes every
 * material recompile its shader, which would freeze the game for a moment.
 */

import * as THREE from 'three';
import { CONFIG } from '/shared/config.js';
import { raycast } from '/shared/physics.js';

const F = CONFIG.view.flashlight;
const PC = CONFIG.player;
const BEAM_LENGTH = 7; // metres of visible cone (it fades out towards the end)

/** Soft, additive cone: brightest at the lens, fading along its length and towards its rim. */
function beamMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(F.color) },
      uOpacity: { value: CONFIG.view.beamOpacity },
    },
    vertexShader: /* glsl */ `
      varying float vAlong;
      varying vec3 vNormalV;
      varying vec3 vViewDir;
      void main() {
        vAlong = uv.y; // 1 at the apex (lens), 0 at the far end
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vNormalV = normalize(normalMatrix * normal);
        vViewDir = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying float vAlong;
      varying vec3 vNormalV;
      varying vec3 vViewDir;
      void main() {
        // Faces seen edge-on are the rim of the cone: fade them so it looks volumetric.
        float facing = abs(dot(normalize(vNormalV), normalize(vViewDir)));
        float alpha = uOpacity * pow(vAlong, 1.3) * (0.3 + 0.7 * facing);
        gl_FragColor = vec4(uColor * alpha, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
}

export function createFlashlights(scene, camera, occluders) {
  const angle = THREE.MathUtils.degToRad(F.angleDeg);

  // --- own flashlight: held slightly right of and below the eyes ---------------
  const own = new THREE.SpotLight(F.color, 0, F.distance, angle, F.penumbra, 1.6);
  own.position.set(0.18, -0.2, 0.05);
  own.target.position.set(0.05, -0.25, -4);
  camera.add(own, own.target);
  if (CONFIG.view.flashlightShadows) {
    own.castShadow = true;
    own.shadow.mapSize.set(1024, 1024);
    own.shadow.bias = -0.0005;
    own.shadow.camera.near = 0.2;
  }

  // --- remote flashlight: a rig placed at the seeker avatar's eyes --------------
  const rig = new THREE.Group();
  scene.add(rig);
  const remote = new THREE.SpotLight(F.color, 0, F.distance, angle, F.penumbra, 1.6);
  // The monster's eyes are the light source: straight ahead from between them.
  remote.position.set(0, 0, -0.22);
  remote.target.position.set(0, -0.05, -4);
  rig.add(remote, remote.target);
  if (CONFIG.view.flashlightShadows) {
    remote.castShadow = true;
    remote.shadow.mapSize.set(1024, 1024);
    remote.shadow.bias = -0.0005;
    remote.shadow.camera.near = 0.2;
  }

  // The visible cone. ConeGeometry points up +Y with its apex on top; turn it so
  // the apex sits at the lens and the cone opens towards -Z (where the rig looks).
  const radius = Math.tan(angle) * BEAM_LENGTH;
  const coneGeo = new THREE.ConeGeometry(radius, BEAM_LENGTH, 32, 1, true);
  coneGeo.translate(0, -BEAM_LENGTH / 2, 0); // apex at the origin
  coneGeo.rotateX(Math.PI / 2); // opening towards -Z... (rotateX(+90deg) maps -Y to -Z)
  const beam = new THREE.Mesh(coneGeo, beamMaterial());
  beam.position.copy(remote.position);
  beam.frustumCulled = false;
  beam.renderOrder = 10;
  beam.visible = false;
  rig.add(beam);

  // A small bright lens so the torch itself is visible when it points at you.
  const lens = new THREE.Mesh(new THREE.SphereGeometry(0.06, 12, 8), new THREE.MeshBasicMaterial({ color: 0xfff6e0 }));
  lens.position.copy(remote.position);
  lens.visible = false; // (the monster's glowing eyes replace the torch lens)
  rig.add(lens);

  const euler = new THREE.Euler(0, 0, 0, 'YXZ');
  const dir = new THREE.Vector3();
  const origin = new THREE.Vector3();

  return {
    /** Graphics quality: other players' flashlight casts shadows only on High. */
    setRemoteShadows(on) {
      remote.castShadow = CONFIG.view.flashlightShadows && on;
    },

    /** This player is the seeker: light the way from the camera. */
    setOwn(on) {
      own.intensity = on ? F.intensity : 0;
    },

    /**
     * Show the seeker's flashlight at an interpolated avatar pose
     * ({ x, y, z, yaw, pitch, c }), or hide it with null.
     */
    setRemote(pose) {
      const on = !!pose;
      remote.intensity = on ? F.remoteIntensity : 0;
      beam.visible = on;
      lens.visible = false;
      if (!on) return;
      const eye = pose.eye ?? (pose.c ? PC.eyeCrouch : PC.eyeStand);
      rig.position.set(pose.x, pose.y + eye, pose.z);
      euler.set(pose.pitch || 0, pose.yaw || 0, 0, 'YXZ');
      rig.quaternion.setFromEuler(euler);

      // Stop the visible cone at the first wall, so it never pokes into the next room.
      rig.updateMatrixWorld();
      beam.getWorldPosition(origin);
      // The ray is cast level (floors and tables would otherwise cut a downward
      // beam short; where it meets the floor the depth test hides it anyway).
      dir.set(-Math.sin(pose.yaw || 0), 0, -Math.cos(pose.yaw || 0));
      const cosPitch = Math.max(0.2, Math.cos(pose.pitch || 0));
      const hit = raycast(origin.x, origin.y, origin.z, dir.x, 0, dir.z, BEAM_LENGTH * cosPitch, occluders) / cosPitch;
      const k = Math.max(0.05, Math.min(1, hit / BEAM_LENGTH));
      beam.scale.set(k, k, k); // uniform scale keeps the opening angle
    },
  };
}
