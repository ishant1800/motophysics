import * as THREE from 'three';
import type { TerrainData } from '../physics/TerrainBuilder.ts';
import type { BikeState } from '../physics/BikeController.ts';
import { BikeMesh } from './BikeMesh.ts';

function createGroundTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#5a6d4b';
    ctx.fillRect(0, 0, size, size);

    // Subtle dirt-track checker + grid lines for strong speed perception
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
  texture.repeat.set(36, 52);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export class SceneManager {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly renderer: THREE.WebGLRenderer;
  readonly bikeMesh = new BikeMesh();

  private readonly sunLight: THREE.DirectionalLight;
  private readonly cameraPos = new THREE.Vector3(0, 4.5, 9);
  private readonly cameraTarget = new THREE.Vector3(0, 1.2, -2);
  private readonly desiredCameraPos = new THREE.Vector3();
  private readonly desiredLookTarget = new THREE.Vector3();
  private readonly flatForward = new THREE.Vector3(0, 0, -1);
  private readonly bikeForward = new THREE.Vector3();

  constructor(container: HTMLElement, terrain: TerrainData) {
    this.scene.background = new THREE.Color(0x8fbce0);
    this.scene.fog = new THREE.Fog(0x8fbce0, 80, 260);

    const width = Math.max(container.clientWidth, 1);
    const height = Math.max(container.clientHeight, 1);

    this.camera = new THREE.PerspectiveCamera(62, width / height, 0.1, 450);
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
    const hemi = new THREE.HemisphereLight(0xdceeff, 0x4b5542, 0.85);
    this.scene.add(hemi);

    this.sunLight = new THREE.DirectionalLight(0xfff5e0, 2.2);
    this.sunLight.position.set(28, 42, 24);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 5;
    this.sunLight.shadow.camera.far = 140;
    const d = 38;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0005;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.buildTerrain(terrain);
    this.scene.add(this.bikeMesh.group);

    window.addEventListener('resize', this.onResize);
  }

  private buildTerrain(terrain: TerrainData): void {
    const { ground, ramps } = terrain;

    // Ground mesh matching top face at exact y = 0
    const groundGeo = new THREE.PlaneGeometry(
      ground.halfExtents.x * 2,
      ground.halfExtents.z * 2,
    );
    groundGeo.rotateX(-Math.PI / 2);

    const groundMat = new THREE.MeshStandardMaterial({
      map: createGroundTexture(),
      roughness: 0.92,
      metalness: 0.02,
    });
    const groundMesh = new THREE.Mesh(groundGeo, groundMat);
    groundMesh.position.set(ground.center.x, 0, ground.center.z);
    groundMesh.receiveShadow = true;
    this.scene.add(groundMesh);

    // Subtle dirt runway lane leading to the ramp for clear spatial sightline
    const laneGeo = new THREE.PlaneGeometry(10, 120);
    laneGeo.rotateX(-Math.PI / 2);
    const laneMat = new THREE.MeshStandardMaterial({
      color: 0x8a6d4f,
      roughness: 0.95,
      metalness: 0.0,
    });
    const lane = new THREE.Mesh(laneGeo, laneMat);
    lane.position.set(0, 0.015, -45);
    lane.receiveShadow = true;
    this.scene.add(lane);

    // Build ramp & landing slope meshes directly from physics vertex/index buffers
    for (const ramp of ramps) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(ramp.vertices, 3));
      geo.setIndex(new THREE.BufferAttribute(ramp.indices, 1));
      geo.computeVertexNormals();

      const mat = new THREE.MeshStandardMaterial({
        color: ramp.color,
        roughness: 0.78,
        metalness: 0.05,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.scene.add(mesh);
    }

    // Distance marker posts along the run-up for speed & sightline cues
    const postGeo = new THREE.BoxGeometry(0.25, 1.4, 0.25);
    const postMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.6 });
    const markerZs = [-12, -22, -32];
    for (const z of markerZs) {
      const left = new THREE.Mesh(postGeo, postMat);
      left.position.set(-5.6, 0.7, z);
      left.castShadow = true;
      const right = left.clone();
      right.position.x = 5.6;
      this.scene.add(left, right);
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
      .addScaledVector(this.flatForward, -7.8)
      .add(new THREE.Vector3(0, 3.1, 0));
    this.cameraTarget
      .copy(pos)
      .addScaledVector(this.flatForward, 4.0)
      .add(new THREE.Vector3(0, 0.7, 0));

    this.camera.position.copy(this.cameraPos);
    this.camera.lookAt(this.cameraTarget);
  }

  render(
    interpPos: THREE.Vector3,
    interpQuat: THREE.Quaternion,
    bikeState: BikeState,
    frameDt: number,
  ): void {
    this.bikeMesh.update(interpPos, interpQuat, bikeState);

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

    const followDist = 7.8 + Math.min(bikeState.speedMs * 0.08, 2.2);
    const followHeight = 3.1 + Math.min(bikeState.airtime * 0.25, 1.0);

    this.desiredCameraPos
      .copy(interpPos)
      .addScaledVector(this.flatForward, -followDist);
    this.desiredCameraPos.y = Math.max(interpPos.y + followHeight, 1.2);

    this.desiredLookTarget
      .copy(interpPos)
      .addScaledVector(this.flatForward, 4.0);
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
    this.renderer.dispose();
  }
}
