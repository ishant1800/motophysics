import * as THREE from 'three';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

const HEAT_HAZE_SHADER = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uExhaustUv: { value: new THREE.Vector2(0.5, 0.5) },
    uIntensity: { value: 1.0 },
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
    uniform float uTime;
    uniform vec2 uExhaustUv;
    uniform float uIntensity;
    uniform float uAspect;
    varying vec2 vUv;

    float hash(vec2 p) {
      return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
    }

    float noise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      vec2 u = f * f * (3.0 - 2.0 * f);
      return mix(
        mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
        mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
        u.y
      );
    }

    void main() {
      vec2 offset = vUv - uExhaustUv;
      vec2 scaled = vec2(offset.x * uAspect * 1.4, offset.y * 0.9);
      float dist = length(scaled);

      // Tight localized heat plume strictly behind the exhaust nozzle (zero blur on road ahead)
      if (dist > 0.075 || uIntensity < 0.01) {
        gl_FragColor = texture2D(tDiffuse, vUv);
        return;
      }

      float mask = pow(clamp(1.0 - dist / 0.075, 0.0, 1.0), 2.2);
      vec2 nUv = vUv * vec2(32.0, 22.0) - vec2(0.0, uTime * 5.2);
      float n1 = noise(nUv) - 0.5;
      float n2 = noise(nUv * 2.1 + vec2(3.1, -uTime * 3.8)) - 0.5;
      vec2 distort = vec2(n1 + n2 * 0.5, n2 - n1 * 0.4) * (0.0022 * mask * uIntensity);

      gl_FragColor = texture2D(tDiffuse, clamp(vUv + distort, 0.0, 1.0));
    }
  `,
};

/**
 * Lightweight localized screen-space exhaust heat haze ShaderPass.
 * Strongest at idle/low speed and fades smoothly to subtle shimmer at high speed.
 */
export class HeatHazePass {
  readonly pass: ShaderPass;

  constructor() {
    this.pass = new ShaderPass(HEAT_HAZE_SHADER);
  }

  setEnabled(enabled: boolean): void {
    this.pass.enabled = enabled;
  }

  update(
    elapsed: number,
    exhaustScreenUv: THREE.Vector2,
    speedMs: number,
    aspect: number,
  ): void {
    if (!this.pass.enabled) return;
    // Fade intensity smoothly: 0.75 at idle -> 0.10 at top speed
    const speedNorm = Math.min(Math.max(speedMs / 24, 0), 1);
    const intensity = (1.0 - 0.86 * speedNorm) * 0.75;
    const onScreen =
      exhaustScreenUv.x > -0.1 &&
      exhaustScreenUv.x < 1.1 &&
      exhaustScreenUv.y > -0.1 &&
      exhaustScreenUv.y < 1.1;

    this.pass.uniforms.uTime.value = elapsed;
    this.pass.uniforms.uExhaustUv.value.copy(exhaustScreenUv);
    this.pass.uniforms.uIntensity.value = onScreen ? intensity : 0;
    this.pass.uniforms.uAspect.value = aspect;
  }

  dispose(): void {
    this.pass.dispose();
  }
}
