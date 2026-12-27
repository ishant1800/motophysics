import * as THREE from 'three';
import { BIKE_CONFIG, type BikeState } from '../physics/BikeController.ts';
import type { ProceduralTextureLibrary } from './ProceduralTextures.ts';
import { chainOnBeforeCompile } from './RoadsideProps.ts';

export interface SurfaceShaderOptions {
  sssTintHex?: number;
  sssStrength?: number;
  rimTintHex?: number;
  rimStrength?: number;
  rimPower?: number;
}

/**
 * Safely chains optional wrap-lighting SSS and view-dependent Fresnel rim lighting
 * onto a MeshStandardMaterial / MeshPhysicalMaterial without clobbering CSM hooks.
 */
export function applySurfaceShader(
  material: THREE.MeshStandardMaterial,
  sunDir: THREE.Vector3,
  options: SurfaceShaderOptions,
): void {
  const sssStrength = options.sssStrength ?? 0;
  const sssColor = new THREE.Color(options.sssTintHex ?? 0xffe4c4);
  const rimStrength = options.rimStrength ?? 0;
  const rimColor = new THREE.Color(options.rimTintHex ?? 0xdbeafe);
  const rimPower = options.rimPower ?? 2.8;

  chainOnBeforeCompile(
    material,
    (shader) => {
      shader.uniforms.uSurfSunDir = { value: sunDir };
      shader.uniforms.uSssColor = { value: sssColor };
      shader.uniforms.uSssStrength = { value: sssStrength };
      shader.uniforms.uRimColor = { value: rimColor };
      shader.uniforms.uRimStrength = { value: rimStrength };
      shader.uniforms.uRimPower = { value: rimPower };

      shader.fragmentShader =
        `uniform vec3 uSurfSunDir;
uniform vec3 uSssColor;
uniform float uSssStrength;
uniform vec3 uRimColor;
uniform float uRimStrength;
uniform float uRimPower;
` + shader.fragmentShader;

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        {
          vec3 surfViewDir = normalize( vViewPosition );
          vec3 surfLightView = normalize( ( viewMatrix * vec4( uSurfSunDir, 0.0 ) ).xyz );
          if ( uSssStrength > 0.0 ) {
            float wrap = clamp( ( dot( normal, surfLightView ) + 0.45 ) / 1.45, 0.0, 1.0 );
            float backTrans = pow( clamp( dot( surfViewDir, -surfLightView ), 0.0, 1.0 ), 2.2 );
            reflectedLight.directDiffuse += diffuseColor.rgb * uSssColor * ( wrap * 0.14 + backTrans * 0.32 ) * uSssStrength;
          }
          if ( uRimStrength > 0.0 ) {
            float fresnel = pow( clamp( 1.0 - max( dot( normalize( normal ), surfViewDir ), 0.0 ), 0.0, 1.0 ), uRimPower );
            float sunBias = 0.45 + 0.55 * clamp( dot( normal, surfLightView ) * 0.5 + 0.5, 0.0, 1.0 );
            reflectedLight.directSpecular += uRimColor * fresnel * sunBias * uRimStrength;
          }
        }`,
      );
    },
    `surf-${options.sssTintHex ?? 0}-${sssStrength}-${options.rimTintHex ?? 0}-${rimStrength}-${rimPower}`,
  );
}

function createTireWithSpokes(
  radius: number,
  width: number,
  textures: ProceduralTextureLibrary,
  envMaterials: THREE.MeshStandardMaterial[],
  setupShadowMaterial: (mat: THREE.MeshStandardMaterial) => void,
): THREE.Group {
  const wheelGroup = new THREE.Group();

  const tireGeo = new THREE.CylinderGeometry(radius, radius, width, 24);
  tireGeo.rotateZ(Math.PI / 2);
  const tireMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.tire.map,
    normalMap: textures.tire.normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: textures.tire.roughnessMap,
    roughness: 1.0,
    metalness: 0.04,
  });
  setupShadowMaterial(tireMat);
  const tire = new THREE.Mesh(tireGeo, tireMat);
  tire.castShadow = true;
  tire.receiveShadow = true;
  wheelGroup.add(tire);

  const rimGeo = new THREE.CylinderGeometry(radius * 0.62, radius * 0.62, width + 0.015, 16);
  rimGeo.rotateZ(Math.PI / 2);
  const rimMat = new THREE.MeshStandardMaterial({
    color: 0xd7dde6,
    map: textures.metal.map,
    normalMap: textures.metal.normalMap,
    normalScale: new THREE.Vector2(0.35, 0.35),
    roughnessMap: textures.metal.roughnessMap,
    roughness: 1.0,
    metalness: 0.92,
    envMapIntensity: 1.25,
  });
  setupShadowMaterial(rimMat);
  envMaterials.push(rimMat);
  wheelGroup.add(new THREE.Mesh(rimGeo, rimMat));

  const spokeGeo = new THREE.BoxGeometry(width + 0.03, radius * 1.15, 0.045);
  const spokeMat = new THREE.MeshStandardMaterial({
    color: 0xf97316,
    roughness: 0.34,
    metalness: 0.3,
  });
  setupShadowMaterial(spokeMat);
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
  private readonly reflectiveMaterials: THREE.MeshStandardMaterial[] = [];

  constructor(
    textures: ProceduralTextureLibrary,
    sunDir: THREE.Vector3,
    setupShadowMaterial: (mat: THREE.MeshStandardMaterial) => void,
  ) {
    const cfg = BIKE_CONFIG;

    const frameMat = new THREE.MeshStandardMaterial({
      color: 0x2a303a,
      normalMap: textures.metal.normalMap,
      normalScale: new THREE.Vector2(0.25, 0.25),
      roughnessMap: textures.metal.roughnessMap,
      roughness: 0.72,
      metalness: 0.55,
      envMapIntensity: 0.75,
    });
    setupShadowMaterial(frameMat);
    applySurfaceShader(frameMat, sunDir, {
      rimTintHex: 0xbadcff,
      rimStrength: 0.55,
      rimPower: 2.6,
    });

    // Clearcoat metallic flake fairing paint (MeshPhysicalMaterial, NO transmission)
    const plasticMat = new THREE.MeshPhysicalMaterial({
      color: 0xf97316,
      roughness: 0.28,
      metalness: 0.35,
      clearcoat: 1.0,
      clearcoatRoughness: 0.08,
      clearcoatNormalMap: textures.flakeNormal,
      clearcoatNormalScale: new THREE.Vector2(0.28, 0.28),
      envMapIntensity: 1.35,
    });
    setupShadowMaterial(plasticMat);
    applySurfaceShader(plasticMat, sunDir, {
      sssTintHex: 0xffa65c,
      sssStrength: 0.65,
      rimTintHex: 0xffe8c2,
      rimStrength: 0.65,
      rimPower: 2.5,
    });

    // Clearcoat flake white plastics / helmet
    const accentMat = new THREE.MeshPhysicalMaterial({
      color: 0xf8fafc,
      roughness: 0.26,
      metalness: 0.18,
      clearcoat: 1.0,
      clearcoatRoughness: 0.08,
      clearcoatNormalMap: textures.flakeNormal,
      clearcoatNormalScale: new THREE.Vector2(0.22, 0.22),
      envMapIntensity: 1.3,
    });
    setupShadowMaterial(accentMat);
    applySurfaceShader(accentMat, sunDir, {
      sssTintHex: 0xfff3dc,
      sssStrength: 0.45,
      rimTintHex: 0xe0f2fe,
      rimStrength: 0.7,
      rimPower: 2.4,
    });

    const metalMat = new THREE.MeshStandardMaterial({
      color: 0xd9dee6,
      map: textures.metal.map,
      normalMap: textures.metal.normalMap,
      normalScale: new THREE.Vector2(0.4, 0.4),
      roughnessMap: textures.metal.roughnessMap,
      roughness: 1.0,
      metalness: 0.94,
      envMapIntensity: 1.45,
    });
    setupShadowMaterial(metalMat);
    applySurfaceShader(metalMat, sunDir, {
      rimTintHex: 0xeef6ff,
      rimStrength: 0.5,
      rimPower: 3.0,
    });

    const seatMat = new THREE.MeshStandardMaterial({
      color: 0x16191f,
      normalMap: textures.tire.normalMap,
      normalScale: new THREE.Vector2(0.2, 0.2),
      roughness: 0.9,
      metalness: 0.0,
    });
    setupShadowMaterial(seatMat);

    const jerseyMat = new THREE.MeshStandardMaterial({
      color: 0x0ea5e9,
      roughness: 0.62,
      metalness: 0.04,
    });
    setupShadowMaterial(jerseyMat);
    applySurfaceShader(jerseyMat, sunDir, {
      sssTintHex: 0x7dd3fc,
      sssStrength: 0.65,
      rimTintHex: 0xbae6fd,
      rimStrength: 0.85,
      rimPower: 2.3,
    });

    const visorMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      roughness: 0.08,
      metalness: 0.92,
      envMapIntensity: 1.5,
    });
    setupShadowMaterial(visorMat);

    this.reflectiveMaterials.push(frameMat, plasticMat, accentMat, metalMat, visorMat);

    // Main chassis block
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
    tank.receiveShadow = true;
    this.group.add(tank);

    // Seat
    const seat = new THREE.Mesh(
      new THREE.BoxGeometry(0.24, 0.1, 0.64),
      seatMat,
    );
    seat.position.set(0, 0.22, 0.24);
    seat.castShadow = true;
    seat.receiveShadow = true;
    this.group.add(seat);

    // Front fender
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
    rearFender.receiveShadow = true;
    this.group.add(rearFender);

    // Selective-bloom taillight strip on the rear tail
    const tailLightMat = new THREE.MeshStandardMaterial({
      color: 0xff4040,
      emissive: new THREE.Color(0xff2424),
      emissiveIntensity: 3.1,
      roughness: 0.2,
      toneMapped: false,
    });
    const tailLight = new THREE.Mesh(
      new THREE.BoxGeometry(0.14, 0.04, 0.04),
      tailLightMat,
    );
    tailLight.position.set(0, 0.19, 0.94);
    this.group.add(tailLight);

    // Exhaust muffler (reflective brushed metal)
    const exhaustGeo = new THREE.CylinderGeometry(0.045, 0.055, 0.54, 12);
    exhaustGeo.rotateX(Math.PI / 2);
    const exhaust = new THREE.Mesh(exhaustGeo, metalMat);
    exhaust.position.set(0.18, 0.12, 0.58);
    exhaust.rotation.x = 0.18;
    exhaust.castShadow = true;
    this.group.add(exhaust);

    // Headlight / number plate
    const numberPlate = new THREE.Mesh(
      new THREE.BoxGeometry(0.28, 0.26, 0.05),
      accentMat,
    );
    numberPlate.position.set(0, 0.34, -0.58);
    numberPlate.rotation.x = -0.22;
    numberPlate.castShadow = true;
    this.group.add(numberPlate);

    // Selective-bloom headlight lens on front of number plate
    const headLightMat = new THREE.MeshStandardMaterial({
      color: 0xfff8e1,
      emissive: new THREE.Color(0xffefb8),
      emissiveIntensity: 3.4,
      roughness: 0.15,
      toneMapped: false,
    });
    const headLight = new THREE.Mesh(
      new THREE.BoxGeometry(0.16, 0.09, 0.03),
      headLightMat,
    );
    headLight.position.set(0, 0.34, -0.61);
    headLight.rotation.x = -0.22;
    this.group.add(headLight);

    // Rider torso + helmet
    const riderTorso = new THREE.Mesh(
      new THREE.BoxGeometry(0.32, 0.44, 0.22),
      jerseyMat,
    );
    riderTorso.position.set(0, 0.48, 0.05);
    riderTorso.rotation.x = -0.26;
    riderTorso.castShadow = true;
    riderTorso.receiveShadow = true;
    this.group.add(riderTorso);

    const helmet = new THREE.Mesh(
      new THREE.SphereGeometry(0.15, 16, 12),
      accentMat,
    );
    helmet.position.set(0, 0.78, -0.05);
    helmet.castShadow = true;
    helmet.receiveShadow = true;
    this.group.add(helmet);

    const visor = new THREE.Mesh(
      new THREE.BoxGeometry(0.2, 0.07, 0.08),
      visorMat,
    );
    visor.position.set(0, 0.78, -0.17);
    this.group.add(visor);

    // Front steering pivot
    this.frontForkPivot.position.set(
      cfg.frontMountLocal.x,
      cfg.frontMountLocal.y,
      cfg.frontMountLocal.z,
    );
    this.group.add(this.frontForkPivot);

    // Handlebars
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

    // Front wheel mount
    this.frontWheelMount.position.set(0, -cfg.restLength, 0);
    this.frontWheelSpin = createTireWithSpokes(
      cfg.wheelRadius,
      0.12,
      textures,
      this.reflectiveMaterials,
      setupShadowMaterial,
    );
    this.frontWheelMount.add(this.frontWheelSpin);
    this.frontForkPivot.add(this.frontWheelMount);

    // Rear shock
    const shockGeo = new THREE.CylinderGeometry(0.032, 0.032, 0.42, 10);
    const rearShock = new THREE.Mesh(shockGeo, plasticMat);
    rearShock.position.set(0, 0.02, 0.42);
    rearShock.rotation.x = 0.52;
    this.group.add(rearShock);

    // Rear wheel mount
    this.rearWheelMount.position.set(
      cfg.rearMountLocal.x,
      cfg.rearMountLocal.y - cfg.restLength,
      cfg.rearMountLocal.z,
    );
    this.rearWheelSpin = createTireWithSpokes(
      cfg.wheelRadius,
      0.15,
      textures,
      this.reflectiveMaterials,
      setupShadowMaterial,
    );
    this.rearWheelMount.add(this.rearWheelSpin);
    this.group.add(this.rearWheelMount);
  }

  setEnvironmentMap(envMap: THREE.Texture | null): void {
    for (const mat of this.reflectiveMaterials) {
      if (mat.envMap !== envMap) {
        mat.envMap = envMap;
        mat.needsUpdate = true;
      }
    }
  }

  update(
    pos: THREE.Vector3,
    quat: THREE.Quaternion,
    state: BikeState,
  ): void {
    this.group.position.copy(pos);
    this.group.quaternion.copy(quat);

    this.frontForkPivot.rotation.y = state.steerAngle;
    this.frontWheelMount.position.y = -state.front.currentLength;
    this.rearWheelMount.position.y =
      BIKE_CONFIG.rearMountLocal.y - state.rear.currentLength;

    this.frontWheelSpin.rotation.x = -state.wheelSpinAngle;
    this.rearWheelSpin.rotation.x = -state.wheelSpinAngle;
  }
}
