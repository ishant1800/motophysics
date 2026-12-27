import * as THREE from 'three';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';

const BASIN_WIDTH = 170;
const BASIN_LENGTH = 190;
const BASIN_CENTER_X = 0;
const BASIN_CENTER_Z = -175; // covers both gap jumps (-104..-119 and -222..-244) plus surrounds
const WATER_SURFACE_Y = -3.4; // strictly below deck bottoms (-2.0) and above fallRespawnY (-6.0)
const SUBMERGED_BED_Y = -4.9;

/** Custom GLSL Reflector shader with dual-wave ripple distortion, Fresnel transparency, and fog. */
function createWaterReflectorShader(
  sunDir: THREE.Vector3,
  fogColor: THREE.Color,
  fogDensity: number,
) {
  return {
    name: 'WaterReflectorShader',
    uniforms: {
      color: { value: null },
      tDiffuse: { value: null },
      textureMatrix: { value: null },
      uTime: { value: 0 },
      uSunDir: { value: sunDir.clone().normalize() },
      uFogColor: { value: fogColor.clone() },
      uFogDensity: { value: fogDensity },
      uWaterTint: { value: new THREE.Color(0x2a88a8) },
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
        vec2 slope = waveSlope(vWorldPos.xz, uTime);
        vec4 projUv = vReflUv;
        projUv.xy += slope * (0.045 * projUv.w);

        vec3 refl = texture2DProj(tDiffuse, projUv).rgb * color;

        vec3 viewDir = normalize(cameraPosition - vWorldPos);
        vec3 normal = normalize(vec3(-slope.x * 0.08, 1.0, -slope.y * 0.08));
        float fresnel = pow(clamp(1.0 - max(dot(normal, viewDir), 0.0), 0.0, 1.0), 3.0);

        // Subtle solar specular glints on ripples
        vec3 halfVec = normalize(normalize(uSunDir) + viewDir);
        float spec = pow(max(dot(normal, halfVec), 0.0), 96.0) * 0.85;

        vec3 waterCol = mix(uWaterTint * 0.45, refl, 0.42 + 0.54 * fresnel) + vec3(1.0, 0.95, 0.84) * spec;

        // Match scene FogExp2
        float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * vFogDepth * vFogDepth);
        waterCol = mix(waterCol, uFogColor, clamp(fogFactor, 0.0, 1.0));

        // Translucent at steep angles so animated caustics shine cleanly through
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
  fogColor: THREE.Color,
  fogDensity: number,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uFogColor: { value: fogColor.clone() },
      uFogDensity: { value: fogDensity },
      uDeepSand: { value: new THREE.Color(0x1b667a) },
      uBrightSand: { value: new THREE.Color(0x4ba3ad) },
      uCausticColor: { value: new THREE.Color(0xa6f2ff) },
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

      // Procedural cellular Voronoi distance producing crisp bright caustic ridges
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

        // Subtle dual-wave ripple distortion on the projected bed
        vec2 distort = vec2(
          sin(p.y * 0.25 + uTime * 0.9),
          cos(p.x * 0.22 - uTime * 0.75)
        ) * 0.35;

        float c1 = voronoiCaustic((p + distort) * 0.26, uTime * 0.85);
        float c2 = voronoiCaustic((p - distort) * 0.38 + vec2(3.7, 1.9), -uTime * 0.65);
        float dualWave = (sin(p.x * 0.65 + uTime * 1.3) * sin(p.y * 0.55 - uTime * 1.1)) * 0.5 + 0.5;
        float caustics = clamp((c1 * 0.65 + c2 * 0.55) * (0.72 + 0.28 * dualWave), 0.0, 1.0);

        float bedPatch = sin(p.x * 0.09) * cos(p.y * 0.07) * 0.5 + 0.5;
        vec3 base = mix(uDeepSand, uBrightSand, bedPatch * 0.65 + dualWave * 0.2);
        vec3 col = base + uCausticColor * caustics * 0.68;

        // Match scene FogExp2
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

  private readonly bedMesh: THREE.Mesh;
  private readonly bedMat: THREE.ShaderMaterial;
  private readonly reflector: Reflector;
  private readonly reflectorMat: THREE.ShaderMaterial;
  private readonly lowWaterMesh: THREE.Mesh;
  private readonly lowWaterMat: THREE.MeshStandardMaterial;

  constructor(
    width: number,
    height: number,
    sunDir: THREE.Vector3,
    fogColor: THREE.Color,
    fogDensity: number,
  ) {
    // 1. Submerged riverbed with animated Voronoi/dual-wave caustics (always visible)
    const bedGeo = new THREE.PlaneGeometry(BASIN_WIDTH, BASIN_LENGTH);
    bedGeo.rotateX(-Math.PI / 2);
    this.bedMat = createCausticsBedMaterial(fogColor, fogDensity);
    this.bedMesh = new THREE.Mesh(bedGeo, this.bedMat);
    this.bedMesh.position.set(BASIN_CENTER_X, SUBMERGED_BED_Y, BASIN_CENTER_Z);
    this.group.add(this.bedMesh);

    // 2. High-quality planar Reflector with Fresnel transparency & animated ripples
    const reflGeo = new THREE.PlaneGeometry(BASIN_WIDTH, BASIN_LENGTH);
    const reflWidth = Math.max(256, Math.floor(width * 0.5));
    const reflHeight = Math.max(256, Math.floor(height * 0.5));

    this.reflector = new Reflector(reflGeo, {
      clipBias: 0.004,
      textureWidth: reflWidth,
      textureHeight: reflHeight,
      color: 0x9bd7e8,
      multisample: 0,
      shader: createWaterReflectorShader(sunDir, fogColor, fogDensity),
    });
    this.reflector.rotation.x = -Math.PI / 2;
    this.reflector.position.set(BASIN_CENTER_X, WATER_SURFACE_Y, BASIN_CENTER_Z);
    this.reflectorMat = this.reflector.material as THREE.ShaderMaterial;
    this.reflectorMat.transparent = true;
    this.reflectorMat.depthWrite = false;
    this.group.add(this.reflector);

    // 3. Lightweight Low-quality water tint sheet (zero extra render-target pass)
    const lowGeo = new THREE.PlaneGeometry(BASIN_WIDTH, BASIN_LENGTH);
    lowGeo.rotateX(-Math.PI / 2);
    this.lowWaterMat = new THREE.MeshStandardMaterial({
      color: 0x2d8dad,
      transparent: true,
      opacity: 0.34,
      roughness: 0.18,
      metalness: 0.1,
      depthWrite: false,
    });
    this.lowWaterMesh = new THREE.Mesh(lowGeo, this.lowWaterMat);
    this.lowWaterMesh.position.set(BASIN_CENTER_X, WATER_SURFACE_Y, BASIN_CENTER_Z);
    this.lowWaterMesh.visible = false;
    this.group.add(this.lowWaterMesh);
  }

  setHighQuality(enabled: boolean): void {
    // When visible = false, Three.js skips Reflector.onBeforeRender completely (0 extra cost).
    this.reflector.visible = enabled;
    this.lowWaterMesh.visible = !enabled;
  }

  update(elapsedSeconds: number): void {
    this.bedMat.uniforms.uTime.value = elapsedSeconds;
    if (this.reflector.visible && this.reflectorMat.uniforms.uTime) {
      this.reflectorMat.uniforms.uTime.value = elapsedSeconds;
    }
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
  }
}
