import * as THREE from 'three';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

const GOD_RAYS_SHADER = {
  uniforms: {
    tDiffuse: { value: null },
    uSunScreenUv: { value: new THREE.Vector2(0.75, 0.85) },
    uStrength: { value: 0.0 },
    uDecay: { value: 0.94 },
    uDensity: { value: 0.55 },
    uWeight: { value: 0.14 },
    uSunColor: { value: new THREE.Color(0xfff1cc) },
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
    uniform vec2 uSunScreenUv;
    uniform float uStrength;
    uniform float uDecay;
    uniform float uDensity;
    uniform float uWeight;
    uniform vec3 uSunColor;
    varying vec2 vUv;

    const int SAMPLES = 16;

    void main() {
      vec4 base = texture2D(tDiffuse, vUv);
      if (uStrength <= 0.002) {
        gl_FragColor = base;
        return;
      }

      vec2 deltaUv = (vUv - uSunScreenUv) * (uDensity / float(SAMPLES));
      vec2 sampleUv = vUv;
      float illuminationDecay = 1.0;
      float scatter = 0.0;

      for (int i = 0; i < SAMPLES; i++) {
        sampleUv -= deltaUv;
        vec2 clampedUv = clamp(sampleUv, 0.0, 1.0);
        vec3 s = texture2D(tDiffuse, clampedUv).rgb;
        float lum = dot(s, vec3(0.299, 0.587, 0.114));
        // Only bright sky / sun disc scatters rays so terrain stays crisp & unwashed
        float bright = smoothstep(0.62, 1.15, lum);
        scatter += bright * illuminationDecay * uWeight;
        illuminationDecay *= uDecay;
      }

      vec3 rays = uSunColor * scatter * uStrength;
      gl_FragColor = vec4(base.rgb + rays, base.a);
    }
  `,
};

/**
 * Lightweight radial screen-space crepuscular light-scattering pass anchored to the sun.
 * Attenuates smoothly by sun-facing view angle and keeps daylight terrain unwashed.
 */
export class GodRaysPass {
  readonly pass: ShaderPass;
  private readonly sunWorldPos = new THREE.Vector3();
  private readonly camForward = new THREE.Vector3();
  private readonly sunScreenUv = new THREE.Vector2();

  constructor() {
    this.pass = new ShaderPass(GOD_RAYS_SHADER);
  }

  setEnabled(enabled: boolean): void {
    this.pass.enabled = enabled;
  }

  update(camera: THREE.PerspectiveCamera, sunDir: THREE.Vector3): void {
    if (!this.pass.enabled) return;

    camera.getWorldDirection(this.camForward);
    // Smooth angular attenuation based on how directly the camera faces the sun
    const facing = Math.max(0, this.camForward.dot(sunDir));
    const strength = Math.pow(facing, 1.35) * 0.22;

    // Project a distant sun anchor into screen UV coordinates
    this.sunWorldPos.copy(camera.position).addScaledVector(sunDir, 420);
    this.sunWorldPos.project(camera);
    this.sunScreenUv.set(
      this.sunWorldPos.x * 0.5 + 0.5,
      this.sunWorldPos.y * 0.5 + 0.5,
    );

    // Gracefully fade if sun lies far outside the frustum
    const dx = Math.max(0, Math.abs(this.sunScreenUv.x - 0.5) - 0.5);
    const dy = Math.max(0, Math.abs(this.sunScreenUv.y - 0.5) - 0.5);
    const edgeFade = Math.max(0, 1.0 - Math.hypot(dx, dy) * 0.85);

    this.pass.uniforms.uSunScreenUv.value.copy(this.sunScreenUv);
    this.pass.uniforms.uStrength.value = strength * edgeFade;
  }

  dispose(): void {
    this.pass.dispose();
  }
}
