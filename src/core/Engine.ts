import * as THREE from 'three';
import { InputManager, type InputState } from './InputManager.ts';
import { TrickTracker } from './TrickTracker.ts';
import { RaceManager } from './RaceManager.ts';
import { PhysicsWorld } from '../physics/PhysicsWorld.ts';
import { SceneManager } from '../render/SceneManager.ts';
import { TelemetryHUD } from '../ui/TelemetryHUD.ts';
import { EngineAudio } from '../audio/EngineAudio.ts';

const MAX_FRAME_DELTA = 0.05; // cap at 50 ms to avoid spiral of death
const ZERO_INPUT: InputState = {
  throttle: 0,
  brake: 0,
  steer: 0,
  rearBrake: false,
  resetPressed: false,
  restartPressed: false,
};

export class Engine {
  private readonly physics: PhysicsWorld;
  private readonly input: InputManager;
  private readonly sceneManager: SceneManager;
  private readonly hud: TelemetryHUD;
  private readonly tricks = new TrickTracker();
  private readonly race: RaceManager;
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

  private readonly onVisibilityChange = (): void => {
    this.race.setPaused(document.hidden);
    if (!document.hidden) {
      this.lastTimeMs = performance.now();
    }
  };

  private constructor(
    physics: PhysicsWorld,
    input: InputManager,
    sceneManager: SceneManager,
    hud: TelemetryHUD,
    audio: EngineAudio,
    race: RaceManager,
  ) {
    this.physics = physics;
    this.input = input;
    this.sceneManager = sceneManager;
    this.hud = hud;
    this.audio = audio;
    this.race = race;

    this.race.setPaused(document.hidden);
    document.addEventListener('visibilitychange', this.onVisibilityChange);

    this.syncSnapshotsFromPhysics(true);
    this.sceneManager.snapCamera(this.currPos, this.currQuat);
  }

  static async create(container: HTMLElement): Promise<Engine> {
    const physics = await PhysicsWorld.create();
    const input = new InputManager();
    const sceneManager = new SceneManager(container, physics.terrain);
    const audio = new EngineAudio();
    const checkpointLabels = physics.terrain.course.checkpoints.map((cp) => cp.label);
    const race = new RaceManager(checkpointLabels);

    let engineRef: Engine | null = null;
    const hud = new TelemetryHUD(
      container,
      {
        onToggleAudio: () => audio.toggle(),
        initialAudioEnabled: audio.isEnabled(),
        onToggleQuality: () => sceneManager.toggleQuality(),
        initialQuality: sceneManager.getQuality(),
        onPlay: () => {
          audio.unlock();
          engineRef?.handleFullRestart();
        },
        onRaceAgain: () => {
          audio.unlock();
          engineRef?.handleFullRestart();
        },
      },
      sceneManager.theme,
    );

    const engine = new Engine(physics, input, sceneManager, hud, audio, race);
    engineRef = engine;
    return engine;
  }

  private handleFullRestart(): void {
    this.physics.restartCourse();
    this.tricks.onRestart();
    this.race.restartRace();
    this.sceneManager.particles.clear();
    this.snapToCurrentState();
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

    const rawInput = this.input.sample();
    const raceState = this.race.getState();

    // Shift+R restarts the entire race from countdown in any active/finished state
    if (rawInput.restartPressed && raceState !== 'TITLE') {
      this.handleFullRestart();
    } else if (rawInput.resetPressed && raceState === 'RACING' && !this.race.isPaused()) {
      // R respawns at the last checkpoint without ending or resetting the race timer
      this.physics.respawnAtCheckpoint();
      this.tricks.onRespawn();
      this.sceneManager.particles.clear();
      this.snapToCurrentState();
    }

    const inputLocked = this.race.isInputLocked();
    const driveInput = inputLocked ? ZERO_INPUT : rawInput;

    const fixedDt = this.physics.fixedTimestep;
    if (!this.race.isPaused()) {
      this.accumulator += frameDt;
    }

    while (!this.race.isPaused() && this.accumulator >= fixedDt) {
      this.prevPos.copy(this.currPos);
      this.prevQuat.copy(this.currQuat);

      const stepResult = this.physics.step(driveInput);
      const postState = this.physics.getBikeState();
      const postCheckpoint = this.physics.getCheckpointState();

      if (this.race.getState() === 'RACING') {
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
      }

      // Advance deterministic step-counted race state machine & ghost recorder
      this.race.step(
        postCheckpoint.index,
        postState.position,
        postState.rotation,
        this.tricks.getSnapshot().score,
        fixedDt,
      );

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
    const raceSnapshot = this.race.getSnapshot();
    const ghostPose = this.race.sampleGhostPose();

    // Subtle dirt/dust behind grounded tires under throttle or brake
    this.dustCooldown -= frameDt;
    const activeDrive =
      !inputLocked &&
      (driveInput.throttle > 0 || driveInput.brake > 0 || driveInput.rearBrake);
    if (this.dustCooldown <= 0 && activeDrive && state.speedMs > 2.0) {
      if (state.rear.grounded) {
        this.sceneManager.particles.spawnDust(
          state.rear.hitPoint.x,
          state.rear.hitPoint.y,
          state.rear.hitPoint.z,
          2,
        );
      }
      if (state.front.grounded && driveInput.brake > 0) {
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
      inputLocked ? 0 : state.speedMs,
      inputLocked ? 0 : driveInput.throttle,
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
      inputLocked ? 0 : driveInput.throttle,
      ghostPose,
    );
    this.hud.update(state, checkpoint, trickSnapshot, raceSnapshot, this.fps);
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
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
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
