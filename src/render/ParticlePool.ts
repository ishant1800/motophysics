import * as THREE from 'three';
import type { SceneTheme } from './Theme.ts';

const SMOKE_POOL_SIZE = 160;
const SPARK_POOL_SIZE = 96;

// HDR spark colors (> 1.0) so UnrealBloomPass selectively blooms sparks
const SPARK_COLOR_A = new THREE.Color().setRGB(2.6, 1.55, 0.35);
const SPARK_COLOR_B = new THREE.Color().setRGB(2.9, 0.72, 0.16);
const NEON_SPARK_COLORS = [
  new THREE.Color().setRGB(0.25, 2.5, 3.1), // electric cyan
  new THREE.Color().setRGB(3.0, 0.35, 2.1), // hot magenta
  new THREE.Color().setRGB(2.9, 1.05, 0.2), // neon orange
];

/** Generates a soft layered-noise volumetric smoke puff sprite texture (zero external assets). */
function createSmokeSpriteTexture(size: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const cx = size * 0.5;
  const cy = size * 0.5;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x - cx) / cx;
      const dy = (y - cy) / cy;
      const r = Math.hypot(dx, dy);

      // Soft multi-lobe cloud shape with layered harmonic noise
      const n1 = Math.sin(dx * 5.2 + 0.7) * Math.cos(dy * 4.9 - 0.5);
      const n2 = Math.sin(dx * 11.4 - dy * 8.3 + 1.3) * 0.45;
      const n3 = Math.cos(dx * 19.0 + dy * 17.0) * 0.2;
      const lobe = (n1 * 0.5 + n2 + n3) * 0.16;

      const radial = Math.max(0, 1.0 - Math.max(0, r + lobe));
      const alpha = Math.pow(radial, 1.85);

      // Store puff shading luminance in RGB (bright upper-left sun side, softer shadow side)
      const lit = Math.max(0.55, Math.min(1.0, 0.78 - dy * 0.22 + dx * 0.18 + n2 * 0.12));
      const byteL = Math.round(lit * 255);
      const byteA = Math.round(Math.min(1, alpha) * 255);

      const idx = (y * size + x) * 4;
      img.data[idx] = byteL;
      img.data[idx + 1] = Math.round(byteL * 0.96);
      img.data[idx + 2] = Math.round(byteL * 0.9);
      img.data[idx + 3] = byteA;
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Zero-runtime-allocation particle system:
 * - Billboards sunlit volumetric smoke/dust sprites in 1 InstancedMesh draw call.
 * - Renders HDR spark bursts in 1 InstancedMesh draw call (selective bloom).
 */
export class ParticlePool {
  readonly mesh = new THREE.Group();

  private readonly smokeMesh: THREE.InstancedMesh;
  private readonly smokeTex: THREE.CanvasTexture;
  private readonly smokeMat: THREE.ShaderMaterial;
  private readonly smokeCenterAttr: THREE.InstancedBufferAttribute;
  private readonly smokeParamsAttr: THREE.InstancedBufferAttribute; // (scale, alpha, rot, _)

  private readonly sPosX = new Float32Array(SMOKE_POOL_SIZE);
  private readonly sPosY = new Float32Array(SMOKE_POOL_SIZE);
  private readonly sPosZ = new Float32Array(SMOKE_POOL_SIZE);
  private readonly sVelX = new Float32Array(SMOKE_POOL_SIZE);
  private readonly sVelY = new Float32Array(SMOKE_POOL_SIZE);
  private readonly sVelZ = new Float32Array(SMOKE_POOL_SIZE);
  private readonly sAge = new Float32Array(SMOKE_POOL_SIZE);
  private readonly sLife = new Float32Array(SMOKE_POOL_SIZE);
  private readonly sBaseScale = new Float32Array(SMOKE_POOL_SIZE);
  private readonly sRot = new Float32Array(SMOKE_POOL_SIZE);
  private readonly sRotSpeed = new Float32Array(SMOKE_POOL_SIZE);
  private readonly sActive = new Uint8Array(SMOKE_POOL_SIZE);
  private readonly sCenterBuf = new Float32Array(SMOKE_POOL_SIZE * 3);
  private readonly sParamsBuf = new Float32Array(SMOKE_POOL_SIZE * 4);
  private smokeCursor = 0;
  private smokeHasActive = false;

  private readonly sparkMesh: THREE.InstancedMesh;
  private readonly pPosX = new Float32Array(SPARK_POOL_SIZE);
  private readonly pPosY = new Float32Array(SPARK_POOL_SIZE);
  private readonly pPosZ = new Float32Array(SPARK_POOL_SIZE);
  private readonly pVelX = new Float32Array(SPARK_POOL_SIZE);
  private readonly pVelY = new Float32Array(SPARK_POOL_SIZE);
  private readonly pVelZ = new Float32Array(SPARK_POOL_SIZE);
  private readonly pAge = new Float32Array(SPARK_POOL_SIZE);
  private readonly pLife = new Float32Array(SPARK_POOL_SIZE);
  private readonly pBaseScale = new Float32Array(SPARK_POOL_SIZE);
  private readonly pActive = new Uint8Array(SPARK_POOL_SIZE);
  private sparkCursor = 0;
  private sparkDirtyColor = false;
  private sparkHasActive = false;
  private readonly isNeon: boolean;

  private readonly dummyMatrix = new THREE.Matrix4();
  private readonly dummyPos = new THREE.Vector3();
  private readonly dummyQuat = new THREE.Quaternion();
  private readonly dummyScale = new THREE.Vector3();
  private readonly zeroMatrix = new THREE.Matrix4().makeScale(0, 0, 0);

  constructor(sunDir?: THREE.Vector3, theme: SceneTheme = 'day') {
    this.isNeon = theme === 'neon';
    const resolvedSun = (sunDir ?? new THREE.Vector3(28, 42, 24)).clone().normalize();

    // 1. Billboards sunlit volumetric smoke/dust sprites
    const smokeGeo = new THREE.PlaneGeometry(1, 1);
    this.smokeCenterAttr = new THREE.InstancedBufferAttribute(this.sCenterBuf, 3);
    this.smokeCenterAttr.setUsage(THREE.DynamicDrawUsage);
    this.smokeParamsAttr = new THREE.InstancedBufferAttribute(this.sParamsBuf, 4);
    this.smokeParamsAttr.setUsage(THREE.DynamicDrawUsage);
    smokeGeo.setAttribute('aCenter', this.smokeCenterAttr);
    smokeGeo.setAttribute('aParams', this.smokeParamsAttr);

    this.smokeTex = createSmokeSpriteTexture(128);
    this.smokeMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        tSmoke: { value: this.smokeTex },
        uSunColor: { value: new THREE.Color(this.isNeon ? 0x3b4d78 : 0xdcc29e) },
        uShadowColor: { value: new THREE.Color(this.isNeon ? 0x161b30 : 0x826c56) },
        uSunDir: { value: resolvedSun },
      },
      vertexShader: /* glsl */ `
        attribute vec3 aCenter;
        attribute vec4 aParams; // x: scale, y: alpha, z: rot
        varying vec2 vUv;
        varying float vAlpha;
        varying float vRot;

        void main() {
          vUv = uv;
          vAlpha = aParams.y;
          vRot = aParams.z;

          if (aParams.x <= 0.001 || aParams.y <= 0.001) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            return;
          }

          float c = cos(aParams.z);
          float s = sin(aParams.z);
          vec2 local = vec2(
            position.x * c - position.y * s,
            position.x * s + position.y * c
          ) * aParams.x;

          // True camera-facing billboarding in view space
          vec4 mvCenter = modelViewMatrix * vec4(aCenter, 1.0);
          mvCenter.xy += local;
          gl_Position = projectionMatrix * mvCenter;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D tSmoke;
        uniform vec3 uSunColor;
        uniform vec3 uShadowColor;
        uniform vec3 uSunDir;
        varying vec2 vUv;
        varying float vAlpha;

        void main() {
          vec4 tex = texture2D(tSmoke, vUv);
          float alpha = tex.a * vAlpha;
          if (alpha < 0.01) discard;

          // Soft warm sun-side lighting across the volumetric puff dome
          vec2 d = vUv * 2.0 - 1.0;
          vec3 pseudoN = normalize(vec3(d.x, d.y, sqrt(max(0.0, 1.0 - dot(d, d)))));
          float sunDot = clamp(dot(pseudoN, normalize(vec3(uSunDir.x, uSunDir.y, 0.5))) * 0.5 + 0.5, 0.0, 1.0);
          vec3 col = mix(uShadowColor, uSunColor, sunDot * 0.72 + tex.r * 0.28);

          gl_FragColor = vec4(col, alpha);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });

    this.smokeMesh = new THREE.InstancedMesh(smokeGeo, this.smokeMat, SMOKE_POOL_SIZE);
    this.smokeMesh.frustumCulled = false;
    this.mesh.add(this.smokeMesh);

    // 2. Selective-bloom HDR sparks
    const sparkGeo = new THREE.BoxGeometry(0.11, 0.16, 0.11);
    const sparkMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      toneMapped: false,
    });
    this.sparkMesh = new THREE.InstancedMesh(sparkGeo, sparkMat, SPARK_POOL_SIZE);
    this.sparkMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.sparkMesh.frustumCulled = false;
    for (let i = 0; i < SPARK_POOL_SIZE; i++) {
      this.sparkMesh.setMatrixAt(i, this.zeroMatrix);
      this.sparkMesh.setColorAt(i, SPARK_COLOR_A);
    }
    this.sparkMesh.instanceMatrix.needsUpdate = true;
    if (this.sparkMesh.instanceColor) this.sparkMesh.instanceColor.needsUpdate = true;
    this.mesh.add(this.sparkMesh);
  }

  private allocSmokeSlot(): number {
    for (let i = 0; i < SMOKE_POOL_SIZE; i++) {
      const idx = (this.smokeCursor + i) % SMOKE_POOL_SIZE;
      if (this.sActive[idx] === 0) {
        this.smokeCursor = (idx + 1) % SMOKE_POOL_SIZE;
        return idx;
      }
    }
    const idx = this.smokeCursor;
    this.smokeCursor = (this.smokeCursor + 1) % SMOKE_POOL_SIZE;
    return idx;
  }

  private allocSparkSlot(): number {
    for (let i = 0; i < SPARK_POOL_SIZE; i++) {
      const idx = (this.sparkCursor + i) % SPARK_POOL_SIZE;
      if (this.pActive[idx] === 0) {
        this.sparkCursor = (idx + 1) % SPARK_POOL_SIZE;
        return idx;
      }
    }
    const idx = this.sparkCursor;
    this.sparkCursor = (this.sparkCursor + 1) % SPARK_POOL_SIZE;
    return idx;
  }

  spawnDust(x: number, y: number, z: number, count: number): void {
    for (let i = 0; i < count; i++) {
      const idx = this.allocSmokeSlot();
      this.sActive[idx] = 1;
      this.sAge[idx] = 0;
      this.sLife[idx] = 0.52 + Math.random() * 0.42;
      this.sBaseScale[idx] = 0.45 + Math.random() * 0.42;
      this.sRot[idx] = Math.random() * Math.PI * 2;
      this.sRotSpeed[idx] = (Math.random() - 0.5) * 1.4;

      this.sPosX[idx] = x + (Math.random() - 0.5) * 0.3;
      this.sPosY[idx] = y + 0.16 + Math.random() * 0.12;
      this.sPosZ[idx] = z + (Math.random() - 0.5) * 0.3;

      this.sVelX[idx] = (Math.random() - 0.5) * 1.25;
      this.sVelY[idx] = 0.8 + Math.random() * 1.1;
      this.sVelZ[idx] = (Math.random() - 0.5) * 1.25;
      this.smokeHasActive = true;
    }
  }

  spawnSparks(x: number, y: number, z: number, count: number): void {
    for (let i = 0; i < count; i++) {
      const idx = this.allocSparkSlot();
      this.pActive[idx] = 1;
      this.pAge[idx] = 0;
      this.pLife[idx] = 0.25 + Math.random() * 0.25;
      this.pBaseScale[idx] = 0.5 + Math.random() * 0.5;

      this.pPosX[idx] = x + (Math.random() - 0.5) * 0.3;
      this.pPosY[idx] = y + 0.1 + Math.random() * 0.15;
      this.pPosZ[idx] = z + (Math.random() - 0.5) * 0.3;

      const angle = Math.random() * Math.PI * 2;
      const speed = 2.6 + Math.random() * 5.2;
      this.pVelX[idx] = Math.cos(angle) * speed;
      this.pVelY[idx] = 2.2 + Math.random() * 4.5;
      this.pVelZ[idx] = Math.sin(angle) * speed;

      const color = this.isNeon
        ? NEON_SPARK_COLORS[Math.floor(Math.random() * NEON_SPARK_COLORS.length)]
        : Math.random() < 0.5
          ? SPARK_COLOR_A
          : SPARK_COLOR_B;
      this.sparkMesh.setColorAt(idx, color);
      this.sparkDirtyColor = true;
      this.sparkHasActive = true;
    }
  }

  update(dt: number): void {
    if (this.smokeHasActive) {
      let anySmoke = false;
      for (let i = 0; i < SMOKE_POOL_SIZE; i++) {
        if (this.sActive[i] === 0) {
          this.sParamsBuf[i * 4] = 0;
          this.sParamsBuf[i * 4 + 1] = 0;
          continue;
        }

        this.sAge[i] += dt;
        if (this.sAge[i] >= this.sLife[i]) {
          this.sActive[i] = 0;
          this.sParamsBuf[i * 4] = 0;
          this.sParamsBuf[i * 4 + 1] = 0;
          continue;
        }

        anySmoke = true;
        const t = this.sAge[i] / this.sLife[i];
        this.sVelY[i] += 0.32 * dt;
        this.sVelX[i] *= 0.96;
        this.sVelZ[i] *= 0.96;

        this.sPosX[i] += this.sVelX[i] * dt;
        this.sPosY[i] += this.sVelY[i] * dt;
        this.sPosZ[i] += this.sVelZ[i] * dt;
        this.sRot[i] += this.sRotSpeed[i] * dt;

        // Billow smoothly upward and expand while fading softly out
        const scale = this.sBaseScale[i] * (0.75 + t * 2.15);
        const alpha = Math.sin(Math.min(1, t * 4.0) * Math.PI * 0.5) * Math.pow(1 - t, 1.45) * 0.48;

        this.sCenterBuf[i * 3] = this.sPosX[i];
        this.sCenterBuf[i * 3 + 1] = this.sPosY[i];
        this.sCenterBuf[i * 3 + 2] = this.sPosZ[i];

        this.sParamsBuf[i * 4] = scale;
        this.sParamsBuf[i * 4 + 1] = alpha;
        this.sParamsBuf[i * 4 + 2] = this.sRot[i];
      }

      this.smokeHasActive = anySmoke;
      this.smokeCenterAttr.needsUpdate = true;
      this.smokeParamsAttr.needsUpdate = true;
    }

    if (this.sparkHasActive) {
      let anySparks = false;
      for (let i = 0; i < SPARK_POOL_SIZE; i++) {
        if (this.pActive[i] === 0) continue;

        this.pAge[i] += dt;
        if (this.pAge[i] >= this.pLife[i]) {
          this.pActive[i] = 0;
          this.sparkMesh.setMatrixAt(i, this.zeroMatrix);
          continue;
        }

        anySparks = true;
        const t = this.pAge[i] / this.pLife[i];
        this.pVelY[i] -= 14.0 * dt;
        this.pPosX[i] += this.pVelX[i] * dt;
        this.pPosY[i] += this.pVelY[i] * dt;
        this.pPosZ[i] += this.pVelZ[i] * dt;

        const s = this.pBaseScale[i] * (1 - t);
        this.dummyScale.set(s, s * 1.4, s);
        this.dummyPos.set(this.pPosX[i], this.pPosY[i], this.pPosZ[i]);
        this.dummyMatrix.compose(this.dummyPos, this.dummyQuat, this.dummyScale);
        this.sparkMesh.setMatrixAt(i, this.dummyMatrix);
      }

      this.sparkHasActive = anySparks;
      this.sparkMesh.instanceMatrix.needsUpdate = true;
      if (this.sparkDirtyColor && this.sparkMesh.instanceColor) {
        this.sparkMesh.instanceColor.needsUpdate = true;
        this.sparkDirtyColor = false;
      }
    }
  }

  clear(): void {
    for (let i = 0; i < SMOKE_POOL_SIZE; i++) {
      this.sActive[i] = 0;
      this.sParamsBuf[i * 4] = 0;
      this.sParamsBuf[i * 4 + 1] = 0;
    }
    this.smokeHasActive = false;
    this.smokeCenterAttr.needsUpdate = true;
    this.smokeParamsAttr.needsUpdate = true;

    for (let i = 0; i < SPARK_POOL_SIZE; i++) {
      this.pActive[i] = 0;
      this.sparkMesh.setMatrixAt(i, this.zeroMatrix);
    }
    this.sparkHasActive = false;
    this.sparkMesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.smokeMesh.geometry.dispose();
    this.smokeMat.dispose();
    this.smokeTex.dispose();
    this.sparkMesh.geometry.dispose();
    if (this.sparkMesh.material instanceof THREE.Material) {
      this.sparkMesh.material.dispose();
    }
  }
}
