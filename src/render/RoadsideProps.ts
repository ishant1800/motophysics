import * as THREE from 'three';
import type { TerrainData } from '../physics/TerrainBuilder.ts';
import type { ProceduralTextureLibrary } from './ProceduralTextures.ts';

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

/**
 * Injects warm back-lighting / wrap-scattering leaf translucency on foliage cards
 * so sunlight glows naturally through leaves when viewed against the sun.
 */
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

/** Creates a displaced boulder geometry with multi-octave noise & base vertex AO. */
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
  mat: THREE.MeshStandardMaterial,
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

/**
 * Self-contained roadside environment props rendered via InstancedMesh batches
 * (only 5 draw calls per pass instead of ~250!) strictly along the outer deck margins.
 */
export class RoadsideProps {
  readonly group = new THREE.Group();
  readonly materials: THREE.MeshStandardMaterial[] = [];

  private readonly geometries: THREE.BufferGeometry[] = [];

  constructor(
    terrain: TerrainData,
    textures: ProceduralTextureLibrary,
    sunDir: THREE.Vector3,
    setupShadowMaterial: (mat: THREE.MeshStandardMaterial) => void,
  ) {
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

    // Register with CSM first, then chain leaf translucency onto leafMat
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
          dummy.position.set(side * (halfW - 0.85), topY + 0.36, z);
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
          const x = side * xOffset;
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

  /**
   * Optional hook for loading local CC0 `.glb` scans dropped into `public/assets/`.
   * Not called while no local `.glb` files exist so startup stays zero-network & offline-ready.
   */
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
  }
}
