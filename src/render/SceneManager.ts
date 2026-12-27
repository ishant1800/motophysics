import * as THREE from 'three';
import type { TerrainData } from '../physics/TerrainBuilder.ts';
import type { BikeState } from '../physics/BikeController.ts';
import type { CheckpointState } from '../physics/PhysicsWorld.ts';
import { BikeMesh } from './BikeMesh.ts';
import { ParticlePool } from './ParticlePool.ts';

function createGroundTexture(repeatX: number, repeatZ: number): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#5a6d4b';
    ctx.fillRect(0, 0, size, size);

    // Subtle checker + grid lines for strong speed perception
    ctx.fillStyle = '#516343';
    ctx.fillRect(0, 0, size / 2, size / 2);
    ctx.fillRect(size / 2, size / 2, size / 2, size / 2);

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 2;
    ctx.strokeRect(0, 0, size, size);

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.04)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(size / 2, 0);
    ctx.lineTo(size / 2, size);
    ctx.moveTo(0, size / 2);
    ctx.lineTo(size, size / 2);
    ctx.stroke();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(repeatX, repeatZ);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

interface CheckpointArchVisual {
  id: number;
  material: THREE.MeshStandardMaterial;
}

export class SceneManager {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly renderer: THREE.WebGLRenderer;
  readonly bikeMesh = new BikeMesh();
  readonly particles = new ParticlePool();

  private readonly sunLight: THREE.DirectionalLight;
  private readonly checkpointArches: CheckpointArchVisual[] = [];
  private readonly cameraPos = new THREE.Vector3(0, 4.5, 9);
  private readonly cameraTarget = new THREE.Vector3(0, 1.2, -2);
  private readonly desiredCameraPos = new THREE.Vector3();
  private readonly desiredLookTarget = new THREE.Vector3();
  private readonly flatForward = new THREE.Vector3(0, 0, -1);
  private readonly bikeForward = new THREE.Vector3();

  private lastCheckpointIndex = -1;

  constructor(container: HTMLElement, terrain: TerrainData) {
    this.scene.background = new THREE.Color(0x8fbce0);
    this.scene.fog = new THREE.Fog(0x8fbce0, 120, 380);

    const width = Math.max(container.clientWidth, 1);
    const height = Math.max(container.clientHeight, 1);

    this.camera = new THREE.PerspectiveCamera(62, width / height, 0.1, 650);
    this.camera.position.copy(this.cameraPos);

    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(width, height);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    container.appendChild(this.renderer.domElement);

    // Lighting
    const hemi = new THREE.HemisphereLight(0xdceeff, 0x3b4436, 0.85);
    this.scene.add(hemi);

    this.sunLight = new THREE.DirectionalLight(0xfff5e0, 2.2);
    this.sunLight.position.set(28, 42, 24);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 5;
    this.sunLight.shadow.camera.far = 180;
    const d = 48;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0005;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.buildTerrain(terrain);
    this.scene.add(this.bikeMesh.group);
    this.scene.add(this.particles.mesh);

    window.addEventListener('resize', this.onResize);
  }

  private buildTerrain(terrain: TerrainData): void {
    const { boxes, meshes, course } = terrain;

    const hazardMat = new THREE.MeshStandardMaterial({
      color: 0xfacc15,
      roughness: 0.55,
      metalness: 0.08,
    });
    const laneMat = new THREE.MeshStandardMaterial({
      color: 0x8a6d4f,
      roughness: 0.95,
      metalness: 0.0,
    });

    // Build deck box visuals directly from the exact physics box definitions
    for (const box of boxes) {
      const fullW = box.halfExtents.x * 2;
      const fullH = box.halfExtents.y * 2;
      const fullL = box.halfExtents.z * 2;

      const geo = new THREE.BoxGeometry(fullW, fullH, fullL);
      const topMat = new THREE.MeshStandardMaterial({
        map: createGroundTexture(fullW / 6, fullL / 6),
        roughness: 0.92,
        metalness: 0.02,
      });
      const sideMat = new THREE.MeshStandardMaterial({
        color: 0x474139,
        roughness: 0.95,
        metalness: 0.0,
      });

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
        const laneGeo = new THREE.PlaneGeometry(laneW, fullL);
        laneGeo.rotateX(-Math.PI / 2);
        const lane = new THREE.Mesh(laneGeo, laneMat);
        lane.position.set(box.center.x, topY + 0.015, box.center.z);
        lane.receiveShadow = true;
        this.scene.add(lane);

        // Edge strips highlighting open chasm drops
        const stripGeo = new THREE.BoxGeometry(fullW, 0.08, 0.65);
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
      }
    }

    // Build whoops, ramps, and landing slopes directly from physics vertex/index buffers
    for (const meshData of meshes) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(meshData.vertices, 3));
      geo.setIndex(new THREE.BufferAttribute(meshData.indices, 1));
      geo.computeVertexNormals();

      const mat = new THREE.MeshStandardMaterial({
        color: meshData.color,
        roughness: 0.78,
        metalness: 0.05,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.scene.add(mesh);
    }

    // Build checkpoint arches from course definition
    const pillarGeo = new THREE.BoxGeometry(0.42, 6.2, 0.42);
    for (const cp of course.checkpoints) {
      if (!cp.showArch) continue;

      const span = Math.max(cp.halfWidth * 1.4, 12);
      const archMat = new THREE.MeshStandardMaterial({
        color: 0x94a3b8,
        roughness: 0.45,
        metalness: 0.25,
      });

      const leftPillar = new THREE.Mesh(pillarGeo, archMat);
      leftPillar.position.set(-span * 0.5, cp.deckY + 3.1, cp.triggerZ);
      leftPillar.castShadow = true;

      const rightPillar = leftPillar.clone();
      rightPillar.position.x = span * 0.5;

      const barGeo = new THREE.BoxGeometry(span + 0.42, 0.5, 0.45);
      const topBar = new THREE.Mesh(barGeo, archMat);
      topBar.position.set(0, cp.deckY + 6.2, cp.triggerZ);
      topBar.castShadow = true;

      this.scene.add(leftPillar, rightPillar, topBar);
      this.checkpointArches.push({ id: cp.id, material: archMat });
    }
  }

  private updateCheckpointVisuals(checkpointIndex: number): void {
    if (checkpointIndex === this.lastCheckpointIndex) return;
    this.lastCheckpointIndex = checkpointIndex;

    for (const arch of this.checkpointArches) {
      if (arch.id <= checkpointIndex) {
        arch.material.color.setHex(0x22c55e); // reached: green
      } else if (arch.id === checkpointIndex + 1) {
        arch.material.color.setHex(0xf97316); // next target: orange
      } else {
        arch.material.color.setHex(0x94a3b8); // future: slate
      }
    }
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
  ): void {
    this.bikeMesh.update(interpPos, interpQuat, bikeState);
    this.particles.update(frameDt);
    this.updateCheckpointVisuals(checkpointState.index);

    // Keep directional shadow frustum centered near the bike.
    this.sunLight.position.set(
      interpPos.x + 28,
      interpPos.y + 42,
      interpPos.z + 24,
    );
    this.sunLight.target.position.copy(interpPos);

    // Damped follow camera using flattened heading so flips/whips stay watchable.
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

    this.renderer.render(this.scene, this.camera);
  }

  private readonly onResize = (): void => {
    const parent = this.renderer.domElement.parentElement;
    if (!parent) return;
    const width = Math.max(parent.clientWidth, 1);
    const height = Math.max(parent.clientHeight, 1);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  };

  dispose(): void {
    window.removeEventListener('resize', this.onResize);
    this.particles.dispose();
    this.renderer.dispose();
  }
}
