
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { CSM } from 'three/examples/jsm/csm/CSM.js';
import type { TerrainData, TerrainMeshData } from '../physics/TerrainBuilder.ts';
import type { BikeState } from '../physics/BikeController.ts';
import type { CheckpointState } from '../physics/PhysicsWorld.ts';
import type { InterpolatedGhostPose } from '../core/RaceManager.ts';
import { BikeMesh, applySurfaceShader } from './BikeMesh.ts';
import { GhostBike } from './GhostBike.ts';
import { ParticlePool } from './ParticlePool.ts';
import { ProceduralTextureLibrary, type PBRTextureSet } from './ProceduralTextures.ts';
import { RoadsideProps } from './RoadsideProps.ts';
import { WaterBasin } from './WaterBasin.ts';
import { HeatHazePass } from './HeatHazePass.ts';
import { GodRaysPass } from './GodRaysPass.ts';
import { MotionBlurPass } from './MotionBlurPass.ts';
import { resolveTheme, type SceneTheme } from './Theme.ts';

export type RenderQuality = 'high' | 'low';

interface CheckpointArchVisual {
  
  id: number;
  material: THREE.MeshStandardMaterial;
}

function cloneTextureSetWithRepeat(
  base: PBRTextureSet,
  repeatX: number,
  repeatY: number,
): PBRTextureSet {
  const cloneTex = (tex: THREE.CanvasTexture): THREE.CanvasTexture => {
    const c = tex.clone();
    c.repeat.set(repeatX, repeatY);
    c.needsUpdate = true;
    return c;
  };
  return {
    map: cloneTex(base.map),
    normalMap: cloneTex(base.normalMap),
    roughnessMap: cloneTex(base.roughnessMap),
  };
}

/**
 * Builds a render-side BufferGeometry copy with triplanar world-space UVs and
 * procedural vertex AO darkening along borders, vertical sides, and deck creases.
 * Never mutates the source physics vertex/index buffers.
 */
function buildRenderTerrainGeometry(meshData: TerrainMeshData): THREE.BufferGeometry {
  const srcPos = meshData.vertices;
  const srcIdx = meshData.indices;
  const vertexCount = srcIdx.length;

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < srcPos.length; i += 3) {
    minX = Math.min(minX, srcPos[i]);
    maxX = Math.max(maxX, srcPos[i]);
    minY = Math.min(minY, srcPos[i + 1]);
    maxY = Math.max(maxY, srcPos[i + 1]);
  }
  const halfW = Math.max((maxX - minX) * 0.5, 0.001);
  const centerX = (minX + maxX) * 0.5;
  const spanY = Math.max(maxY - minY, 0.001);

  const positions = new Float32Array(vertexCount * 3);
  const uvs = new Float32Array(vertexCount * 2);
  const colors = new Float32Array(vertexCount * 3);

  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const nrm = new THREE.Vector3();

  const uvScale = 1 / 6;

  for (let t = 0; t < srcIdx.length; t += 3) {
    const ia = srcIdx[t] * 3;
    const ib = srcIdx[t + 1] * 3;
    const ic = srcIdx[t + 2] * 3;

    vA.set(srcPos[ia], srcPos[ia + 1], srcPos[ia + 2]);
    vB.set(srcPos[ib], srcPos[ib + 1], srcPos[ib + 2]);
    vC.set(srcPos[ic], srcPos[ic + 1], srcPos[ic + 2]);

    ab.subVectors(vB, vA);
    ac.subVectors(vC, vA);
    nrm.crossVectors(ab, ac).normalize();

    const ax = Math.abs(nrm.x);
    const ay = Math.abs(nrm.y);
    const az = Math.abs(nrm.z);

    const triVerts = [vA, vB, vC];
    for (let k = 0; k < 3; k++) {
      const p = triVerts[k];
      const outV = t + k;
      positions[outV * 3] = p.x;
      positions[outV * 3 + 1] = p.y;
      positions[outV * 3 + 2] = p.z;

      if (ay >= ax && ay >= az) {
        uvs[outV * 2] = p.x * uvScale;
        uvs[outV * 2 + 1] = p.z * uvScale;
      } else if (ax >= az) {
        uvs[outV * 2] = p.z * uvScale;
        uvs[outV * 2 + 1] = p.y * uvScale;
      } else {
        uvs[outV * 2] = p.x * uvScale;
        uvs[outV * 2 + 1] = p.y * uvScale;
      }

      const heightRatio = (p.y - minY) / Math.min(spanY, 0.9);
      const baseAO = 0.72 + 0.28 * Math.min(Math.max(heightRatio, 0), 1);
      const edgeNorm = Math.abs(p.x - centerX) / halfW;
      const edgeAO = edgeNorm > 0.82 ? 1.0 - (edgeNorm - 0.82) * 0.9 : 1.0;
      const sideAO = ay < 0.35 ? 0.84 : 1.0;
      const ao = Math.max(0.58, Math.min(1.0, baseAO * edgeAO * sideAO));

      colors[outV * 3] = ao;
      colors[outV * 3 + 1] = ao;
      colors[outV * 3 + 2] = ao;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

function buildDirtLaneGeometry(width: number, length: number): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(width, length, 8, 1);
  geo.rotateX(-Math.PI / 2);

  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const hw = Math.max(width * 0.5, 0.001);

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const edgeDist = Math.abs(x) / hw;
    const ao = edgeDist > 0.72 ? 1.0 - (edgeDist - 0.72) * 0.78 : 1.0;
    colors[i * 3] = ao;
    colors[i * 3 + 1] = ao;
    colors[i * 3 + 2] = ao;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

/** Procedural daylight sky dome with height-attenuated horizon haze and solar Mie scatter. */
function createSkyDome(sunDir: THREE.Vector3, theme: SceneTheme): THREE.Mesh {
  const isNeon = theme === 'neon';
  const geo = new THREE.SphereGeometry(520, 24, 16);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uSunDir: { value: sunDir.clone().normalize() },
      uZenithColor: { value: new THREE.Color(isNeon ? 0x06071a : 0x2867b2) },
      uHorizonColor: { value: new THREE.Color(isNeon ? 0x1b1042 : 0x7fb0d9) },
      uGroundHazeColor: { value: new THREE.Color(isNeon ? 0x0e0a26 : 0x9bc2e0) },
      uSunColor: { value: new THREE.Color(isNeon ? 0xb8d8ff : 0xfff1cc) },
    },
    vertexShader: `
      varying vec3 vWorldDir;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: `
      uniform vec3 uSunDir;
      uniform vec3 uZenithColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uGroundHazeColor;
      uniform vec3 uSunColor;
      varying vec3 vWorldDir;

      void main() {
        vec3 dir = normalize(vWorldDir);
        float h = clamp(dir.y, -1.0, 1.0);

        // Height-attenuated aerial perspective gradient
        vec3 sky = mix(uHorizonColor, uZenithColor, pow(clamp(h, 0.0, 1.0), 0.55));
        sky = mix(uGroundHazeColor, sky, smoothstep(-0.18, 0.06, h));

        // Soft warm Mie halo + crisp sun disc aligned with directional light
        float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
        float halo = pow(sunDot, 10.0) * 0.24 + pow(sunDot, 96.0) * 0.45;
        float disc = smoothstep(0.9985, 0.9996, sunDot) * 1.4;
        sky += uSunColor * (halo + disc);

        gl_FragColor = vec4(sky, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  return new THREE.Mesh(geo, mat);
}

/** Soft volumetric light-shaft cones angled strictly along the directional sun light. */
function createLightShafts(sunDir: THREE.Vector3, theme: SceneTheme): {
  group: THREE.Group;
  material: THREE.ShaderMaterial;
} {
  const isNeon = theme === 'neon';
  const group = new THREE.Group();
  const shaftMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
    fog: false,
    uniforms: {
      uColor: { value: new THREE.Color(isNeon ? 0x6d5dfc : 0xffe7b8) },
      uTime: { value: 0 },
      uOpacity: { value: isNeon ? 0.032 : 0.026 },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        vUv = uv;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPos.xyz;
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uTime;
      uniform float uOpacity;
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        vec3 viewDir = normalize(vViewPos);
        // Soft edge fade eliminates hard cone silhouettes
        float edge = pow(abs(dot(normalize(vNormalView), viewDir)), 2.8);
        // Smooth vertical attenuation from upper sky down across the course
        float axial = smoothstep(0.0, 0.35, vUv.y) * smoothstep(1.0, 0.45, vUv.y);
        float shimmer = 0.9 + 0.1 * sin(uTime * 0.45 + vUv.y * 6.0);
        float alpha = edge * axial * shimmer * uOpacity;
        gl_FragColor = vec4(uColor * alpha, alpha);
      }
    `,
  });

  // Align local +Y axis of each cone toward the sun
  const up = new THREE.Vector3(0, 1, 0);
  const alignQuat = new THREE.Quaternion().setFromUnitVectors(
    up,
    sunDir.clone().normalize(),
  );

  const placements = [
    { pos: new THREE.Vector3(-8, 22, -45), rTop: 2.8, rBot: 8.5, height: 64 },
    { pos: new THREE.Vector3(10, 26, -116), rTop: 3.2, rBot: 10.0, height: 72 },
    { pos: new THREE.Vector3(-9, 28, -184), rTop: 3.0, rBot: 9.5, height: 76 },
    { pos: new THREE.Vector3(12, 34, -242), rTop: 4.2, rBot: 13.0, height: 88 },
    { pos: new THREE.Vector3(-6, 26, -305), rTop: 3.4, rBot: 11.0, height: 74 },
  ];

  for (const p of placements) {
    const geo = new THREE.CylinderGeometry(p.rTop, p.rBot, p.height, 18, 1, true);
    const mesh = new THREE.Mesh(geo, shaftMat);
    mesh.position.copy(p.pos);
    mesh.quaternion.copy(alignQuat);
    mesh.frustumCulled = false;
    group.add(mesh);
  }

  return { group, material: shaftMat };
}

export class SceneManager {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly renderer: THREE.WebGLRenderer;
  readonly textures = new ProceduralTextureLibrary();
  readonly bikeMesh: BikeMesh;
  readonly ghostBike: GhostBike;
  readonly particles: ParticlePool;
  readonly theme: SceneTheme;

  private readonly composer: EffectComposer;
  private readonly heatHazePass: HeatHazePass;
  private readonly godRaysPass: GodRaysPass;
  private readonly bloomPass: UnrealBloomPass;
  private readonly motionBlurPass: MotionBlurPass;
  private readonly lightShaftsGroup: THREE.Group;
  private readonly lightShaftsMat: THREE.ShaderMaterial;
  private readonly skyDome: THREE.Mesh;
  private readonly waterBasin: WaterBasin;
  private readonly roadsideProps: RoadsideProps;
  private readonly csm: CSM;
  private readonly cubeRenderTargets: [THREE.WebGLCubeRenderTarget, THREE.WebGLCubeRenderTarget];
  private cubeTargetIndex = 0;
  private readonly cubeCamera: THREE.CubeCamera;
  private readonly lastCubePos = new THREE.Vector3(0, -999, 0);
  private readonly wetRoadMaterials: THREE.MeshStandardMaterial[] = [];
  private readonly chevronTextures: THREE.CanvasTexture[] = [];
  private readonly ownedMaterials: THREE.Material[] = [];
  private readonly ownedGeometries: THREE.BufferGeometry[] = [];
  private cubeFrameCounter = 0;

  private readonly sunDir = new THREE.Vector3(28, 42, 24).normalize();
  private readonly contactShadowMesh: THREE.Mesh;
  private readonly contactShadowMat: THREE.MeshBasicMaterial;
  private readonly checkpointArches: CheckpointArchVisual[] = [];
  private readonly clonedTextures: THREE.CanvasTexture[] = [];

  private readonly cameraPos = new THREE.Vector3(0, 4.5, 9);
  private readonly cameraTarget = new THREE.Vector3(0, 1.2, -2);
  private readonly desiredCameraPos = new THREE.Vector3();
  private readonly desiredLookTarget = new THREE.Vector3();
  private readonly flatForward = new THREE.Vector3(0, 0, -1);
  private readonly bikeForward = new THREE.Vector3();
  private readonly upAxis = new THREE.Vector3(0, 1, 0);
  private readonly groundNormalVec = new THREE.Vector3(0, 1, 0);
  private readonly exhaustLocal = new THREE.Vector3(0.18, 0.14, 1.05);
  private readonly exhaustWorld = new THREE.Vector3();
  private readonly exhaustUv = new THREE.Vector2(0.5, 0.5);
  private readonly bikeProjPos = new THREE.Vector3();
  private readonly bikeUv = new THREE.Vector2(0.5, 0.45);

  private quality: RenderQuality = 'high';
  private elapsed = 0;
  private lastCheckpointIndex = -1;

  constructor(
    container: HTMLElement,
    terrain: TerrainData,
    theme: SceneTheme = resolveTheme(),
  ) {
    this.theme = theme;
    const isNeon = theme === 'neon';
    const fogHex = isNeon ? 0x0e0a26 : 0x7fb0d9;
    const fogDensity = isNeon ? 0.0032 : 0.0026;

    this.scene.background = new THREE.Color(fogHex);
    this.scene.fog = new THREE.FogExp2(fogHex, fogDensity);

    const width = Math.max(container.clientWidth, 1);
    const height = Math.max(container.clientHeight, 1);

    this.camera = new THREE.PerspectiveCamera(62, width / height, 0.1, 700);
    this.camera.position.copy(this.cameraPos);

    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(width, height);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = isNeon ? 1.02 : 1.06;
    container.appendChild(this.renderer.domElement);

    // Post-processing composer (reusing existing passes only)
    this.composer = new EffectComposer(this.renderer);
    this.composer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.composer.setSize(width, height);
    this.composer.addPass(new RenderPass(this.scene, this.camera));

    this.heatHazePass = new HeatHazePass();
    this.composer.addPass(this.heatHazePass.pass);

    this.godRaysPass = new GodRaysPass();
    this.composer.addPass(this.godRaysPass.pass);

    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(width, height),
      isNeon ? 0.6 : 0.36,
      isNeon ? 0.45 : 0.32,
      isNeon ? 0.72 : 1.25,
    );
    this.composer.addPass(this.bloomPass);

    this.motionBlurPass = new MotionBlurPass();
    this.composer.addPass(this.motionBlurPass.pass);

    this.composer.addPass(new OutputPass());

    // Sky dome + atmospheric light shafts
    this.skyDome = createSkyDome(this.sunDir, theme);
    this.scene.add(this.skyDome);

    const shafts = createLightShafts(this.sunDir, theme);
    this.lightShaftsGroup = shafts.group;
    this.lightShaftsMat = shafts.material;
    this.scene.add(this.lightShaftsGroup);

    // Strictly visual shallow water basin beneath both gap jumps (zero physics colliders)
    const fogColor = new THREE.Color(fogHex);
    this.waterBasin = new WaterBasin(
      width,
      height,
      this.sunDir,
      fogColor,
      fogDensity,
      theme,
    );
    this.scene.add(this.waterBasin.group);

    // Lighting: cyan/magenta city bounce + moonlight in neon, warm daylight in day
    const hemi = isNeon
      ? new THREE.HemisphereLight(0x28d6ff, 0xff2a9d, 0.72)
      : new THREE.HemisphereLight(0xd4ecff, 0x4b5640, 0.92);
    this.scene.add(hemi);

    // Cascaded Shadow Maps (3 cascades in High mode, single shadow cascade in Low mode)
    this.csm = new CSM({
      maxFar: 180,
      cascades: 3,
      mode: 'practical',
      parent: this.scene,
      shadowMapSize: 1024,
      lightDirection: this.sunDir.clone().negate(),
      lightIntensity: isNeon ? 1.55 : 2.55,
      lightNear: 2,
      lightFar: 240,
      lightMargin: 40,
      shadowBias: -0.0003,
      camera: this.camera,
    });
    this.csm.fade = true;
    for (const light of this.csm.lights) {
      light.color.setHex(isNeon ? 0xb8d4ff : 0xfff1d6);
      light.shadow.normalBias = 0.035;
      light.shadow.radius = 2.0;
    }

    // Double-buffered CubeCamera render targets for live reflections without WebGL feedback loops
    // (wet road materials remain visible during CubeCamera capture, so writing to a separate target avoids NaN/black roads).
    const makeCubeRT = (): THREE.WebGLCubeRenderTarget =>
      new THREE.WebGLCubeRenderTarget(128, {
        type: THREE.UnsignedByteType,
        generateMipmaps: true,
        minFilter: THREE.LinearMipmapLinearFilter,
        magFilter: THREE.LinearFilter,
      });
    this.cubeRenderTargets = [makeCubeRT(), makeCubeRT()];
    this.cubeCamera = new THREE.CubeCamera(0.4, 560, this.cubeRenderTargets[0]);
    this.scene.add(this.cubeCamera);

    // Soft grounded contact-AO decal under the chassis
    const contactGeo = new THREE.PlaneGeometry(1.5, 2.5);
    contactGeo.rotateX(-Math.PI / 2);
    this.contactShadowMat = new THREE.MeshBasicMaterial({
      map: this.textures.contactAO,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    this.contactShadowMesh = new THREE.Mesh(contactGeo, this.contactShadowMat);
    this.scene.add(this.contactShadowMesh);

    const setupShadowMaterial = (mat: THREE.MeshStandardMaterial): void => {
      this.csm.setupMaterial(mat);
    };

    this.particles = new ParticlePool(this.sunDir, theme);
    this.bikeMesh = new BikeMesh(this.textures, this.sunDir, setupShadowMaterial, theme);
    this.ghostBike = new GhostBike(theme);
    this.buildTerrain(terrain, setupShadowMaterial);
    this.roadsideProps = new RoadsideProps(
      terrain,
      this.textures,
      this.sunDir,
      setupShadowMaterial,
      theme,
    );
    this.scene.add(this.roadsideProps.group);
    this.scene.add(this.bikeMesh.group);
    this.scene.add(this.ghostBike.group);
    this.scene.add(this.particles.mesh);

    // Seed initial live reflection environment for bike & neon wet asphalt (targets start unbound)
    this.updateBikeReflection(new THREE.Vector3(0, 1.5, 0), true);
    const activeEnv = this.cubeRenderTargets[this.cubeTargetIndex].texture;
    this.bikeMesh.setEnvironmentMap(activeEnv);
    for (const mat of this.wetRoadMaterials) {
      mat.envMap = activeEnv;
      mat.needsUpdate = true;
    }

    window.addEventListener('resize', this.onResize);
  }

  getQuality(): RenderQuality {
    return this.quality;
  }

  setQuality(quality: RenderQuality): void {
    this.quality = quality;
    const isHigh = quality === 'high';
    const isNeon = this.theme === 'neon';
    this.lightShaftsGroup.visible = isHigh;
    this.waterBasin.setHighQuality(isHigh);
    this.heatHazePass.setEnabled(isHigh);
    this.godRaysPass.setEnabled(isHigh);
    this.motionBlurPass.setEnabled(isHigh);
    const activeEnv = this.cubeRenderTargets[this.cubeTargetIndex].texture;
    this.bikeMesh.setEnvironmentMap(isHigh ? activeEnv : null);
    for (const mat of this.wetRoadMaterials) {
      mat.envMap = isHigh ? activeEnv : null;
      mat.needsUpdate = true;
    }
    this.csm.lights[0].intensity = isNeon
      ? isHigh
        ? 1.55
        : 1.25
      : isHigh
        ? 2.55
        : 2.2;
    for (let i = 1; i < this.csm.lights.length; i++) {
      this.csm.lights[i].castShadow = isHigh;
    }
  }

  private updateBikeReflection(pos: THREE.Vector3, force = false): void {
    this.cubeFrameCounter += 1;
    const distSq = pos.distanceToSquared(this.lastCubePos);
    if (!force && this.cubeFrameCounter < 6 && distSq < 12.25) {
      return;
    }
    this.cubeFrameCounter = 0;
    this.lastCubePos.copy(pos);

    const prevShadowAuto = this.renderer.shadowMap.autoUpdate;
    const prevBikeVis = this.bikeMesh.group.visible;
    const prevContactVis = this.contactShadowMesh.visible;
    const prevParticlesVis = this.particles.mesh.visible;
    const prevReflVis = this.waterBasin.getReflectorVisible();

    this.renderer.shadowMap.autoUpdate = false;
    this.bikeMesh.group.visible = false;
    this.contactShadowMesh.visible = false;
    this.particles.mesh.visible = false;
    this.waterBasin.setReflectorVisible(false);

    const writeIndex = this.cubeTargetIndex === 0 ? 1 : 0;
    const writeTarget = this.cubeRenderTargets[writeIndex];
    this.cubeCamera.renderTarget = writeTarget;
    this.cubeCamera.position.set(pos.x, pos.y + 0.5, pos.z);
    this.cubeCamera.update(this.renderer, this.scene);

    // Swap active envMap only after capture completes so wet road never reads & writes the same target
    this.cubeTargetIndex = writeIndex;
    if (this.quality === 'high') {
      const nextEnv = writeTarget.texture;
      this.bikeMesh.setEnvironmentMap(nextEnv);
      for (const mat of this.wetRoadMaterials) {
        mat.envMap = nextEnv;
      }
    }

    this.waterBasin.setReflectorVisible(prevReflVis);
    this.bikeMesh.group.visible = prevBikeVis;
    this.contactShadowMesh.visible = prevContactVis;
    this.particles.mesh.visible = prevParticlesVis;
    this.renderer.shadowMap.autoUpdate = prevShadowAuto;
  }

  toggleQuality(): RenderQuality {
    this.setQuality(this.quality === 'high' ? 'low' : 'high');
    return this.quality;
  }

  private trackCloned(set: PBRTextureSet): PBRTextureSet {
    this.clonedTextures.push(set.map, set.normalMap, set.roughnessMap);
    return set;
  }

  private buildTerrain(
    terrain: TerrainData,
    setupShadowMaterial: (mat: THREE.MeshStandardMaterial) => void,
  ): void {
    const isNeon = this.theme === 'neon';
    const { boxes, meshes, course } = terrain;

    // Bright unambiguous gap-edge hazard strips
    const hazardMat = new THREE.MeshStandardMaterial({
      color: isNeon ? 0xffc300 : 0xfacc15,
      emissive: new THREE.Color(isNeon ? 0xff9f00 : 0xf59e0b),
      emissiveIntensity: isNeon ? 2.25 : 1.75,
      roughness: 0.35,
      metalness: 0.08,
      normalMap: this.textures.ramp.normalMap,
      normalScale: new THREE.Vector2(0.35, 0.35),
      toneMapped: false,
    });
    setupShadowMaterial(hazardMat);
    this.ownedMaterials.push(hazardMat);

    // Helper for animated neon chevron strip strictly on solid deck/ramp surfaces
    const addChevronStrip = (
      x: number,
      y: number,
      zStart: number,
      zEnd: number,
      width: number,
    ): void => {
      const len = zStart - zEnd;
      if (len < 3) return;
      const tex = this.textures.chevronStrip.clone();
      tex.repeat.set(1, Math.max(1, len / 7.5));
      tex.needsUpdate = true;
      this.chevronTextures.push(tex);

      const mat = new THREE.MeshBasicMaterial({
        map: tex,
        transparent: true,
        opacity: 0.78,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        color: new THREE.Color().setRGB(0.85, 1.2, 1.5),
        toneMapped: false,
      });
      this.ownedMaterials.push(mat);

      const geo = new THREE.PlaneGeometry(width, len);
      geo.rotateX(-Math.PI / 2);
      this.ownedGeometries.push(geo);

      const strip = new THREE.Mesh(geo, mat);
      strip.position.set(x, y, (zStart + zEnd) * 0.5);
      this.scene.add(strip);
    };

    for (const box of boxes) {
      const fullW = box.halfExtents.x * 2;
      const fullH = box.halfExtents.y * 2;
      const fullL = box.halfExtents.z * 2;

      const geo = new THREE.BoxGeometry(fullW, fullH, fullL);
      this.ownedGeometries.push(geo);
      const topSet = this.trackCloned(
        cloneTextureSetWithRepeat(
          isNeon ? this.textures.wetAsphalt : this.textures.turf,
          fullW / 6,
          fullL / 6,
        ),
      );
      const sideSet = this.trackCloned(
        cloneTextureSetWithRepeat(this.textures.concreteSide, fullW / 6, Math.max(fullH / 2, 0.5)),
      );

      const topMat = new THREE.MeshStandardMaterial({
        color: isNeon ? 0x8691b8 : 0xffffff,
        map: topSet.map,
        normalMap: topSet.normalMap,
        normalScale: new THREE.Vector2(isNeon ? 0.32 : 0.65, isNeon ? 0.32 : 0.65),
        roughnessMap: topSet.roughnessMap,
        roughness: 1.0,
        metalness: isNeon ? 0.25 : 0.02,
        envMapIntensity: isNeon ? 1.25 : 0.0,
      });
      const sideMat = new THREE.MeshStandardMaterial({
        color: isNeon ? 0x3b4166 : 0xffffff,
        map: sideSet.map,
        normalMap: sideSet.normalMap,
        normalScale: new THREE.Vector2(0.75, 0.75),
        roughnessMap: sideSet.roughnessMap,
        roughness: 1.0,
        metalness: isNeon ? 0.2 : 0.04,
      });
      setupShadowMaterial(topMat);
      setupShadowMaterial(sideMat);
      this.ownedMaterials.push(topMat, sideMat);
      if (isNeon) this.wetRoadMaterials.push(topMat);

      const deckMesh = new THREE.Mesh(geo, [
        sideMat,
        sideMat,
        topMat,
        sideMat,
        sideMat,
        sideMat,
      ]);
      deckMesh.position.set(box.center.x, box.center.y, box.center.z);
      deckMesh.receiveShadow = true;
      deckMesh.castShadow = true;
      this.scene.add(deckMesh);

      if (box.isDeck) {
        const topY = box.center.y + box.halfExtents.y;
        const laneW = Math.min(12, fullW - 4);
        const laneGeo = buildDirtLaneGeometry(laneW, fullL);
        this.ownedGeometries.push(laneGeo);
        const laneSet = this.trackCloned(
          cloneTextureSetWithRepeat(
            isNeon ? this.textures.wetAsphalt : this.textures.dirt,
            laneW / 6,
            fullL / 6,
          ),
        );
        const laneMat = new THREE.MeshStandardMaterial({
          color: 0xffffff,
          map: laneSet.map,
          normalMap: laneSet.normalMap,
          normalScale: new THREE.Vector2(isNeon ? 0.38 : 0.9, isNeon ? 0.38 : 0.9),
          roughnessMap: laneSet.roughnessMap,
          roughness: 1.0,
          metalness: isNeon ? 0.42 : 0.0,
          envMapIntensity: isNeon ? 1.75 : 0.0,
          vertexColors: true,
        });
        setupShadowMaterial(laneMat);
        this.ownedMaterials.push(laneMat);
        if (isNeon) this.wetRoadMaterials.push(laneMat);

        const lane = new THREE.Mesh(laneGeo, laneMat);
        lane.position.set(box.center.x, topY + 0.015, box.center.z);
        lane.receiveShadow = true;
        this.scene.add(lane);

        const stripGeo = new THREE.BoxGeometry(fullW, 0.08, 0.65);
        this.ownedGeometries.push(stripGeo);
        if (box.edgeMarkerFront) {
          const frontZ = box.center.z + box.halfExtents.z - 0.325;
          const strip = new THREE.Mesh(stripGeo, hazardMat);
          strip.position.set(box.center.x, topY + 0.02, frontZ);
          strip.receiveShadow = true;
          this.scene.add(strip);
        }
        if (box.edgeMarkerBack) {
          const backZ = box.center.z - box.halfExtents.z + 0.325;
          const strip = new THREE.Mesh(stripGeo, hazardMat);
          strip.position.set(box.center.x, topY + 0.02, backZ);
          strip.receiveShadow = true;
          this.scene.add(strip);
        }

        // Neon chevrons ONLY on solid deck spans, explicitly stopped before every gap edge!
        if (isNeon) {
          const deckStart = box.center.z + box.halfExtents.z;
          const deckEnd = box.center.z - box.halfExtents.z;
          const safeStart = box.edgeMarkerFront ? deckStart - 2.2 : deckStart - 1.5;
          const safeEnd = box.edgeMarkerBack ? deckEnd + 2.4 : deckEnd + 1.5;
          addChevronStrip(0, topY + 0.03, safeStart, safeEnd, 2.7);
        }
      }
    }

    for (const meshData of meshes) {
      const geo = buildRenderTerrainGeometry(meshData);
      this.ownedGeometries.push(geo);
      const isWhoops = meshData.name.includes('whoops');
      const isRamp = meshData.name.includes('ramp');
      const texSet = isNeon
        ? this.textures.wetAsphalt
        : isWhoops
          ? this.textures.dirt
          : this.textures.ramp;

      const mat = new THREE.MeshStandardMaterial({
        color: isNeon
          ? isWhoops
            ? 0xb4b8d8
            : isRamp
              ? 0xff5e9a
              : 0x3b82f6
          : isWhoops
            ? 0xf2e2cf
            : meshData.color,
        map: texSet.map,
        normalMap: texSet.normalMap,
        normalScale: isWhoops ? new THREE.Vector2(0.85, 0.85) : new THREE.Vector2(0.75, 0.75),
        roughnessMap: texSet.roughnessMap,
        roughness: 1.0,
        metalness: isNeon ? 0.35 : isWhoops ? 0.0 : 0.06,
        envMapIntensity: isNeon ? 1.35 : 0.0,
        vertexColors: true,
      });
      setupShadowMaterial(mat);
      this.ownedMaterials.push(mat);
      if (isNeon) this.wetRoadMaterials.push(mat);

      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.scene.add(mesh);
    }

    // Add glowing ramp-lip edge bars on takeoff ramps in neon mode so jump launches read unmistakably
    if (isNeon) {
      for (const seg of course.segments) {
        if (seg.kind !== 'ramp') continue;
        const lipZ = seg.zStart - seg.length;
        const lipGeo = new THREE.BoxGeometry(seg.width, 0.14, 0.55);
        this.ownedGeometries.push(lipGeo);
        const lipBar = new THREE.Mesh(lipGeo, hazardMat);
        lipBar.position.set(0, seg.endY + 0.06, lipZ + 0.25);
        this.scene.add(lipBar);
      }
    }

    // Build checkpoint arches with Fresnel rim + selective emissive bloom
    const pillarGeo = new THREE.BoxGeometry(0.42, 6.2, 0.42);
    for (const cp of course.checkpoints) {
      if (!cp.showArch) continue;

      const span = Math.max(cp.halfWidth * 1.4, 12);
      const archMat = new THREE.MeshStandardMaterial({
        color: 0x94a3b8,
        emissive: new THREE.Color(0x94a3b8),
        emissiveIntensity: 0.15,
        normalMap: this.textures.metal.normalMap,
        normalScale: new THREE.Vector2(0.25, 0.25),
        roughness: 0.4,
        metalness: 0.28,
      });
      setupShadowMaterial(archMat);
      applySurfaceShader(archMat, this.sunDir, {
        sssTintHex: 0xffe4b5,
        sssStrength: 0.35,
        rimTintHex: 0xf8fafc,
        rimStrength: 0.75,
        rimPower: 2.3,
      });

      const leftPillar = new THREE.Mesh(pillarGeo, archMat);
      leftPillar.position.set(-span * 0.5, cp.deckY + 3.1, cp.triggerZ);
      leftPillar.castShadow = true;
      leftPillar.receiveShadow = true;

      const rightPillar = leftPillar.clone();
      rightPillar.position.x = span * 0.5;

      const barGeo = new THREE.BoxGeometry(span + 0.42, 0.5, 0.45);
      const topBar = new THREE.Mesh(barGeo, archMat);
      topBar.position.set(0, cp.deckY + 6.2, cp.triggerZ);
      topBar.castShadow = true;
      topBar.receiveShadow = true;

      this.scene.add(leftPillar, rightPillar, topBar);
      this.checkpointArches.push({ id: cp.id, material: archMat });
    }
  }

  private updateCheckpointVisuals(checkpointIndex: number): void {
    if (checkpointIndex === this.lastCheckpointIndex) return;
    this.lastCheckpointIndex = checkpointIndex;

    const isNeon = this.theme === 'neon';
    for (const arch of this.checkpointArches) {
      if (arch.id <= checkpointIndex) {
        arch.material.color.setHex(isNeon ? 0x059669 : 0x16a34a);
        arch.material.emissive.setHex(isNeon ? 0x00ffaa : 0x22c55e);
        arch.material.emissiveIntensity = isNeon ? 1.15 : 1.65;
      } else if (arch.id === checkpointIndex + 1) {
        arch.material.color.setHex(isNeon ? 0x0284c7 : 0xc2410c);
        arch.material.emissive.setHex(isNeon ? 0x00f0ff : 0xf97316);
        arch.material.emissiveIntensity = isNeon ? 1.3 : 1.65;
      } else {
        arch.material.color.setHex(isNeon ? 0x334155 : 0x94a3b8);
        arch.material.emissive.setHex(isNeon ? 0x4f46e5 : 0x64748b);
        arch.material.emissiveIntensity = isNeon ? 0.45 : 0.2;
      }
    }
  }

  private updateContactAO(bikeState: BikeState): void {
    const grounded = bikeState.front.grounded || bikeState.rear.grounded;
    if (!grounded) {
      this.contactShadowMesh.visible = false;
      return;
    }

    let groundY = bikeState.position.y - 0.9;
    if (bikeState.front.grounded && bikeState.rear.grounded) {
      groundY = (bikeState.front.hitPoint.y + bikeState.rear.hitPoint.y) * 0.5;
    } else if (bikeState.front.grounded) {
      groundY = bikeState.front.hitPoint.y;
    } else {
      groundY = bikeState.rear.hitPoint.y;
    }

    this.contactShadowMesh.visible = true;
    this.contactShadowMesh.position.set(
      bikeState.position.x,
      groundY + 0.03,
      bikeState.position.z,
    );
    this.groundNormalVec.set(
      bikeState.groundNormal.x,
      bikeState.groundNormal.y,
      bikeState.groundNormal.z,
    ).normalize();
    this.contactShadowMesh.quaternion.setFromUnitVectors(
      this.upAxis,
      this.groundNormalVec,
    );
    this.bikeForward.set(0, 0, -1).applyQuaternion(this.bikeMesh.group.quaternion);
    const yaw = Math.atan2(-this.bikeForward.x, -this.bikeForward.z);
    this.contactShadowMesh.rotateY(yaw);

    const avgComp = (bikeState.front.compressionRatio + bikeState.rear.compressionRatio) * 0.5;
    this.contactShadowMat.opacity = Math.min(0.62 + avgComp * 0.25, 0.85);
  }

  snapCamera(pos: THREE.Vector3, quat: THREE.Quaternion): void {
    this.bikeForward.set(0, 0, -1).applyQuaternion(quat);
    this.flatForward.set(this.bikeForward.x, 0, this.bikeForward.z);
    if (this.flatForward.lengthSq() < 1e-4) {
      this.flatForward.set(0, 0, -1);
    } else {
      this.flatForward.normalize();
    }

    this.cameraPos
      .copy(pos)
      .addScaledVector(this.flatForward, -8.2)
      .add(new THREE.Vector3(0, 3.2, 0));
    this.cameraTarget
      .copy(pos)
      .addScaledVector(this.flatForward, 4.5)
      .add(new THREE.Vector3(0, 0.7, 0));

    this.camera.position.copy(this.cameraPos);
    this.camera.lookAt(this.cameraTarget);
  }

  render(
    interpPos: THREE.Vector3,
    interpQuat: THREE.Quaternion,
    bikeState: BikeState,
    checkpointState: CheckpointState,
    frameDt: number,
    throttle = 0,
    ghostPose: InterpolatedGhostPose | null = null,
  ): void {
    this.elapsed += frameDt;
    this.lightShaftsMat.uniforms.uTime.value = this.elapsed;
    // Animate forward-scrolling neon chevron strips along solid decks
    for (const tex of this.chevronTextures) {
      tex.offset.y -= frameDt * 0.85;
    }

    const isHigh = this.quality === 'high';
    this.bikeMesh.update(interpPos, interpQuat, bikeState, throttle, this.elapsed, isHigh);
    this.ghostBike.update(ghostPose);
    this.particles.update(frameDt);
    this.updateContactAO(bikeState);
    this.updateCheckpointVisuals(checkpointState.index);

    // Keep sky dome centered on camera & update CSM cascades
    this.bikeForward.set(0, 0, -1).applyQuaternion(interpQuat);
    const horizLenSq =
      this.bikeForward.x * this.bikeForward.x +
      this.bikeForward.z * this.bikeForward.z;
    if (horizLenSq > 0.08) {
      const targetX = this.bikeForward.x / Math.sqrt(horizLenSq);
      const targetZ = this.bikeForward.z / Math.sqrt(horizLenSq);
      const headingBlend = 1 - Math.exp(-5.0 * frameDt);
      this.flatForward.x += (targetX - this.flatForward.x) * headingBlend;
      this.flatForward.z += (targetZ - this.flatForward.z) * headingBlend;
      this.flatForward.normalize();
    }

    const followDist = 8.2 + Math.min(bikeState.speedMs * 0.09, 2.6);
    const followHeight = 3.2 + Math.min(bikeState.airtime * 0.3, 1.3);

    this.desiredCameraPos
      .copy(interpPos)
      .addScaledVector(this.flatForward, -followDist);
    this.desiredCameraPos.y = Math.max(interpPos.y + followHeight, -1.5);

    this.desiredLookTarget
      .copy(interpPos)
      .addScaledVector(this.flatForward, 4.5);
    this.desiredLookTarget.y += 0.65;

    const posDamp = 1 - Math.exp(-7.5 * frameDt);
    const lookDamp = 1 - Math.exp(-10.0 * frameDt);

    this.cameraPos.lerp(this.desiredCameraPos, posDamp);
    this.cameraTarget.lerp(this.desiredLookTarget, lookDamp);

    this.camera.position.copy(this.cameraPos);
    this.camera.lookAt(this.cameraTarget);
    this.skyDome.position.copy(this.cameraPos);
    this.csm.update();

    this.waterBasin.update(this.elapsed, frameDt, this.renderer, interpPos, isHigh);

    if (isHigh) {
      // Project bike exhaust tip into screen UV for localized heat haze distortion
      this.exhaustWorld.copy(this.exhaustLocal).applyQuaternion(interpQuat).add(interpPos);
      this.exhaustWorld.project(this.camera);
      this.exhaustUv.set(this.exhaustWorld.x * 0.5 + 0.5, this.exhaustWorld.y * 0.5 + 0.5);
      this.heatHazePass.update(
        this.elapsed,
        this.exhaustUv,
        bikeState.speedMs,
        this.camera.aspect,
      );

      this.godRaysPass.update(this.camera, this.sunDir);

      // Anchor velocity motion blur on bike center so chassis stays crisp while world streaks
      this.bikeProjPos.copy(interpPos).project(this.camera);
      this.bikeUv.set(
        Math.min(Math.max(this.bikeProjPos.x * 0.5 + 0.5, 0.1), 0.9),
        Math.min(Math.max(this.bikeProjPos.y * 0.5 + 0.5, 0.1), 0.9),
      );
      this.motionBlurPass.update(
        this.bikeUv,
        bikeState.speedMs,
        bikeState.localAngVel.x,
        bikeState.localAngVel.z,
        this.camera.aspect,
      );

      this.updateBikeReflection(interpPos, false);
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  private readonly onResize = (): void => {
    const parent = this.renderer.domElement.parentElement;
    if (!parent) return;
    const width = Math.max(parent.clientWidth, 1);
    const height = Math.max(parent.clientHeight, 1);
    const pr = Math.min(window.devicePixelRatio, 2);

    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(width, height);
    this.composer.setPixelRatio(pr);
    this.composer.setSize(width, height);
    this.bloomPass.resolution.set(width, height);
    this.waterBasin.resize(width, height);
    this.csm.updateFrustums();
  };

  dispose(): void {
    window.removeEventListener('resize', this.onResize);
    this.composer.dispose();
    this.heatHazePass.dispose();
    this.godRaysPass.dispose();
    this.bloomPass.dispose();
    this.motionBlurPass.dispose();
    this.waterBasin.dispose();
    this.roadsideProps.dispose();
    this.bikeMesh.dispose();
    this.ghostBike.dispose();
    this.csm.dispose();
    this.cubeRenderTargets[0].dispose();
    this.cubeRenderTargets[1].dispose();
    for (const tex of this.chevronTextures) tex.dispose();
    for (const mat of this.ownedMaterials) mat.dispose();
    for (const geo of this.ownedGeometries) geo.dispose();
    for (const tex of this.clonedTextures) tex.dispose();
    this.textures.dispose();
    this.particles.dispose();
    this.lightShaftsMat.dispose();
    if (this.skyDome.material instanceof THREE.Material) {
      this.skyDome.material.dispose();
    }
    this.skyDome.geometry.dispose();
    this.renderer.dispose();
  }
}
