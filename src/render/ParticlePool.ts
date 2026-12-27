import * as THREE from 'three';

const POOL_SIZE = 240;
const KIND_DUST = 0;
const KIND_SPARK = 1;

const DUST_COLOR = new THREE.Color(0xb8966e);
// HDR values (> 1.0) so UnrealBloomPass selectively blooms sparks without washing out dust.
const SPARK_COLOR_A = new THREE.Color().setRGB(2.6, 1.55, 0.35);
const SPARK_COLOR_B = new THREE.Color().setRGB(2.9, 0.72, 0.16);

/**
 * Zero-runtime-allocation particle pool rendered in a single InstancedMesh draw call.
 * Pre-allocates geometry, material, matrices, and typed attribute arrays up front.
 */
export class ParticlePool {
  readonly mesh: THREE.InstancedMesh;

  private readonly posX = new Float32Array(POOL_SIZE);
  private readonly posY = new Float32Array(POOL_SIZE);
  private readonly posZ = new Float32Array(POOL_SIZE);
  private readonly velX = new Float32Array(POOL_SIZE);
  private readonly velY = new Float32Array(POOL_SIZE);
  private readonly velZ = new Float32Array(POOL_SIZE);
  private readonly age = new Float32Array(POOL_SIZE);
  private readonly life = new Float32Array(POOL_SIZE);
  private readonly baseScale = new Float32Array(POOL_SIZE);
  private readonly kind = new Uint8Array(POOL_SIZE);
  private readonly active = new Uint8Array(POOL_SIZE);

  private readonly dummyMatrix = new THREE.Matrix4();
  private readonly dummyPos = new THREE.Vector3();
  private readonly dummyQuat = new THREE.Quaternion();
  private readonly dummyScale = new THREE.Vector3();
  private readonly zeroMatrix = new THREE.Matrix4().makeScale(0, 0, 0);

  private cursor = 0;
  private dirtyColor = false;
  private hasActive = false;

  constructor() {
    const geometry = new THREE.BoxGeometry(0.14, 0.14, 0.14);
    const material = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      toneMapped: false,
    });

    this.mesh = new THREE.InstancedMesh(geometry, material, POOL_SIZE);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;

    for (let i = 0; i < POOL_SIZE; i++) {
      this.mesh.setMatrixAt(i, this.zeroMatrix);
      this.mesh.setColorAt(i, DUST_COLOR);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) {
      this.mesh.instanceColor.needsUpdate = true;
    }
  }

  private allocateSlot(): number {
    for (let attempt = 0; attempt < POOL_SIZE; attempt++) {
      const idx = (this.cursor + attempt) % POOL_SIZE;
      if (this.active[idx] === 0) {
        this.cursor = (idx + 1) % POOL_SIZE;
        return idx;
      }
    }
    const idx = this.cursor;
    this.cursor = (this.cursor + 1) % POOL_SIZE;
    return idx;
  }

  spawnDust(x: number, y: number, z: number, count: number): void {
    for (let i = 0; i < count; i++) {
      const idx = this.allocateSlot();
      this.active[idx] = 1;
      this.kind[idx] = KIND_DUST;
      this.age[idx] = 0;
      this.life[idx] = 0.35 + Math.random() * 0.28;
      this.baseScale[idx] = 0.7 + Math.random() * 0.9;

      this.posX[idx] = x + (Math.random() - 0.5) * 0.25;
      this.posY[idx] = y + 0.08 + Math.random() * 0.08;
      this.posZ[idx] = z + (Math.random() - 0.5) * 0.25;

      this.velX[idx] = (Math.random() - 0.5) * 1.4;
      this.velY[idx] = 0.9 + Math.random() * 1.3;
      this.velZ[idx] = (Math.random() - 0.5) * 1.4;

      this.mesh.setColorAt(idx, DUST_COLOR);
      this.dirtyColor = true;
      this.hasActive = true;
    }
  }

  spawnSparks(x: number, y: number, z: number, count: number): void {
    for (let i = 0; i < count; i++) {
      const idx = this.allocateSlot();
      this.active[idx] = 1;
      this.kind[idx] = KIND_SPARK;
      this.age[idx] = 0;
      this.life[idx] = 0.25 + Math.random() * 0.25;
      this.baseScale[idx] = 0.45 + Math.random() * 0.45;

      this.posX[idx] = x + (Math.random() - 0.5) * 0.3;
      this.posY[idx] = y + 0.1 + Math.random() * 0.15;
      this.posZ[idx] = z + (Math.random() - 0.5) * 0.3;

      const angle = Math.random() * Math.PI * 2;
      const speed = 2.5 + Math.random() * 5.0;
      this.velX[idx] = Math.cos(angle) * speed;
      this.velY[idx] = 2.2 + Math.random() * 4.5;
      this.velZ[idx] = Math.sin(angle) * speed;

      this.mesh.setColorAt(idx, Math.random() < 0.5 ? SPARK_COLOR_A : SPARK_COLOR_B);
      this.dirtyColor = true;
      this.hasActive = true;
    }
  }

  update(dt: number): void {
    if (!this.hasActive) return;

    let anyAlive = false;
    for (let i = 0; i < POOL_SIZE; i++) {
      if (this.active[i] === 0) continue;

      this.age[i] += dt;
      if (this.age[i] >= this.life[i]) {
        this.active[i] = 0;
        this.mesh.setMatrixAt(i, this.zeroMatrix);
        continue;
      }

      anyAlive = true;
      const t = this.age[i] / this.life[i];

      if (this.kind[i] === KIND_DUST) {
        this.velY[i] += 0.4 * dt; // gentle rise
        this.velX[i] *= 0.96;
        this.velZ[i] *= 0.96;
        const s = this.baseScale[i] * (0.6 + 1.1 * (1 - t));
        this.dummyScale.set(s, s, s);
      } else {
        this.velY[i] -= 14.0 * dt; // crisp spark gravity
        const s = this.baseScale[i] * (1 - t);
        this.dummyScale.set(s, s * 1.4, s);
      }

      this.posX[i] += this.velX[i] * dt;
      this.posY[i] += this.velY[i] * dt;
      this.posZ[i] += this.velZ[i] * dt;

      this.dummyPos.set(this.posX[i], this.posY[i], this.posZ[i]);
      this.dummyMatrix.compose(this.dummyPos, this.dummyQuat, this.dummyScale);
      this.mesh.setMatrixAt(i, this.dummyMatrix);
    }

    this.hasActive = anyAlive;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.dirtyColor && this.mesh.instanceColor) {
      this.mesh.instanceColor.needsUpdate = true;
      this.dirtyColor = false;
    }
  }

  clear(): void {
    for (let i = 0; i < POOL_SIZE; i++) {
      this.active[i] = 0;
      this.mesh.setMatrixAt(i, this.zeroMatrix);
    }
    this.hasActive = false;
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    if (this.mesh.material instanceof THREE.Material) {
      this.mesh.material.dispose();
    }
  }
}
