import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { TerrainData } from '../physics/TerrainBuilder.ts';
import type { ProceduralTextureLibrary } from './ProceduralTextures.ts';
import type { SceneTheme } from './Theme.ts';

function pseudoRand(seed: number): number {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

/**
 * Safely chains an onBeforeCompile hook onto any existing hook (such as CSM.setupMaterial)
 * so shadow cascades and custom lighting/translucency coexist without overwriting each other.
 */
export function chainOnBeforeCompile(
  material: THREE.Material,
  patch: (shader: THREE.WebGLProgramParametersWithUniforms) => void,
  cacheKeySuffix: string,
): void {
  const prevCompile = material.onBeforeCompile;
  const prevKey = material.customProgramCacheKey?.bind(material);
  material.onBeforeCompile = (shader, renderer) => {
    if (prevCompile) prevCompile(shader, renderer);
    patch(shader);
  };
  material.customProgramCacheKey = () =>
    `${prevKey ? prevKey() : ''}|${cacheKeySuffix}`;
}

function applyLeafTranslucency(
  material: THREE.MeshStandardMaterial,
  sunDir: THREE.Vector3,
): void {
  const sssTint = new THREE.Color(0xbce85c);
  chainOnBeforeCompile(
    material,
    (shader) => {
      shader.uniforms.uLeafSunDir = { value: sunDir };
      shader.uniforms.uLeafTransColor = { value: sssTint };

      shader.fragmentShader =
        `uniform vec3 uLeafSunDir;\nuniform vec3 uLeafTransColor;\n` +
        shader.fragmentShader;

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        {
          vec3 leafViewDir = normalize( vViewPosition );
          vec3 leafSunView = normalize( ( viewMatrix * vec4( uLeafSunDir, 0.0 ) ).xyz );
          float backScatter = pow( clamp( dot( leafViewDir, -leafSunView ), 0.0, 1.0 ), 2.0 );
          float wrap = clamp( ( dot( normal, leafSunView ) + 0.65 ) / 1.65, 0.0, 1.0 );
          reflectedLight.directDiffuse += diffuseColor.rgb * uLeafTransColor * ( wrap * 0.28 + backScatter * 0.85 );
        }`,
      );
    },
    'leaf-translucency',
  );
}

function createBoulderGeometry(seed: number, radius: number): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(radius, 2);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const n1 = Math.sin(x * 2.1 + seed) * Math.cos(y * 1.9 + seed * 0.7) * Math.sin(z * 2.3 - seed * 0.4);
    const n2 = Math.sin(x * 4.7 - seed * 1.3) * Math.cos(z * 4.3 + seed * 0.9) * 0.35;
    const disp = 1.0 + (n1 * 0.22 + n2 * 0.14);
    const flatY = y < 0 ? y * 0.68 : y * 0.86;
    pos.setXYZ(i, x * disp, flatY * disp, z * disp);

    const ao = Math.max(0.45, Math.min(1.0, 0.68 + (y / radius) * 0.35));
    colors[i * 3] = ao;
    colors[i * 3 + 1] = ao;
    colors[i * 3 + 2] = ao;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  return geo;
}

function buildInstancedMesh(
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  matrices: THREE.Matrix4[],
  castShadow = true,
  receiveShadow = true,
): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geo, mat, matrices.length);
  for (let i = 0; i < matrices.length; i++) {
    mesh.setMatrixAt(i, matrices[i]);
  }
  mesh.instanceMatrix.needsUpdate = true;
  mesh.castShadow = castShadow;
  mesh.receiveShadow = receiveShadow;
  return mesh;
}

function normalizeAndMerge(geos: THREE.BufferGeometry[], keepUv: boolean): THREE.BufferGeometry {
  const normalized = geos.map((raw) => {
    const g = raw.index ? raw.toNonIndexed() : raw.clone();
    if (!g.attributes.normal) g.computeVertexNormals();
    if (keepUv && !g.attributes.uv) {
      const count = g.attributes.position.count;
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    for (const key of Object.keys(g.attributes)) {
      if (key !== 'position' && key !== 'normal' && !(keepUv && key === 'uv')) {
        g.deleteAttribute(key);
      }
    }
    raw.dispose();
    return g;
  });
  const merged = mergeGeometries(normalized, false);
  for (const g of normalized) g.dispose();
  if (!merged) {
    throw new Error('Failed to merge RoadsideProps geometries');
  }
  return merged;
}

/** Creates a box with world-scaled planar UVs matching width/height so facades don't stretch on tiers. */
function makeFacadeBox(
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  uvScaleX = 1.0,
  uvScaleY = 2.0,
): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv as THREE.BufferAttribute;
  const nrm = g.attributes.normal as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i++) {
    const ax = Math.abs(nrm.getX(i));
    const ay = Math.abs(nrm.getY(i));
    const u = uv.getX(i);
    const v = uv.getY(i);
    if (ay > 0.5) {
      uv.setXY(i, u * w * 0.2, v * d * 0.2);
    } else if (ax > 0.5) {
      uv.setXY(i, u * d * uvScaleX, v * h * uvScaleY);
    } else {
      uv.setXY(i, u * w * uvScaleX, v * h * uvScaleY);
    }
  }
  g.translate(x, y, z);
  return g;
}

function makeStructBox(
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y, z);
  return g;
}

interface FacadeTextureSet {
  map: THREE.Texture;
  roughnessMap: THREE.Texture;
  emissiveMap: THREE.Texture;
  bumpMap: THREE.Texture;
}

type FacadeKind = 'glass' | 'brutalist' | 'mixed';

function makeFallbackTextureSet(): FacadeTextureSet {
  const mk = (): THREE.DataTexture => {
    const t = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1);
    t.needsUpdate = true;
    return t;
  };
  return { map: mk(), roughnessMap: mk(), emissiveMap: mk(), bumpMap: mk() };
}

/**
 * Generates high-resolution 512×512 synchronized procedural facade textures
 * (albedo map, roughnessMap, emissiveMap with naturally clustered floors, and bumpMap).
 */
function buildFacadeTextureSet(
  kind: FacadeKind,
  theme: SceneTheme,
  seedOffset: number,
): FacadeTextureSet {
  if (typeof document === 'undefined') {
    return makeFallbackTextureSet();
  }

  const isNeon = theme === 'neon';
  const size = 512;
  const makeCanvas = (): [HTMLCanvasElement, CanvasRenderingContext2D] => {
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d')!;
    return [c, ctx];
  };

  const [albedoC, aCtx] = makeCanvas();
  const [roughC, rCtx] = makeCanvas();
  const [emitC, eCtx] = makeCanvas();
  const [bumpC, bCtx] = makeCanvas();

  let s = 100 + seedOffset * 97;
  const rand = (): number => pseudoRand(s++);

  // Base fill per architectural style & theme
  if (kind === 'glass') {
    aCtx.fillStyle = isNeon ? '#101829' : '#647d96';
    rCtx.fillStyle = '#404040'; // glossy glass default
    bCtx.fillStyle = '#454545'; // recessed panes
  } else if (kind === 'brutalist') {
    aCtx.fillStyle = isNeon ? '#181c28' : '#8b8d90';
    rCtx.fillStyle = '#d2d2d2'; // matte concrete
    bCtx.fillStyle = '#d8d8d8'; // raised concrete piers
  } else {
    aCtx.fillStyle = isNeon ? '#171828' : '#a8a196';
    rCtx.fillStyle = '#b4b4b4';
    bCtx.fillStyle = '#b8b8b8';
  }
  aCtx.fillRect(0, 0, size, size);
  rCtx.fillRect(0, 0, size, size);
  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, size, size);
  bCtx.fillRect(0, 0, size, size);

  const floors = kind === 'brutalist' ? 14 : kind === 'mixed' ? 16 : 20;
  const cols = kind === 'brutalist' ? 8 : kind === 'mixed' ? 12 : 14;
  const floorH = size / floors;
  const colW = size / cols;

  // Natural office floor occupancy clusters (avoid uniform checkerboard noise!)
  const floorActivity: number[] = [];
  let clusterState = rand();
  for (let f = 0; f < floors; f++) {
    if (rand() < 0.35) clusterState = rand();
    // Occasional dark unoccupied / mechanical floor bands
    const isDarkFloor = f % 9 === 4;
    floorActivity.push(isDarkFloor ? 0.03 : clusterState < 0.32 ? 0.06 : clusterState > 0.72 ? 0.62 : 0.28);
  }

  for (let f = 0; f < floors; f++) {
    const y = f * floorH;
    const isLobbyBand = f === floors - 1;
    const spandrelH = kind === 'glass' ? floorH * 0.24 : kind === 'brutalist' ? floorH * 0.32 : floorH * 0.36;
    const winH = floorH - spandrelH;
    const activity = isLobbyBand ? 0.72 : floorActivity[f];

    // Subtle floor-band weathering / spandrel shading
    if (kind === 'glass') {
      const shade = isNeon ? 20 + Math.floor(rand() * 14) : 70 + Math.floor(rand() * 20);
      aCtx.fillStyle = isNeon ? `rgb(${shade - 6},${shade},${shade + 18})` : `rgb(${shade},${shade + 18},${shade + 32})`;
      aCtx.fillRect(0, y, size, spandrelH);
      rCtx.fillStyle = '#929292';
      rCtx.fillRect(0, y, size, spandrelH);
      bCtx.fillStyle = '#b4b4b4';
      bCtx.fillRect(0, y, size, spandrelH);
    } else if (kind === 'brutalist') {
      const tone = isNeon ? 28 + Math.floor(rand() * 14) : 132 + Math.floor(rand() * 24);
      aCtx.fillStyle = isNeon ? `rgb(${tone - 2},${tone},${tone + 12})` : `rgb(${tone},${tone - 1},${tone - 4})`;
      aCtx.fillRect(0, y, size, spandrelH);
      bCtx.fillStyle = '#eaeaea';
      bCtx.fillRect(0, y, size, spandrelH);
    } else {
      const tone = isNeon ? 24 + Math.floor(rand() * 14) : 168 + Math.floor(rand() * 26);
      aCtx.fillStyle = isNeon ? `rgb(${tone - 2},${tone},${tone + 14})` : `rgb(${tone},${tone - 7},${tone - 18})`;
      aCtx.fillRect(0, y, size, spandrelH);
      bCtx.fillStyle = '#d4d4d4';
      bCtx.fillRect(0, y, size, spandrelH);
    }

    // Horizontal architectural streak / shadow under spandrel overhang
    aCtx.fillStyle = 'rgba(0,0,0,0.22)';
    aCtx.fillRect(0, y + spandrelH, size, 2);

    // Subtle contiguous suite lighting runs along each floor
    let suiteLit = false;
    let suiteColor = '#ffd59a';
    let suiteLen = 0;

    for (let c = 0; c < cols; c++) {
      const x = c * colW;
      const mullionW = kind === 'glass' ? 3 : kind === 'brutalist' ? colW * 0.28 : 4;
      const winX = x + mullionW * 0.5;
      const winW = colW - mullionW;
      const winY = y + spandrelH;

      // Update suite lighting cluster
      if (suiteLen <= 0) {
        suiteLen = 1 + Math.floor(rand() * 4);
        suiteLit = rand() < activity;
        const pick = rand();
        if (isNeon) {
          if (isLobbyBand) suiteColor = pick < 0.7 ? '#ffe2b0' : '#9eeeff';
          else if (pick < 0.44) suiteColor = '#ffcf8a'; // warm tungsten office
          else if (pick < 0.76) suiteColor = '#dce8ff'; // cool white office
          else if (pick < 0.89) suiteColor = '#ffad66'; // amber interior
          else if (pick < 0.96) suiteColor = '#3de8ff'; // sparse cyan tech suite
          else suiteColor = '#ff5eb8';                  // very sparse magenta suite
        } else {
          suiteColor = pick < 0.75 ? '#fff1d6' : '#d8eeff';
        }
      }
      suiteLen--;

      // Unlit glass pane tint & reflectivity variation
      const vTint = rand();
      if (kind === 'glass') {
        const rBase = isNeon ? 14 : 62;
        const gBase = isNeon ? 24 : 96;
        const bBase = isNeon ? 46 : 126;
        const d = Math.floor((vTint - 0.5) * 26);
        aCtx.fillStyle = `rgb(${Math.max(0, rBase + d)},${Math.max(0, gBase + d)},${Math.max(0, bBase + d + 10)})`;
        aCtx.fillRect(winX, winY, winW, winH);
        const rVal = 24 + Math.floor(rand() * 34);
        rCtx.fillStyle = `rgb(${rVal},${rVal},${rVal})`;
        rCtx.fillRect(winX, winY, winW, winH);
        bCtx.fillStyle = '#303030';
        bCtx.fillRect(winX, winY, winW, winH);
      } else {
        const d = Math.floor((vTint - 0.5) * 20);
        aCtx.fillStyle = isNeon
          ? `rgb(${12 + d},${18 + d},${32 + d})`
          : `rgb(${48 + d},${68 + d},${88 + d})`;
        aCtx.fillRect(winX, winY, winW, winH);
        rCtx.fillStyle = '#3a3a3a';
        rCtx.fillRect(winX, winY, winW, winH);
        bCtx.fillStyle = '#242424';
        bCtx.fillRect(winX, winY, winW, winH);
      }

      // Vertical mullions / concrete piers raised in bumpMap
      if (kind !== 'glass' || c % 2 === 0) {
        bCtx.fillStyle = kind === 'brutalist' ? '#efefef' : '#969696';
        bCtx.fillRect(x, y, mullionW * 0.5, floorH);
        bCtx.fillRect(x + colW - mullionW * 0.5, y, mullionW * 0.5, floorH);
        rCtx.fillStyle = kind === 'brutalist' ? '#d8d8d8' : '#787878';
        rCtx.fillRect(x, y, mullionW * 0.5, floorH);
      }

      // Interior room silhouettes & blinds variation on lit panes
      if (suiteLit) {
        const dim = isNeon ? (0.45 + rand() * 0.52) : (0.14 + rand() * 0.16);
        eCtx.save();
        eCtx.globalAlpha = dim;
        eCtx.fillStyle = suiteColor;
        // Partial blinds coverage at top of window
        const blindFrac = rand() < 0.35 ? 0.25 + rand() * 0.35 : 0;
        const topOffset = blindFrac * winH;
        eCtx.fillRect(winX + 1, winY + topOffset + 1, winW - 2, winH - topOffset - 2);
        // Subtle interior ceiling fixture / partition silhouette
        if (rand() < 0.48) {
          eCtx.fillStyle = '#000000';
          eCtx.globalAlpha = 0.28;
          eCtx.fillRect(winX + winW * 0.22, winY + winH * 0.58, winW * 0.56, winH * 0.42);
        }
        eCtx.restore();

        // Subtle warm bounce on albedo too so Day windows show depth
        aCtx.save();
        aCtx.globalAlpha = isNeon ? 0.22 : 0.12;
        aCtx.fillStyle = suiteColor;
        aCtx.fillRect(winX + 1, winY + 1, winW - 2, winH - 2);
        aCtx.restore();
      }
    }
  }

  // Subtle vertical concrete/glass weathering pass
  for (let i = 0; i < 40; i++) {
    const sx = rand() * size;
    const sw = 2 + rand() * 8;
    aCtx.fillStyle = rand() < 0.5 ? 'rgba(0,0,0,0.06)' : 'rgba(255,255,255,0.03)';
    aCtx.fillRect(sx, 0, sw, size);
  }

  const wrap = (canvas: HTMLCanvasElement, isColor: boolean): THREE.CanvasTexture => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = 4;
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.needsUpdate = true;
    return tex;
  };

  return {
    map: wrap(albedoC, true),
    roughnessMap: wrap(roughC, false),
    emissiveMap: wrap(emitC, true),
    bumpMap: wrap(bumpC, false),
  };
}

interface BuildingArchetype {
  facadeGeo: THREE.BufferGeometry;
  structGeo: THREE.BufferGeometry;
  crownGeo: THREE.BufferGeometry;
  beaconHeight: number;
  facadeKind: FacadeKind;
}

/**
 * Normalized unit building archetypes: footprint ~1×1 centered on XZ, height spans y ∈ [0, 1].
 * Scaled cleanly per-instance in `buildSkyline`.
 */
function createBuildingArchetypes(): BuildingArchetype[] {
  // Archetype 0: Stepped Setback Tower (podium + 3 setback tiers + mechanical bands + spire + HVAC)
  {
    const f: THREE.BufferGeometry[] = [
      makeFacadeBox(1.06, 0.14, 1.06, 0, 0.07, 0, 1.0, 1.6),
      makeFacadeBox(0.92, 0.36, 0.92, 0, 0.32, 0, 1.0, 1.8),
      makeFacadeBox(0.74, 0.25, 0.74, 0, 0.655, 0, 1.0, 1.8),
      makeFacadeBox(0.54, 0.16, 0.54, 0, 0.88, 0, 1.0, 1.8),
    ];
    const st: THREE.BufferGeometry[] = [
      // Recessed dark mechanical floor louver bands
      makeStructBox(0.88, 0.036, 0.88, 0, 0.51, 0),
      makeStructBox(0.70, 0.032, 0.70, 0, 0.79, 0),
      // Parapet cornices
      makeStructBox(1.10, 0.018, 1.10, 0, 0.145, 0),
      makeStructBox(0.95, 0.016, 0.95, 0, 0.50, 0),
      makeStructBox(0.77, 0.016, 0.77, 0, 0.78, 0),
      // Rooftop elevator penthouse, twin HVAC boxes, and spire mast
      makeStructBox(0.26, 0.06, 0.24, 0.06, 0.99, -0.05),
      makeStructBox(0.14, 0.035, 0.14, -0.15, 0.975, 0.12),
      makeStructBox(0.12, 0.03, 0.12, -0.15, 0.972, -0.10),
      makeStructBox(0.04, 0.14, 0.04, 0.06, 1.09, -0.05),
    ];
    const cr: THREE.BufferGeometry[] = [
      makeStructBox(0.57, 0.016, 0.57, 0, 0.96, 0),
      makeStructBox(0.77, 0.012, 0.77, 0, 0.788, 0),
    ];
    var arch0: BuildingArchetype = {
      facadeGeo: normalizeAndMerge(f, true),
      structGeo: normalizeAndMerge(st, false),
      crownGeo: normalizeAndMerge(cr, false),
      beaconHeight: 1.165,
      facadeKind: 'mixed',
    };
  }

  // Archetype 1: Glass-Curtain Slab with Cantilevered Podium & 2 Mechanical Louver Bands
  {
    const f: THREE.BufferGeometry[] = [
      makeFacadeBox(1.12, 0.12, 0.98, 0, 0.06, 0.04, 1.0, 1.5),
      makeFacadeBox(0.96, 0.30, 0.68, 0, 0.27, 0, 1.0, 2.0),
      makeFacadeBox(0.96, 0.26, 0.68, 0, 0.59, 0, 1.0, 2.0),
      makeFacadeBox(0.96, 0.21, 0.68, 0, 0.865, 0, 1.0, 2.0),
    ];
    const st: THREE.BufferGeometry[] = [
      makeStructBox(0.92, 0.04, 0.64, 0, 0.44, 0),
      makeStructBox(0.92, 0.04, 0.64, 0, 0.74, 0),
      // Cantilevered podium canopy ledge
      makeStructBox(1.16, 0.02, 1.04, 0, 0.125, 0.05),
      // Rooftop mechanical screen parapet + cooling stack + HVAC
      makeStructBox(0.98, 0.035, 0.03, 0, 0.988, 0.33),
      makeStructBox(0.98, 0.035, 0.03, 0, 0.988, -0.33),
      makeStructBox(0.32, 0.06, 0.22, -0.18, 1.0, 0),
      makeStructBox(0.16, 0.05, 0.16, 0.22, 0.995, 0.05),
    ];
    const cr: THREE.BufferGeometry[] = [
      makeStructBox(0.99, 0.016, 0.71, 0, 0.972, 0),
    ];
    var arch1: BuildingArchetype = {
      facadeGeo: normalizeAndMerge(f, true),
      structGeo: normalizeAndMerge(st, false),
      crownGeo: normalizeAndMerge(cr, false),
      beaconHeight: 1.05,
      facadeKind: 'glass',
    };
  }

  // Archetype 2: Brutalist Tapered Tower with External Vertical Structural Fins & Water Tower
  {
    const f: THREE.BufferGeometry[] = [
      makeFacadeBox(1.04, 0.13, 1.04, 0, 0.065, 0, 1.0, 1.5),
      makeFacadeBox(0.86, 0.40, 0.86, 0, 0.33, 0, 1.0, 1.6),
      makeFacadeBox(0.76, 0.36, 0.76, 0, 0.75, 0, 1.0, 1.6),
    ];
    const st: THREE.BufferGeometry[] = [
      makeStructBox(0.82, 0.04, 0.82, 0, 0.55, 0),
      makeStructBox(1.08, 0.02, 1.08, 0, 0.135, 0),
      makeStructBox(0.82, 0.03, 0.82, 0, 0.94, 0),
      // Rooftop cylindrical water tower + penthouse
      makeStructBox(0.24, 0.055, 0.24, -0.14, 0.978, -0.12),
    ];
    const tank = new THREE.CylinderGeometry(0.10, 0.10, 0.08, 8);
    tank.translate(0.18, 1.01, 0.14);
    st.push(tank);
    // Vertical brutalist structural fins on all 4 facades
    for (const off of [-0.26, 0, 0.26]) {
      st.push(makeStructBox(0.045, 0.40, 0.06, off, 0.33, 0.44));
      st.push(makeStructBox(0.045, 0.40, 0.06, off, 0.33, -0.44));
      st.push(makeStructBox(0.06, 0.40, 0.045, 0.44, 0.33, off));
      st.push(makeStructBox(0.06, 0.40, 0.045, -0.44, 0.33, off));
    }
    const cr: THREE.BufferGeometry[] = [
      makeStructBox(0.83, 0.014, 0.83, 0, 0.955, 0),
    ];
    var arch2: BuildingArchetype = {
      facadeGeo: normalizeAndMerge(f, true),
      structGeo: normalizeAndMerge(st, false),
      crownGeo: normalizeAndMerge(cr, false),
      beaconHeight: 1.07,
      facadeKind: 'brutalist',
    };
  }

  // Archetype 3: Twin-Core Corporate Tower with Atrium Podium & Upper Skybridge
  {
    const f: THREE.BufferGeometry[] = [
      makeFacadeBox(1.14, 0.16, 0.92, 0, 0.08, 0, 1.0, 1.5),
      makeFacadeBox(0.42, 0.78, 0.74, -0.3, 0.55, 0, 0.7, 2.0),
      makeFacadeBox(0.42, 0.68, 0.74, 0.3, 0.5, 0, 0.7, 2.0),
    ];
    const st: THREE.BufferGeometry[] = [
      // Recessed atrium podium cornice
      makeStructBox(1.18, 0.022, 0.96, 0, 0.165, 0),
      // Upper skybridge connecting twin shafts
      makeStructBox(0.24, 0.07, 0.44, 0, 0.68, 0),
      // Mechanical caps & antennae
      makeStructBox(0.44, 0.025, 0.76, -0.3, 0.95, 0),
      makeStructBox(0.44, 0.025, 0.76, 0.3, 0.85, 0),
      makeStructBox(0.18, 0.045, 0.22, -0.3, 0.98, 0),
      makeStructBox(0.035, 0.14, 0.035, -0.3, 1.07, 0),
    ];
    const cr: THREE.BufferGeometry[] = [
      makeStructBox(0.46, 0.015, 0.78, -0.3, 0.962, 0),
      makeStructBox(0.46, 0.015, 0.78, 0.3, 0.862, 0),
    ];
    var arch3: BuildingArchetype = {
      facadeGeo: normalizeAndMerge(f, true),
      structGeo: normalizeAndMerge(st, false),
      crownGeo: normalizeAndMerge(cr, false),
      beaconHeight: 1.145,
      facadeKind: 'glass',
    };
  }

  return [arch0, arch1, arch2, arch3];
}

const BILLBOARD_COPY = [
  { title: 'MOTOPHYSICS', sub: 'ZERO LIMITS', accent: '#00f0ff' },
  { title: 'APEX LAB', sub: 'SUSPENSION DYNAMICS', accent: '#ff2a9d' },
  { title: 'OVERDRIVE', sub: 'FULL THROTTLE', accent: '#ffd166' },
  { title: 'RAMP 02', sub: 'CLEAR THE GAP', accent: '#00f0ff' },
  { title: 'FULL SEND', sub: 'MEGA LAUNCH', accent: '#ff2a9d' },
  { title: 'SKYBRIDGE', sub: 'AIR CONTROL', accent: '#00f0ff' },
] as const;

interface BillboardPlacement {
  z: number;
  x: number;
  y: number;
  rotY: number;
  title: string;
  sub: string;
  accent: string;
}

function generateBillboardPlacements(terrain: TerrainData): BillboardPlacement[] {
  const decks = terrain.boxes.filter((b) => b.isDeck).sort((a, b) => b.center.z - a.center.z);
  const placements: BillboardPlacement[] = [];
  let copyIdx = 0;
  let lastPlacedZ = Infinity;

  for (const box of decks) {
    const zMax = box.center.z + box.halfExtents.z;
    const zMin = box.center.z - box.halfExtents.z;
    const topY = box.center.y + box.halfExtents.y;
    const halfW = box.halfExtents.x;

    for (let z = zMax - 22; z >= zMin + 18; z -= 56) {
      if (lastPlacedZ - z < 40) continue;
      lastPlacedZ = z;
      const side = copyIdx % 2 === 0 ? -1 : 1;
      const copy = BILLBOARD_COPY[copyIdx % BILLBOARD_COPY.length];
      placements.push({
        z,
        x: box.center.x + side * (halfW + 4.8),
        y: topY + 12.5,
        rotY: side < 0 ? 0.26 : -0.26,
        title: copy.title,
        sub: copy.sub,
        accent: copy.accent,
      });
      copyIdx += 1;
    }
  }
  return placements;
}

/**
 * Self-contained roadside environment & multi-tiered skyline rendered via InstancedMesh batches
 * strictly outside physics colliders. Supports both `neon` and `day` themes with dynamic level sizing.
 */
export class RoadsideProps {
  readonly group = new THREE.Group();
  readonly materials: THREE.Material[] = [];

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly ownedTextures: THREE.Texture[] = [];
  private readonly facadeMaterials: THREE.MeshStandardMaterial[] = [];
  private beaconMesh: THREE.InstancedMesh | null = null;
  private beaconMat: THREE.MeshBasicMaterial | null = null;
  private highQuality = true;

  constructor(
    terrain: TerrainData,
    textures: ProceduralTextureLibrary,
    sunDir: THREE.Vector3,
    setupShadowMaterial: (mat: THREE.MeshStandardMaterial) => void,
    theme: SceneTheme = 'day',
  ) {
    // Realistic multi-tiered architectural skyline in BOTH themes (grounded below water/decks)
    this.buildSkyline(terrain, theme, setupShadowMaterial);

    if (theme === 'neon') {
      this.buildNeonTrackside(terrain, textures, setupShadowMaterial);
    } else {
      this.buildDayProps(terrain, textures, sunDir, setupShadowMaterial);
    }
  }

  private buildSkyline(
    terrain: TerrainData,
    theme: SceneTheme,
    setupShadowMaterial: (mat: THREE.MeshStandardMaterial) => void,
  ): void {
    const isNeon = theme === 'neon';

    // Generate 3 distinct high-resolution procedural facade texture sets
    const facades: Record<FacadeKind, FacadeTextureSet> = {
      glass: buildFacadeTextureSet('glass', theme, 1),
      brutalist: buildFacadeTextureSet('brutalist', theme, 2),
      mixed: buildFacadeTextureSet('mixed', theme, 3),
    };
    for (const set of Object.values(facades)) {
      this.ownedTextures.push(set.map, set.roughnessMap, set.emissiveMap, set.bumpMap);
    }

    const mkFacadeMat = (kind: FacadeKind): THREE.MeshStandardMaterial => {
      const fSet = facades[kind];
      const mat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: fSet.map,
        roughnessMap: fSet.roughnessMap,
        emissive: new THREE.Color(0xffffff),
        emissiveMap: fSet.emissiveMap,
        emissiveIntensity: isNeon
          ? (kind === 'glass' ? 0.72 : 0.65)
          : (kind === 'glass' ? 0.08 : 0.05),
        bumpMap: fSet.bumpMap,
        bumpScale: kind === 'brutalist' ? 0.09 : 0.04,
        roughness: kind === 'glass' ? 0.62 : 0.96,
        metalness: kind === 'glass' ? (isNeon ? 0.72 : 0.52) : 0.14,
      });
      if (!isNeon) setupShadowMaterial(mat);
      this.facadeMaterials.push(mat);
      this.materials.push(mat);
      return mat;
    };

    const facadeMats: Record<FacadeKind, THREE.MeshStandardMaterial> = {
      glass: mkFacadeMat('glass'),
      brutalist: mkFacadeMat('brutalist'),
      mixed: mkFacadeMat('mixed'),
    };

    // Dark recessed mechanical bands, podium ledges, structural fins & rooftop greebles
    const darkStructMat = new THREE.MeshStandardMaterial({
      color: isNeon ? 0x161b28 : 0x4b5563,
      roughness: isNeon ? 0.62 : 0.82,
      metalness: isNeon ? 0.55 : 0.25,
    });
    if (!isNeon) setupShadowMaterial(darkStructMat);
    this.materials.push(darkStructMat);

    // Subtle architectural crown trims on hero towers (refined, not garish neon boxes)
    const crownPrimaryMat = new THREE.MeshStandardMaterial({
      color: isNeon ? 0x00d9f5 : 0xcbd5e1,
      emissive: new THREE.Color(isNeon ? 0x00d9f5 : 0x000000),
      emissiveIntensity: isNeon ? 1.35 : 0.0,
      roughness: 0.35,
      metalness: 0.55,
      toneMapped: !isNeon,
    });
    const crownSecondaryMat = new THREE.MeshStandardMaterial({
      color: isNeon ? 0xff4fa3 : 0x94a3b8,
      emissive: new THREE.Color(isNeon ? 0xff4fa3 : 0x000000),
      emissiveIntensity: isNeon ? 1.25 : 0.0,
      roughness: 0.35,
      metalness: 0.55,
      toneMapped: !isNeon,
    });
    this.materials.push(crownPrimaryMat, crownSecondaryMat);

    // Compute dynamic course bounds so Level 1, Level 2, and Level 3 all get grounded skylines
    let minCourseZ = -340;
    let maxCourseZ = 16;
    let maxDeckTopY = 0;
    let centerXSum = 0;
    let deckCount = 0;
    for (const box of terrain.boxes) {
      if (!box.isDeck) continue;
      maxCourseZ = Math.max(maxCourseZ, box.center.z + box.halfExtents.z);
      minCourseZ = Math.min(minCourseZ, box.center.z - box.halfExtents.z);
      maxDeckTopY = Math.max(maxDeckTopY, box.center.y + box.halfExtents.y);
      centerXSum += box.center.x;
      deckCount += 1;
    }
    const courseCenterX = deckCount > 0 ? centerXSum / deckCount : 0;

    const archetypes = createBuildingArchetypes();
    for (const a of archetypes) {
      this.geometries.push(a.facadeGeo, a.structGeo, a.crownGeo);
    }

    const archMatrices: THREE.Matrix4[][] = [[], [], [], []];
    const crownPrimaryMatrices: THREE.Matrix4[][] = [[], [], [], []];
    const crownSecondaryMatrices: THREE.Matrix4[][] = [[], [], [], []];
    const beaconMatrices: THREE.Matrix4[] = [];
    const dummy = new THREE.Object3D();

    let seed = 42;
    const baseY = -14; // grounded well below water surface (-3.4) and seabed (-4.9)

    for (let z = maxCourseZ + 22; z >= minCourseZ - 65; z -= 30) {
      for (const side of [-1, 1]) {
        const layers = 3;
        for (let layer = 0; layer < layers; layer++) {
          // Keep distant backdrop sparser for cleaner depth separation
          if (layer === 2 && pseudoRand(seed++) < 0.42) continue;

          const baseDist = layer === 0 ? 44 : layer === 1 ? 76 : 116;
          const dist = baseDist + pseudoRand(seed++) * (layer === 2 ? 28 : 18);
          const w = (layer === 0 ? 15 : layer === 1 ? 18 : 24) + pseudoRand(seed++) * 12;
          const d = (layer === 0 ? 15 : layer === 1 ? 18 : 24) + pseudoRand(seed++) * 12;
          const hBase = layer === 0 ? 36 : layer === 1 ? 56 : 74;
          const h = hBase + maxDeckTopY * 0.9 + pseudoRand(seed++) * 52;
          const x = courseCenterX + side * dist;
          const zPos = z + (pseudoRand(seed++) - 0.5) * 16;

          const archIdx = Math.floor(pseudoRand(seed++) * archetypes.length) % archetypes.length;
          const rotStep = Math.floor(pseudoRand(seed++) * 4) * (Math.PI * 0.5);

          dummy.position.set(x, baseY, zPos);
          dummy.rotation.set(0, rotStep, 0);
          dummy.scale.set(w, h, d);
          dummy.updateMatrix();
          const m = dummy.matrix.clone();
          archMatrices[archIdx].push(m);

          // Selective crown trim on ~45% of hero towers (reduces noise, boosts realism)
          const trimRoll = pseudoRand(seed++);
          if (trimRoll < 0.25) {
            crownPrimaryMatrices[archIdx].push(m);
          } else if (trimRoll < 0.44) {
            crownSecondaryMatrices[archIdx].push(m);
          }

          // Red aviation obstruction beacon on the tallest towers
          if (h > 64 + maxDeckTopY * 0.5) {
            dummy.position.set(x, baseY + h * archetypes[archIdx].beaconHeight, zPos);
            dummy.rotation.set(0, 0, 0);
            dummy.scale.set(1, 1, 1);
            dummy.updateMatrix();
            beaconMatrices.push(dummy.matrix.clone());
          }
        }
      }
    }

    // Build instanced batches (strictly low draw calls: 4 facade + 4 struct + crown trims + 1 beacon)
    for (let i = 0; i < archetypes.length; i++) {
      const arch = archetypes[i];
      if (archMatrices[i].length > 0) {
        this.group.add(buildInstancedMesh(arch.facadeGeo, facadeMats[arch.facadeKind], archMatrices[i], false, !isNeon));
        this.group.add(buildInstancedMesh(arch.structGeo, darkStructMat, archMatrices[i], false, !isNeon));
      }
      if (crownPrimaryMatrices[i].length > 0) {
        this.group.add(buildInstancedMesh(arch.crownGeo, crownPrimaryMat, crownPrimaryMatrices[i], false, false));
      }
      if (crownSecondaryMatrices[i].length > 0) {
        this.group.add(buildInstancedMesh(arch.crownGeo, crownSecondaryMat, crownSecondaryMatrices[i], false, false));
      }
    }

    if (beaconMatrices.length > 0) {
      const beaconGeo = new THREE.SphereGeometry(0.58, 6, 6);
      this.geometries.push(beaconGeo);
      const beaconMat = new THREE.MeshBasicMaterial({
        color: isNeon ? new THREE.Color().setRGB(2.6, 0.22, 0.16) : new THREE.Color(0xdc2626),
        toneMapped: !isNeon,
      });
      this.beaconMat = beaconMat;
      this.materials.push(beaconMat);
      this.beaconMesh = buildInstancedMesh(beaconGeo, beaconMat, beaconMatrices, false, false);
      this.group.add(this.beaconMesh);
    }
  }

  private buildNeonTrackside(
    terrain: TerrainData,
    textures: ProceduralTextureLibrary,
    setupShadowMaterial: (mat: THREE.MeshStandardMaterial) => void,
  ): void {
    const dummy = new THREE.Object3D();

    // Sleek neon guardrails & light tubes along every solid deck shoulder
    const postGeo = new THREE.BoxGeometry(0.18, 1.05, 0.18);
    const tubeGeo = new THREE.BoxGeometry(0.16, 0.18, 6.4);
    this.geometries.push(postGeo, tubeGeo);

    const postMat = new THREE.MeshStandardMaterial({
      color: 0x1e2438,
      roughness: 0.4,
      metalness: 0.8,
    });
    setupShadowMaterial(postMat);
    const cyanRailMat = new THREE.MeshStandardMaterial({
      color: 0x00f0ff,
      emissive: new THREE.Color(0x00f0ff),
      emissiveIntensity: 2.2,
      roughness: 0.2,
      toneMapped: false,
    });
    const magRailMat = new THREE.MeshStandardMaterial({
      color: 0xff2a9d,
      emissive: new THREE.Color(0xff2a9d),
      emissiveIntensity: 2.1,
      roughness: 0.2,
      toneMapped: false,
    });
    this.materials.push(postMat, cyanRailMat, magRailMat);

    const postMatrices: THREE.Matrix4[] = [];
    const cyanRailMatrices: THREE.Matrix4[] = [];
    const magRailMatrices: THREE.Matrix4[] = [];

    for (const box of terrain.boxes) {
      if (!box.isDeck) continue;
      const topY = box.center.y + box.halfExtents.y;
      const halfW = box.halfExtents.x;
      const zMax = box.center.z + box.halfExtents.z;
      const zMin = box.center.z - box.halfExtents.z;

      let railIdx = 0;
      for (let z = zMax - 4; z >= zMin + 4; z -= 7) {
        for (const side of [-1, 1]) {
          const x = box.center.x + side * (halfW - 0.55);
          dummy.position.set(x, topY + 0.52, z);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          postMatrices.push(dummy.matrix.clone());

          if (z - 7 >= zMin + 4) {
            dummy.position.set(x, topY + 0.82, z - 3.5);
            dummy.updateMatrix();
            if (railIdx % 2 === 0) {
              cyanRailMatrices.push(dummy.matrix.clone());
            } else {
              magRailMatrices.push(dummy.matrix.clone());
            }
          }
        }
        railIdx += 1;
      }
    }

    if (postMatrices.length > 0) {
      this.group.add(buildInstancedMesh(postGeo, postMat, postMatrices, true, true));
    }
    if (cyanRailMatrices.length > 0) {
      this.group.add(buildInstancedMesh(tubeGeo, cyanRailMat, cyanRailMatrices, false, false));
    }
    if (magRailMatrices.length > 0) {
      this.group.add(buildInstancedMesh(tubeGeo, magRailMat, magRailMatrices, false, false));
    }

    // Elevated original-text glowing neon billboards flanking the track
    const boardGeo = new THREE.PlaneGeometry(11.5, 5.0);
    const frameGeo = new THREE.BoxGeometry(12.0, 5.5, 0.35);
    const poleGeo = new THREE.CylinderGeometry(0.24, 0.32, 16, 8);
    this.geometries.push(boardGeo, frameGeo, poleGeo);

    const frameMat = new THREE.MeshStandardMaterial({
      color: 0x111528,
      roughness: 0.45,
      metalness: 0.78,
    });
    this.materials.push(frameMat);

    const billboards = generateBillboardPlacements(terrain);
    for (const spec of billboards) {
      const tex = textures.createBillboardTexture(spec.title, spec.sub, spec.accent);
      this.ownedTextures.push(tex);
      const boardMat = new THREE.MeshBasicMaterial({
        map: tex,
        toneMapped: false,
      });
      this.materials.push(boardMat);

      const holder = new THREE.Group();
      holder.position.set(spec.x, spec.y, spec.z);
      holder.rotation.y = spec.rotY;

      const backing = new THREE.Mesh(frameGeo, frameMat);
      backing.position.z = -0.2;
      holder.add(backing);

      const front = new THREE.Mesh(boardGeo, boardMat);
      holder.add(front);

      const pole = new THREE.Mesh(poleGeo, frameMat);
      pole.position.set(0, -8.0, -0.55);
      holder.add(pole);

      this.group.add(holder);
    }
  }

  private buildDayProps(
    terrain: TerrainData,
    textures: ProceduralTextureLibrary,
    sunDir: THREE.Vector3,
    setupShadowMaterial: (mat: THREE.MeshStandardMaterial) => void,
  ): void {
    const rockMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: textures.rock.map,
      normalMap: textures.rock.normalMap,
      normalScale: new THREE.Vector2(1.0, 1.0),
      roughnessMap: textures.rock.roughnessMap,
      roughness: 1.0,
      metalness: 0.04,
      vertexColors: true,
    });
    const barkMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: textures.bark.map,
      normalMap: textures.bark.normalMap,
      normalScale: new THREE.Vector2(1.1, 1.1),
      roughnessMap: textures.bark.roughnessMap,
      roughness: 1.0,
      metalness: 0.0,
    });
    const leafMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: textures.leafCard.map,
      normalMap: textures.leafCard.normalMap,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: textures.leafCard.roughnessMap,
      roughness: 1.0,
      metalness: 0.0,
      alphaTest: 0.45,
      side: THREE.DoubleSide,
    });
    const barrierRedMat = new THREE.MeshStandardMaterial({
      color: 0xdc2626,
      roughness: 0.46,
      metalness: 0.08,
      normalMap: textures.ramp.normalMap,
      normalScale: new THREE.Vector2(0.3, 0.3),
    });
    const barrierWhiteMat = new THREE.MeshStandardMaterial({
      color: 0xf1f5f9,
      roughness: 0.48,
      metalness: 0.06,
      normalMap: textures.ramp.normalMap,
      normalScale: new THREE.Vector2(0.3, 0.3),
    });

    setupShadowMaterial(rockMat);
    setupShadowMaterial(barkMat);
    setupShadowMaterial(leafMat);
    applyLeafTranslucency(leafMat, sunDir);
    setupShadowMaterial(barrierRedMat);
    setupShadowMaterial(barrierWhiteMat);

    this.materials.push(rockMat, barkMat, leafMat, barrierRedMat, barrierWhiteMat);

    const barrierGeo = new THREE.BoxGeometry(0.6, 0.72, 2.8);
    const trunkGeo = new THREE.CylinderGeometry(0.16, 0.28, 3.8, 8);
    const rockGeo = createBoulderGeometry(3.7, 1.0);
    const leafCardGeo = new THREE.PlaneGeometry(1.0, 1.0);
    this.geometries.push(barrierGeo, trunkGeo, rockGeo, leafCardGeo);

    const redBarrierMatrices: THREE.Matrix4[] = [];
    const whiteBarrierMatrices: THREE.Matrix4[] = [];
    const trunkMatrices: THREE.Matrix4[] = [];
    const rockMatrices: THREE.Matrix4[] = [];
    const leafMatrices: THREE.Matrix4[] = [];

    const dummy = new THREE.Object3D();
    const pushLeafCluster = (
      cx: number,
      cy: number,
      cz: number,
      radius: number,
      cardCount: number,
      seed: number,
    ): void => {
      const cardScale = radius * 1.45;
      for (let i = 0; i < cardCount; i++) {
        const s1 = pseudoRand(seed + i * 3.1);
        const s2 = pseudoRand(seed + i * 5.7);
        const s3 = pseudoRand(seed + i * 8.3);
        dummy.position.set(
          cx + (s1 - 0.5) * radius * 0.8,
          cy + (s2 - 0.4) * radius * 0.65,
          cz + (s3 - 0.5) * radius * 0.8,
        );
        dummy.rotation.set(
          (s2 - 0.5) * 0.9,
          s1 * Math.PI * 2,
          (s3 - 0.5) * 0.7,
        );
        dummy.scale.set(cardScale, cardScale, cardScale);
        dummy.updateMatrix();
        leafMatrices.push(dummy.matrix.clone());
      }
    };

    let propSeed = 1;
    for (const box of terrain.boxes) {
      if (!box.isDeck) continue;

      const topY = box.center.y + box.halfExtents.y;
      const halfW = box.halfExtents.x;
      const zMax = box.center.z + box.halfExtents.z;
      const zMin = box.center.z - box.halfExtents.z;

      for (let z = zMax - 6; z >= zMin + 6; z -= 14) {
        for (const side of [-1, 1]) {
          dummy.position.set(box.center.x + side * (halfW - 0.85), topY + 0.36, z);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          const isRed = Math.abs(Math.round(z / 14)) % 2 === (side > 0 ? 0 : 1);
          if (isRed) redBarrierMatrices.push(dummy.matrix.clone());
          else whiteBarrierMatrices.push(dummy.matrix.clone());
        }
      }

      for (let z = zMax - 10; z >= zMin + 10; z -= 16) {
        for (const side of [-1, 1]) {
          const r = pseudoRand(propSeed++);
          const xOffset = halfW - 2.2 - pseudoRand(propSeed++) * 1.1;
          const x = box.center.x + side * xOffset;
          const zJitter = (pseudoRand(propSeed++) - 0.5) * 4.5;

          if (r < 0.34) {
            const scale = 0.85 + pseudoRand(propSeed++) * 0.45;
            dummy.position.set(x, topY + 1.9 * scale, z + zJitter);
            dummy.rotation.set(0, 0, (pseudoRand(propSeed++) - 0.5) * 0.08);
            dummy.scale.set(scale, scale, scale);
            dummy.updateMatrix();
            trunkMatrices.push(dummy.matrix.clone());

            pushLeafCluster(x, topY + 4.1 * scale, z + zJitter, 2.0 * scale, 6, propSeed * 11);
          } else if (r < 0.68) {
            const bushRadius = 0.9 + pseudoRand(propSeed++) * 0.45;
            pushLeafCluster(x, topY + bushRadius * 0.48, z + zJitter, bushRadius, 4, propSeed * 17);
          } else {
            const rad = 0.6 + pseudoRand(propSeed++) * 0.55;
            dummy.position.set(x, topY + rad * 0.32, z + zJitter);
            dummy.rotation.set(
              pseudoRand(propSeed++) * 0.4,
              pseudoRand(propSeed++) * Math.PI * 2,
              pseudoRand(propSeed++) * 0.4,
            );
            dummy.scale.set(rad, rad, rad);
            dummy.updateMatrix();
            rockMatrices.push(dummy.matrix.clone());
          }
        }
      }
    }

    if (redBarrierMatrices.length > 0) {
      this.group.add(buildInstancedMesh(barrierGeo, barrierRedMat, redBarrierMatrices));
    }
    if (whiteBarrierMatrices.length > 0) {
      this.group.add(buildInstancedMesh(barrierGeo, barrierWhiteMat, whiteBarrierMatrices));
    }
    if (trunkMatrices.length > 0) {
      this.group.add(buildInstancedMesh(trunkGeo, barkMat, trunkMatrices));
    }
    if (rockMatrices.length > 0) {
      this.group.add(buildInstancedMesh(rockGeo, rockMat, rockMatrices));
    }
    if (leafMatrices.length > 0) {
      this.group.add(buildInstancedMesh(leafCardGeo, leafMat, leafMatrices, true, true));
    }
  }

  /** Applies renderer max anisotropy to all procedural building facade textures for crisp oblique sharpness. */
  setAnisotropy(anisotropy: number): void {
    const level = Math.max(1, anisotropy);
    for (const tex of this.ownedTextures) {
      if (tex.anisotropy !== level) {
        tex.anisotropy = level;
        tex.needsUpdate = true;
      }
    }
  }

  /** Simplifies aviation beacons and facade bump depth when running in Low quality. */
  setHighQuality(enabled: boolean): void {
    this.highQuality = enabled;
    if (this.beaconMesh) {
      this.beaconMesh.visible = enabled;
    }
    for (const mat of this.facadeMaterials) {
      mat.bumpScale = enabled ? 0.065 : 0.0;
    }
  }

  /** Gently pulses rooftop aviation obstruction beacons in High quality mode. */
  update(elapsedSeconds: number): void {
    if (!this.highQuality || !this.beaconMesh || !this.beaconMat) return;
    const pulse = Math.sin(elapsedSeconds * 2.8) > 0.35 ? 1.0 : 0.25;
    this.beaconMat.opacity = pulse;
    this.beaconMat.transparent = true;
    this.beaconMesh.visible = pulse > 0.5;
  }

  async loadOptionalGlbProps(urls: string[]): Promise<void> {
    if (urls.length === 0) return;
    const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
    const loader = new GLTFLoader();
    for (const url of urls) {
      const gltf = await loader.loadAsync(url);
      this.group.add(gltf.scene);
    }
  }

  dispose(): void {
    for (const geo of this.geometries) geo.dispose();
    for (const mat of this.materials) mat.dispose();
    for (const tex of this.ownedTextures) tex.dispose();
  }
}
