import * as THREE from 'three';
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

    // Place a billboard roughly every 55m along solid deck spans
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
 * Self-contained roadside environment props rendered via InstancedMesh batches
 * strictly outside physics colliders. Supports both `day` and `neon` themes.
 */
export class RoadsideProps {
  readonly group = new THREE.Group();
  readonly materials: THREE.Material[] = [];

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly ownedTextures: THREE.Texture[] = [];

  constructor(
    terrain: TerrainData,
    textures: ProceduralTextureLibrary,
    sunDir: THREE.Vector3,
    setupShadowMaterial: (mat: THREE.MeshStandardMaterial) => void,
    theme: SceneTheme = 'day',
  ) {
    if (theme === 'neon') {
      this.buildNeonCity(terrain, textures, setupShadowMaterial);
    } else {
      this.buildDayProps(terrain, textures, sunDir, setupShadowMaterial);
    }
  }

  private buildNeonCity(
    terrain: TerrainData,
    textures: ProceduralTextureLibrary,
    setupShadowMaterial: (mat: THREE.MeshStandardMaterial) => void,
  ): void {
    // 1. Batched cyberpunk skyscraper skyline flanking the entire track
    const towerGeo = new THREE.BoxGeometry(1, 1, 1);
    const roofTrimGeo = new THREE.BoxGeometry(1.03, 1.0, 1.03);
    this.geometries.push(towerGeo, roofTrimGeo);

    const towerMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: textures.buildingWindows.map,
      emissive: new THREE.Color(0xffffff),
      emissiveMap: textures.buildingWindows.emissiveMap,
      emissiveIntensity: 0.62,
      roughness: 0.35,
      metalness: 0.65,
    });
    const roofCyanMat = new THREE.MeshStandardMaterial({
      color: 0x00f0ff,
      emissive: new THREE.Color(0x00f0ff),
      emissiveIntensity: 2.1,
      roughness: 0.25,
      toneMapped: false,
    });
    const roofMagMat = new THREE.MeshStandardMaterial({
      color: 0xff2a9d,
      emissive: new THREE.Color(0xff2a9d),
      emissiveIntensity: 2.0,
      roughness: 0.25,
      toneMapped: false,
    });
    this.materials.push(towerMat, roofCyanMat, roofMagMat);

    const towerMatrices: THREE.Matrix4[] = [];
    const cyanRoofMatrices: THREE.Matrix4[] = [];
    const magRoofMatrices: THREE.Matrix4[] = [];
    const dummy = new THREE.Object3D();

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

    let seed = 42;
    for (let z = maxCourseZ + 14; z >= minCourseZ - 45; z -= 26) {
      for (const side of [-1, 1]) {
        const layers = 2;
        for (let layer = 0; layer < layers; layer++) {
          const dist = (layer === 0 ? 44 : 74) + pseudoRand(seed++) * 20;
          const w = 13 + pseudoRand(seed++) * 14;
          const d = 13 + pseudoRand(seed++) * 14;
          const h = (layer === 0 ? 32 : 52) + maxDeckTopY * 0.85 + pseudoRand(seed++) * 48;
          const x = courseCenterX + side * dist;
          const zOff = (pseudoRand(seed++) - 0.5) * 14;
          const baseY = -12;

          dummy.position.set(x, baseY + h * 0.5, z + zOff);
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(w, h, d);
          dummy.updateMatrix();
          towerMatrices.push(dummy.matrix.clone());

          dummy.position.set(x, baseY + h + 0.45, z + zOff);
          dummy.scale.set(w, 0.9, d);
          dummy.updateMatrix();
          if ((Math.round(seed) + layer) % 2 === 0) {
            cyanRoofMatrices.push(dummy.matrix.clone());
          } else {
            magRoofMatrices.push(dummy.matrix.clone());
          }
        }
      }
    }

    if (towerMatrices.length > 0) {
      this.group.add(buildInstancedMesh(towerGeo, towerMat, towerMatrices, false, false));
    }
    if (cyanRoofMatrices.length > 0) {
      this.group.add(buildInstancedMesh(roofTrimGeo, roofCyanMat, cyanRoofMatrices, false, false));
    }
    if (magRoofMatrices.length > 0) {
      this.group.add(buildInstancedMesh(roofTrimGeo, roofMagMat, magRoofMatrices, false, false));
    }

    // 2. Sleek neon guardrails & light tubes along every solid deck shoulder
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

    // 3. Elevated original-text glowing neon billboards flanking the track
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
