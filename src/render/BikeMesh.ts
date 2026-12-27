import * as THREE from 'three';
import { BIKE_CONFIG, type BikeState } from '../physics/BikeController.ts';

function createTireWithSpokes(radius: number, width: number): THREE.Group {
  const wheelGroup = new THREE.Group();

  const tireGeo = new THREE.CylinderGeometry(radius, radius, width, 24);
  tireGeo.rotateZ(Math.PI / 2);
  const tireMat = new THREE.MeshStandardMaterial({
    color: 0x1e2126,
    roughness: 0.9,
    metalness: 0.05,
  });
  const tire = new THREE.Mesh(tireGeo, tireMat);
  tire.castShadow = true;
  tire.receiveShadow = true;
  wheelGroup.add(tire);

  const rimGeo = new THREE.CylinderGeometry(radius * 0.62, radius * 0.62, width + 0.015, 16);
  rimGeo.rotateZ(Math.PI / 2);
  const rimMat = new THREE.MeshStandardMaterial({
    color: 0xc9d1dc,
    roughness: 0.35,
    metalness: 0.75,
  });
  wheelGroup.add(new THREE.Mesh(rimGeo, rimMat));

  // Crossbar spoke marker so wheel spin is immediately legible.
  const spokeGeo = new THREE.BoxGeometry(width + 0.03, radius * 1.15, 0.045);
  const spokeMat = new THREE.MeshStandardMaterial({
    color: 0xf97316,
    roughness: 0.4,
    metalness: 0.3,
  });
  const spokeA = new THREE.Mesh(spokeGeo, spokeMat);
  const spokeB = new THREE.Mesh(spokeGeo, spokeMat);
  spokeB.rotation.x = Math.PI / 2;
  wheelGroup.add(spokeA, spokeB);

  return wheelGroup;
}

export class BikeMesh {
  readonly group = new THREE.Group();

  private readonly frontForkPivot = new THREE.Group();
  private readonly frontWheelMount = new THREE.Group();
  private readonly frontWheelSpin: THREE.Group;
  private readonly rearWheelMount = new THREE.Group();
  private readonly rearWheelSpin: THREE.Group;

  constructor() {
    const cfg = BIKE_CONFIG;

    const frameMat = new THREE.MeshStandardMaterial({
      color: 0x262b33,
      roughness: 0.55,
      metalness: 0.45,
    });
    const plasticMat = new THREE.MeshStandardMaterial({
      color: 0xf97316,
      roughness: 0.38,
      metalness: 0.12,
    });
    const accentMat = new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      roughness: 0.42,
      metalness: 0.1,
    });
    const metalMat = new THREE.MeshStandardMaterial({
      color: 0xd1d5db,
      roughness: 0.25,
      metalness: 0.85,
    });
    const seatMat = new THREE.MeshStandardMaterial({
      color: 0x15171c,
      roughness: 0.92,
      metalness: 0.0,
    });

    // Main chassis block (matches visual proportions cleanly inside collision hull)
    const engineBlock = new THREE.Mesh(
      new THREE.BoxGeometry(0.32, 0.36, 0.62),
      frameMat,
    );
    engineBlock.position.set(0, -0.06, 0.04);
    engineBlock.castShadow = true;
    engineBlock.receiveShadow = true;
    this.group.add(engineBlock);

    // Fuel tank + shrouds
    const tank = new THREE.Mesh(
      new THREE.BoxGeometry(0.38, 0.24, 0.56),
      plasticMat,
    );
    tank.position.set(0, 0.18, -0.22);
    tank.rotation.x = -0.18;
    tank.castShadow = true;
    this.group.add(tank);

    // Seat
    const seat = new THREE.Mesh(
      new THREE.BoxGeometry(0.24, 0.1, 0.64),
      seatMat,
    );
    seat.position.set(0, 0.22, 0.24);
    seat.castShadow = true;
    this.group.add(seat);

    // Front fender (mounted to chassis nose)
    const frontFender = new THREE.Mesh(
      new THREE.BoxGeometry(0.18, 0.045, 0.44),
      plasticMat,
    );
    frontFender.position.set(0, 0.14, -0.78);
    frontFender.rotation.x = 0.22;
    frontFender.castShadow = true;
    this.group.add(frontFender);

    // Rear fender / tail
    const rearFender = new THREE.Mesh(
      new THREE.BoxGeometry(0.18, 0.045, 0.46),
      accentMat,
    );
    rearFender.position.set(0, 0.24, 0.72);
    rearFender.rotation.x = 0.25;
    rearFender.castShadow = true;
    this.group.add(rearFender);

    // Exhaust muffler (right side)
    const exhaustGeo = new THREE.CylinderGeometry(0.045, 0.055, 0.54, 12);
    exhaustGeo.rotateX(Math.PI / 2);
    const exhaust = new THREE.Mesh(exhaustGeo, metalMat);
    exhaust.position.set(0.18, 0.12, 0.58);
    exhaust.rotation.x = 0.18;
    exhaust.castShadow = true;
    this.group.add(exhaust);

    // Headlight / number plate (front indicator for clear -Z orientation)
    const numberPlate = new THREE.Mesh(
      new THREE.BoxGeometry(0.28, 0.26, 0.05),
      accentMat,
    );
    numberPlate.position.set(0, 0.34, -0.58);
    numberPlate.rotation.x = -0.22;
    numberPlate.castShadow = true;
    this.group.add(numberPlate);

    // Simple rider torso + helmet silhouette for orientation readability
    const riderTorso = new THREE.Mesh(
      new THREE.BoxGeometry(0.32, 0.44, 0.22),
      new THREE.MeshStandardMaterial({ color: 0x0ea5e9, roughness: 0.65 }),
    );
    riderTorso.position.set(0, 0.48, 0.05);
    riderTorso.rotation.x = -0.26;
    riderTorso.castShadow = true;
    this.group.add(riderTorso);

    const helmet = new THREE.Mesh(
      new THREE.SphereGeometry(0.15, 16, 12),
      accentMat,
    );
    helmet.position.set(0, 0.78, -0.05);
    helmet.castShadow = true;
    this.group.add(helmet);

    const visor = new THREE.Mesh(
      new THREE.BoxGeometry(0.2, 0.07, 0.08),
      new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.2, metalness: 0.8 }),
    );
    visor.position.set(0, 0.78, -0.17);
    this.group.add(visor);

    // Front steering pivot (rotates around local Y for steering visual)
    this.frontForkPivot.position.set(
      cfg.frontMountLocal.x,
      cfg.frontMountLocal.y,
      cfg.frontMountLocal.z,
    );
    this.group.add(this.frontForkPivot);

    // Handlebars attached to steering pivot
    const barGeo = new THREE.CylinderGeometry(0.022, 0.022, 0.76, 10);
    barGeo.rotateZ(Math.PI / 2);
    const handlebar = new THREE.Mesh(barGeo, metalMat);
    handlebar.position.set(0, 0.52, 0.16);
    handlebar.castShadow = true;
    this.frontForkPivot.add(handlebar);

    // Upper fork tubes
    const forkTubeGeo = new THREE.CylinderGeometry(0.028, 0.028, 0.56, 10);
    const leftFork = new THREE.Mesh(forkTubeGeo, metalMat);
    leftFork.position.set(-0.12, 0.14, 0.04);
    leftFork.rotation.x = -0.22;
    leftFork.castShadow = true;
    const rightFork = leftFork.clone();
    rightFork.position.x = 0.12;
    this.frontForkPivot.add(leftFork, rightFork);

    // Front wheel mount moves along Y with suspension travel
    this.frontWheelMount.position.set(0, -cfg.restLength, 0);
    this.frontWheelSpin = createTireWithSpokes(cfg.wheelRadius, 0.12);
    this.frontWheelMount.add(this.frontWheelSpin);
    this.frontForkPivot.add(this.frontWheelMount);

    // Rear swingarm / shock visual
    const shockGeo = new THREE.CylinderGeometry(0.032, 0.032, 0.42, 10);
    const rearShock = new THREE.Mesh(shockGeo, plasticMat);
    rearShock.position.set(0, 0.02, 0.42);
    rearShock.rotation.x = 0.52;
    this.group.add(rearShock);

    // Rear wheel mount moves along Y with suspension travel
    this.rearWheelMount.position.set(
      cfg.rearMountLocal.x,
      cfg.rearMountLocal.y - cfg.restLength,
      cfg.rearMountLocal.z,
    );
    this.rearWheelSpin = createTireWithSpokes(cfg.wheelRadius, 0.15);
    this.rearWheelMount.add(this.rearWheelSpin);
    this.group.add(this.rearWheelMount);
  }

  update(
    pos: THREE.Vector3,
    quat: THREE.Quaternion,
    state: BikeState,
  ): void {
    this.group.position.copy(pos);
    this.group.quaternion.copy(quat);

    // Animate steering fork angle (+steer = left turn around +Y).
    this.frontForkPivot.rotation.y = state.steerAngle;

    // Animate suspension compression (wheels travel vertically relative to mount).
    this.frontWheelMount.position.y = -state.front.currentLength;
    this.rearWheelMount.position.y =
      BIKE_CONFIG.rearMountLocal.y - state.rear.currentLength;

    // Animate wheel spin (forward along -Z is negative rotation about +X).
    this.frontWheelSpin.rotation.x = -state.wheelSpinAngle;
    this.rearWheelSpin.rotation.x = -state.wheelSpinAngle;
  }
}
