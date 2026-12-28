import RAPIER from '@dimforge/rapier3d-compat';
import type { InputState } from '../core/InputManager.ts';
import type { Vec3 } from './TerrainBuilder.ts';

export interface Quat {
  x: number;
  y: number;
  z: number;
  w: number;
}

export interface WheelTelemetry {
  grounded: boolean;
  currentLength: number;
  compression: number;
  compressionRatio: number;
  suspensionForce: number;
  hitPoint: Vec3;
  hitNormal: Vec3;
}

export interface BikeState {
  position: Vec3;
  rotation: Quat;
  speedMs: number;
  speedKmh: number;
  pitchDeg: number;
  rollDeg: number;
  airtime: number;
  steerAngle: number;
  wheelSpinAngle: number;
  localAngVel: Vec3;
  groundNormal: Vec3;
  groundSlopeDeg: number;
  impactSpeed: number;
  chassisGroundContact: boolean;
  crashed: boolean;
  front: WheelTelemetry;
  rear: WheelTelemetry;
}

export const BIKE_CONFIG = {
  // Spawn
  spawnPosition: { x: 0, y: 1.5, z: 0 } as Vec3,

  // Mass & chassis geometry (meters, kg)
  mass: 180,
  chassisHalfExtents: { x: 0.22, y: 0.22, z: 0.56 } as Vec3,
  chassisColliderOffsetY: 0.14, // keeps box belly clear of ground/ramps during suspension compression
  chassisFriction: 0.15,
  chassisRestitution: 0.05,
  linearDamping: 0.04,
  angularDamping: 0.15,

  // Wheel mount geometry (in chassis local space; -Z is forward)
  frontMountLocal: { x: 0, y: -0.06, z: -0.72 } as Vec3,
  rearMountLocal: { x: 0, y: -0.06, z: 0.72 } as Vec3,
  wheelRadius: 0.34,

  // Raycast spring-damper suspension
  restLength: 0.58,
  minLength: 0.06,
  frontSpringStiffness: 11500, // N/m
  rearSpringStiffness: 11500, // N/m
  frontSpringDamping: 1480, // N·s/m
  rearSpringDamping: 1480, // N·s/m
  maxSuspensionForce: 11000, // N clamp per wheel

  // Longitudinal tire forces
  engineForce: 3100, // N (rear wheel drive)
  lowEndTorqueBoost: 0.38, // extra launch torque multiplier at 0 m/s, tapering smoothly to 0
  lowEndFadeSpeed: 20.0, // m/s (~72 km/h) where low-end boost fades back to 1.0x
  launchTireGripBoost: 0.5, // extra rear drive traction at 0 m/s so launch torque hooks up
  reverseForce: 900, // N (when S held at near-stop)
  maxSpeed: 30, // m/s (~108 km/h)
  frontBrakeForce: 1900, // N
  rearBrakeForce: 1350, // N
  spaceRearBrakeForce: 1700, // N
  rollingResistance: 18, // N/(m/s) per grounded wheel
  aeroDragCoeff: 0.28, // N/(m/s)^2

  // Lateral tire forces
  lateralGrip: 1150, // N/(m/s) scaled by load
  tireFrictionCoeff: 1.45,
  rearBrakeGripFactor: 0.55,
  tireForceHeightRatio: 0.1, // 0 = mount, 1 = ground contact (low keeps turns from jacking outward)

  // Speed-based steering & lean
  maxSteerAngleLowSpeed: 0.38, // rad (~22 deg)
  maxSteerAngleHighSpeed: 0.1, // rad (~6 deg)
  steerSpeedRef: 20, // m/s
  steerResponseRate: 8.5, // rad/s smoothing
  yawAssistTorque: 65, // N·m when grounded and steering
  maxLeanAngle: 0.42, // rad (~24 deg)
  leanSpeedRef: 8, // m/s

  // Roll stabilizer (spring-damper torque along chassis Z axis)
  rollStiffness: 1150, // N·m/rad
  rollDamping: 185, // N·m·s/rad
  groundedPitchDamping: 40, // N·m·s/rad (mild, preserves jump lip rotation)
  maxStabilizerTorque: 1800, // N·m

  // Air controls (when both wheels airborne)
  airPitchTorque: 135, // N·m
  airRollTorque: 68, // N·m
  airAngularDampingTorque: 16, // N·m·s/rad
} as const;

const ZERO_VEC: Vec3 = { x: 0, y: 0, z: 0 };
const IDENTITY_QUAT: Quat = { x: 0, y: 0, z: 0, w: 1 };
const RAD_TO_DEG = 180 / Math.PI;

function addVec(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

function subVec(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function scaleVec(v: Vec3, s: number): Vec3 {
  return { x: v.x * s, y: v.y * s, z: v.z * s };
}

function dotVec(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function crossVec(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function lengthVec(v: Vec3): number {
  return Math.hypot(v.x, v.y, v.z);
}

function normalizeVec(v: Vec3, fallback: Vec3): Vec3 {
  const len = lengthVec(v);
  if (len < 1e-6) return { ...fallback };
  const inv = 1 / len;
  return { x: v.x * inv, y: v.y * inv, z: v.z * inv };
}

function rotateVecByQuat(v: Vec3, q: Quat): Vec3 {
  const qx = q.x;
  const qy = q.y;
  const qz = q.z;
  const qw = q.w;

  const ix = qw * v.x + qy * v.z - qz * v.y;
  const iy = qw * v.y + qz * v.x - qx * v.z;
  const iz = qw * v.z + qx * v.y - qy * v.x;
  const iw = -qx * v.x - qy * v.y - qz * v.z;

  return {
    x: ix * qw + iw * -qx + iy * -qz - iz * -qy,
    y: iy * qw + iw * -qy + iz * -qx - ix * -qz,
    z: iz * qw + iw * -qz + ix * -qy - iy * -qx,
  };
}

function rotateVecByInvQuat(v: Vec3, q: Quat): Vec3 {
  return rotateVecByQuat(v, { x: -q.x, y: -q.y, z: -q.z, w: q.w });
}
/** Rotates vector v around unit axis k by angle (radians) via Rodrigues formula. */
function rotateAroundAxis(v: Vec3, k: Vec3, angle: number): Vec3 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const kCrossV = crossVec(k, v);
  const kDotV = dotVec(k, v);
  return {
    x: v.x * c + kCrossV.x * s + k.x * kDotV * (1 - c),
    y: v.y * c + kCrossV.y * s + k.y * kDotV * (1 - c),
    z: v.z * c + kCrossV.z * s + k.z * kDotV * (1 - c),
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function createEmptyWheelTelemetry(): WheelTelemetry {
  return {
    grounded: false,
    currentLength: BIKE_CONFIG.restLength,
    compression: 0,
    compressionRatio: 0,
    suspensionForce: 0,
    hitPoint: { ...ZERO_VEC },
    hitNormal: { x: 0, y: 1, z: 0 },
  };
}

export class BikeController {
  readonly body: RAPIER.RigidBody;
  readonly collider: RAPIER.Collider;

  private readonly world: RAPIER.World;
  private steerAngle = 0;
  private wheelSpinAngle = 0;
  private airtime = 0;
  private wasAirborne = false;
  private throttleAirPitchArmed = false;
  private prevFrontGrounded = false;
  private prevRearGrounded = false;
  private lastImpactSpeed = 0;
  private frontWheel: WheelTelemetry = createEmptyWheelTelemetry();
  private rearWheel: WheelTelemetry = createEmptyWheelTelemetry();
  private state: BikeState;

  constructor(world: RAPIER.World) {
    this.world = world;

    const cfg = BIKE_CONFIG;
    const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(cfg.spawnPosition.x, cfg.spawnPosition.y, cfg.spawnPosition.z)
      .setRotation(IDENTITY_QUAT)
      .setLinearDamping(cfg.linearDamping)
      .setAngularDamping(cfg.angularDamping)
      .setCanSleep(false);

    this.body = world.createRigidBody(bodyDesc);

    const colliderDesc = RAPIER.ColliderDesc.cuboid(
      cfg.chassisHalfExtents.x,
      cfg.chassisHalfExtents.y,
      cfg.chassisHalfExtents.z,
    )
      .setTranslation(0, cfg.chassisColliderOffsetY, 0)
      .setMass(cfg.mass)
      .setFriction(cfg.chassisFriction)
      .setRestitution(cfg.chassisRestitution);

    this.collider = world.createCollider(colliderDesc, this.body);
    this.state = this.buildState();
  }

  reset(spawnPosition: Vec3 = BIKE_CONFIG.spawnPosition): void {
    this.body.setTranslation(spawnPosition, true);
    this.body.setRotation(IDENTITY_QUAT, true);
    this.body.setLinvel(ZERO_VEC, true);
    this.body.setAngvel(ZERO_VEC, true);
    this.body.resetForces(true);
    this.body.resetTorques(true);

    this.steerAngle = 0;
    this.wheelSpinAngle = 0;
    this.airtime = 0;
    this.wasAirborne = false;
    this.throttleAirPitchArmed = false;
    this.prevFrontGrounded = false;
    this.prevRearGrounded = false;
    this.lastImpactSpeed = 0;
    this.frontWheel = createEmptyWheelTelemetry();
    this.rearWheel = createEmptyWheelTelemetry();
    this.state = this.buildState();
  }

  step(input: InputState, dt: number): void {
    const cfg = BIKE_CONFIG;

    // Rapier accumulates forces/torques across steps unless explicitly cleared.
    this.body.resetForces(true);
    this.body.resetTorques(true);

    const pos: Vec3 = this.body.translation();
    const rot: Quat = this.body.rotation();
    const linvel: Vec3 = this.body.linvel();
    const angvel: Vec3 = this.body.angvel();

    const chassisRight = rotateVecByQuat({ x: 1, y: 0, z: 0 }, rot);
    const chassisUp = rotateVecByQuat({ x: 0, y: 1, z: 0 }, rot);
    const chassisForward = rotateVecByQuat({ x: 0, y: 0, z: -1 }, rot);
    const chassisBack = scaleVec(chassisForward, -1);
    const rayDir = scaleVec(chassisUp, -1);

    const forwardSpeed = dotVec(linvel, chassisForward);
    const absForwardSpeed = Math.abs(forwardSpeed);

    // Speed-based steering angle
    const speedFactor = clamp(absForwardSpeed / cfg.steerSpeedRef, 0, 1);
    const maxSteer =
      cfg.maxSteerAngleLowSpeed +
      (cfg.maxSteerAngleHighSpeed - cfg.maxSteerAngleLowSpeed) * speedFactor;
    const targetSteer = input.steer * maxSteer;
    const steerBlend = clamp(cfg.steerResponseRate * dt, 0, 1);
    this.steerAngle += (targetSteer - this.steerAngle) * steerBlend;

    // Cast suspension rays excluding the chassis rigid body.
    this.prevFrontGrounded = this.frontWheel.grounded;
    this.prevRearGrounded = this.rearWheel.grounded;
    this.lastImpactSpeed = 0;

    this.frontWheel = this.processWheel(
      cfg.frontMountLocal,
      pos,
      rot,
      rayDir,
      chassisForward,
      cfg.frontSpringStiffness,
      cfg.frontSpringDamping,
      true,
      input,
      forwardSpeed,
    );

    this.rearWheel = this.processWheel(
      cfg.rearMountLocal,
      pos,
      rot,
      rayDir,
      chassisForward,
      cfg.rearSpringStiffness,
      cfg.rearSpringDamping,
      false,
      input,
      forwardSpeed,
    );

    const groundedCount =
      (this.frontWheel.grounded ? 1 : 0) + (this.rearWheel.grounded ? 1 : 0);

    // Simple aerodynamic drag
    const speedSq = dotVec(linvel, linvel);
    if (speedSq > 1e-4) {
      const speed = Math.sqrt(speedSq);
      const dragForce = scaleVec(linvel, -cfg.aeroDragCoeff * speed);
      this.body.addForce(dragForce, true);
    }

    if (groundedCount > 0) {
      this.airtime = 0;
      this.wasAirborne = false;
      this.throttleAirPitchArmed = false;

      // Roll stabilizer: spring-damper torque along chassis local +Z (back) axis
      // Positive roll = leaning left (right.y > 0), matching +steer left turn.
      const currentRoll = Math.atan2(chassisRight.y, chassisUp.y);
      const leanFactor = clamp(absForwardSpeed / cfg.leanSpeedRef, 0, 1);
      const targetRoll =
        input.steer * cfg.maxLeanAngle * leanFactor * Math.sign(forwardSpeed || 1);
      const rollRate = dotVec(angvel, chassisBack);
      const rawRollTorque =
        cfg.rollStiffness * (targetRoll - currentRoll) - cfg.rollDamping * rollRate;
      const rollTorqueMag = clamp(
        rawRollTorque,
        -cfg.maxStabilizerTorque,
        cfg.maxStabilizerTorque,
      );
      this.body.addTorque(scaleVec(chassisBack, rollTorqueMag), true);

      // Gentle pitch damping while grounded so landings settle crisply.
      const pitchRate = dotVec(angvel, chassisRight);
      this.body.addTorque(
        scaleVec(chassisRight, -cfg.groundedPitchDamping * pitchRate),
        true,
      );

      // Speed-scaled yaw assist torque helps low-speed maneuverability cleanly.
      if (Math.abs(input.steer) > 0.01 && absForwardSpeed > 0.25) {
        const yawDir = Math.sign(forwardSpeed) * input.steer;
        const yawScale = clamp(absForwardSpeed / 6, 0.25, 1) * (groundedCount / 2);
        this.body.addTorque(
          scaleVec(chassisUp, yawDir * cfg.yawAssistTorque * yawScale),
          true,
        );
      }
    } else {
      this.airtime += dt;

      // W/Up held from the ground does not pitch in air until released and pressed again.
      if (!this.wasAirborne) {
        this.throttleAirPitchArmed = input.throttle === 0;
      } else if (input.throttle === 0) {
        this.throttleAirPitchArmed = true;
      }
      this.wasAirborne = true;

      // Air controls: W pitches nose down (only when armed in air), S pitches nose up; A/D roll.
      const airThrottle = this.throttleAirPitchArmed ? input.throttle : 0;
      const pitchInput = input.brake - airThrottle;
      const rollInput = input.steer;

      const airTorquePitch = pitchInput * cfg.airPitchTorque;
      const airTorqueRoll = rollInput * cfg.airRollTorque;

      this.body.addTorque(
        addVec(
          scaleVec(chassisRight, airTorquePitch),
          scaleVec(chassisBack, airTorqueRoll),
        ),
        true,
      );

      // Light air angular damping for controlled stunts.
      this.body.addTorque(scaleVec(angvel, -cfg.airAngularDampingTorque), true);
    }

    // Advance visual wheel spin angle based on forward speed (or throttle wheelspin).
    const spinSpeed =
      this.rearWheel.grounded || this.frontWheel.grounded
        ? forwardSpeed
        : forwardSpeed * 0.96 + (input.throttle - input.brake) * 6;
    this.wheelSpinAngle += (spinSpeed / cfg.wheelRadius) * dt;
  }

  syncState(): void {
    this.state = this.buildState();
  }

  private processWheel(
    mountLocal: Vec3,
    bodyPos: Vec3,
    bodyRot: Quat,
    rayDir: Vec3,
    chassisForward: Vec3,
    springStiffness: number,
    springDamping: number,
    isFront: boolean,
    input: InputState,
    forwardSpeed: number,
  ): WheelTelemetry {
    const cfg = BIKE_CONFIG;
    const mountWorld = addVec(bodyPos, rotateVecByQuat(mountLocal, bodyRot));
    const maxRayLength = cfg.restLength + cfg.wheelRadius;

    const ray = new RAPIER.Ray(mountWorld, rayDir);
    const hit = this.world.castRayAndGetNormal(
      ray,
      maxRayLength,
      true,
      undefined,
      undefined,
      undefined,
      this.body,
    );

    if (!hit) {
      return createEmptyWheelTelemetry();
    }

    const hitDist = hit.timeOfImpact;
    const hitNormal: Vec3 = {
      x: hit.normal.x,
      y: hit.normal.y,
      z: hit.normal.z,
    };
    const hitPoint = addVec(mountWorld, scaleVec(rayDir, hitDist));

    // Ignore near-vertical walls that aren't drivable terrain.
    const upAlign = dotVec(hitNormal, scaleVec(rayDir, -1));
    if (upAlign < 0.15) {
      return createEmptyWheelTelemetry();
    }

    const rawLength = hitDist - cfg.wheelRadius;
    const currentLength = clamp(rawLength, cfg.minLength, cfg.restLength);
    const compression = cfg.restLength - currentLength;

    // Closing velocity along rayDir (positive when suspension is compressing).
    const pointVel: Vec3 = this.body.velocityAtPoint(hitPoint);
    const compressionVelocity = dotVec(pointVel, rayDir);

    // Record read-only landing impact speed on wheel touchdown transition.
    const wasGrounded = isFront ? this.prevFrontGrounded : this.prevRearGrounded;
    if (!wasGrounded) {
      const closingIntoGround = Math.max(0, -dotVec(pointVel, hitNormal));
      if (closingIntoGround > this.lastImpactSpeed) {
        this.lastImpactSpeed = closingIntoGround;
      }
    }

    // F = k*x + c*compressionVelocity, clamped F >= 0
    const rawSpringForce =
      springStiffness * compression + springDamping * compressionVelocity;
    const suspensionForce = clamp(rawSpringForce, 0, cfg.maxSuspensionForce);

    // Apply suspension force along the contact normal at the mount point.
    if (suspensionForce > 0) {
      this.body.addForceAtPoint(
        scaleVec(hitNormal, suspensionForce),
        mountWorld,
        true,
      );
    }

    // Tire contact frame projected onto the ground plane.
    const forwardProj = subVec(
      chassisForward,
      scaleVec(hitNormal, dotVec(chassisForward, hitNormal)),
    );
    let wheelForward = normalizeVec(forwardProj, chassisForward);
    if (isFront) {
      wheelForward = rotateAroundAxis(wheelForward, hitNormal, this.steerAngle);
    }
    const wheelRight = normalizeVec(
      crossVec(wheelForward, hitNormal),
      { x: 1, y: 0, z: 0 },
    );

    const vForward = dotVec(pointVel, wheelForward);
    const vLateral = dotVec(pointVel, wheelRight);

    // Longitudinal tire force: drive, brake, rear brake, rolling resistance.
    let longForce = 0;
    let launchBlend = 0;

    if (!isFront && input.throttle > 0) {
      const speedLimiter = clamp(1 - forwardSpeed / cfg.maxSpeed, 0, 1);
      const fadeT = clamp(1 - Math.max(forwardSpeed, 0) / cfg.lowEndFadeSpeed, 0, 1);
      launchBlend = fadeT * fadeT; // smooth quadratic taper to 0 at lowEndFadeSpeed
      const lowEndMult = 1 + cfg.lowEndTorqueBoost * launchBlend;
      longForce += input.throttle * cfg.engineForce * lowEndMult * (0.25 + 0.75 * speedLimiter);
    }

    if (input.brake > 0) {
      if (vForward > 0.4) {
        const brakeMag = isFront ? cfg.frontBrakeForce : cfg.rearBrakeForce;
        longForce -= input.brake * brakeMag;
      } else if (!isFront && vForward > -6) {
        // Gentle reverse when stopped and holding S/Down.
        longForce -= input.brake * cfg.reverseForce;
      } else if (vForward > 0.02) {
        longForce -= input.brake * (isFront ? cfg.frontBrakeForce : cfg.rearBrakeForce) * (vForward / 0.4);
      }
    }

    if (!isFront && input.rearBrake && Math.abs(vForward) > 0.05) {
      longForce -= Math.sign(vForward) * cfg.spaceRearBrakeForce * clamp(Math.abs(vForward) / 0.5, 0, 1);
    }

    longForce -= vForward * cfg.rollingResistance;

    // Lateral grip force opposing sideways slip.
    const staticWheelWeight = (cfg.mass * 9.81) * 0.5;
    const loadScale = clamp(suspensionForce / staticWheelWeight, 0.25, 2.0);
    let latForce = -vLateral * cfg.lateralGrip * loadScale;
    if (!isFront && input.rearBrake) {
      latForce *= cfg.rearBrakeGripFactor;
    }

    // Simple friction circle clamp based on normal load (extra rear launch bite tapers out by lowEndFadeSpeed).
    const driveGripMult = !isFront && longForce > 0 ? 1 + cfg.launchTireGripBoost * launchBlend : 1;
    const maxTireForce =
      Math.max(suspensionForce, staticWheelWeight * 0.2) * cfg.tireFrictionCoeff * driveGripMult;
    const totalTireMag = Math.hypot(longForce, latForce);
    if (totalTireMag > maxTireForce && totalTireMag > 1e-5) {
      const scale = maxTireForce / totalTireMag;
      longForce *= scale;
      latForce *= scale;
    }

    // Longitudinal drive/brake force slightly below CoM for natural squat/dive.
    const longForcePoint = addVec(
      mountWorld,
      scaleVec(rayDir, currentLength * cfg.tireForceHeightRatio),
    );
    this.body.addForceAtPoint(
      scaleVec(wheelForward, longForce),
      longForcePoint,
      true,
    );

    // Lateral grip applied at chassis CoM height (preserving wheel Z leverage for yaw)
    // so turns carve cleanly with the bike leaning into the corner instead of rolling outward.
    const mountLocalAtCom: Vec3 = {
      x: mountLocal.x,
      y: cfg.chassisColliderOffsetY,
      z: mountLocal.z,
    };
    const latForcePoint = addVec(bodyPos, rotateVecByQuat(mountLocalAtCom, bodyRot));
    this.body.addForceAtPoint(
      scaleVec(wheelRight, latForce),
      latForcePoint,
      true,
    );

    return {
      grounded: true,
      currentLength,
      compression,
      compressionRatio: clamp(compression / cfg.restLength, 0, 1),
      suspensionForce,
      hitPoint,
      hitNormal,
    };
  }

  private detectChassisGroundContact(): boolean {
    let contacting = false;
    this.world.contactPairsWith(this.collider, (other) => {
      if (other !== this.collider && !contacting) {
        const pair = this.world.contactPair(this.collider, other, (manifold, flipped) => {
          void flipped;
          if (manifold.numSolverContacts() > 0 || manifold.numContacts() > 0) {
            contacting = true;
          }
        });
        void pair;
      }
    });
    return contacting;
  }

  private buildState(): BikeState {
    const pos: Vec3 = this.body.translation();
    const rot: Quat = this.body.rotation();
    const linvel: Vec3 = this.body.linvel();
    const angvel: Vec3 = this.body.angvel();

    const chassisRight = rotateVecByQuat({ x: 1, y: 0, z: 0 }, rot);
    const chassisUp = rotateVecByQuat({ x: 0, y: 1, z: 0 }, rot);
    const chassisForward = rotateVecByQuat({ x: 0, y: 0, z: -1 }, rot);
    const localAngVel = rotateVecByInvQuat(angvel, rot);

    // Average grounded wheel normals for read-only ground slope telemetry.
    let groundNormal: Vec3 = { x: 0, y: 1, z: 0 };
    if (this.frontWheel.grounded && this.rearWheel.grounded) {
      groundNormal = normalizeVec(
        addVec(this.frontWheel.hitNormal, this.rearWheel.hitNormal),
        { x: 0, y: 1, z: 0 },
      );
    } else if (this.frontWheel.grounded) {
      groundNormal = { ...this.frontWheel.hitNormal };
    } else if (this.rearWheel.grounded) {
      groundNormal = { ...this.rearWheel.hitNormal };
    }

    // Slope angle along bike's horizontal heading (positive = uphill).
    const flatFwd = normalizeVec(
      { x: chassisForward.x, y: 0, z: chassisForward.z },
      { x: 0, y: 0, z: -1 },
    );
    const slopeTangent = subVec(
      flatFwd,
      scaleVec(groundNormal, dotVec(flatFwd, groundNormal)),
    );
    const slopeTangentUnit = normalizeVec(slopeTangent, flatFwd);
    const groundSlopeDeg = Math.asin(clamp(slopeTangentUnit.y, -1, 1)) * RAD_TO_DEG;

    const speedMs = lengthVec(linvel);
    const pitchDeg = Math.asin(clamp(chassisForward.y, -1, 1)) * RAD_TO_DEG;
    const rollDeg = Math.atan2(chassisRight.y, chassisUp.y) * RAD_TO_DEG;

    // Crash condition: chassis body contacting terrain while pitched/rolled steeply
    // or upside down (up.y < 0.25 => > ~75° tilt).
    const chassisGroundContact = this.detectChassisGroundContact();
    const isSteeplyTilted =
      chassisUp.y < 0.25 || Math.abs(rollDeg) > 70 || Math.abs(pitchDeg) > 75;
    const crashed = chassisGroundContact && isSteeplyTilted;

    return {
      position: { x: pos.x, y: pos.y, z: pos.z },
      rotation: { x: rot.x, y: rot.y, z: rot.z, w: rot.w },
      speedMs,
      speedKmh: speedMs * 3.6,
      pitchDeg,
      rollDeg,
      airtime: this.airtime,
      steerAngle: this.steerAngle,
      wheelSpinAngle: this.wheelSpinAngle,
      localAngVel,
      groundNormal,
      groundSlopeDeg,
      impactSpeed: this.lastImpactSpeed,
      chassisGroundContact,
      crashed,
      front: { ...this.frontWheel },
      rear: { ...this.rearWheel },
    };
  }

  getState(): BikeState {
    return this.state;
  }
}
