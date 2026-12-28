import * as THREE from 'three';
import type { InterpolatedGhostPose } from '../core/RaceManager.ts';
import { buildGhostLightCycleGeometry } from './BikeMesh.ts';
import type { SceneTheme } from './Theme.ts';

/**
 * Translucent ghost racer matching the Light-Cycle + Armored Rider silhouette
 * (no physics collider, no shadow casting, single merged draw call).
 */
export class GhostBike {
  readonly group = new THREE.Group();

  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.MeshBasicMaterial;
  private readonly qa = new THREE.Quaternion();
  private readonly qb = new THREE.Quaternion();

  constructor(theme: SceneTheme = 'neon') {
    const isNeon = theme === 'neon';
    this.material = new THREE.MeshBasicMaterial({
      color: isNeon ? 0x00f0ff : 0xf59e0b,
      transparent: true,
      opacity: isNeon ? 0.28 : 0.32,
      depthWrite: false,
      blending: isNeon ? THREE.AdditiveBlending : THREE.NormalBlending,
      toneMapped: !isNeon,
    });

    this.geometry = buildGhostLightCycleGeometry();
    const mesh = new THREE.Mesh(this.geometry, this.material);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    this.group.add(mesh);

    this.group.visible = false;
  }

  update(pose: InterpolatedGhostPose | null): void {
    if (!pose) {
      this.group.visible = false;
      return;
    }

    this.group.visible = true;
    this.group.position.set(pose.px, pose.py, pose.pz);
    this.qa.set(pose.qax, pose.qay, pose.qaz, pose.qaw);
    this.qb.set(pose.qbx, pose.qby, pose.qbz, pose.qbw);
    this.group.quaternion.copy(this.qa).slerp(this.qb, pose.alpha);
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
