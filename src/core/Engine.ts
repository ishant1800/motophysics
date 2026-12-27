import * as THREE from 'three';
import { InputManager } from './InputManager.ts';
import { PhysicsWorld } from '../physics/PhysicsWorld.ts';
import { SceneManager } from '../render/SceneManager.ts';
import { TelemetryHUD } from '../ui/TelemetryHUD.ts';

const MAX_FRAME_DELTA = 0.05; // cap at 50 ms to avoid spiral of death

export class Engine {
  private readonly physics: PhysicsWorld;
  private readonly input: InputManager;
  private readonly sceneManager: SceneManager;
  private readonly hud: TelemetryHUD;

  private rafId: number | null = null;
  private lastTimeMs = 0;
  private accumulator = 0;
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
  ) {
    this.physics = physics;
    this.input = input;
    this.sceneManager = sceneManager;
    this.hud = hud;

    this.syncSnapshotsFromPhysics(true);
    this.sceneManager.snapCamera(this.currPos, this.currQuat);
  }

  static async create(container: HTMLElement): Promise<Engine> {
    const physics = await PhysicsWorld.create();
    const input = new InputManager();
    const sceneManager = new SceneManager(container, physics.terrain);
    const hud = new TelemetryHUD(container);
    return new Engine(physics, input, sceneManager, hud);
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
      this.snapToCurrentState();
    } else if (inputState.resetPressed) {
      this.physics.respawnAtCheckpoint();
      this.snapToCurrentState();
    }

    const fixedDt = this.physics.fixedTimestep;
    this.accumulator += frameDt;

    while (this.accumulator >= fixedDt) {
      this.prevPos.copy(this.currPos);
      this.prevQuat.copy(this.currQuat);

      const respawned = this.physics.step(inputState);
      if (respawned) {
        this.snapToCurrentState();
        break;
      }

      this.syncSnapshotsFromPhysics(false);
      this.accumulator -= fixedDt;
    }

    const alpha = Math.min(Math.max(this.accumulator / fixedDt, 0), 1);
    this.interpPos.lerpVectors(this.prevPos, this.currPos, alpha);
    this.interpQuat.copy(this.prevQuat).slerp(this.currQuat, alpha);

    const state = this.physics.getBikeState();
    const checkpoint = this.physics.getCheckpointState();
    this.sceneManager.render(
      this.interpPos,
      this.interpQuat,
      state,
      checkpoint,
      frameDt,
    );
    this.hud.update(state, checkpoint, this.fps);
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
    this.hud.dispose();
    this.sceneManager.dispose();
    this.physics.dispose();
  }
}
