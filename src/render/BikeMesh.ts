import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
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

/** Shared bike dimensions used by both BikeMesh and GhostBike (read-only). */
export const BIKE_EXHAUST_ANCHOR = { x: 0, y: 0.295, z: 0.94 } as const;

const FRONT_TIRE_WIDTH = 0.16;
const REAR_TIRE_WIDTH = 0.2;
const TIRE_INNER_RADIUS = 0.222;
const HUB_CARRIER_INNER = 0.188;
const HUB_CARRIER_OUTER = 0.214;

const FRONT_FORK_HALF_X = 0.125;
const REAR_SWINGARM_HALF_X = 0.142;
const FORK_TOP_ANCHOR_LOCAL = new THREE.Vector3(0, 0.42, 0.2); // inside frontForkPivot
const FRONT_HUB_ATTACH_Y = 0.1;
const FRONT_HUB_ATTACH_Z = 0.17; // bolts directly onto outer lip of front hubless ring (hollow center!)
const SWINGARM_PIVOT_Z = 0.26;
const SWINGARM_PIVOT_Y = -0.1;
const REAR_HUB_ATTACH_Y = 0.06;
const REAR_HUB_ATTACH_Z = -0.188; // bolts directly onto outer lip of rear hubless ring (hollow center!)

const LEFT_GRIP_PIVOT = new THREE.Vector3(-0.26, 0.44, 0.25); // inside frontForkPivot
const RIGHT_GRIP_PIVOT = new THREE.Vector3(0.26, 0.44, 0.25); // inside frontForkPivot
const RIDER_UPPER_PIVOT = new THREE.Vector3(0, 0.3, 0.26); // pelvis pivot inside BikeMesh.group
// Shoulder anchors relative to RIDER_UPPER_PIVOT so dynamic torso lean carries shoulders naturally
const LEFT_SHOULDER_REL = new THREE.Vector3(-0.175, 0.26, -0.4);
const RIGHT_SHOULDER_REL = new THREE.Vector3(0.175, 0.26, -0.4);
const UPPER_ARM_LEN = 0.26;
const FOREARM_LEN = 0.27;

const UP_VEC = new THREE.Vector3(0, 1, 0);

/**
 * Extrudes a 2D (z, y) side profile centered on X.
 * Uses u = -z before rotateY(+PI/2) so (z, y) maps 1:1 to bike local (z, y).
 */
function extrudeSideProfile(
  pointsZY: ReadonlyArray<readonly [number, number]>,
  width: number,
  options: {
    bevelSize?: number;
    bevelThickness?: number;
    bevelSegments?: number;
    offsetX?: number;
    offsetY?: number;
    offsetZ?: number;
  } = {},
): THREE.BufferGeometry {
  const bevelSize = options.bevelSize ?? 0.012;
  const bevelThickness = options.bevelThickness ?? 0.012;
  const bevelSegments = options.bevelSegments ?? 1;
  const depth = Math.max(width - bevelThickness * 2, 0.01);

  const shape = new THREE.Shape();
  for (let i = 0; i < pointsZY.length; i++) {
    const [z, y] = pointsZY[i];
    if (i === 0) shape.moveTo(-z, y);
    else shape.lineTo(-z, y);
  }
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: bevelSize > 0 && bevelThickness > 0,
    bevelSize,
    bevelThickness,
    bevelSegments,
    curveSegments: 1,
  });
  geo.translate(0, 0, -depth * 0.5);
  geo.rotateY(Math.PI / 2);
  if (options.offsetX || options.offsetY || options.offsetZ) {
    geo.translate(options.offsetX ?? 0, options.offsetY ?? 0, options.offsetZ ?? 0);
  }
  return geo;
}

function makePart(
  geo: THREE.BufferGeometry,
  pos?: readonly [number, number, number],
  rot?: readonly [number, number, number],
): THREE.BufferGeometry {
  if (rot) {
    const euler = new THREE.Euler(rot[0], rot[1], rot[2], 'XYZ');
    geo.applyQuaternion(new THREE.Quaternion().setFromEuler(euler));
  }
  if (pos) {
    geo.translate(pos[0], pos[1], pos[2]);
  }
  return geo;
}

function makeSegmentGeo(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  buildUnit: (len: number) => THREE.BufferGeometry,
): THREE.BufferGeometry {
  const va = new THREE.Vector3(a[0], a[1], a[2]);
  const vb = new THREE.Vector3(b[0], b[1], b[2]);
  const dir = vb.clone().sub(va);
  const len = Math.max(dir.length(), 0.001);
  dir.multiplyScalar(1 / len);
  const geo = buildUnit(len);
  geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP_VEC, dir));
  const mid = va.add(vb).multiplyScalar(0.5);
  geo.translate(mid.x, mid.y, mid.z);
  return geo;
}

function normalizeAndMerge(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const normalized = geos.map((raw) => {
    const g = raw.index ? raw.toNonIndexed() : raw.clone();
    if (!g.attributes.normal) g.computeVertexNormals();
    for (const key of Object.keys(g.attributes)) {
      if (key !== 'position' && key !== 'normal') {
        g.deleteAttribute(key);
      }
    }
    raw.dispose();
    return g;
  });
  const merged = mergeGeometries(normalized, false);
  for (const g of normalized) g.dispose();
  if (!merged) {
    throw new Error('Failed to merge BikeMesh geometries');
  }
  merged.computeVertexNormals();
  return merged;
}

/** Wide low-profile hollow hubless tire revolved around X (exact physics outer radius). */
function createHublessTireGeometry(outerR: number, width: number): THREE.BufferGeometry {
  const hw = width * 0.5;
  const innerR = TIRE_INNER_RADIUS;
  const shoulderR = outerR - 0.018;
  const sidewallR = innerR + 0.025;
  const pts = [
    new THREE.Vector2(innerR, -hw + 0.012),
    new THREE.Vector2(sidewallR, -hw),
    new THREE.Vector2(shoulderR, -hw + 0.008),
    new THREE.Vector2(outerR, -hw * 0.42),
    new THREE.Vector2(outerR, hw * 0.42),
    new THREE.Vector2(shoulderR, hw - 0.008),
    new THREE.Vector2(sidewallR, hw),
    new THREE.Vector2(innerR, hw - 0.012),
    new THREE.Vector2(innerR, -hw + 0.012),
  ];
  const geo = new THREE.LatheGeometry(pts, 24);
  geo.rotateZ(Math.PI / 2);
  return geo;
}

/** Continuous thin glowing inner ring mounted on both sides of the non-rotating wheel carrier. */
function createHubGlowRingGeometry(width: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const halfW = width * 0.44;
  const r = HUB_CARRIER_OUTER - 0.004;
  for (const side of [-1, 1]) {
    const ring = new THREE.TorusGeometry(r, 0.0095, 6, 28);
    ring.rotateY(Math.PI / 2);
    ring.translate(side * halfW, 0, 0);
    parts.push(ring);
  }
  return normalizeAndMerge(parts);
}

/**
 * Uneven/asymmetric spin markers mounted on both recessed sides of a rotating wheel ring
 * so wheel spin direction & RPM stay clearly readable (no strobe/wagon-wheel freeze).
 */
function createAsymmetricSpinMarks(width: number): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const halfW = width * 0.5;
  const rMid = TIRE_INNER_RADIUS + 0.018;
  const marks: ReadonlyArray<{ angleDeg: number; arcLen: number; radThick: number }> = [
    { angleDeg: 0, arcLen: 0.145, radThick: 0.034 },    // wide primary notch
    { angleDeg: 108, arcLen: 0.068, radThick: 0.026 },  // medium vane
    { angleDeg: 202, arcLen: 0.032, radThick: 0.022 },  // paired bolt A
    { angleDeg: 222, arcLen: 0.032, radThick: 0.022 },  // paired bolt B
    { angleDeg: 302, arcLen: 0.022, radThick: 0.03 },   // thin index tick
  ];

  for (const side of [-1, 1]) {
    const x = side * (halfW - 0.002);
    for (const m of marks) {
      const a = (m.angleDeg * Math.PI) / 180;
      const g = new THREE.BoxGeometry(0.018, m.radThick, m.arcLen);
      g.rotateX(a);
      g.translate(x, Math.cos(a) * rMid, Math.sin(a) * rMid);
      parts.push(g);
    }
  }
  return normalizeAndMerge(parts);
}

/** Non-rotating outer hub carrier ring + structural caliper clamp bosses on the ring rim (open hollow center). */
function createHubCarrierGeometry(
  width: number,
  bossHalfX: number,
  attachY: number,
  attachZ: number,
): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const carrierW = width * 0.72;
  const inner = HUB_CARRIER_INNER;
  const outer = HUB_CARRIER_OUTER;
  const hw = carrierW * 0.5;
  const pts = [
    new THREE.Vector2(inner, -hw),
    new THREE.Vector2(outer, -hw),
    new THREE.Vector2(outer, hw),
    new THREE.Vector2(inner, hw),
    new THREE.Vector2(inner, -hw),
  ];
  const ring = new THREE.LatheGeometry(pts, 24);
  ring.rotateZ(Math.PI / 2);
  parts.push(ring);

  const clampAngle = Math.atan2(attachY, attachZ);
  for (const side of [-1, 1]) {
    const boss = makePart(
      new THREE.BoxGeometry(0.056, 0.088, 0.095),
      [side * bossHalfX, attachY, attachZ],
      [-clampAngle * 0.5, 0, 0],
    );
    parts.push(boss);

    const bolt = new THREE.CylinderGeometry(0.026, 0.028, 0.02, 6);
    bolt.rotateZ(Math.PI / 2);
    bolt.translate(side * (bossHalfX + 0.032), attachY, attachZ);
    parts.push(bolt);

    const saddle = makePart(
      new THREE.BoxGeometry(carrierW * 0.34, 0.075, 0.11),
      [side * (width * 0.42), attachY * 0.92, attachZ * 0.94],
      [-clampAngle * 0.65, 0, 0],
    );
    parts.push(saddle);
  }
  return normalizeAndMerge(parts);
}

/** Builds static chassis, nose cowl, intakes, split tail, twin thruster nozzles, rider legs, and emissive trims. */
function buildStaticBikeGeometries(): {
  chassisDark: THREE.BufferGeometry;
  bodySlate: THREE.BufferGeometry;
  armorPlates: THREE.BufferGeometry;
  suitAccent: THREE.BufferGeometry;
  visorMatGeo: THREE.BufferGeometry;
  nozzleGeo: THREE.BufferGeometry;
  primaryPipeGeo: THREE.BufferGeometry;
  secondaryPipeGeo: THREE.BufferGeometry;
} {
  const dark: THREE.BufferGeometry[] = [];
  const body: THREE.BufferGeometry[] = [];
  const armor: THREE.BufferGeometry[] = [];
  const suit: THREE.BufferGeometry[] = [];
  const visor: THREE.BufferGeometry[] = [];
  const nozzle: THREE.BufferGeometry[] = [];
  const primaryPipe: THREE.BufferGeometry[] = [];
  const secondaryPipe: THREE.BufferGeometry[] = [];

  // 1. Dark inner monocoque core / underbelly
  dark.push(
    extrudeSideProfile(
      [
        [-0.31, -0.17],
        [-0.35, 0.05],
        [-0.24, 0.24],
        [0.24, 0.24],
        [0.34, 0.08],
        [0.28, -0.14],
        [-0.18, -0.22],
      ],
      0.24,
      { bevelSize: 0.012, bevelThickness: 0.012 },
    ),
  );
  // Sculpted seat pad
  dark.push(
    extrudeSideProfile(
      [
        [0.02, 0.22],
        [0.14, 0.21],
        [0.38, 0.24],
        [0.44, 0.29],
        [0.42, 0.2],
        [0.04, 0.17],
      ],
      0.22,
      { bevelSize: 0.014, bevelThickness: 0.014 },
    ),
  );
  for (const side of [-1, 1]) {
    dark.push(
      makePart(new THREE.BoxGeometry(0.05, 0.14, 0.14), [side * 0.135, SWINGARM_PIVOT_Y, SWINGARM_PIVOT_Z]),
    );
    const peg = new THREE.CylinderGeometry(0.014, 0.014, 0.09, 6);
    peg.rotateZ(Math.PI / 2);
    peg.translate(side * 0.165, -0.11, 0.17);
    dark.push(peg);
  }

  // 2. Main Light-Cycle Monocoque Spine + Nose Cowl (clears front bottom-out tire top y=+0.22)
  body.push(
    extrudeSideProfile(
      [
        [-0.87, 0.31],
        [-0.64, 0.42],
        [-0.36, 0.43],
        [-0.12, 0.36],
        [0.1, 0.24],
        [0.34, 0.24],
        [0.32, 0.16],
        [-0.22, 0.16],
        [-0.44, 0.28],
        [-0.78, 0.28],
      ],
      0.27,
      { bevelSize: 0.014, bevelThickness: 0.014 },
    ),
  );

  // Split rear tail twin aero blades (bottom stays >= +0.238 over rear tire bottom-out +0.22)
  for (const side of [-1, 1]) {
    body.push(
      extrudeSideProfile(
        [
          [0.34, 0.25],
          [0.52, 0.33],
          [0.92, 0.4],
          [0.97, 0.34],
          [0.88, 0.275],
          [0.42, 0.245],
        ],
        0.068,
        { bevelSize: 0.008, bevelThickness: 0.008, offsetX: side * 0.112 },
      ),
    );
    armor.push(
      extrudeSideProfile(
        [
          [0.56, 0.33],
          [0.86, 0.45],
          [0.96, 0.43],
          [0.92, 0.37],
        ],
        0.026,
        { bevelSize: 0.004, bevelThickness: 0.004, offsetX: side * 0.132 },
      ),
    );
    // Split-tail secondary taillight blade strip (vivid from chase camera)
    secondaryPipe.push(
      makePart(new THREE.BoxGeometry(0.056, 0.024, 0.03), [side * 0.112, 0.355, 0.945], [0.1, 0, 0]),
    );
    // Subtle cyan upper fin edge piping
    primaryPipe.push(
      makeSegmentGeo(
        [side * 0.138, 0.38, 0.6],
        [side * 0.138, 0.445, 0.91],
        (len) => new THREE.BoxGeometry(0.012, len, 0.014),
      ),
    );
  }
  dark.push(makePart(new THREE.BoxGeometry(0.18, 0.055, 0.4), [0, 0.285, 0.6], [0.1, 0, 0]));

  // 3. Layered Chamfered Side Armor Plates, Swept Air-Intakes & Emissive Light Piping
  for (const side of [-1, 1]) {
    armor.push(
      extrudeSideProfile(
        [
          [-0.58, 0.3],
          [-0.36, 0.37],
          [-0.08, 0.3],
          [0.24, 0.17],
          [0.22, -0.02],
          [-0.04, -0.14],
          [-0.28, -0.12],
          [-0.34, 0.12],
        ],
        0.062,
        { bevelSize: 0.01, bevelThickness: 0.01, offsetX: side * 0.162 },
      ),
    );
    dark.push(
      makePart(new THREE.BoxGeometry(0.04, 0.12, 0.14), [side * 0.162, 0.14, -0.34], [0.22, side * 0.14, 0]),
    );
    armor.push(
      extrudeSideProfile(
        [
          [-0.26, -0.16],
          [0.18, -0.15],
          [0.32, 0.02],
          [0.22, 0.1],
          [-0.18, 0.04],
        ],
        0.048,
        { bevelSize: 0.008, bevelThickness: 0.008, offsetX: side * 0.152 },
      ),
    );
    armor.push(
      extrudeSideProfile(
        [
          [-0.84, 0.31],
          [-0.56, 0.38],
          [-0.46, 0.31],
          [-0.72, 0.28],
        ],
        0.036,
        { bevelSize: 0.006, bevelThickness: 0.006, offsetX: side * 0.145 },
      ),
    );

    // Primary cyan/orange light piping tracing the upper fairing ridge
    primaryPipe.push(
      makeSegmentGeo(
        [side * 0.195, 0.34, -0.45],
        [side * 0.195, 0.27, -0.06],
        (len) => new THREE.BoxGeometry(0.014, len, 0.02),
      ),
    );
    primaryPipe.push(
      makeSegmentGeo(
        [side * 0.195, 0.27, -0.06],
        [side * 0.195, 0.16, 0.23],
        (len) => new THREE.BoxGeometry(0.014, len, 0.018),
      ),
    );
    // Secondary amber/red-orange slash along lower flank intake
    secondaryPipe.push(
      makeSegmentGeo(
        [side * 0.18, -0.14, -0.22],
        [side * 0.18, -0.12, 0.16],
        (len) => new THREE.BoxGeometry(0.014, len, 0.018),
      ),
    );
  }
  // Glowing front nose brow headlight slit
  primaryPipe.push(makePart(new THREE.BoxGeometry(0.18, 0.032, 0.038), [0, 0.335, -0.845], [-0.3, 0, 0]));

  // 4. Twin Recessed Thruster Nozzles (compact r=0.046m collar / 0.034m inner bore)
  for (const side of [-1, 1]) {
    const outerCollar = new THREE.CylinderGeometry(0.046, 0.052, 0.18, 10, 1, false);
    outerCollar.rotateX(Math.PI / 2);
    outerCollar.rotateX(0.08);
    outerCollar.translate(side * 0.085, BIKE_EXHAUST_ANCHOR.y, BIKE_EXHAUST_ANCHOR.z - 0.08);
    nozzle.push(outerCollar);

    const innerBore = new THREE.CylinderGeometry(0.034, 0.034, 0.04, 10);
    innerBore.rotateX(Math.PI / 2);
    innerBore.rotateX(0.08);
    innerBore.translate(side * 0.085, BIKE_EXHAUST_ANCHOR.y, BIKE_EXHAUST_ANCHOR.z + 0.004);
    visor.push(innerBore);

    // Subtle secondary glow ring lining the inner nozzle lip
    const ring = new THREE.TorusGeometry(0.039, 0.006, 6, 14);
    ring.rotateX(0.08);
    ring.translate(side * 0.085, BIKE_EXHAUST_ANCHOR.y, BIKE_EXHAUST_ANCHOR.z + 0.006);
    secondaryPipe.push(ring);
  }

  // 5. Lower rider legs gripping the tank & footpegs (upper torso/head live in riderUpperPivot for dynamic lean!)
  for (const side of [-1, 1]) {
    const hip: readonly [number, number, number] = [side * 0.135, 0.29, 0.24];
    const knee: readonly [number, number, number] = [side * 0.18, 0.15, -0.06];
    const ankle: readonly [number, number, number] = [side * 0.17, -0.09, 0.17];

    suit.push(makeSegmentGeo(hip, knee, (len) => new THREE.CylinderGeometry(0.052, 0.068, len, 7)));
    armor.push(
      makePart(new THREE.BoxGeometry(0.092, 0.105, 0.088), [knee[0] + side * 0.008, knee[1], knee[2] - 0.01], [-0.42, 0, 0]),
    );
    suit.push(makeSegmentGeo(knee, ankle, (len) => new THREE.CylinderGeometry(0.044, 0.052, len, 7)));
    armor.push(
      makeSegmentGeo(
        [knee[0] + side * 0.014, knee[1] - 0.02, knee[2] - 0.022],
        [ankle[0] + side * 0.012, ankle[1] + 0.04, ankle[2] - 0.026],
        (len) => new THREE.BoxGeometry(0.066, len * 0.88, 0.036),
      ),
    );
    dark.push(
      makePart(new THREE.BoxGeometry(0.078, 0.072, 0.19), [ankle[0], ankle[1] + 0.01, ankle[2] - 0.025], [0.12, 0, 0]),
    );
  }

  return {
    chassisDark: normalizeAndMerge(dark),
    bodySlate: normalizeAndMerge(body),
    armorPlates: normalizeAndMerge(armor),
    suitAccent: normalizeAndMerge(suit),
    visorMatGeo: normalizeAndMerge(visor),
    nozzleGeo: normalizeAndMerge(nozzle),
    primaryPipeGeo: normalizeAndMerge(primaryPipe),
    secondaryPipeGeo: normalizeAndMerge(secondaryPipe),
  };
}

/** Builds rider upper body relative to RIDER_UPPER_PIVOT so torso/helmet lean dynamically with steering/accel. */
function buildRiderUpperGeometries(): {
  suitGeo: THREE.BufferGeometry;
  armorGeo: THREE.BufferGeometry;
  visorGeo: THREE.BufferGeometry;
  primaryTrimGeo: THREE.BufferGeometry;
} {
  const px = RIDER_UPPER_PIVOT.x;
  const py = RIDER_UPPER_PIVOT.y;
  const pz = RIDER_UPPER_PIVOT.z;
  const rel = (x: number, y: number, z: number): readonly [number, number, number] => [x - px, y - py, z - pz];

  const suit: THREE.BufferGeometry[] = [];
  const armor: THREE.BufferGeometry[] = [];
  const visor: THREE.BufferGeometry[] = [];
  const trim: THREE.BufferGeometry[] = [];

  // Pelvis + crouched torso
  suit.push(makePart(new THREE.BoxGeometry(0.24, 0.13, 0.22), rel(0, 0.3, 0.26), [0.22, 0, 0]));
  suit.push(makePart(new THREE.BoxGeometry(0.27, 0.38, 0.19), rel(0, 0.48, 0.07), [-0.72, 0, 0]));

  // Chest carapace + segmented back/spine armor
  armor.push(makePart(new THREE.BoxGeometry(0.3, 0.24, 0.08), rel(0, 0.49, -0.02), [-0.72, 0, 0]));
  armor.push(makePart(new THREE.BoxGeometry(0.24, 0.28, 0.075), rel(0, 0.54, 0.14), [-0.74, 0, 0]));
  armor.push(makePart(new THREE.BoxGeometry(0.14, 0.22, 0.055), rel(0, 0.56, 0.19), [-0.74, 0, 0]));
  armor.push(makePart(new THREE.BoxGeometry(0.2, 0.11, 0.07), rel(0, 0.41, 0.26), [-0.62, 0, 0]));

  // Hero glowing spine strip seated flush on the back carapace (reads cleanly from chase cam!)
  trim.push(makePart(new THREE.BoxGeometry(0.048, 0.22, 0.02), rel(0, 0.555, 0.21), [-0.74, 0, 0]));

  // Neck collar & beveled shoulder pauldrons
  armor.push(makePart(new THREE.BoxGeometry(0.18, 0.08, 0.14), rel(0, 0.63, -0.08), [-0.55, 0, 0]));
  for (const side of [-1, 1]) {
    armor.push(
      makePart(
        new THREE.OctahedronGeometry(0.082, 0),
        rel(side * 0.19, 0.58, -0.09),
        [0.2, 0, side * 0.38],
      ),
    );
    // Subtle glowing pauldron crest bar
    trim.push(
      makePart(new THREE.BoxGeometry(0.018, 0.024, 0.088), rel(side * 0.232, 0.61, -0.09), [0.2, 0, side * 0.38]),
    );
  }

  // Faceted angular cyberpunk helmet + visor slit + dual rear aero fins
  armor.push(
    extrudeSideProfile(
      [
        [-0.35, 0.69],
        [-0.33, 0.78],
        [-0.22, 0.85],
        [-0.08, 0.82],
        [-0.05, 0.73],
        [-0.14, 0.65],
        [-0.28, 0.64],
      ],
      0.22,
      { bevelSize: 0.016, bevelThickness: 0.016, offsetX: -px, offsetY: -py, offsetZ: -pz },
    ),
  );
  // Sharp recessed visor slit (glows cyan in neon, dark visor with amber brow trim in day)
  visor.push(makePart(new THREE.BoxGeometry(0.185, 0.052, 0.05), rel(0, 0.735, -0.335), [-0.22, 0, 0]));
  trim.push(makePart(new THREE.BoxGeometry(0.19, 0.016, 0.02), rel(0, 0.76, -0.348), [-0.22, 0, 0]));

  for (const side of [-1, 1]) {
    armor.push(
      extrudeSideProfile(
        [
          [-0.21, 0.82],
          [-0.04, 0.87],
          [-0.01, 0.82],
          [-0.11, 0.77],
        ],
        0.022,
        { bevelSize: 0.004, bevelThickness: 0.004, offsetX: side * 0.055 - px, offsetY: -py, offsetZ: -pz },
      ),
    );
    // Glowing edge trim on rear helmet aero fins
    trim.push(
      makeSegmentGeo(
        rel(side * 0.055, 0.83, -0.2),
        rel(side * 0.055, 0.872, -0.04),
        (len) => new THREE.BoxGeometry(0.014, len, 0.014),
      ),
    );
  }

  return {
    suitGeo: normalizeAndMerge(suit),
    armorGeo: normalizeAndMerge(armor),
    visorGeo: normalizeAndMerge(visor),
    primaryTrimGeo: normalizeAndMerge(trim),
  };
}

/** Builds a merged translucent silhouette for GhostBike matching the Light-Cycle + Armored Rider. */
export function buildGhostLightCycleGeometry(): THREE.BufferGeometry {
  const staticGeos = buildStaticBikeGeometries();
  const upperGeos = buildRiderUpperGeometries();
  for (const g of [upperGeos.suitGeo, upperGeos.armorGeo, upperGeos.visorGeo, upperGeos.primaryTrimGeo]) {
    g.translate(RIDER_UPPER_PIVOT.x, RIDER_UPPER_PIVOT.y, RIDER_UPPER_PIVOT.z);
  }
  const frontTire = makePart(createHublessTireGeometry(BIKE_CONFIG.wheelRadius, FRONT_TIRE_WIDTH), [
    0,
    BIKE_CONFIG.frontMountLocal.y - BIKE_CONFIG.restLength,
    BIKE_CONFIG.frontMountLocal.z,
  ]);
  const rearTire = makePart(createHublessTireGeometry(BIKE_CONFIG.wheelRadius, REAR_TIRE_WIDTH), [
    0,
    BIKE_CONFIG.rearMountLocal.y - BIKE_CONFIG.restLength,
    BIKE_CONFIG.rearMountLocal.z,
  ]);
  const frontFork = makePart(new THREE.BoxGeometry(0.28, 0.56, 0.06), [0, -0.18, BIKE_CONFIG.frontMountLocal.z + 0.08], [-0.24, 0, 0]);
  const swingarm = makePart(new THREE.BoxGeometry(0.32, 0.08, 0.52), [0, -0.34, 0.48], [0.45, 0, 0]);

  return normalizeAndMerge([
    staticGeos.chassisDark,
    staticGeos.bodySlate,
    staticGeos.armorPlates,
    staticGeos.suitAccent,
    staticGeos.visorMatGeo,
    staticGeos.nozzleGeo,
    staticGeos.primaryPipeGeo,
    staticGeos.secondaryPipeGeo,
    upperGeos.suitGeo,
    upperGeos.armorGeo,
    upperGeos.visorGeo,
    upperGeos.primaryTrimGeo,
    frontTire,
    rearTire,
    frontFork,
    swingarm,
  ]);
}

interface ArmRig {
  upper: THREE.Mesh;
  elbow: THREE.Mesh;
  forearm: THREE.Mesh;
  hand: THREE.Mesh;
  shoulderRel: THREE.Vector3;
  gripPivotLocal: THREE.Vector3;
  side: -1 | 1;
}

interface ThrusterFlame {
  outer: THREE.Mesh;
  inner: THREE.Mesh;
}

export type BikeLivery = 'player' | 'rival';

export class BikeMesh {
  readonly group = new THREE.Group();
  readonly exhaustAnchorLocal = new THREE.Vector3(
    BIKE_EXHAUST_ANCHOR.x,
    BIKE_EXHAUST_ANCHOR.y,
    BIKE_EXHAUST_ANCHOR.z,
  );

  private readonly theme: SceneTheme;
  private readonly riderUpperPivot = new THREE.Group();
  private readonly frontForkPivot = new THREE.Group();
  private readonly frontWheelMount = new THREE.Group();
  private readonly frontWheelSpin = new THREE.Group();
  private readonly rearWheelMount = new THREE.Group();
  private readonly rearWheelSpin = new THREE.Group();

  private readonly forkLegs: THREE.Mesh[] = [];
  private readonly swingarmBeams: THREE.Mesh[] = [];
  private readonly arms: ArmRig[] = [];
  private readonly thrusters: ThrusterFlame[] = [];

  private readonly primaryEmissiveMat: THREE.MeshStandardMaterial;
  private readonly secondaryEmissiveMat: THREE.MeshStandardMaterial;
  private readonly spinMarkMat: THREE.MeshStandardMaterial;
  private readonly thrusterOuterMat: THREE.MeshBasicMaterial;
  private readonly thrusterInnerMat: THREE.MeshBasicMaterial;

  private readonly reflectiveMaterials: THREE.MeshStandardMaterial[] = [];
  private readonly ownedGeometries: THREE.BufferGeometry[] = [];
  private readonly ownedMaterials: THREE.Material[] = [];

  // Dynamic rider lean smoothing state
  private prevSpeedMs = 0;
  private leanPitch = 0;
  private leanBank = 0;
  private lastHighQuality: boolean | null = null;

  // Scratch vectors to avoid per-frame allocations in update()
  private readonly tmpA = new THREE.Vector3();
  private readonly tmpB = new THREE.Vector3();
  private readonly tmpC = new THREE.Vector3();
  private readonly tmpD = new THREE.Vector3();
  private readonly tmpElbow = new THREE.Vector3();
  private readonly tmpPole = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpPerp = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpRiderQuat = new THREE.Quaternion();
  private readonly tmpEuler = new THREE.Euler(0, 0, 0, 'XYZ');

  constructor(
    textures: ProceduralTextureLibrary,
    sunDir: THREE.Vector3,
    setupShadowMaterial: (mat: THREE.MeshStandardMaterial) => void,
    theme: SceneTheme = 'neon',
    livery: BikeLivery = 'player',
  ) {
    this.theme = theme;
    const cfg = BIKE_CONFIG;
    const isNeon = theme === 'neon';
    const isRival = livery === 'rival';

    // === Clearcoat metallic flake armor + theme/livery palettes (NO transmission) ===
    const darkFrameMat = new THREE.MeshStandardMaterial({
      color: isRival
        ? (isNeon ? 0x121318 : 0x181c24)
        : (isNeon ? 0x101522 : 0x222936),
      normalMap: textures.metal.normalMap,
      normalScale: new THREE.Vector2(0.28, 0.28),
      roughnessMap: textures.metal.roughnessMap,
      roughness: isNeon ? 0.68 : 0.72,
      metalness: isNeon ? 0.72 : 0.48,
      envMapIntensity: isNeon ? 1.1 : 0.8,
    });
    setupShadowMaterial(darkFrameMat);
    applySurfaceShader(darkFrameMat, sunDir, {
      rimTintHex: isRival
        ? (isNeon ? 0xff1f4b : 0x3b82f6)
        : (isNeon ? 0x00f0ff : 0xbadcff),
      rimStrength: isNeon ? 0.95 : 0.45,
      rimPower: isNeon ? 2.2 : 2.7,
    });

    // Painted monocoque body shell
    // Player: carbon-obsidian (neon) / pearl white (day)
    // Rival:  matte gunmetal/graphite (neon) / dark charcoal-obsidian (day)
    const bodySlateMat = new THREE.MeshPhysicalMaterial({
      color: isRival
        ? (isNeon ? 0x252830 : 0x1f2633)
        : (isNeon ? 0x182136 : 0xf1f5f9),
      roughness: isRival ? (isNeon ? 0.42 : 0.3) : 0.24,
      metalness: isRival ? (isNeon ? 0.58 : 0.48) : (isNeon ? 0.62 : 0.18),
      clearcoat: isRival && isNeon ? 0.72 : 1.0,
      clearcoatRoughness: isRival && isNeon ? 0.18 : 0.08,
      clearcoatNormalMap: textures.flakeNormal,
      clearcoatNormalScale: new THREE.Vector2(0.28, 0.28),
      envMapIntensity: isNeon ? 1.65 : 1.35,
    });
    setupShadowMaterial(bodySlateMat);
    applySurfaceShader(bodySlateMat, sunDir, {
      sssTintHex: isRival
        ? (isNeon ? 0xff1f4b : 0x3b82f6)
        : (isNeon ? 0x00e5ff : 0xfff3dc),
      sssStrength: isNeon ? 0.22 : (isRival ? 0.26 : 0.42),
      rimTintHex: isRival
        ? (isNeon ? 0xff1f4b : 0x60a5fa)
        : (isNeon ? 0x00f0ff : 0xe0f2fe),
      rimStrength: isNeon ? 1.35 : 0.7,
      rimPower: isNeon ? 2.1 : 2.4,
    });

    // Layered beveled armor plates
    // Player: gunmetal carbon (neon) / brushed titanium (day)
    // Rival:  dark graphite (neon) / dark slate gunmetal (day)
    const armorPlateMat = new THREE.MeshPhysicalMaterial({
      color: isRival
        ? (isNeon ? 0x393e4a : 0x343d4e)
        : (isNeon ? 0x2c3954 : 0xcbd5e1),
      roughness: isRival ? (isNeon ? 0.36 : 0.28) : (isNeon ? 0.25 : 0.26),
      metalness: isRival ? (isNeon ? 0.64 : 0.56) : (isNeon ? 0.72 : 0.52),
      clearcoat: isRival && isNeon ? 0.8 : 1.0,
      clearcoatRoughness: isRival && isNeon ? 0.16 : 0.09,
      clearcoatNormalMap: textures.flakeNormal,
      clearcoatNormalScale: new THREE.Vector2(0.26, 0.26),
      envMapIntensity: isNeon ? 1.75 : 1.45,
    });
    setupShadowMaterial(armorPlateMat);
    applySurfaceShader(armorPlateMat, sunDir, {
      sssTintHex: isRival
        ? (isNeon ? 0xff0066 : 0xe11d48)
        : (isNeon ? 0xff2a9d : 0xffa65c),
      sssStrength: isNeon ? 0.22 : 0.35,
      rimTintHex: isRival
        ? (isNeon ? 0xff3b6e : 0xf43f5e)
        : (isNeon ? 0xff2a9d : 0xffe8c2),
      rimStrength: isNeon ? 1.25 : 0.65,
      rimPower: isNeon ? 2.05 : 2.4,
    });

    const suitMat = new THREE.MeshStandardMaterial({
      color: isRival
        ? (isNeon ? 0x1a1c22 : 0x1b202b)
        : (isNeon ? 0x182032 : 0x334155),
      roughness: isNeon ? 0.54 : 0.64,
      metalness: isNeon ? 0.24 : 0.08,
    });
    setupShadowMaterial(suitMat);
    applySurfaceShader(suitMat, sunDir, {
      rimTintHex: isRival
        ? (isNeon ? 0xff1f4b : 0x60a5fa)
        : (isNeon ? 0x00f0ff : 0xbae6fd),
      rimStrength: isNeon ? 1.15 : 0.65,
      rimPower: isNeon ? 2.0 : 2.4,
    });

    const tireMat = new THREE.MeshStandardMaterial({
      color: isNeon ? 0x141720 : 0x1e222a,
      roughness: 0.9,
      metalness: 0.04,
    });
    setupShadowMaterial(tireMat);

    const visorMat = new THREE.MeshStandardMaterial({
      color: isRival
        ? (isNeon ? 0xff1f4b : 0x0f172a)
        : (isNeon ? 0x00e5ff : 0x0f172a),
      emissive: new THREE.Color(
        isRival
          ? (isNeon ? 0xff1142 : 0x2563eb)
          : (isNeon ? 0x00f0ff : 0x000000),
      ),
      emissiveIntensity: isNeon ? 1.9 : (isRival ? 0.35 : 0.0),
      roughness: 0.08,
      metalness: 0.92,
      envMapIntensity: 1.55,
      toneMapped: !isNeon,
    });
    setupShadowMaterial(visorMat);

    const nozzleMat = new THREE.MeshStandardMaterial({
      color: isNeon ? 0x4b5870 : 0x64748b,
      map: textures.metal.map,
      normalMap: textures.metal.normalMap,
      normalScale: new THREE.Vector2(0.35, 0.35),
      roughnessMap: textures.metal.roughnessMap,
      roughness: 0.36,
      metalness: 0.88,
      envMapIntensity: 1.5,
    });
    setupShadowMaterial(nozzleMat);

    // Primary emissive light piping
    // Player: electric cyan (neon) / burnt-orange (day)
    // Rival:  crimson-red/magenta (neon) / crimson (day)
    this.primaryEmissiveMat = new THREE.MeshStandardMaterial({
      color: isRival
        ? (isNeon ? 0xff1f4b : 0xe11d48)
        : (isNeon ? 0x00f0ff : 0xff7a18),
      emissive: new THREE.Color(
        isRival
          ? (isNeon ? 0xff1142 : 0xe11d48)
          : (isNeon ? 0x00f0ff : 0xf97316),
      ),
      emissiveIntensity: isNeon ? 1.48 : 1.1,
      roughness: 0.18,
      metalness: 0.1,
      toneMapped: !isNeon,
    });

    // Secondary emissive piping & taillights
    // Player: neon red-orange (neon) / deep amber (day)
    // Rival:  hot magenta (neon) / electric blue (day)
    this.secondaryEmissiveMat = new THREE.MeshStandardMaterial({
      color: isRival
        ? (isNeon ? 0xff0099 : 0x2563eb)
        : (isNeon ? 0xff4800 : 0xea580c),
      emissive: new THREE.Color(
        isRival
          ? (isNeon ? 0xff0080 : 0x3b82f6)
          : (isNeon ? 0xff3b00 : 0xea580c),
      ),
      emissiveIntensity: isNeon ? 1.75 : 1.25,
      roughness: 0.2,
      metalness: 0.1,
      toneMapped: !isNeon,
    });

    // Asymmetric wheel spin marks
    this.spinMarkMat = new THREE.MeshStandardMaterial({
      color: isRival
        ? (isNeon ? 0xff4d73 : 0x60a5fa)
        : (isNeon ? 0x67e8f9 : 0xfb923c),
      emissive: new THREE.Color(
        isRival
          ? (isNeon ? 0xff1f4b : 0x2563eb)
          : (isNeon ? 0x00e5ff : 0xf97316),
      ),
      emissiveIntensity: isNeon ? 1.08 : 0.45,
      roughness: 0.35,
      metalness: 0.2,
      toneMapped: !isNeon,
    });

    // Compact twin plasma thruster flame materials
    this.thrusterOuterMat = new THREE.MeshBasicMaterial({
      color: isRival
        ? (isNeon
            ? new THREE.Color().setRGB(2.05, 0.12, 0.48)
            : new THREE.Color().setRGB(0.28, 0.85, 2.15))
        : (isNeon
            ? new THREE.Color().setRGB(0.0, 1.45, 2.05)
            : new THREE.Color().setRGB(1.9, 0.78, 0.12)),
      transparent: true,
      opacity: isNeon ? 0.68 : 0.42,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: !isNeon,
    });
    this.thrusterInnerMat = new THREE.MeshBasicMaterial({
      color: isRival
        ? (isNeon
            ? new THREE.Color().setRGB(2.4, 0.55, 0.72)
            : new THREE.Color().setRGB(2.2, 0.38, 0.58))
        : (isNeon
            ? new THREE.Color().setRGB(2.2, 0.85, 0.15)
            : new THREE.Color().setRGB(2.4, 1.35, 0.42)),
      transparent: true,
      opacity: isNeon ? 0.86 : 0.62,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: !isNeon,
    });

    this.reflectiveMaterials.push(darkFrameMat, bodySlateMat, armorPlateMat, visorMat, nozzleMat);
    this.ownedMaterials.push(
      darkFrameMat,
      bodySlateMat,
      armorPlateMat,
      suitMat,
      tireMat,
      visorMat,
      nozzleMat,
      this.primaryEmissiveMat,
      this.secondaryEmissiveMat,
      this.spinMarkMat,
      this.thrusterOuterMat,
      this.thrusterInnerMat,
    );

    const addMesh = (
      parent: THREE.Object3D,
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      castShadow = true,
      receiveShadow = true,
    ): THREE.Mesh => {
      this.ownedGeometries.push(geo);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = castShadow;
      mesh.receiveShadow = receiveShadow;
      parent.add(mesh);
      return mesh;
    };

    // 1. Static chassis, armor plates, legs, nozzles & light piping
    const staticGeos = buildStaticBikeGeometries();
    addMesh(this.group, staticGeos.chassisDark, darkFrameMat);
    addMesh(this.group, staticGeos.bodySlate, bodySlateMat);
    addMesh(this.group, staticGeos.armorPlates, armorPlateMat);
    addMesh(this.group, staticGeos.suitAccent, suitMat);
    addMesh(this.group, staticGeos.visorMatGeo, visorMat, false, true);
    addMesh(this.group, staticGeos.nozzleGeo, nozzleMat);
    addMesh(this.group, staticGeos.primaryPipeGeo, this.primaryEmissiveMat, false, false);
    addMesh(this.group, staticGeos.secondaryPipeGeo, this.secondaryEmissiveMat, false, false);

    // 2. Dynamic rider upper pivot (leans subtly under accel/braking/steering while IK locks hands!)
    this.riderUpperPivot.position.copy(RIDER_UPPER_PIVOT);
    this.group.add(this.riderUpperPivot);
    const upperGeos = buildRiderUpperGeometries();
    addMesh(this.riderUpperPivot, upperGeos.suitGeo, suitMat);
    addMesh(this.riderUpperPivot, upperGeos.armorGeo, armorPlateMat);
    addMesh(this.riderUpperPivot, upperGeos.visorGeo, visorMat, false, true);
    addMesh(this.riderUpperPivot, upperGeos.primaryTrimGeo, this.primaryEmissiveMat, false, false);

    // 3. Compact twin plasma thruster cones seated inside the recessed tail nozzles
    const outerConeGeo = new THREE.ConeGeometry(0.036, 0.48, 10, 1, true);
    outerConeGeo.translate(0, 0.24, 0);
    outerConeGeo.rotateX(Math.PI / 2);
    const innerConeGeo = new THREE.ConeGeometry(0.021, 0.28, 8, 1, true);
    innerConeGeo.translate(0, 0.14, 0);
    innerConeGeo.rotateX(Math.PI / 2);
    this.ownedGeometries.push(outerConeGeo, innerConeGeo);

    for (const side of [-1, 1]) {
      const outer = new THREE.Mesh(outerConeGeo, this.thrusterOuterMat);
      outer.position.set(side * 0.085, BIKE_EXHAUST_ANCHOR.y, BIKE_EXHAUST_ANCHOR.z - 0.02);
      outer.rotation.x = 0.08;
      const inner = new THREE.Mesh(innerConeGeo, this.thrusterInnerMat);
      inner.position.set(side * 0.085, BIKE_EXHAUST_ANCHOR.y, BIKE_EXHAUST_ANCHOR.z - 0.025);
      inner.rotation.x = 0.08;
      this.group.add(outer, inner);
      this.thrusters.push({ outer, inner });
    }

    // 4. Front steering assembly (wheel + carrier + glow ring + fork legs + fender + clip-on bars)
    this.frontForkPivot.position.set(cfg.frontMountLocal.x, 0, cfg.frontMountLocal.z);
    this.group.add(this.frontForkPivot);

    const barParts: THREE.BufferGeometry[] = [
      makePart(new THREE.BoxGeometry(0.32, 0.045, 0.08), [0, FORK_TOP_ANCHOR_LOCAL.y, FORK_TOP_ANCHOR_LOCAL.z]),
      makePart(new THREE.BoxGeometry(0.11, 0.06, 0.09), [0, FORK_TOP_ANCHOR_LOCAL.y + 0.02, FORK_TOP_ANCHOR_LOCAL.z + 0.01]),
    ];
    for (const side of [-1, 1] as const) {
      const grip = side < 0 ? LEFT_GRIP_PIVOT : RIGHT_GRIP_PIVOT;
      const start = new THREE.Vector3(side * 0.13, FORK_TOP_ANCHOR_LOCAL.y + 0.02, FORK_TOP_ANCHOR_LOCAL.z);
      const len = start.distanceTo(grip);
      const seg = new THREE.CylinderGeometry(0.016, 0.018, len, 8);
      const q = new THREE.Quaternion().setFromUnitVectors(UP_VEC, grip.clone().sub(start).normalize());
      seg.applyQuaternion(q);
      const mid = start.clone().add(grip).multiplyScalar(0.5);
      seg.translate(mid.x, mid.y, mid.z);
      barParts.push(seg);

      const sleeve = new THREE.CylinderGeometry(0.022, 0.022, 0.09, 8);
      sleeve.rotateZ(Math.PI / 2);
      sleeve.translate(grip.x, grip.y, grip.z);
      barParts.push(sleeve);
    }
    addMesh(this.frontForkPivot, normalizeAndMerge(barParts), darkFrameMat);

    const forkLegGeo = new THREE.BoxGeometry(0.048, 1.0, 0.068);
    this.ownedGeometries.push(forkLegGeo);
    for (let i = 0; i < 2; i++) {
      const leg = new THREE.Mesh(forkLegGeo, darkFrameMat);
      leg.castShadow = true;
      leg.receiveShadow = true;
      this.frontForkPivot.add(leg);
      this.forkLegs.push(leg);
    }

    this.frontWheelMount.position.set(0, cfg.frontMountLocal.y - cfg.restLength, 0);
    this.frontForkPivot.add(this.frontWheelMount);
    addMesh(
      this.frontWheelMount,
      createHubCarrierGeometry(FRONT_TIRE_WIDTH, FRONT_FORK_HALF_X, FRONT_HUB_ATTACH_Y, FRONT_HUB_ATTACH_Z),
      darkFrameMat,
    );
    addMesh(this.frontWheelMount, createHubGlowRingGeometry(FRONT_TIRE_WIDTH), this.primaryEmissiveMat, false, false);

    const huggerGeo = extrudeSideProfile(
      [
        [-0.24, 0.31],
        [-0.08, 0.372],
        [0.14, 0.365],
        [0.24, 0.29],
        [0.21, 0.27],
        [-0.06, 0.35],
        [-0.22, 0.29],
      ],
      FRONT_TIRE_WIDTH + 0.02,
      { bevelSize: 0.005, bevelThickness: 0.005 },
    );
    addMesh(this.frontWheelMount, huggerGeo, bodySlateMat);

    this.frontWheelMount.add(this.frontWheelSpin);
    addMesh(this.frontWheelSpin, createHublessTireGeometry(cfg.wheelRadius, FRONT_TIRE_WIDTH), tireMat);
    addMesh(this.frontWheelSpin, createAsymmetricSpinMarks(FRONT_TIRE_WIDTH), this.spinMarkMat, false, false);

    // 5. Rear swingarm beams + rear hollow hubless wheel + continuous glowing inner ring
    const swingGeo = new THREE.BoxGeometry(0.052, 1.0, 0.082);
    this.ownedGeometries.push(swingGeo);
    for (let i = 0; i < 2; i++) {
      const arm = new THREE.Mesh(swingGeo, darkFrameMat);
      arm.castShadow = true;
      arm.receiveShadow = true;
      this.group.add(arm);
      this.swingarmBeams.push(arm);
    }

    this.rearWheelMount.position.set(
      cfg.rearMountLocal.x,
      cfg.rearMountLocal.y - cfg.restLength,
      cfg.rearMountLocal.z,
    );
    this.group.add(this.rearWheelMount);
    addMesh(
      this.rearWheelMount,
      createHubCarrierGeometry(REAR_TIRE_WIDTH, REAR_SWINGARM_HALF_X, REAR_HUB_ATTACH_Y, REAR_HUB_ATTACH_Z),
      darkFrameMat,
    );
    addMesh(this.rearWheelMount, createHubGlowRingGeometry(REAR_TIRE_WIDTH), this.primaryEmissiveMat, false, false);

    this.rearWheelMount.add(this.rearWheelSpin);
    addMesh(this.rearWheelSpin, createHublessTireGeometry(cfg.wheelRadius, REAR_TIRE_WIDTH), tireMat);
    addMesh(this.rearWheelSpin, createAsymmetricSpinMarks(REAR_TIRE_WIDTH), this.spinMarkMat, false, false);

    // 6. Rider 2-bone IK arms (hands locked onto clip-on grips in EVERY steering, pitch & dynamic-lean pose)
    const upperArmGeo = new THREE.CylinderGeometry(0.044, 0.052, UPPER_ARM_LEN, 7);
    const forearmGeo = new THREE.BoxGeometry(0.072, FOREARM_LEN, 0.076);
    const elbowGeo = new THREE.OctahedronGeometry(0.048, 0);
    const handGeo = new THREE.BoxGeometry(0.064, 0.058, 0.082);
    this.ownedGeometries.push(upperArmGeo, forearmGeo, elbowGeo, handGeo);

    for (const side of [-1, 1] as const) {
      const upper = new THREE.Mesh(upperArmGeo, suitMat);
      const elbow = new THREE.Mesh(elbowGeo, armorPlateMat);
      const forearm = new THREE.Mesh(forearmGeo, armorPlateMat);
      const hand = new THREE.Mesh(handGeo, darkFrameMat);
      for (const m of [upper, elbow, forearm, hand]) {
        m.castShadow = true;
        m.receiveShadow = true;
        this.group.add(m);
      }
      this.arms.push({
        upper,
        elbow,
        forearm,
        hand,
        shoulderRel: side < 0 ? LEFT_SHOULDER_REL : RIGHT_SHOULDER_REL,
        gripPivotLocal: side < 0 ? LEFT_GRIP_PIVOT : RIGHT_GRIP_PIVOT,
        side,
      });
    }

    this.applyQualityIntensity(true);
    this.updateDynamicLinks(0, cfg.restLength, cfg.restLength);
  }

  private applyQualityIntensity(isHigh: boolean): void {
    if (this.lastHighQuality === isHigh) return;
    this.lastHighQuality = isHigh;
    const isNeon = this.theme === 'neon';
    if (isNeon) {
      this.primaryEmissiveMat.emissiveIntensity = isHigh ? 1.48 : 0.92;
      this.secondaryEmissiveMat.emissiveIntensity = isHigh ? 1.75 : 1.05;
      this.spinMarkMat.emissiveIntensity = isHigh ? 1.08 : 0.68;
    } else {
      this.primaryEmissiveMat.emissiveIntensity = isHigh ? 1.1 : 0.65;
      this.secondaryEmissiveMat.emissiveIntensity = isHigh ? 1.25 : 0.72;
      this.spinMarkMat.emissiveIntensity = isHigh ? 0.45 : 0.28;
    }
  }

  private placeSpanMesh(mesh: THREE.Mesh, a: THREE.Vector3, b: THREE.Vector3): void {
    this.tmpDir.subVectors(b, a);
    const len = Math.max(this.tmpDir.length(), 0.001);
    this.tmpDir.multiplyScalar(1 / len);
    mesh.position.addVectors(a, b).multiplyScalar(0.5);
    mesh.scale.set(1, len, 1);
    mesh.quaternion.setFromUnitVectors(UP_VEC, this.tmpDir);
  }

  private updateDynamicLinks(steerAngle: number, frontLen: number, rearLen: number): void {
    const cfg = BIKE_CONFIG;
    const frontY = cfg.frontMountLocal.y - frontLen;
    const rearY = cfg.rearMountLocal.y - rearLen;

    // 1. Front fork legs: triple clamp -> outer perimeter boss of front hubless ring
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1;
      this.tmpA.set(side * FRONT_FORK_HALF_X, FORK_TOP_ANCHOR_LOCAL.y, FORK_TOP_ANCHOR_LOCAL.z);
      this.tmpB.set(side * FRONT_FORK_HALF_X, frontY + FRONT_HUB_ATTACH_Y, FRONT_HUB_ATTACH_Z);
      this.placeSpanMesh(this.forkLegs[i], this.tmpA, this.tmpB);
    }

    // 2. Rear swingarm beams: chassis pivot -> outer perimeter boss of rear hubless ring
    for (let i = 0; i < 2; i++) {
      const side = i === 0 ? -1 : 1;
      this.tmpA.set(side * REAR_SWINGARM_HALF_X, SWINGARM_PIVOT_Y, SWINGARM_PIVOT_Z);
      this.tmpB.set(
        side * REAR_SWINGARM_HALF_X,
        rearY + REAR_HUB_ATTACH_Y,
        cfg.rearMountLocal.z + REAR_HUB_ATTACH_Z,
      );
      this.placeSpanMesh(this.swingarmBeams[i], this.tmpA, this.tmpB);
    }

    // 3. Rider hands locked onto clip-on grips via 2-bone IK (following dynamic rider torso lean!)
    this.tmpQuat.setFromAxisAngle(UP_VEC, steerAngle);
    this.tmpEuler.set(this.leanPitch, 0, this.leanBank, 'XYZ');
    this.tmpRiderQuat.setFromEuler(this.tmpEuler);
    this.riderUpperPivot.quaternion.copy(this.tmpRiderQuat);

    for (const arm of this.arms) {
      // Shoulder position transformed through live dynamic riderUpperPivot lean
      this.tmpA.copy(arm.shoulderRel).applyQuaternion(this.tmpRiderQuat).add(RIDER_UPPER_PIVOT);

      // Grip position transformed through live frontForkPivot steering rotation
      this.tmpB
        .copy(arm.gripPivotLocal)
        .applyQuaternion(this.tmpQuat)
        .add(this.frontForkPivot.position);

      this.tmpC.subVectors(this.tmpB, this.tmpA);
      const maxReach = UPPER_ARM_LEN + FOREARM_LEN - 0.004;
      const dist = Math.min(Math.max(this.tmpC.length(), 0.06), maxReach);
      this.tmpC.normalize();

      const cosAngle =
        (UPPER_ARM_LEN * UPPER_ARM_LEN + dist * dist - FOREARM_LEN * FOREARM_LEN) /
        (2 * UPPER_ARM_LEN * dist);
      const clampedCos = Math.max(-1, Math.min(1, cosAngle));
      const along = UPPER_ARM_LEN * clampedCos;
      const perpLen = Math.sqrt(Math.max(0, UPPER_ARM_LEN * UPPER_ARM_LEN - along * along));

      this.tmpPole.set(arm.side * 0.78, -0.58, 0.24);
      const proj = this.tmpPole.dot(this.tmpC);
      this.tmpPerp.copy(this.tmpPole).addScaledVector(this.tmpC, -proj);
      if (this.tmpPerp.lengthSq() < 1e-6) {
        this.tmpPerp.set(arm.side, 0, 0);
      } else {
        this.tmpPerp.normalize();
      }

      this.tmpElbow
        .copy(this.tmpA)
        .addScaledVector(this.tmpC, along)
        .addScaledVector(this.tmpPerp, perpLen);

      this.placeSpanMesh(arm.upper, this.tmpA, this.tmpElbow);
      arm.upper.scale.y /= UPPER_ARM_LEN;

      this.placeSpanMesh(arm.forearm, this.tmpElbow, this.tmpB);
      arm.forearm.scale.y /= FOREARM_LEN;

      arm.elbow.position.copy(this.tmpElbow);
      arm.hand.position.copy(this.tmpB);
      this.tmpD.subVectors(this.tmpB, this.tmpElbow).normalize();
      arm.hand.quaternion.setFromUnitVectors(UP_VEC, this.tmpD);
    }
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

    this.applyQualityIntensity(isHighQuality);

    // Subtle dynamic rider lean: tuck forward under accel/throttle, upright under braking, bank into turns
    const accel = (state.speedMs - this.prevSpeedMs) * 60;
    this.prevSpeedMs = state.speedMs;
    const clampedAccel = Math.max(-10, Math.min(10, accel));
    const targetPitch = Math.max(
      -0.13,
      Math.min(0.14, -throttle * 0.095 - clampedAccel * 0.008),
    );
    const speedFactor = Math.min(Math.max(state.speedMs / 18, 0), 1);
    const targetBank = Math.max(
      -0.2,
      Math.min(0.2, state.steerAngle * 0.42 * (0.35 + 0.65 * speedFactor) - state.localAngVel.y * 0.045),
    );
    this.leanPitch += (targetPitch - this.leanPitch) * 0.14;
    this.leanBank += (targetBank - this.leanBank) * 0.16;

    this.frontForkPivot.rotation.y = state.steerAngle;
    this.frontWheelMount.position.y =
      BIKE_CONFIG.frontMountLocal.y - state.front.currentLength;
    this.rearWheelMount.position.y =
      BIKE_CONFIG.rearMountLocal.y - state.rear.currentLength;

    this.frontWheelSpin.rotation.x = -state.wheelSpinAngle;
    this.rearWheelSpin.rotation.x = -state.wheelSpinAngle;

    this.updateDynamicLinks(
      state.steerAngle,
      state.front.currentLength,
      state.rear.currentLength,
    );

    // Compact twin plasma exhaust cones (tight length so track & next landing stay completely clear)
    const speedNorm = Math.min(Math.max(state.speedMs / 25, 0), 1);
    const power = Math.min(1, throttle * 0.78 + speedNorm * 0.28);
    const flicker = 0.9 + 0.12 * Math.sin(elapsed * 48) + 0.06 * Math.sin(elapsed * 83);
    const lenScale = (0.2 + power * 0.96) * flicker;
    const radScale = 0.72 + power * 0.28;
    const isNeon = this.theme === 'neon';

    this.thrusterOuterMat.opacity = isNeon
      ? (isHighQuality ? 0.56 : 0.4) + power * 0.22
      : (isHighQuality ? 0.28 : 0.2) + power * 0.18;
    this.thrusterInnerMat.opacity = isNeon
      ? (isHighQuality ? 0.7 : 0.52) + power * 0.22
      : (isHighQuality ? 0.42 : 0.3) + power * 0.2;

    for (const flame of this.thrusters) {
      flame.outer.scale.set(radScale, radScale, lenScale);
      flame.inner.scale.set(radScale * 0.88, radScale * 0.88, lenScale * 0.82);
    }
  }

  dispose(): void {
    for (const geo of this.ownedGeometries) geo.dispose();
    for (const mat of this.ownedMaterials) mat.dispose();
  }
}
