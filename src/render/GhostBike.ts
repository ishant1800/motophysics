import * as THREE from 'three';
import type { InterpolatedGhostPose } from '../core/RaceManager.ts';
import type { SceneTheme } from './Theme.ts';

/**
 * Lightweight translucent ghost racer silhouette (no physics collider, no shadow casting).
 * Interpolates smoothly between 20 Hz Personal Best samples during RACING.
 */
export class GhostBike {
  readonly group = new THREE.Group();

  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly material: THREE.MeshBasicMaterial;
  private readonly qa = new THREE.Quaternion();
  private readonly qb = new THREE.Quaternion();

  constructor(theme: SceneTheme = 'neon') {
    const isNeon = theme === 'neon';
    this.material = new THREE.MeshBasicMaterial({
      color: isNeon ? 0x00f0ff : 0xffffff,
      transparent: true,
      opacity: isNeon ? 0.34 : 0.38,
      depthWrite: false,
      blending: isNeon ? THREE.AdditiveBlending : THREE.NormalBlending,
      toneMapped: !isNeon,
    });

    const addPart = (
      geo: THREE.BufferGeometry,
      x: number,
      y: number,
      z: number,
      rotX = 0,
    ): void => {
      this.geometries.push(geo);
      const mesh = new THREE.Mesh(geo, this.material);
      mesh.position.set(x, y, z);
      mesh.rotation.x = rotX;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      this.group.add(mesh);
    };

    // Minimal aerodynamic motorcycle + rider silhouette
    addPart(new THREE.BoxGeometry(0.32, 0.36, 0.9), 0, 0.04, 0);
    addPart(new THREE.BoxGeometry(0.28, 0.44, 0.22), 0, 0.48, 0.05, -0.26);
    addPart(new THREE.SphereGeometry(0.15, 10, 8), 0, 0.78, -0.05);

    const wheelGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.13, 14);
    wheelGeo.rotateZ(Math.PI / 2);
    this.geometries.push(wheelGeo);
    const frontWheel = new THREE.Mesh(wheelGeo, this.material);
    frontWheel.position.set(0, -0.52, -0.72);
    const rearWheel = new THREE.Mesh(wheelGeo, this.material);
    rearWheel.position.set(0, -0.52, 0.72);
    this.group.add(frontWheel, rearWheel);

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
    for (const geo of this.geometries) geo.dispose();
    this.material.dispose();
  }
}
