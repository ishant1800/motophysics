import * as THREE from 'three';
import { BIKE_CONFIG, type BikeState } from '../physics/BikeController.ts';
import type { CourseDefinition } from '../physics/TerrainBuilder.ts';
import type { RaceState } from '../core/RaceManager.ts';
import { BikeMesh } from './BikeMesh.ts';
import type { ProceduralTextureLibrary } from './ProceduralTextures.ts';
import type { SceneTheme } from './Theme.ts';

const GRAVITY = 9.81;
const RIVAL_LANE_OFFSET_X = 2.2;
const WHEEL_BASE_HALF = 0.72; // matches BIKE_CONFIG front/rear Z mount distance
const STATIC_SAG =
  (BIKE_CONFIG.mass * GRAVITY * 0.5) / BIKE_CONFIG.frontSpringStiffness;
const REST_SUSP_LEN = Math.max(
  BIKE_CONFIG.minLength,
  BIKE_CONFIG.restLength - STATIC_SAG,
);
// Distance from bike chassis origin to bottom of tires at static sag on flat ground
const CHASSIS_GROUND_OFFSET =
  -BIKE_CONFIG.frontMountLocal.y + REST_SUSP_LEN + BIKE_CONFIG.wheelRadius;
const LAUNCH_TAU = 1.65; // snappy exponential launch curve matching player low-end pickup

interface SurfaceSample {
  y: number;
  slope: number; // dy/dz (negative means rising as bike moves toward -Z)
  isRamp: boolean;
  isWhoops: boolean;
  isLanding: boolean;
  segmentEndZ: number;
}

interface NextLandingInfo {
  startZ: number;
  crestY: number;
}

interface RivalSimState {
  x: number;
  vx: number;
  y: number; // wheel-bottom contact elevation (or airborne wheel-bottom height)
  vy: number;
  z: number;
  speed: number;
  pitch: number; // rad (+ = nose up, - = nose down)
  yaw: number; // rad (+ = left toward -X, - = right toward +X)
  roll: number; // rad (banking lean)
  wheelSpin: number;
  frontLen: number;
  rearLen: number;
  frontCompVel: number;
  rearCompVel: number;
  airborne: boolean;
  airtime: number;
  finished: boolean;
  elapsed: number;
  throttle: number;
  steerAngle: number;
}

function sampleCourseSurface(
  course: CourseDefinition,
  x: number,
  z: number,
): SurfaceSample | null {
  let best: SurfaceSample | null = null;

  for (const seg of course.segments) {
    const xOff = seg.xOffset ?? 0;
    const hw = seg.width * 0.5;
    if (Math.abs(x - xOff) > hw + 0.05) continue;

    if (seg.kind === 'deck') {
      if (z <= seg.zStart && z >= seg.zEnd) {
        if (!best || seg.topY > best.y) {
          best = {
            y: seg.topY,
            slope: 0,
            isRamp: false,
            isWhoops: false,
            isLanding: false,
            segmentEndZ: seg.zEnd,
          };
        }
      }
    } else if (seg.kind === 'whoops') {
      const zEnd = seg.zStart - seg.count * seg.wavelength;
      if (z <= seg.zStart && z >= zEnd) {
        const waveT = (seg.zStart - z) / seg.wavelength;
        const y = seg.baseY + seg.amplitude * 0.5 * (1 - Math.cos(Math.PI * 2 * waveT));
        // d(y)/d(z) = d(y)/d(waveT) * (-1/wavelength)
        const dydw = seg.amplitude * Math.PI * Math.sin(Math.PI * 2 * waveT);
        const slope = -dydw / seg.wavelength;
        if (!best || y > best.y) {
          best = {
            y,
            slope,
            isRamp: false,
            isWhoops: true,
            isLanding: false,
            segmentEndZ: zEnd,
          };
        }
      }
    } else if (seg.kind === 'ramp') {
      const zEnd = seg.zStart - seg.length;
      if (z <= seg.zStart && z >= zEnd) {
        const t = Math.min(Math.max((seg.zStart - z) / seg.length, 0), 1);
        const dy = seg.endY - seg.startY;
        const y = seg.startY + dy * Math.pow(t, seg.curvePower);
        const dtSlope =
          t > 0.001
            ? seg.curvePower * Math.pow(t, seg.curvePower - 1)
            : 0;
        const slope = -(dy * dtSlope) / seg.length;
        if (!best || y > best.y) {
          best = {
            y,
            slope,
            isRamp: true,
            isWhoops: false,
            isLanding: false,
            segmentEndZ: zEnd,
          };
        }
      }
    } else if (seg.kind === 'landing') {
      const crestStartZ = seg.zStart - seg.backLength;
      const crestEndZ = crestStartZ - seg.crestLength;
      const zEnd = crestEndZ - seg.downLength;
      if (z <= seg.zStart && z >= zEnd) {
        let y = seg.baseY;
        let slope = 0;
        if (z > crestStartZ && seg.backLength > 0) {
          const t = (seg.zStart - z) / seg.backLength;
          y = seg.baseY + seg.height * t;
          slope = -seg.height / seg.backLength;
        } else if (z >= crestEndZ) {
          y = seg.baseY + seg.height;
          slope = 0;
        } else {
          const t = Math.min(Math.max((crestEndZ - z) / seg.downLength, 0), 1);
          const oneMinusT = Math.max(1 - t, 0);
          y = seg.baseY + seg.height * Math.pow(oneMinusT, seg.curvePower);
          const dydt = -seg.height * seg.curvePower * Math.pow(oneMinusT, seg.curvePower - 1);
          slope = -dydt / seg.downLength;
        }
        if (!best || y > best.y) {
          best = {
            y,
            slope,
            isRamp: false,
            isWhoops: false,
            isLanding: true,
            segmentEndZ: zEnd,
          };
        }
      }
    }
  }

  return best;
}

function findNextLanding(course: CourseDefinition, fromZ: number): NextLandingInfo | null {
  let closest: NextLandingInfo | null = null;
  for (const seg of course.segments) {
    if (seg.kind === 'landing') {
      if (seg.zStart < fromZ - 1.0) {
        if (!closest || seg.zStart > closest.startZ) {
          closest = { startZ: seg.zStart, crestY: seg.baseY + seg.height };
        }
      }
    } else if (seg.kind === 'deck') {
      if (seg.zStart < fromZ - 1.0) {
        if (!closest || seg.zStart > closest.startZ) {
          closest = { startZ: seg.zStart, crestY: seg.topY };
        }
      }
    }
  }
  return closest;
}

function getTargetLaneX(course: CourseDefinition, z: number): number {
  // Look slightly ahead so the rival glides smoothly toward staggered ramps (e.g., Level 2)
  const lookZ = z - 12;
  let targetX = RIVAL_LANE_OFFSET_X;

  for (const seg of course.segments) {
    if (seg.kind !== 'ramp' && seg.kind !== 'landing') continue;
    const zEnd =
      seg.kind === 'ramp'
        ? seg.zStart - seg.length
        : seg.zStart - seg.backLength - seg.crestLength - seg.downLength;
    if (lookZ <= seg.zStart + 14 && lookZ >= zEnd - 2) {
      const xOff = seg.xOffset ?? 0;
      const hw = seg.width * 0.5;
      const safeMargin = 1.85;
      const minX = xOff - hw + safeMargin;
      const maxX = xOff + hw - safeMargin;
      const preferred = xOff + RIVAL_LANE_OFFSET_X;
      targetX = Math.min(Math.max(preferred, minX), maxX);
      break;
    }
  }

  return targetX;
}

function getCourseLastDeckEndZ(course: CourseDefinition): number {
  let minZ = -100;
  for (const seg of course.segments) {
    if (seg.kind === 'deck' && seg.zEnd < minZ) {
      minZ = seg.zEnd;
    }
  }
  return minZ;
}

function stepRivalPhysics(
  sim: RivalSimState,
  course: CourseDefinition,
  vCruise: number,
  finishZ: number,
  lastDeckEndZ: number,
  dt: number,
  racing: boolean,
): void {
  if (!racing) {
    sim.throttle = 0;
    sim.speed = 0;
    return;
  }

  sim.elapsed += dt;

  // Compute longitudinal target speed (realistic low-end launch + gentle slope/whoops modulation)
  const surface = sampleCourseSurface(course, sim.x, sim.z);
  const rampSlope = surface ? -surface.slope : 0; // positive when climbing uphill toward -Z

  let targetSpeed = 0;
  if (!sim.finished) {
    const launchFactor = 1 - Math.exp(-sim.elapsed / LAUNCH_TAU);
    targetSpeed = vCruise * launchFactor;
    if (surface) {
      if (surface.isRamp) targetSpeed *= 0.94;
      else if (surface.isWhoops) targetSpeed *= 0.91;
      else if (surface.isLanding && rampSlope < -0.05) targetSpeed *= 1.09;
    }
    sim.throttle = sim.elapsed < 0.1 ? 1.0 : Math.min(1, Math.max(0.55, targetSpeed / Math.max(vCruise, 1)));
  } else {
    targetSpeed = 0;
    sim.throttle = 0;
  }

  // Smooth acceleration / coast-down rate
  const accelRate = sim.finished ? 6.5 : sim.speed < targetSpeed ? 11.5 : 4.2;
  const maxStep = accelRate * dt;
  if (sim.speed < targetSpeed) {
    sim.speed = Math.min(targetSpeed, sim.speed + maxStep);
  } else {
    sim.speed = Math.max(targetSpeed, sim.speed - maxStep);
  }

  // Smooth lateral lane tracking (keeps rival aligned on staggered ramps with natural lean)
  const targetX = sim.finished ? RIVAL_LANE_OFFSET_X : getTargetLaneX(course, sim.z);
  const xErr = targetX - sim.x;
  const desiredVx = Math.max(-4.5, Math.min(4.5, xErr * 2.2));
  const vxBlend = 1 - Math.exp(-6.0 * dt);
  sim.vx += (desiredVx - sim.vx) * vxBlend;
  if (sim.airborne) {
    // Reduce lateral steering mid-air (keeps ballistic line believable)
    sim.vx *= 1 - Math.min(dt * 1.2, 0.2);
  }

  const prevZ = sim.z;
  const prevX = sim.x;
  sim.z -= sim.speed * dt;
  sim.x += sim.vx * dt;

  // Clamp before end of final deck after finish
  if (sim.z < lastDeckEndZ + 4.0) {
    sim.z = lastDeckEndZ + 4.0;
    sim.speed = 0;
    sim.throttle = 0;
  }

  // Heading yaw & natural lean into turns
  const dx = sim.x - prevX;
  const dz = prevZ - sim.z; // positive forward
  const targetYaw = dz > 0.001 ? Math.atan2(-dx, dz) : 0;
  const yawBlend = 1 - Math.exp(-10.0 * dt);
  sim.yaw += (targetYaw - sim.yaw) * yawBlend;
  sim.steerAngle = Math.max(-0.28, Math.min(0.28, targetYaw * 1.4));
  const targetRoll = Math.max(
    -0.28,
    Math.min(0.28, sim.vx * 0.065 * Math.min(sim.speed / 12, 1)),
  );
  sim.roll += (targetRoll - sim.roll) * (1 - Math.exp(-9.0 * dt));

  // Vertical motion: ground tracking vs ballistic jump arcs
  const nextSurf = sampleCourseSurface(course, sim.x, sim.z);

  if (!sim.airborne) {
    const fellOffEdge = !nextSurf || nextSurf.y < sim.y - 0.35;
    if (fellOffEdge) {
      // Launch ballistically off the ramp lip!
      sim.airborne = true;
      sim.airtime = 0;
      const forwardSlope = surface ? Math.max(0, -surface.slope) : 0;
      let launchVy = sim.speed * forwardSlope;

      // Safety guarantee: ensure the rival's ballistic arc always clears the upcoming landing crest
      const nextLanding = findNextLanding(course, sim.z);
      if (nextLanding && sim.speed > 4) {
        const gapDist = Math.max(sim.z - nextLanding.startZ, 0.5);
        const flightTime = gapDist / sim.speed;
        const naturalY = sim.y + launchVy * flightTime - 0.5 * GRAVITY * flightTime * flightTime;
        const minClearY = nextLanding.crestY + 0.55;
        if (naturalY < minClearY) {
          const neededVy =
            (minClearY - sim.y + 0.5 * GRAVITY * flightTime * flightTime) / flightTime;
          launchVy = Math.max(launchVy, neededVy);
        }
      }
      sim.vy = launchVy;
    } else if (nextSurf) {
      sim.y = nextSurf.y;
      sim.vy = sim.speed * -nextSurf.slope;
      // Front/rear wheel contact heights give authentic pitch along ramps & whoops
      const frontSurf = sampleCourseSurface(course, sim.x, sim.z - WHEEL_BASE_HALF);
      const rearSurf = sampleCourseSurface(course, sim.x, sim.z + WHEEL_BASE_HALF);
      const fY = frontSurf ? frontSurf.y : nextSurf.y;
      const rY = rearSurf ? rearSurf.y : nextSurf.y;
      const terrainPitch = Math.atan2(fY - rY, WHEEL_BASE_HALF * 2);
      // Slight launch squat pitch on initial acceleration
      const accelSquat =
        sim.elapsed < 2.2 && !sim.finished
          ? 0.045 * Math.exp(-sim.elapsed * 0.9)
          : 0;
      const pitchTarget = Math.max(-0.55, Math.min(0.65, terrainPitch + accelSquat));
      sim.pitch += (pitchTarget - sim.pitch) * (1 - Math.exp(-14.0 * dt));

      // Subtle suspension bounce on whoops & fast transitions
      if (nextSurf.isWhoops) {
        const targetComp = Math.max(0.32, Math.min(0.58, REST_SUSP_LEN + nextSurf.slope * 0.06));
        sim.frontLen += (targetComp - sim.frontLen) * (1 - Math.exp(-18.0 * dt));
        sim.rearLen += (targetComp - sim.rearLen) * (1 - Math.exp(-18.0 * dt));
      } else {
        sim.frontLen += (REST_SUSP_LEN - sim.frontLen) * (1 - Math.exp(-16.0 * dt));
        sim.rearLen += (REST_SUSP_LEN - sim.rearLen) * (1 - Math.exp(-16.0 * dt));
      }
    }
  } else {
    sim.airtime += dt;
    sim.y += sim.vy * dt;
    sim.vy -= GRAVITY * dt;

    // Gentle airborne nose pitch following flight velocity vector
    const flightAngle = Math.atan2(sim.vy, Math.max(sim.speed, 4));
    const airPitchTarget = Math.max(-0.42, Math.min(0.52, flightAngle * 0.65));
    sim.pitch += (airPitchTarget - sim.pitch) * (1 - Math.exp(-4.5 * dt));

    // Unload suspension slightly while airborne
    sim.frontLen += (BIKE_CONFIG.restLength - sim.frontLen) * (1 - Math.exp(-8.0 * dt));
    sim.rearLen += (BIKE_CONFIG.restLength - sim.rearLen) * (1 - Math.exp(-8.0 * dt));

    // Land cleanly on deck/landing surface
    if (nextSurf && sim.y <= nextSurf.y && sim.vy <= 0.5) {
      const impactVy = Math.abs(sim.vy);
      sim.y = nextSurf.y;
      sim.vy = 0;
      sim.airborne = false;
      sim.airtime = 0;
      // Realistic suspension compression on touchdown
      const compress = Math.min(0.24, impactVy * 0.028);
      sim.frontLen = Math.max(BIKE_CONFIG.minLength + 0.08, REST_SUSP_LEN - compress);
      sim.rearLen = Math.max(BIKE_CONFIG.minLength + 0.08, REST_SUSP_LEN - compress * 1.15);
      sim.frontCompVel = impactVy * 0.4;
      sim.rearCompVel = impactVy * 0.45;
    }
  }

  // Wheel spin matches exact forward distance traveled
  sim.wheelSpin += (sim.speed / BIKE_CONFIG.wheelRadius) * dt;

  // Finish flag check
  if (!sim.finished && sim.z <= finishZ) {
    sim.finished = true;
  }
}

/**
 * Calibrates cruise speed so the rival crosses finishZ at approximately targetFinishTime
 * (targeting Silver–Gold pace: gold + 0.5s, e.g. ~16.5s L1, ~29.5s L2, ~30.0s L3).
 */
function calibrateCruiseSpeed(
  course: CourseDefinition,
  startX: number,
  startZ: number,
  finishZ: number,
  targetTime: number,
): number {
  const lastDeckEndZ = getCourseLastDeckEndZ(course);
  const startSurf = sampleCourseSurface(course, startX, startZ);
  const startY = startSurf ? startSurf.y : 0;

  let lo = 12;
  let hi = 30;
  const fixedDt = 1 / 60;
  const maxSteps = Math.ceil((targetTime + 18) / fixedDt);

  for (let iter = 0; iter < 12; iter++) {
    const mid = (lo + hi) * 0.5;
    const sim: RivalSimState = {
      x: startX,
      vx: 0,
      y: startY,
      vy: 0,
      z: startZ,
      speed: 0,
      pitch: 0,
      yaw: 0,
      roll: 0,
      wheelSpin: 0,
      frontLen: REST_SUSP_LEN,
      rearLen: REST_SUSP_LEN,
      frontCompVel: 0,
      rearCompVel: 0,
      airborne: false,
      airtime: 0,
      finished: false,
      elapsed: 0,
      throttle: 0,
      steerAngle: 0,
    };

    let finishTime = targetTime + 20;
    for (let s = 0; s < maxSteps; s++) {
      stepRivalPhysics(sim, course, mid, finishZ, lastDeckEndZ, fixedDt, true);
      if (sim.finished) {
        finishTime = sim.elapsed;
        break;
      }
    }

    if (finishTime > targetTime) lo = mid;
    else hi = mid;
  }

  return (lo + hi) * 0.5;
}

/**
 * Solid opaque AI rival racer on a full Cyberpunk Light-Cycle (crimson/magenta in Neon,
 * dark charcoal with crimson/electric-blue in Day). Lines up side-by-side at the starting line
 * (+2.2m lateral offset on X) and launches simultaneously with the player on GO!
 * Purely visual/rail-guided: zero physics collision with the player.
 */
export class GhostBike {
  readonly group = new THREE.Group();

  private readonly bikeMesh: BikeMesh;
  private readonly contactShadowMesh: THREE.Mesh;
  private readonly contactShadowMat: THREE.MeshBasicMaterial;
  private readonly contactShadowGeo: THREE.PlaneGeometry;

  private course: CourseDefinition;
  private startX = RIVAL_LANE_OFFSET_X;
  private startZ = 0;
  private startY = 0;
  private finishZ = -300;
  private lastDeckEndZ = -340;
  private vCruise = 21.0;

  private readonly sim: RivalSimState = {
    x: RIVAL_LANE_OFFSET_X,
    vx: 0,
    y: 0,
    vy: 0,
    z: 0,
    speed: 0,
    pitch: 0,
    yaw: 0,
    roll: 0,
    wheelSpin: 0,
    frontLen: REST_SUSP_LEN,
    rearLen: REST_SUSP_LEN,
    frontCompVel: 0,
    rearCompVel: 0,
    airborne: false,
    airtime: 0,
    finished: false,
    elapsed: 0,
    throttle: 0,
    steerAngle: 0,
  };

  private readonly dummyPos = new THREE.Vector3();
  private readonly dummyQuat = new THREE.Quaternion();
  private readonly dummyEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly dummyState: BikeState = {
    position: { x: 0, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    speedMs: 0,
    speedKmh: 0,
    pitchDeg: 0,
    rollDeg: 0,
    airtime: 0,
    steerAngle: 0,
    wheelSpinAngle: 0,
    localAngVel: { x: 0, y: 0, z: 0 },
    groundNormal: { x: 0, y: 1, z: 0 },
    groundSlopeDeg: 0,
    impactSpeed: 0,
    chassisGroundContact: false,
    crashed: false,
    front: {
      grounded: true,
      currentLength: REST_SUSP_LEN,
      compression: STATIC_SAG,
      compressionRatio: STATIC_SAG / BIKE_CONFIG.restLength,
      suspensionForce: 0,
      hitPoint: { x: 0, y: 0, z: 0 },
      hitNormal: { x: 0, y: 1, z: 0 },
    },
    rear: {
      grounded: true,
      currentLength: REST_SUSP_LEN,
      compression: STATIC_SAG,
      compressionRatio: STATIC_SAG / BIKE_CONFIG.restLength,
      suspensionForce: 0,
      hitPoint: { x: 0, y: 0, z: 0 },
      hitNormal: { x: 0, y: 1, z: 0 },
    },
  };

  constructor(
    textures: ProceduralTextureLibrary,
    sunDir: THREE.Vector3,
    setupShadowMaterial: (mat: THREE.MeshStandardMaterial) => void,
    theme: SceneTheme,
    course: CourseDefinition,
  ) {
    this.course = course;
    this.bikeMesh = new BikeMesh(textures, sunDir, setupShadowMaterial, theme, 'rival');
    this.group.add(this.bikeMesh.group);

    // Grounded contact AO shadow decal beneath the rival
    this.contactShadowGeo = new THREE.PlaneGeometry(1.5, 2.5);
    this.contactShadowGeo.rotateX(-Math.PI / 2);
    this.contactShadowMat = new THREE.MeshBasicMaterial({
      map: textures.contactAO,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    this.contactShadowMesh = new THREE.Mesh(this.contactShadowGeo, this.contactShadowMat);
    this.group.add(this.contactShadowMesh);

    this.loadCourse(course);
  }

  loadCourse(course: CourseDefinition): void {
    this.course = course;
    const startCp = course.checkpoints[0];
    const finishCp = course.checkpoints[course.checkpoints.length - 1];
    this.startX = (startCp?.spawn.x ?? 0) + RIVAL_LANE_OFFSET_X;
    this.startZ = startCp?.spawn.z ?? 0;
    this.finishZ = finishCp?.triggerZ ?? -300;
    this.lastDeckEndZ = getCourseLastDeckEndZ(course);

    const startSurf = sampleCourseSurface(course, this.startX, this.startZ);
    this.startY = startSurf ? startSurf.y : (startCp?.deckY ?? 0);

    // Target competitive Silver-Gold pace (~16.5s L1, ~29.5s L2, ~30.0s L3)
    const targetTime = course.targetTimes
      ? course.targetTimes.gold + 0.5
      : Math.max(12, Math.abs(this.startZ - this.finishZ) / 19.5);
    this.vCruise = calibrateCruiseSpeed(
      course,
      this.startX,
      this.startZ,
      this.finishZ,
      targetTime,
    );

    this.reset();
  }

  reset(): void {
    this.sim.x = this.startX;
    this.sim.vx = 0;
    this.sim.y = this.startY;
    this.sim.vy = 0;
    this.sim.z = this.startZ;
    this.sim.speed = 0;
    this.sim.pitch = 0;
    this.sim.yaw = 0;
    this.sim.roll = 0;
    this.sim.wheelSpin = 0;
    this.sim.frontLen = REST_SUSP_LEN;
    this.sim.rearLen = REST_SUSP_LEN;
    this.sim.frontCompVel = 0;
    this.sim.rearCompVel = 0;
    this.sim.airborne = false;
    this.sim.airtime = 0;
    this.sim.finished = false;
    this.sim.elapsed = 0;
    this.sim.throttle = 0;
    this.sim.steerAngle = 0;

    this.syncVisuals(0, true);
  }

  setEnvironmentMap(envMap: THREE.Texture | null): void {
    this.bikeMesh.setEnvironmentMap(envMap);
  }

  getZ(): number {
    return this.sim.z;
  }

  update(
    raceState: RaceState,
    paused: boolean,
    frameDt: number,
    elapsed: number,
    isHighQuality: boolean,
    countdownDisplay: string | null = null,
  ): void {
    this.group.visible = true;

    if (raceState === 'TITLE' || raceState === 'COUNTDOWN') {
      // Hold rival cleanly on the side-by-side starting grid spot
      if (this.sim.z !== this.startZ || this.sim.elapsed > 0 || this.sim.finished) {
        this.reset();
      }
      // Subtle throttle rev pulse during countdown "1" / "2" so launch feels alive
      const revPulse =
        raceState === 'COUNTDOWN' && countdownDisplay !== null
          ? countdownDisplay === '1'
            ? 0.42 + 0.14 * Math.sin(elapsed * 28)
            : countdownDisplay === '2'
              ? 0.18 + 0.08 * Math.sin(elapsed * 20)
              : 0.08
          : 0.05;
      this.sim.throttle = revPulse;
      this.syncVisuals(elapsed, isHighQuality);
      return;
    }

    // Advance rival simulation only while unpaused (mirrors Engine's fixed-step freeze)
    if (!paused) {
      const clampedDt = Math.min(Math.max(frameDt, 0), 0.05);
      // Substep for silky-smooth ramp transitions & landing accuracy even at lower FPS
      const substeps = clampedDt > 0.02 ? 2 : 1;
      const subDt = clampedDt / substeps;
      for (let i = 0; i < substeps; i++) {
        stepRivalPhysics(
          this.sim,
          this.course,
          this.vCruise,
          this.finishZ,
          this.lastDeckEndZ,
          subDt,
          true,
        );
      }
    }

    this.syncVisuals(elapsed, isHighQuality);
  }

  private syncVisuals(elapsed: number, isHighQuality: boolean): void {
    // Dynamic suspension offset preserves chassis height cleanly over contact point
    const chassisY = this.sim.y + CHASSIS_GROUND_OFFSET;
    this.dummyPos.set(this.sim.x, chassisY, this.sim.z);
    this.dummyEuler.set(this.sim.pitch, this.sim.yaw, -this.sim.roll, 'YXZ');
    this.dummyQuat.setFromEuler(this.dummyEuler);

    this.dummyState.position.x = this.dummyPos.x;
    this.dummyState.position.y = this.dummyPos.y;
    this.dummyState.position.z = this.dummyPos.z;
    this.dummyState.rotation.x = this.dummyQuat.x;
    this.dummyState.rotation.y = this.dummyQuat.y;
    this.dummyState.rotation.z = this.dummyQuat.z;
    this.dummyState.rotation.w = this.dummyQuat.w;
    this.dummyState.speedMs = this.sim.speed;
    this.dummyState.speedKmh = this.sim.speed * 3.6;
    this.dummyState.pitchDeg = (this.sim.pitch * 180) / Math.PI;
    this.dummyState.rollDeg = (this.sim.roll * 180) / Math.PI;
    this.dummyState.airtime = this.sim.airtime;
    this.dummyState.steerAngle = this.sim.steerAngle;
    this.dummyState.wheelSpinAngle = this.sim.wheelSpin;
    this.dummyState.localAngVel.y = -this.sim.vx * 0.4;
    this.dummyState.front.grounded = !this.sim.airborne;
    this.dummyState.front.currentLength = this.sim.frontLen;
    this.dummyState.front.compression = Math.max(0, BIKE_CONFIG.restLength - this.sim.frontLen);
    this.dummyState.front.compressionRatio =
      this.dummyState.front.compression / BIKE_CONFIG.restLength;
    this.dummyState.rear.grounded = !this.sim.airborne;
    this.dummyState.rear.currentLength = this.sim.rearLen;
    this.dummyState.rear.compression = Math.max(0, BIKE_CONFIG.restLength - this.sim.rearLen);
    this.dummyState.rear.compressionRatio =
      this.dummyState.rear.compression / BIKE_CONFIG.restLength;

    this.bikeMesh.update(
      this.dummyPos,
      this.dummyQuat,
      this.dummyState,
      this.sim.throttle,
      elapsed,
      isHighQuality,
    );

    // Update grounded contact AO shadow decal beneath the rival
    if (!this.sim.airborne) {
      this.contactShadowMesh.visible = true;
      this.contactShadowMesh.position.set(this.sim.x, this.sim.y + 0.03, this.sim.z);
      this.contactShadowMesh.rotation.set(this.sim.pitch * 0.65, this.sim.yaw, 0, 'YXZ');
      const avgComp =
        (this.dummyState.front.compressionRatio + this.dummyState.rear.compressionRatio) * 0.5;
      this.contactShadowMat.opacity = Math.min(0.62 + avgComp * 0.25, 0.85);
    } else {
      this.contactShadowMesh.visible = false;
    }
  }

  dispose(): void {
    this.bikeMesh.dispose();
    this.contactShadowGeo.dispose();
    this.contactShadowMat.dispose();
  }
}
