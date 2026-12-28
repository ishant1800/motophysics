import * as THREE from 'three';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import type { TerrainData } from '../physics/TerrainBuilder.ts';
import type { SceneTheme } from './Theme.ts';

export interface BasinBounds {
  centerX: number;
  centerZ: number;
  width: number;
  length: number;
  surfaceY: number;
  bedY: number;
}

const DEFAULT_BASIN_BOUNDS: BasinBounds = {
  centerX: 0,
  centerZ: -175,
  width: 170,
  length: 190,
  surfaceY: -3.4, // strictly below deck bottoms (-2.0) and above fallRespawnY (-6.0)
  bedY: -4.9,
};
const RIPPLE_SIZE = 256;

function computeBasinBounds(terrain?: TerrainData): BasinBounds {
  if (!terrain) return DEFAULT_BASIN_BOUNDS;
  const decks = terrain.boxes.filter((b) => b.isDeck);
  if (decks.length === 0) return DEFAULT_BASIN_BOUNDS;

  let minX = Infinity;
  let maxX = -Infinity;
  let minDeckBottomY = Infinity;
  for (const box of decks) {
    minX = Math.min(minX, box.center.x - box.halfExtents.x);
    maxX = Math.max(maxX, box.center.x + box.halfExtents.x);
    minDeckBottomY = Math.min(minDeckBottomY, box.center.y - box.halfExtents.y);
  }

  // Sort decks from +Z (start) toward -Z (finish) to locate every open gap span
  const sorted = [...decks].sort((a, b) => b.center.z - a.center.z);
  let gapMinZ = Infinity;
  let gapMaxZ = -Infinity;
  for (let i = 0; i < sorted.length - 1; i++) {
    const curEnd = sorted[i].center.z - sorted[i].halfExtents.z;
    const nextStart = sorted[i + 1].center.z + sorted[i + 1].halfExtents.z;
    if (nextStart < curEnd - 0.1) {
      gapMaxZ = Math.max(gapMaxZ, curEnd);
      gapMinZ = Math.min(gapMinZ, nextStart);
    }
  }

  if (!Number.isFinite(gapMinZ) || !Number.isFinite(gapMaxZ)) {
    // Fallback if a course has no gaps: cover the course deck span
    gapMaxZ = sorted[0].center.z + sorted[0].halfExtents.z;
    gapMinZ = sorted[sorted.length - 1].center.z - sorted[sorted.length - 1].halfExtents.z;
  }

  const zPad = 25;
  const length = Math.max(190, gapMaxZ - gapMinZ + zPad * 2);
  const centerZ = (gapMaxZ + gapMinZ) * 0.5;
  const width = Math.max(170, maxX - minX + 140);
  const centerX = (minX + maxX) * 0.5;

  const surfaceY = Math.max(terrain.course.fallRespawnY + 0.8, minDeckBottomY - 1.4);
  const bedY = Math.max(terrain.course.fallRespawnY - 0.2, surfaceY - 1.5);

  return { centerX, centerZ, width, length, surfaceY, bedY };
}

const RIPPLE_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

/** 2D Verlet heightfield wave step stored in RG channels (R = current h, G = previous h). */
const RIPPLE_FRAG = /* glsl */ `
  uniform sampler2D tPrev;
  uniform vec2 uTexelSize;
  uniform float uDamping;
  uniform vec2 uDropUv;
  uniform float uDropRadius;
  uniform float uDropStrength;
  varying vec2 vUv;

  void main() {
    vec2 state = texture2D(tPrev, vUv).rg;
    float hCurr = state.r;
    float hPrev = state.g;

    float hL = texture2D(tPrev, vUv - vec2(uTexelSize.x, 0.0)).r;
    float hR = texture2D(tPrev, vUv + vec2(uTexelSize.x, 0.0)).r;
    float hD = texture2D(tPrev, vUv - vec2(0.0, uTexelSize.y)).r;
    float hU = texture2D(tPrev, vUv + vec2(0.0, uTexelSize.y)).r;

    float nextH = ((hL + hR + hD + hU) * 0.5 - hPrev) * uDamping;

    if (uDropStrength != 0.0) {
      float d = distance(vUv, uDropUv);
      if (d < uDropRadius) {
        float drop = cos(d / uDropRadius * 1.5707963);
        nextH += drop * drop * uDropStrength;
      }
    }

    // Clamp cleanly to keep half-float simulation unconditionally stable
    nextH = clamp(nextH, -1.5, 1.5);
    gl_FragColor = vec4(nextH, hCurr, 0.0, 1.0);
  }
`;

/** Custom GLSL Reflector shader with ping-pong ripple normals, Fresnel transparency, and fog. */
function createWaterReflectorShader(
  bounds: BasinBounds,
  sunDir: THREE.Vector3,
  fogColor: THREE.Color,
  fogDensity: number,
  isNeon: boolean,
) {
  return {
    name: 'WaterReflectorShader',
    uniforms: {
      color: { value: null },
      tDiffuse: { value: null },
      textureMatrix: { value: null },
      tRipple: { value: null },
      uRippleTexel: { value: new THREE.Vector2(1 / RIPPLE_SIZE, 1 / RIPPLE_SIZE) },
      uBasinBounds: { value: new THREE.Vector4(bounds.centerX, bounds.centerZ, bounds.width, bounds.length) },
      uTime: { value: 0 },
      uSunDir: { value: sunDir.clone().normalize() },
      uFogColor: { value: fogColor.clone() },
      uFogDensity: { value: fogDensity },
      uWaterTint: { value: new THREE.Color(isNeon ? 0x071833 : 0x2a88a8) },
    },
    vertexShader: /* glsl */ `
      uniform mat4 textureMatrix;
      varying vec4 vReflUv;
      varying vec3 vWorldPos;
      varying float vFogDepth;

      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vReflUv = textureMatrix * vec4(position, 1.0);
        vec4 mvPosition = viewMatrix * worldPos;
        vFogDepth = -mvPosition.z;
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 color;
      uniform sampler2D tDiffuse;
      uniform sampler2D tRipple;
      uniform vec2 uRippleTexel;
      uniform vec4 uBasinBounds;
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      uniform vec3 uWaterTint;

      varying vec4 vReflUv;
      varying vec3 vWorldPos;
      varying float vFogDepth;

      vec2 waveSlope(vec2 p, float t) {
        float w1 = cos(p.x * 0.45 + p.y * 0.30 + t * 1.45);
        float w2 = cos(p.x * -0.32 + p.y * 0.58 - t * 1.15);
        float w3 = sin(p.x * 0.85 - p.y * 0.42 + t * 2.1);
        return vec2(w1 * 0.45 - w2 * 0.32 + w3 * 0.35, w1 * 0.30 + w2 * 0.58 - w3 * 0.28);
      }

      void main() {
        vec2 basinUv = vec2(
          (vWorldPos.x - (uBasinBounds.x - uBasinBounds.z * 0.5)) / uBasinBounds.z,
          (vWorldPos.z - (uBasinBounds.y - uBasinBounds.w * 0.5)) / uBasinBounds.w
        );
        // Dynamic wave slope from ping-pong GPU heightfield simulation
        float rL = texture2D(tRipple, basinUv - vec2(uRippleTexel.x, 0.0)).r;
        float rR = texture2D(tRipple, basinUv + vec2(uRippleTexel.x, 0.0)).r;
        float rD = texture2D(tRipple, basinUv - vec2(0.0, uRippleTexel.y)).r;
        float rU = texture2D(tRipple, basinUv + vec2(0.0, uRippleTexel.y)).r;
        vec2 rippleSlope = vec2(rR - rL, rU - rD) * 4.2;

        vec2 slope = waveSlope(vWorldPos.xz, uTime) + rippleSlope;
        vec4 projUv = vReflUv;
        projUv.xy += slope * (0.045 * projUv.w);

        vec3 refl = texture2DProj(tDiffuse, projUv).rgb * color;

        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        vec3 normal = normalize(vec3(-slope.x * 0.09, 1.0, -slope.y * 0.09));
        float fresnel = pow(clamp(1.0 - max(dot(normal, viewDir), 0.0), 0.0, 1.0), 3.0);

        vec3 halfVec = normalize(normalize(uSunDir) + viewDir);
        float spec = pow(max(dot(normal, halfVec), 0.0), 96.0) * 0.9;

        vec3 waterCol = mix(uWaterTint * 0.45, refl, 0.42 + 0.54 * fresnel) + vec3(1.0, 0.95, 0.84) * spec;

        // Match scene FogExp2
        float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * vFogDepth * vFogDepth);
        waterCol = mix(waterCol, uFogColor, clamp(fogFactor, 0.0, 1.0));

        float alpha = mix(0.32, 0.82, fresnel);
        gl_FragColor = vec4(waterCol, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  };
}

/** Custom GLSL shader for the submerged riverbed with animated Voronoi + dual-wave caustics. */
function createCausticsBedMaterial(
  bounds: BasinBounds,
  fogColor: THREE.Color,
  fogDensity: number,
  isNeon: boolean,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      tRipple: { value: null },
      uUseRipples: { value: 1.0 },
      uBasinBounds: { value: new THREE.Vector4(bounds.centerX, bounds.centerZ, bounds.width, bounds.length) },
      uFogColor: { value: fogColor.clone() },
      uFogDensity: { value: fogDensity },
      uDeepSand: { value: new THREE.Color(isNeon ? 0x05091a : 0x1b667a) },
      uBrightSand: { value: new THREE.Color(isNeon ? 0x12264e : 0x4ba3ad) },
      uCausticColor: { value: new THREE.Color(isNeon ? 0x1ee6ff : 0xa6f2ff) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      varying float vFogDepth;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vec4 mvPosition = viewMatrix * worldPos;
        vFogDepth = -mvPosition.z;
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform sampler2D tRipple;
      uniform float uUseRipples;
      uniform vec4 uBasinBounds;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      uniform vec3 uDeepSand;
      uniform vec3 uBrightSand;
      uniform vec3 uCausticColor;

      varying vec3 vWorldPos;
      varying float vFogDepth;

      vec2 hash22(vec2 p) {
        p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
        return fract(sin(p) * 43758.5453);
      }

      float voronoiCaustic(vec2 x, float t) {
        vec2 n = floor(x);
        vec2 f = fract(x);
        float minDist = 1.0;
        float secondDist = 1.0;
        for (int j = -1; j <= 1; j++) {
          for (int i = -1; i <= 1; i++) {
            vec2 g = vec2(float(i), float(j));
            vec2 o = hash22(n + g);
            o = 0.5 + 0.42 * sin(t + 6.2831 * o);
            vec2 r = g + o - f;
            float d = length(r);
            if (d < minDist) {
              secondDist = minDist;
              minDist = d;
            } else if (d < secondDist) {
              secondDist = d;
            }
          }
        }
        float edge = secondDist - minDist;
        return pow(clamp(1.0 - edge * 2.1, 0.0, 1.0), 2.4);
      }

      void main() {
        vec2 p = vWorldPos.xz;
        float rippleH = 0.0;
        if (uUseRipples > 0.5) {
          vec2 basinUv = vec2(
            (p.x - (uBasinBounds.x - uBasinBounds.z * 0.5)) / uBasinBounds.z,
            (p.y - (uBasinBounds.y - uBasinBounds.w * 0.5)) / uBasinBounds.w
          );
          rippleH = texture2D(tRipple, basinUv).r;
        }

        vec2 distort = vec2(
          sin(p.y * 0.25 + uTime * 0.9),
          cos(p.x * 0.22 - uTime * 0.75)
        ) * 0.35 + vec2(rippleH * 2.1);

        float c1 = voronoiCaustic((p + distort) * 0.26, uTime * 0.85);
        float c2 = voronoiCaustic((p - distort) * 0.38 + vec2(3.7, 1.9), -uTime * 0.65);
        float dualWave = (sin(p.x * 0.65 + uTime * 1.3) * sin(p.y * 0.55 - uTime * 1.1)) * 0.5 + 0.5;
        float caustics = clamp((c1 * 0.65 + c2 * 0.55) * (0.72 + 0.28 * dualWave) + abs(rippleH) * 0.85, 0.0, 1.0);

        float bedPatch = sin(p.x * 0.09) * cos(p.y * 0.07) * 0.5 + 0.5;
        vec3 base = mix(uDeepSand, uBrightSand, bedPatch * 0.65 + dualWave * 0.2);
        vec3 col = base + uCausticColor * caustics * 0.68;

        float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * vFogDepth * vFogDepth);
        col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));

        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
}

export class WaterBasin {
  readonly group = new THREE.Group();
  readonly bounds: BasinBounds;

  private readonly bedMesh: THREE.Mesh;
  private readonly bedMat: THREE.ShaderMaterial;
  private readonly reflector: Reflector;
  private readonly reflectorMat: THREE.ShaderMaterial;
  private readonly lowWaterMesh: THREE.Mesh;
  private readonly lowWaterMat: THREE.MeshStandardMaterial;

  // Ping-pong GPU heightfield ripple simulation (High mode only)
  private rippleTargets: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];
  private rippleReadIdx = 0;
  private readonly rippleScene = new THREE.Scene();
  private readonly rippleCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly rippleQuad: THREE.Mesh;
  private readonly rippleMat: THREE.ShaderMaterial;
  private ambientRippleTimer = 0;
  private prevBikeY = 1.5;

  constructor(
    width: number,
    height: number,
    sunDir: THREE.Vector3,
    fogColor: THREE.Color,
    fogDensity: number,
    theme: SceneTheme = 'day',
    terrain?: TerrainData,
  ) {
    const isNeon = theme === 'neon';
    this.bounds = computeBasinBounds(terrain);
    const b = this.bounds;
    // 1. Ping-pong 256×256 half-float heightfield targets
    const rtOpts: THREE.RenderTargetOptions = {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: THREE.ClampToEdgeWrapping,
      wrapT: THREE.ClampToEdgeWrapping,
      depthBuffer: false,
      stencilBuffer: false,
    };
    this.rippleTargets = [
      new THREE.WebGLRenderTarget(RIPPLE_SIZE, RIPPLE_SIZE, rtOpts),
      new THREE.WebGLRenderTarget(RIPPLE_SIZE, RIPPLE_SIZE, rtOpts),
    ];

    this.rippleMat = new THREE.ShaderMaterial({
      uniforms: {
        tPrev: { value: this.rippleTargets[0].texture },
        uTexelSize: { value: new THREE.Vector2(1 / RIPPLE_SIZE, 1 / RIPPLE_SIZE) },
        uDamping: { value: 0.986 },
        uDropUv: { value: new THREE.Vector2(0.5, 0.5) },
        uDropRadius: { value: 0.032 },
        uDropStrength: { value: 0 },
      },
      vertexShader: RIPPLE_VERT,
      fragmentShader: RIPPLE_FRAG,
      depthTest: false,
      depthWrite: false,
    });
    const quadGeo = new THREE.PlaneGeometry(2, 2);
    this.rippleQuad = new THREE.Mesh(quadGeo, this.rippleMat);
    this.rippleScene.add(this.rippleQuad);

    // 2. Submerged riverbed with animated Voronoi/dual-wave caustics
    const bedGeo = new THREE.PlaneGeometry(b.width, b.length);
    bedGeo.rotateX(-Math.PI / 2);
    this.bedMat = createCausticsBedMaterial(b, fogColor, fogDensity, isNeon);
    this.bedMat.uniforms.tRipple.value = this.rippleTargets[0].texture;
    this.bedMesh = new THREE.Mesh(bedGeo, this.bedMat);
    this.bedMesh.position.set(b.centerX, b.bedY, b.centerZ);
    this.group.add(this.bedMesh);

    // 3. High-quality planar Reflector with ripple normals & Fresnel transparency
    const reflGeo = new THREE.PlaneGeometry(b.width, b.length);
    const reflWidth = Math.max(256, Math.floor(width * 0.5));
    const reflHeight = Math.max(256, Math.floor(height * 0.5));

    this.reflector = new Reflector(reflGeo, {
      clipBias: 0.004,
      textureWidth: reflWidth,
      textureHeight: reflHeight,
      color: isNeon ? 0x86c8f5 : 0x9bd7e8,
      multisample: 0,
      shader: createWaterReflectorShader(b, sunDir, fogColor, fogDensity, isNeon),
    });
    this.reflector.rotation.x = -Math.PI / 2;
    this.reflector.position.set(b.centerX, b.surfaceY, b.centerZ);
    this.reflectorMat = this.reflector.material as THREE.ShaderMaterial;
    this.reflectorMat.uniforms.tRipple.value = this.rippleTargets[0].texture;
    this.reflectorMat.transparent = true;
    this.reflectorMat.depthWrite = false;
    this.group.add(this.reflector);

    // 4. Lightweight Low-quality water tint sheet (zero extra render-target pass)
    const lowGeo = new THREE.PlaneGeometry(b.width, b.length);
    lowGeo.rotateX(-Math.PI / 2);
    this.lowWaterMat = new THREE.MeshStandardMaterial({
      color: isNeon ? 0x0a2548 : 0x2d8dad,
      transparent: true,
      opacity: isNeon ? 0.45 : 0.34,
      roughness: 0.16,
      metalness: isNeon ? 0.35 : 0.1,
      depthWrite: false,
    });
    this.lowWaterMesh = new THREE.Mesh(lowGeo, this.lowWaterMat);
    this.lowWaterMesh.position.set(b.centerX, b.surfaceY, b.centerZ);
    this.lowWaterMesh.visible = false;
    this.group.add(this.lowWaterMesh);
  }

  setHighQuality(enabled: boolean): void {
    this.reflector.visible = enabled;
    this.lowWaterMesh.visible = !enabled;
    this.bedMat.uniforms.uUseRipples.value = enabled ? 1.0 : 0.0;
  }

  getReflectorVisible(): boolean {
    return this.reflector.visible;
  }

  setReflectorVisible(visible: boolean): void {
    this.reflector.visible = visible;
  }

  private worldToBasinUv(x: number, z: number): { u: number; v: number } | null {
    const b = this.bounds;
    const u = (x - (b.centerX - b.width * 0.5)) / b.width;
    const v = (z - (b.centerZ - b.length * 0.5)) / b.length;
    if (u < 0 || u > 1 || v < 0 || v > 1) return null;
    return { u, v };
  }

  update(
    elapsedSeconds: number,
    frameDt: number,
    renderer: THREE.WebGLRenderer,
    bikePos: THREE.Vector3,
    highQuality: boolean,
  ): void {
    this.bedMat.uniforms.uTime.value = elapsedSeconds;
    if (!highQuality) {
      this.prevBikeY = bikePos.y;
      return;
    }

    // Inject splash drop when bike passes near/below the water surface, plus subtle ambient ripples
    let dropU = 0.5;
    let dropV = 0.5;
    let dropRadius = 0.025;
    let dropStrength = 0;

    const uv = this.worldToBasinUv(bikePos.x, bikePos.z);
    if (uv && bikePos.y < this.bounds.surfaceY + 2.8) {
      dropU = uv.u;
      dropV = uv.v;
      const plunged = this.prevBikeY >= this.bounds.surfaceY && bikePos.y < this.bounds.surfaceY;
      dropRadius = plunged ? 0.045 : 0.028;
      dropStrength = plunged ? -0.95 : -0.22;
    } else {
      this.ambientRippleTimer += frameDt;
      if (this.ambientRippleTimer >= 0.45) {
        this.ambientRippleTimer = 0;
        dropU = 0.15 + Math.random() * 0.7;
        dropV = 0.1 + Math.random() * 0.8;
        dropRadius = 0.026;
        dropStrength = -0.18;
      }
    }
    this.prevBikeY = bikePos.y;

    const readRT = this.rippleTargets[this.rippleReadIdx];
    const writeRT = this.rippleTargets[1 - this.rippleReadIdx];

    this.rippleMat.uniforms.tPrev.value = readRT.texture;
    this.rippleMat.uniforms.uDropUv.value.set(dropU, dropV);
    this.rippleMat.uniforms.uDropRadius.value = dropRadius;
    this.rippleMat.uniforms.uDropStrength.value = dropStrength;

    const prevTarget = renderer.getRenderTarget();
    renderer.setRenderTarget(writeRT);
    renderer.render(this.rippleScene, this.rippleCamera);
    renderer.setRenderTarget(prevTarget);

    this.rippleReadIdx = 1 - this.rippleReadIdx;
    const latestTex = this.rippleTargets[this.rippleReadIdx].texture;

    this.bedMat.uniforms.tRipple.value = latestTex;
    this.reflectorMat.uniforms.tRipple.value = latestTex;
    this.reflectorMat.uniforms.uTime.value = elapsedSeconds;
  }

  resize(width: number, height: number): void {
    const reflWidth = Math.max(256, Math.floor(width * 0.5));
    const reflHeight = Math.max(256, Math.floor(height * 0.5));
    this.reflector.getRenderTarget().setSize(reflWidth, reflHeight);
  }

  dispose(): void {
    this.bedMesh.geometry.dispose();
    this.bedMat.dispose();
    this.reflector.dispose();
    this.lowWaterMesh.geometry.dispose();
    this.lowWaterMat.dispose();
    this.rippleTargets[0].dispose();
    this.rippleTargets[1].dispose();
    this.rippleQuad.geometry.dispose();
    this.rippleMat.dispose();
  }
}
