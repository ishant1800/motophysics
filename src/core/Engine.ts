import * as THREE from 'three';
import { InputManager } from './InputManager.ts';
import { TrickTracker } from './TrickTracker.ts';
import { PhysicsWorld } from '../physics/PhysicsWorld.ts';
import { SceneManager } from '../render/SceneManager.ts';
import { TelemetryHUD } from '../ui/TelemetryHUD.ts';
import { EngineAudio } from '../audio/EngineAudio.ts';

const MAX_FRAME_DELTA = 0.05; // cap at 50 ms to avoid spiral of death

export class Engine {
  private readonly physics: PhysicsWorld;
  private readonly input: InputManager;
  private readonly sceneManager: SceneManager;
  private readonly hud: TelemetryHUD;
  private readonly tricks = new TrickTracker();
  private readonly audio: EngineAudio;

  private rafId: number | null = null;
  private lastTimeMs = 0;
  private accumulator = 0;
  private dustCooldown = 0;
  private fps = 60;
  private fpsFrames = 0;
  private fpsTimer = 0;

  private readonly prevPos = new THREE.Vector3();
  private readonly currPos = new THREE.Vector3();
  private readonly interpPos = new THREE.Vector3();

  private readonly prevQuat = new THREE.Quaternion();
  private readonly currQuat = new THREE.Quaternion();
  private readonly interpQuat = new THREE.Quaternion();

  private constructor(
    physics: PhysicsWorld,
    input: InputManager,
    sceneManager: SceneManager,
    hud: TelemetryHUD,
    audio: EngineAudio,
  ) {
    this.physics = physics;
    this.input = input;
    this.sceneManager = sceneManager;
    this.hud = hud;
    this.audio = audio;

    this.syncSnapshotsFromPhysics(true);
    this.sceneManager.snapCamera(this.currPos, this.currQuat);
  }

  static async create(container: HTMLElement): Promise<Engine> {
    const physics = await PhysicsWorld.create();
    const input = new InputManager();
    const sceneManager = new SceneManager(container, physics.terrain);
    const audio = new EngineAudio();
    const hud = new TelemetryHUD(
      container,
      () => audio.toggle(),
      audio.isEnabled(),
      () => sceneManager.toggleQuality(),
      sceneManager.getQuality(),
    );
    return new Engine(physics, input, sceneManager, hud, audio);
  }

  start(): void {
    if (this.rafId !== null) return;
    this.lastTimeMs = performance.now();
    this.rafId = requestAnimationFrame(this.loop);
  }

  private readonly loop = (nowMs: number): void => {
    this.rafId = requestAnimationFrame(this.loop);

    const rawDt = (nowMs - this.lastTimeMs) * 0.001;
    this.lastTimeMs = nowMs;
    const frameDt = Math.min(Math.max(rawDt, 0), MAX_FRAME_DELTA);

    // FPS tracker (updated every ~250ms for stable display)
    this.fpsFrames += 1;
    this.fpsTimer += rawDt;
    if (this.fpsTimer >= 0.25) {
      this.fps = this.fpsFrames / this.fpsTimer;
      this.fpsFrames = 0;
      this.fpsTimer = 0;
    }

    const inputState = this.input.sample();

    if (inputState.restartPressed) {
      this.physics.restartCourse();
      this.tricks.onRestart();
      this.sceneManager.particles.clear();
      this.snapToCurrentState();
    } else if (inputState.resetPressed) {
      this.physics.respawnAtCheckpoint();
      this.tricks.onRespawn();
      this.sceneManager.particles.clear();
      this.snapToCurrentState();
    }

    const fixedDt = this.physics.fixedTimestep;
    this.accumulator += frameDt;

    while (this.accumulator >= fixedDt) {
      this.prevPos.copy(this.currPos);
      this.prevQuat.copy(this.currQuat);

      const stepResult = this.physics.step(inputState);
      const postState = this.physics.getBikeState();

      const trickEvents = this.tricks.update(
        {
          frontGrounded: postState.front.grounded,
          rearGrounded: postState.rear.grounded,
          pitchDeg: postState.pitchDeg,
          rollDeg: postState.rollDeg,
          groundSlopeDeg: postState.groundSlopeDeg,
          localAngVelX: postState.localAngVel.x,
          localAngVelZ: postState.localAngVel.z,
          impactSpeed: stepResult.impactSpeed,
          crashed: stepResult.crashed,
          fellOutOfBounds: stepResult.fellOutOfBounds,
        },
        fixedDt,
      );

      if (trickEvents.hardLanding && !stepResult.respawned) {
        this.audio.playHardLanding(trickEvents.impactSpeed);
        const sparkPos = postState.rear.grounded
          ? postState.rear.hitPoint
          : postState.front.hitPoint;
        this.sceneManager.particles.spawnSparks(
          sparkPos.x,
          sparkPos.y,
          sparkPos.z,
          16,
        );
      }

      if (trickEvents.banked) {
        this.sceneManager.particles.spawnSparks(
          postState.position.x,
          postState.position.y + 0.2,
          postState.position.z,
          20,
        );
      }

      if (stepResult.respawned) {
        this.sceneManager.particles.clear();
        this.snapToCurrentState();
        break;
      }

      this.syncSnapshotsFromPhysics(false);
      this.accumulator -= fixedDt;
    }

    const state = this.physics.getBikeState();
    const checkpoint = this.physics.getCheckpointState();
    const trickSnapshot = this.tricks.getSnapshot();

    // Subtle dirt/dust behind grounded tires under throttle or brake.
    this.dustCooldown -= frameDt;
    const activeDrive = inputState.throttle > 0 || inputState.brake > 0 || inputState.rearBrake;
    if (this.dustCooldown <= 0 && activeDrive && state.speedMs > 2.0) {
      if (state.rear.grounded) {
        this.sceneManager.particles.spawnDust(
          state.rear.hitPoint.x,
          state.rear.hitPoint.y,
          state.rear.hitPoint.z,
          2,
        );
      }
      if (state.front.grounded && inputState.brake > 0) {
        this.sceneManager.particles.spawnDust(
          state.front.hitPoint.x,
          state.front.hitPoint.y,
          state.front.hitPoint.z,
          1,
        );
      }
      this.dustCooldown = 0.045;
    }

    this.audio.update(
      state.speedMs,
      inputState.throttle,
      state.front.grounded || state.rear.grounded,
    );

    const alpha = Math.min(Math.max(this.accumulator / fixedDt, 0), 1);
    this.interpPos.lerpVectors(this.prevPos, this.currPos, alpha);
    this.interpQuat.copy(this.prevQuat).slerp(this.currQuat, alpha);

    this.sceneManager.render(
      this.interpPos,
      this.interpQuat,
      state,
      checkpoint,
      frameDt,
    );
    this.hud.update(state, checkpoint, trickSnapshot, this.fps);
  };

  private snapToCurrentState(): void {
    this.accumulator = 0;
    this.syncSnapshotsFromPhysics(true);
    this.sceneManager.snapCamera(this.currPos, this.currQuat);
  }

  private syncSnapshotsFromPhysics(resetPrev: boolean): void {
    const state = this.physics.getBikeState();
    this.currPos.set(state.position.x, state.position.y, state.position.z);
    this.currQuat.set(
      state.rotation.x,
      state.rotation.y,
      state.rotation.z,
      state.rotation.w,
    );

    if (resetPrev) {
      this.prevPos.copy(this.currPos);
      this.prevQuat.copy(this.currQuat);
    }
  }

  dispose(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.input.dispose();
    this.audio.dispose();
    this.hud.dispose();
    this.sceneManager.dispose();
    this.physics.dispose();
  }
}
