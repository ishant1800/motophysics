import * as THREE from 'three';
import { BIKE_CONFIG, type BikeState } from '../physics/BikeController.ts';
import type { ProceduralTextureLibrary } from './ProceduralTextures.ts';
import { chainOnBeforeCompile } from './RoadsideProps.ts';
import type { SceneTheme } from './Theme.ts';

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
            float backTrans = pow( max( dot( surfViewDir, -surfLightView ), 0.0001 ), 2.2 );
            reflectedLight.directDiffuse += diffuseColor.rgb * uSssColor * ( wrap * 0.14 + backTrans * 0.32 ) * uSssStrength;
          }
          if ( uRimStrength > 0.0 ) {
            float fresnel = pow( max( 1.0 - max( dot( normalize( normal ), surfViewDir ), 0.0 ), 0.0001 ), uRimPower );
            float sunBias = 0.45 + 0.55 * clamp( dot( normal, surfLightView ) * 0.5 + 0.5, 0.0, 1.0 );
            reflectedLight.directSpecular += uRimColor * fresnel * sunBias * uRimStrength;
          }
        }`,
      );
    },
    `surf-${options.sssTintHex ?? 0}-${sssStrength}-${options.rimTintHex ?? 0}-${rimStrength}-${rimPower}`,
  );
}

interface JetFlameVisual {
  outer: THREE.Mesh;
  inner: THREE.Mesh;
}

function createTireWithSpokes(
  radius: number,
  width: number,
  textures: ProceduralTextureLibrary,
  envMaterials: THREE.MeshStandardMaterial[],
  setupShadowMaterial: (mat: THREE.MeshStandardMaterial) => void,
  ownedGeometries: THREE.BufferGeometry[],
  ownedMaterials: THREE.Material[],
  isNeon: boolean,
): THREE.Group {
  const wheelGroup = new THREE.Group();

  const tireGeo = new THREE.CylinderGeometry(radius, radius, width, 24);
  tireGeo.rotateZ(Math.PI / 2);
  ownedGeometries.push(tireGeo);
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
  ownedMaterials.push(tireMat);
  const tire = new THREE.Mesh(tireGeo, tireMat);
  tire.castShadow = true;
  tire.receiveShadow = true;
  wheelGroup.add(tire);

  const rimGeo = new THREE.CylinderGeometry(radius * 0.62, radius * 0.62, width + 0.015, 16);
  rimGeo.rotateZ(Math.PI / 2);
  ownedGeometries.push(rimGeo);
  const rimMat = new THREE.MeshStandardMaterial({
    color: isNeon ? 0x1e293b : 0xd7dde6,
    map: textures.metal.map,
    normalMap: textures.metal.normalMap,
    normalScale: new THREE.Vector2(0.35, 0.35),
    roughnessMap: textures.metal.roughnessMap,
    roughness: 1.0,
    metalness: 0.92,
    envMapIntensity: 1.25,
  });
  setupShadowMaterial(rimMat);
  ownedMaterials.push(rimMat);
  envMaterials.push(rimMat);
  wheelGroup.add(new THREE.Mesh(rimGeo, rimMat));

  // Neon rim ring strip for electric wheel glow in neon theme
  if (isNeon) {
    const ringGeo = new THREE.TorusGeometry(radius * 0.64, 0.018, 8, 24);
    ringGeo.rotateY(Math.PI / 2);
    ownedGeometries.push(ringGeo);
    const ringMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color().setRGB(0.0, 2.0, 2.4),
      toneMapped: false,
    });
    ownedMaterials.push(ringMat);
    const leftRing = new THREE.Mesh(ringGeo, ringMat);
    leftRing.position.x = -width * 0.52;
    const rightRing = leftRing.clone();
    rightRing.position.x = width * 0.52;
    wheelGroup.add(leftRing, rightRing);
  }

  const spokeGeo = new THREE.BoxGeometry(width + 0.03, radius * 1.15, 0.045);
  ownedGeometries.push(spokeGeo);
  const spokeMat = new THREE.MeshStandardMaterial({
    color: isNeon ? 0xff4d2a : 0xf97316,
    emissive: isNeon ? new THREE.Color(0xff3b1f) : new THREE.Color(0x000000),
    emissiveIntensity: isNeon ? 1.4 : 0,
    roughness: 0.34,
    metalness: 0.3,
    toneMapped: !isNeon,
  });
  setupShadowMaterial(spokeMat);
  ownedMaterials.push(spokeMat);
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
  private readonly ownedGeometries: THREE.BufferGeometry[] = [];
  private readonly ownedMaterials: THREE.Material[] = [];
  private readonly jetFlames: JetFlameVisual[] = [];
  private readonly jetOuterMat: THREE.MeshBasicMaterial | null = null;
  private readonly jetInnerMat: THREE.MeshBasicMaterial | null = null;

  constructor(
    textures: ProceduralTextureLibrary,
    sunDir: THREE.Vector3,
    setupShadowMaterial: (mat: THREE.MeshStandardMaterial) => void,
    theme: SceneTheme = 'day',
  ) {
    const cfg = BIKE_CONFIG;
    const isNeon = theme === 'neon';

    const frameMat = new THREE.MeshStandardMaterial({
      color: isNeon ? 0x0f172a : 0x2a303a,
      normalMap: textures.metal.normalMap,
      normalScale: new THREE.Vector2(0.25, 0.25),
      roughnessMap: textures.metal.roughnessMap,
      roughness: 0.72,
      metalness: isNeon ? 0.75 : 0.55,
      envMapIntensity: isNeon ? 1.0 : 0.75,
    });
    setupShadowMaterial(frameMat);
    applySurfaceShader(frameMat, sunDir, {
      rimTintHex: isNeon ? 0x00f0ff : 0xbadcff,
      rimStrength: isNeon ? 1.15 : 0.55,
      rimPower: isNeon ? 2.1 : 2.6,
    });

    // Clearcoat metallic flake fairing paint (MeshPhysicalMaterial, NO transmission)
    const plasticMat = new THREE.MeshPhysicalMaterial({
      color: isNeon ? 0x111827 : 0xf97316,
      roughness: isNeon ? 0.22 : 0.28,
      metalness: isNeon ? 0.6 : 0.35,
      clearcoat: 1.0,
      clearcoatRoughness: 0.08,
      clearcoatNormalMap: textures.flakeNormal,
      clearcoatNormalScale: new THREE.Vector2(0.28, 0.28),
      envMapIntensity: isNeon ? 1.6 : 1.35,
    });
    setupShadowMaterial(plasticMat);
    applySurfaceShader(plasticMat, sunDir, {
      sssTintHex: isNeon ? 0x00e5ff : 0xffa65c,
      sssStrength: isNeon ? 0.25 : 0.65,
      rimTintHex: isNeon ? 0x00f0ff : 0xffe8c2,
      rimStrength: isNeon ? 1.45 : 0.65,
      rimPower: isNeon ? 2.0 : 2.5,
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
      envMapIntensity: isNeon ? 1.5 : 1.3,
    });
    setupShadowMaterial(accentMat);
    applySurfaceShader(accentMat, sunDir, {
      sssTintHex: isNeon ? 0xff2a9d : 0xfff3dc,
      sssStrength: isNeon ? 0.2 : 0.45,
      rimTintHex: isNeon ? 0xff2a9d : 0xe0f2fe,
      rimStrength: isNeon ? 1.35 : 0.7,
      rimPower: isNeon ? 2.1 : 2.4,
    });

    const metalMat = new THREE.MeshStandardMaterial({
      color: isNeon ? 0xb8c5d9 : 0xd9dee6,
      map: textures.metal.map,
      normalMap: textures.metal.normalMap,
      normalScale: new THREE.Vector2(0.4, 0.4),
      roughnessMap: textures.metal.roughnessMap,
      roughness: 1.0,
      metalness: 0.94,
      envMapIntensity: isNeon ? 1.65 : 1.45,
    });
    setupShadowMaterial(metalMat);
    applySurfaceShader(metalMat, sunDir, {
      rimTintHex: isNeon ? 0x00f0ff : 0xeef6ff,
      rimStrength: isNeon ? 0.9 : 0.5,
      rimPower: isNeon ? 2.4 : 3.0,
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
      color: isNeon ? 0x1b2136 : 0x0ea5e9,
      roughness: isNeon ? 0.46 : 0.62,
      metalness: isNeon ? 0.25 : 0.04,
    });
    setupShadowMaterial(jerseyMat);
    applySurfaceShader(jerseyMat, sunDir, {
      sssTintHex: isNeon ? 0x00f0ff : 0x7dd3fc,
      sssStrength: isNeon ? 0.25 : 0.65,
      rimTintHex: isNeon ? 0x00f0ff : 0xbae6fd,
      rimStrength: isNeon ? 1.5 : 0.85,
      rimPower: isNeon ? 1.9 : 2.3,
    });

    const visorMat = new THREE.MeshStandardMaterial({
      color: isNeon ? 0x00e5ff : 0x0f172a,
      emissive: isNeon ? new THREE.Color(0x00e5ff) : new THREE.Color(0x000000),
      emissiveIntensity: isNeon ? 1.6 : 0,
      roughness: 0.08,
      metalness: 0.92,
      envMapIntensity: 1.5,
      toneMapped: !isNeon,
    });
    setupShadowMaterial(visorMat);

    this.reflectiveMaterials.push(frameMat, plasticMat, accentMat, metalMat, visorMat);
    this.ownedMaterials.push(frameMat, plasticMat, accentMat, metalMat, seatMat, jerseyMat, visorMat);

    const addBox = (
      w: number, h: number, d: number,
      mat: THREE.Material,
      x: number, y: number, z: number,
      rotX = 0,
      castShadow = true,
      receiveShadow = true,
    ): THREE.Mesh => {
      const geo = new THREE.BoxGeometry(w, h, d);
      this.ownedGeometries.push(geo);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, y, z);
      mesh.rotation.x = rotX;
      mesh.castShadow = castShadow;
      mesh.receiveShadow = receiveShadow;
      this.group.add(mesh);
      return mesh;
    };

    // Main chassis block
    addBox(0.32, 0.36, 0.62, frameMat, 0, -0.06, 0.04);
    // Fuel tank + shrouds
    addBox(0.38, 0.24, 0.56, plasticMat, 0, 0.18, -0.22, -0.18);
    // Seat
    addBox(0.24, 0.1, 0.64, seatMat, 0, 0.22, 0.24);
    // Front fender
    addBox(0.18, 0.045, 0.44, plasticMat, 0, 0.14, -0.78, 0.22, true, false);
    // Rear fender / tail
    addBox(0.18, 0.045, 0.46, accentMat, 0, 0.24, 0.72, 0.25);

    // Cyber-bike electric cyan & neon red-orange accent strips (neon theme only)
    if (isNeon) {
      const cyanTrimMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color().setRGB(0.0, 2.1, 2.6),
        toneMapped: false,
      });
      const orangeTrimMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color().setRGB(2.6, 0.55, 0.18),
        toneMapped: false,
      });
      this.ownedMaterials.push(cyanTrimMat, orangeTrimMat);

      // Tank/shroud glowing side strips
      addBox(0.025, 0.05, 0.48, cyanTrimMat, -0.195, 0.18, -0.2, -0.18, false, false);
      addBox(0.025, 0.05, 0.48, cyanTrimMat, 0.195, 0.18, -0.2, -0.18, false, false);
      // Rider back spine neon stripe (reads super cleanly from chase cam)
      addBox(0.07, 0.34, 0.025, cyanTrimMat, 0, 0.49, 0.16, -0.26, false, false);
      // Rear fender edge neon accent
      addBox(0.2, 0.025, 0.08, orangeTrimMat, 0, 0.255, 0.68, 0.25, false, false);
    }

    // Selective-bloom taillight strip on the rear tail
    const tailLightMat = new THREE.MeshStandardMaterial({
      color: 0xff4040,
      emissive: new THREE.Color(isNeon ? 0xff1e3c : 0xff2424),
      emissiveIntensity: isNeon ? 3.5 : 3.1,
      roughness: 0.2,
      toneMapped: false,
    });
    this.ownedMaterials.push(tailLightMat);
    addBox(0.14, 0.04, 0.04, tailLightMat, 0, 0.19, 0.94, 0, false, false);

    // Exhaust muffler (single right in day, twin symmetrical exhausts + jet flames in neon)
    const exhaustGeo = new THREE.CylinderGeometry(0.045, 0.055, 0.54, 12);
    exhaustGeo.rotateX(Math.PI / 2);
    this.ownedGeometries.push(exhaustGeo);
    const exhaustRight = new THREE.Mesh(exhaustGeo, metalMat);
    exhaustRight.position.set(0.18, 0.12, 0.58);
    exhaustRight.rotation.x = 0.18;
    exhaustRight.castShadow = true;
    this.group.add(exhaustRight);

    if (isNeon) {
      const exhaustLeft = exhaustRight.clone();
      exhaustLeft.position.x = -0.18;
      this.group.add(exhaustLeft);

      // Dual blue-cyan + inner orange HDR jet exhaust cones behind twin pipes
      const outerConeGeo = new THREE.ConeGeometry(0.068, 0.92, 12, 1, true);
      outerConeGeo.translate(0, 0.46, 0);
      outerConeGeo.rotateX(Math.PI / 2);
      const innerConeGeo = new THREE.ConeGeometry(0.036, 0.52, 10, 1, true);
      innerConeGeo.translate(0, 0.26, 0);
      innerConeGeo.rotateX(Math.PI / 2);
      this.ownedGeometries.push(outerConeGeo, innerConeGeo);

      const outerMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color().setRGB(0.0, 2.1, 3.2),
        transparent: true,
        opacity: 0.78,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      });
      const innerMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color().setRGB(3.2, 1.15, 0.25),
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
        toneMapped: false,
      });
      this.ownedMaterials.push(outerMat, innerMat);
      this.jetOuterMat = outerMat;
      this.jetInnerMat = innerMat;

      for (const sideX of [-0.18, 0.18]) {
        const outer = new THREE.Mesh(outerConeGeo, outerMat);
        outer.position.set(sideX, 0.16, 0.86);
        outer.rotation.x = 0.18;
        const inner = new THREE.Mesh(innerConeGeo, innerMat);
        inner.position.set(sideX, 0.16, 0.85);
        inner.rotation.x = 0.18;
        this.group.add(outer, inner);
        this.jetFlames.push({ outer, inner });
      }
    }

    // Headlight / number plate
    addBox(0.28, 0.26, 0.05, accentMat, 0, 0.34, -0.58, -0.22, true, false);

    // Selective-bloom headlight lens on front of number plate
    const headLightMat = new THREE.MeshStandardMaterial({
      color: isNeon ? 0xe0faff : 0xfff8e1,
      emissive: new THREE.Color(isNeon ? 0x00f0ff : 0xffefb8),
      emissiveIntensity: isNeon ? 3.8 : 3.4,
      roughness: 0.15,
      toneMapped: false,
    });
    this.ownedMaterials.push(headLightMat);
    addBox(0.16, 0.09, 0.03, headLightMat, 0, 0.34, -0.61, -0.22, false, false);

    // Rider torso + helmet
    addBox(0.32, 0.44, 0.22, jerseyMat, 0, 0.48, 0.05, -0.26);
    const helmetGeo = new THREE.SphereGeometry(0.15, 16, 12);
    this.ownedGeometries.push(helmetGeo);
    const helmet = new THREE.Mesh(helmetGeo, accentMat);
    helmet.position.set(0, 0.78, -0.05);
    helmet.castShadow = true;
    helmet.receiveShadow = true;
    this.group.add(helmet);

    addBox(0.2, 0.07, 0.08, visorMat, 0, 0.78, -0.17, 0, false, false);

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
    this.ownedGeometries.push(barGeo);
    const handlebar = new THREE.Mesh(barGeo, metalMat);
    handlebar.position.set(0, 0.52, 0.16);
    handlebar.castShadow = true;
    this.frontForkPivot.add(handlebar);

    // Upper fork tubes
    const forkTubeGeo = new THREE.CylinderGeometry(0.028, 0.028, 0.56, 10);
    this.ownedGeometries.push(forkTubeGeo);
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
      this.ownedGeometries,
      this.ownedMaterials,
      isNeon,
    );
    this.frontWheelMount.add(this.frontWheelSpin);
    this.frontForkPivot.add(this.frontWheelMount);

    // Rear shock
    const shockGeo = new THREE.CylinderGeometry(0.032, 0.032, 0.42, 10);
    this.ownedGeometries.push(shockGeo);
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
      this.ownedGeometries,
      this.ownedMaterials,
      isNeon,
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
    throttle = 0,
    elapsed = 0,
    isHighQuality = true,
  ): void {
    this.group.position.copy(pos);
    this.group.quaternion.copy(quat);

    this.frontForkPivot.rotation.y = state.steerAngle;
    this.frontWheelMount.position.y = -state.front.currentLength;
    this.rearWheelMount.position.y =
      BIKE_CONFIG.rearMountLocal.y - state.rear.currentLength;

    this.frontWheelSpin.rotation.x = -state.wheelSpinAngle;
    this.rearWheelSpin.rotation.x = -state.wheelSpinAngle;

    // Animate dual HDR jet exhaust cones smoothly by throttle & real bike speed
    if (this.jetFlames.length > 0 && this.jetOuterMat && this.jetInnerMat) {
      const speedNorm = Math.min(Math.max(state.speedMs / 26, 0), 1);
      const power = Math.min(1, throttle * 0.78 + speedNorm * 0.32);
      const flicker = 0.88 + 0.14 * Math.sin(elapsed * 46) + 0.08 * Math.sin(elapsed * 79);
      const lenScale = (0.26 + power * 1.38) * flicker;
      const radScale = 0.72 + power * 0.36;

      this.jetOuterMat.opacity = (isHighQuality ? 0.62 : 0.42) + power * 0.25;
      this.jetInnerMat.opacity = (isHighQuality ? 0.72 : 0.52) + power * 0.26;

      for (const jet of this.jetFlames) {
        jet.outer.scale.set(radScale, radScale, lenScale);
        jet.inner.scale.set(radScale * 0.9, radScale * 0.9, lenScale * 0.86);
      }
    }
  }

  dispose(): void {
    for (const geo of this.ownedGeometries) geo.dispose();
    for (const mat of this.ownedMaterials) mat.dispose();
  }
}
