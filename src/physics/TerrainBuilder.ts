export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface GroundPlaneData {
  center: Vec3;
  halfExtents: Vec3;
}

export interface TerrainMeshData {
  name: string;
  vertices: Float32Array;
  indices: Uint32Array;
  color: number;
}

export interface TerrainData {
  ground: GroundPlaneData;
  ramps: TerrainMeshData[];
}

interface ProfilePoint {
  z: number;
  y: number;
}

/**
 * Builds a closed solid prism extruded along X from a 2D (z, y) profile.
 * Profile points must be ordered from higher Z (nearer spawn) to lower Z (along -Z).
 * All triangles use CCW outward-facing winding.
 */
function buildExtrudedPrism(
  name: string,
  profile: ProfilePoint[],
  width: number,
  color: number,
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
    positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    indices.push(base, base + 1, base + 2);
  };

  for (let i = 0; i < profile.length - 1; i++) {
    const p0 = profile[i];
    const p1 = profile[i + 1];

    // Top surface (+Y-ish outward normal)
    pushTri(-hw, p0.y, p0.z, hw, p0.y, p0.z, -hw, p1.y, p1.z);
    pushTri(hw, p0.y, p0.z, hw, p1.y, p1.z, -hw, p1.y, p1.z);

    // Left side (-X outward normal)
    if (p0.y > 0 || p1.y > 0) {
      pushTri(-hw, p0.y, p0.z, -hw, p1.y, p1.z, -hw, 0, p0.z);
      pushTri(-hw, 0, p0.z, -hw, p1.y, p1.z, -hw, 0, p1.z);
    }

    // Right side (+X outward normal)
    if (p0.y > 0 || p1.y > 0) {
      pushTri(hw, p0.y, p0.z, hw, 0, p0.z, hw, p1.y, p1.z);
      pushTri(hw, 0, p0.z, hw, 0, p1.z, hw, p1.y, p1.z);
    }

    // Bottom surface (-Y outward normal)
    pushTri(-hw, 0, p0.z, -hw, 0, p1.z, hw, 0, p0.z);
    pushTri(hw, 0, p0.z, -hw, 0, p1.z, hw, 0, p1.z);
  }

  // Front cap at profile[0] (+Z outward normal)
  const first = profile[0];
  if (first.y > 0.001) {
    pushTri(-hw, 0, first.z, hw, 0, first.z, -hw, first.y, first.z);
    pushTri(hw, 0, first.z, hw, first.y, first.z, -hw, first.y, first.z);
  }

  // Back cap at profile[last] (-Z outward normal)
  const last = profile[profile.length - 1];
  if (last.y > 0.001) {
    pushTri(-hw, 0, last.z, -hw, last.y, last.z, hw, 0, last.z);
    pushTri(hw, 0, last.z, -hw, last.y, last.z, hw, last.y, last.z);
  }

  return {
    name,
    vertices: new Float32Array(positions),
    indices: new Uint32Array(indices),
    color,
  };
}

export function buildTerrainData(): TerrainData {
  // Flat ground plane: top surface sits at exact y = 0.
  const ground: GroundPlaneData = {
    center: { x: 0, y: -1, z: -45 },
    halfExtents: { x: 110, y: 1, z: 160 },
  };

  // Takeoff ramp: z = -32 -> -46 (14m long, 10m wide, 3.0m high)
  // Smooth concave curve gives progressive suspension loading with an ~18° lip.
  const rampStartZ = -32;
  const rampLength = 14;
  const rampHeight = 3.0;
  const rampSegments = 24;
  const rampProfile: ProfilePoint[] = [];

  for (let i = 0; i <= rampSegments; i++) {
    const t = i / rampSegments;
    const z = rampStartZ - t * rampLength;
    const y = rampHeight * Math.pow(t, 1.45);
    rampProfile.push({ z, y });
  }

  const takeoffRamp = buildExtrudedPrism('takeoff-ramp', rampProfile, 10, 0xd47834);

  // Landing slope: gentle backslope (-54 -> -58), short crest (-58 -> -60),
  // concave downslope (-60 -> -88) for forgiving landings across 14-24 m/s.
  const landingProfile: ProfilePoint[] = [];
  const backStartZ = -54;
  const backLength = 4;
  const landingHeight = 3.0;
  const backSegments = 4;

  for (let i = 0; i < backSegments; i++) {
    const t = i / backSegments;
    landingProfile.push({
      z: backStartZ - t * backLength,
      y: landingHeight * t,
    });
  }

  landingProfile.push({ z: -58, y: landingHeight });
  landingProfile.push({ z: -60, y: landingHeight });

  const downStartZ = -60;
  const downLength = 28;
  const downSegments = 20;
  for (let i = 1; i <= downSegments; i++) {
    const t = i / downSegments;
    landingProfile.push({
      z: downStartZ - t * downLength,
      y: landingHeight * Math.pow(1 - t, 1.3),
    });
  }

  const landingSlope = buildExtrudedPrism('landing-slope', landingProfile, 14, 0x7c8f58);

  return {
    ground,
    ramps: [takeoffRamp, landingSlope],
  };
}
