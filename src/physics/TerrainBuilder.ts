export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface DeckSegment {
  kind: 'deck';
  name: string;
  zStart: number;
  zEnd: number;
  width: number;
  topY: number;
  thickness: number;
  color: number;
  xOffset?: number;
  edgeMarkerFront?: boolean;
  edgeMarkerBack?: boolean;
}

export interface WhoopsSegment {
  kind: 'whoops';
  name: string;
  zStart: number;
  width: number;
  count: number;
  wavelength: number;
  amplitude: number;
  baseY: number;
  samplesPerWave: number;
  color: number;
  xOffset?: number;
}

export interface RampSegment {
  kind: 'ramp';
  name: string;
  zStart: number;
  length: number;
  width: number;
  startY: number;
  endY: number;
  curvePower: number;
  segments: number;
  color: number;
  xOffset?: number;
}

export interface LandingSegment {
  kind: 'landing';
  name: string;
  zStart: number;
  backLength: number;
  crestLength: number;
  downLength: number;
  width: number;
  baseY: number;
  height: number;
  curvePower: number;
  segments: number;
  color: number;
  xOffset?: number;
}

export type CourseSegment =
  | DeckSegment
  | WhoopsSegment
  | RampSegment
  | LandingSegment;

export interface CheckpointDef {
  id: number;
  label: string;
  triggerZ: number;
  spawn: Vec3;
  halfWidth: number;
  deckY: number;
  showArch: boolean;
}

export interface TargetTimes {
  gold: number;
  silver: number;
  bronze: number;
}

export interface CourseDefinition {
  id: string;
  name: string;
  fallRespawnY: number;
  targetTimes?: TargetTimes;
  segments: CourseSegment[];
  checkpoints: CheckpointDef[];
}

export interface TerrainBoxData {
  name: string;
  center: Vec3;
  halfExtents: Vec3;
  color: number;
  isDeck: boolean;
  edgeMarkerFront?: boolean;
  edgeMarkerBack?: boolean;
}

export interface TerrainMeshData {
  name: string;
  vertices: Float32Array;
  indices: Uint32Array;
  color: number;
}

export interface TerrainData {
  course: CourseDefinition;
  boxes: TerrainBoxData[];
  meshes: TerrainMeshData[];
}

interface ProfilePoint {
  z: number;
  y: number;
}

/**
 * Single source of truth for the Phase 2 stunt course.
 * Both Rapier physics colliders and Three.js visual meshes are built from this data.
 *
 * Track runs along -Z:
 *   Start (z = 0) -> Whoops (z = -16..-55) -> CP1 (z = -60)
 *   -> Gap Jump (ramp -90..-104, 15m void -104..-119, landing -119..-149) -> CP2 (z = -156)
 *   -> Mega Ramp (ramp -196..-222, 22m void -222..-244, landing -244..-292) -> Finish CP3 (z = -302)
 */
export const PHASE2_COURSE: CourseDefinition = {
  id: 'level-1',
  name: 'City Warmup',
  fallRespawnY: -6,
  segments: [
    // Deck 1: start straight, whoops bed, and gap jump approach
    {
      kind: 'deck',
      name: 'deck-start-whoops',
      zStart: 16,
      zEnd: -104,
      width: 24,
      topY: 0,
      thickness: 2,
      color: 0x566848,
      edgeMarkerBack: true,
    },
    // Section 1: Whoops
    {
      kind: 'whoops',
      name: 'whoops-section',
      zStart: -16,
      width: 12,
      count: 4,
      wavelength: 9.0,
      amplitude: 0.38,
      baseY: 0,
      samplesPerWave: 14,
      color: 0xb8844c,
    },
    // Section 2: Gap jump takeoff ramp (ends flush with open 15m gap at z = -104)
    {
      kind: 'ramp',
      name: 'gap-takeoff-ramp',
      zStart: -90,
      length: 14,
      width: 12,
      startY: 0,
      endY: 3.2,
      curvePower: 1.45,
      segments: 24,
      color: 0xd47834,
    },
    // Deck 2: gap landing and mega ramp approach (open void z = -104..-119)
    {
      kind: 'deck',
      name: 'deck-gap-to-mega',
      zStart: -119,
      zEnd: -222,
      width: 24,
      topY: 0,
      thickness: 2,
      color: 0x566848,
      edgeMarkerFront: true,
      edgeMarkerBack: true,
    },
    // Section 2: Gap jump landing slope
    {
      kind: 'landing',
      name: 'gap-landing-slope',
      zStart: -119,
      backLength: 0,
      crestLength: 4,
      downLength: 26,
      width: 14,
      baseY: 0,
      height: 2.6,
      curvePower: 1.3,
      segments: 20,
      color: 0x7c8f58,
    },
    // Section 3: Mega ramp (ends flush with open 22m mega gap at z = -222)
    {
      kind: 'ramp',
      name: 'mega-takeoff-ramp',
      zStart: -196,
      length: 26,
      width: 14,
      startY: 0,
      endY: 8.0,
      curvePower: 1.55,
      segments: 32,
      color: 0xe05d2c,
    },
    // Deck 3: mega landing & finish run-out (open void z = -222..-244)
    {
      kind: 'deck',
      name: 'deck-mega-landing',
      zStart: -244,
      zEnd: -340,
      width: 30,
      topY: 0,
      thickness: 2,
      color: 0x566848,
      edgeMarkerFront: true,
      edgeMarkerBack: true,
    },
    // Section 3: Mega ramp landing slope
    {
      kind: 'landing',
      name: 'mega-landing-slope',
      zStart: -244,
      backLength: 0,
      crestLength: 6,
      downLength: 42,
      width: 20,
      baseY: 0,
      height: 7.2,
      curvePower: 1.35,
      segments: 28,
      color: 0x7c8f58,
    },
  ],
  checkpoints: [
    {
      id: 0,
      label: 'Start',
      triggerZ: 0,
      spawn: { x: 0, y: 1.5, z: 0 },
      halfWidth: 12,
      deckY: 0,
      showArch: false,
    },
    {
      id: 1,
      label: 'Whoops',
      triggerZ: -60,
      spawn: { x: 0, y: 1.5, z: -60 },
      halfWidth: 12,
      deckY: 0,
      showArch: true,
    },
    {
      id: 2,
      label: 'Gap Jump',
      triggerZ: -156,
      spawn: { x: 0, y: 1.5, z: -156 },
      halfWidth: 12,
      deckY: 0,
      showArch: true,
    },
    {
      id: 3,
      label: 'Finish',
      triggerZ: -302,
      spawn: { x: 0, y: 1.5, z: -302 },
      halfWidth: 15,
      deckY: 0,
      showArch: true,
    },
  ],
};

/**
 * Builds a closed solid prism extruded along X from a 2D (z, y) profile.
 * Profile points must be ordered from higher Z (nearer spawn) to lower Z (along -Z).
 * All triangles use CCW outward-facing winding.
 */
function buildExtrudedPrism(
  name: string,
  profile: ProfilePoint[],
  width: number,
  bottomY: number,
  color: number,
  xOffset = 0,
): TerrainMeshData {
  const hw = width * 0.5;
  const positions: number[] = [];
  const indices: number[] = [];

  const pushTri = (
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
  ): void => {
    const base = positions.length / 3;
    positions.push(
      ax + xOffset, ay, az,
      bx + xOffset, by, bz,
      cx + xOffset, cy, cz,
    );
    indices.push(base, base + 1, base + 2);
  };

  for (let i = 0; i < profile.length - 1; i++) {
    const p0 = profile[i];
    const p1 = profile[i + 1];

    // Top surface (+Y-ish outward normal)
    pushTri(-hw, p0.y, p0.z, hw, p0.y, p0.z, -hw, p1.y, p1.z);
    pushTri(hw, p0.y, p0.z, hw, p1.y, p1.z, -hw, p1.y, p1.z);

    // Left side (-X outward normal)
    if (p0.y > bottomY || p1.y > bottomY) {
      pushTri(-hw, p0.y, p0.z, -hw, p1.y, p1.z, -hw, bottomY, p0.z);
      pushTri(-hw, bottomY, p0.z, -hw, p1.y, p1.z, -hw, bottomY, p1.z);
    }

    // Right side (+X outward normal)
    if (p0.y > bottomY || p1.y > bottomY) {
      pushTri(hw, p0.y, p0.z, hw, bottomY, p0.z, hw, p1.y, p1.z);
      pushTri(hw, bottomY, p0.z, hw, bottomY, p1.z, hw, p1.y, p1.z);
    }

    // Bottom surface (-Y outward normal)
    pushTri(-hw, bottomY, p0.z, -hw, bottomY, p1.z, hw, bottomY, p0.z);
    pushTri(hw, bottomY, p0.z, -hw, bottomY, p1.z, hw, bottomY, p1.z);
  }

  // Front cap at profile[0] (+Z outward normal)
  const first = profile[0];
  if (first.y > bottomY + 0.001) {
    pushTri(-hw, bottomY, first.z, hw, bottomY, first.z, -hw, first.y, first.z);
    pushTri(hw, bottomY, first.z, hw, first.y, first.z, -hw, first.y, first.z);
  }

  // Back cap at profile[last] (-Z outward normal)
  const last = profile[profile.length - 1];
  if (last.y > bottomY + 0.001) {
    pushTri(-hw, bottomY, last.z, -hw, last.y, last.z, hw, bottomY, last.z);
    pushTri(hw, bottomY, last.z, -hw, last.y, last.z, hw, last.y, last.z);
  }

  return {
    name,
    vertices: new Float32Array(positions),
    indices: new Uint32Array(indices),
    color,
  };
}

function buildSegmentGeometry(segment: CourseSegment): {
  box?: TerrainBoxData;
  mesh?: TerrainMeshData;
} {
  switch (segment.kind) {
    case 'deck': {
      const length = Math.abs(segment.zStart - segment.zEnd);
      const centerZ = (segment.zStart + segment.zEnd) * 0.5;
      return {
        box: {
          name: segment.name,
          center: {
            x: segment.xOffset ?? 0,
            y: segment.topY - segment.thickness * 0.5,
            z: centerZ,
          },
          halfExtents: {
            x: segment.width * 0.5,
            y: segment.thickness * 0.5,
            z: length * 0.5,
          },
          color: segment.color,
          isDeck: true,
          edgeMarkerFront: segment.edgeMarkerFront,
          edgeMarkerBack: segment.edgeMarkerBack,
        },
      };
    }

    case 'whoops': {
      const totalSamples = segment.count * segment.samplesPerWave;
      const profile: ProfilePoint[] = [];
      for (let i = 0; i <= totalSamples; i++) {
        const waveT = i / segment.samplesPerWave;
        const z = segment.zStart - waveT * segment.wavelength;
        const y =
          segment.baseY +
          segment.amplitude * 0.5 * (1 - Math.cos(Math.PI * 2 * waveT));
        profile.push({ z, y });
      }
      return {
        mesh: buildExtrudedPrism(
          segment.name,
          profile,
          segment.width,
          segment.baseY,
          segment.color,
          segment.xOffset ?? 0,
        ),
      };
    }

    case 'ramp': {
      const profile: ProfilePoint[] = [];
      for (let i = 0; i <= segment.segments; i++) {
        const t = i / segment.segments;
        const z = segment.zStart - t * segment.length;
        const y =
          segment.startY +
          (segment.endY - segment.startY) * Math.pow(t, segment.curvePower);
        profile.push({ z, y });
      }
      return {
        mesh: buildExtrudedPrism(
          segment.name,
          profile,
          segment.width,
          segment.startY,
          segment.color,
          segment.xOffset ?? 0,
        ),
      };
    }

    case 'landing': {
      const profile: ProfilePoint[] = [];
      const topY = segment.baseY + segment.height;

      if (segment.backLength > 0) {
        const backSteps = 4;
        for (let i = 0; i < backSteps; i++) {
          const t = i / backSteps;
          profile.push({
            z: segment.zStart - t * segment.backLength,
            y: segment.baseY + segment.height * t,
          });
        }
      }

      const crestStartZ = segment.zStart - segment.backLength;
      profile.push({ z: crestStartZ, y: topY });

      const crestEndZ = crestStartZ - segment.crestLength;
      if (segment.crestLength > 0) {
        profile.push({ z: crestEndZ, y: topY });
      }

      for (let i = 1; i <= segment.segments; i++) {
        const t = i / segment.segments;
        profile.push({
          z: crestEndZ - t * segment.downLength,
          y: segment.baseY + segment.height * Math.pow(1 - t, segment.curvePower),
        });
      }

      return {
        mesh: buildExtrudedPrism(
          segment.name,
          profile,
          segment.width,
          segment.baseY,
          segment.color,
          segment.xOffset ?? 0,
        ),
      };
    }
  }
}

export function buildTerrainData(course: CourseDefinition = PHASE2_COURSE): TerrainData {
  const boxes: TerrainBoxData[] = [];
  const meshes: TerrainMeshData[] = [];

  for (const segment of course.segments) {
    const built = buildSegmentGeometry(segment);
    if (built.box) boxes.push(built.box);
    if (built.mesh) meshes.push(built.mesh);
  }

  return { course, boxes, meshes };
}
