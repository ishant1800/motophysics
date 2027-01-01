import * as THREE from 'three';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

const MOTION_BLUR_SHADER = {
  uniforms: {
    tDiffuse: { value: null },
    uCenterUv: { value: new THREE.Vector2(0.5, 0.45) },
    uRadialStrength: { value: 0.0 },
    uTwistStrength: { value: 0.0 },
    uAspect: { value: 16 / 9 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 uCenterUv;
    uniform float uRadialStrength;
    uniform float uTwistStrength;
    uniform float uAspect;
    varying vec2 vUv;

    const int SAMPLES = 10;

    void main() {
      if (uRadialStrength < 0.0005 && abs(uTwistStrength) < 0.0005) {
        gl_FragColor = texture2D(tDiffuse, vUv);
        return;
      }

      vec2 toPixel = vUv - uCenterUv;
      vec2 aspectVec = vec2(toPixel.x * uAspect, toPixel.y);
      float dist = length(aspectVec);

      // Wide crisp center window keeping bike, track ahead, billboards, and inner skyline razor-sharp
      float mask = smoothstep(0.28, 0.62, dist);
      vec2 tangent = vec2(-toPixel.y, toPixel.x);
      vec2 blurDir = (toPixel * uRadialStrength + tangent * uTwistStrength) * mask;

      // Tight max streak length for crisp high-speed clarity
      float len = length(blurDir);
      if (len > 0.008) {
        blurDir *= 0.008 / len;
      }

      vec4 sum = vec4(0.0);
      float total = 0.0;
      for (int i = 0; i < SAMPLES; i++) {
        float t = (float(i) / float(SAMPLES - 1)) - 0.5;
        float w = 1.0 - abs(t) * 1.1;
        sum += texture2D(tDiffuse, clamp(vUv + blurDir * t, 0.0, 1.0)) * w;
        total += w;
      }

      gl_FragColor = sum / max(total, 0.0001);
    }
  `,
};

/**
 * Lightweight radial/rotational velocity motion blur pass driven by real chassis speed
 * and angular velocity. Razor-sharp at 0 km/h rest, ramping smoothly during high-speed
 * runs, mega-ramp launches, and mid-air flips/rolls.
 */
export class MotionBlurPass {
  readonly pass: ShaderPass;

  constructor() {
    this.pass = new ShaderPass(MOTION_BLUR_SHADER);
  }

  setEnabled(enabled: boolean): void {
    this.pass.enabled = enabled;
  }

  update(
    bikeScreenUv: THREE.Vector2,
    speedMs: number,
    angVelX: number,
    angVelZ: number,
    aspect: number,
  ): void {
    if (!this.pass.enabled) return;

    // Subtle outer-edge radial speed cue (4.4x tighter than before so road/buildings stay sharp)
    const speedFactor = Math.min(Math.max((speedMs - 6.0) / 20.0, 0), 1);
    const radialStrength = speedFactor * speedFactor * 0.011;

    // Subtle rotational swirl blur during flips / barrel rolls
    const angMag = Math.hypot(angVelX, angVelZ);
    const angFactor = Math.min(Math.max((angMag - 0.8) / 4.2, 0), 1);
    const twistSign = angVelZ >= 0 ? 1 : -1;
    const twistStrength = angFactor * 0.014 * twistSign;

    this.pass.uniforms.uCenterUv.value.copy(bikeScreenUv);
    this.pass.uniforms.uRadialStrength.value = radialStrength;
    this.pass.uniforms.uTwistStrength.value = twistStrength;
    this.pass.uniforms.uAspect.value = aspect;
  }

  dispose(): void {
    this.pass.dispose();
  }
}
