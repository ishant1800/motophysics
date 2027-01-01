import * as THREE from 'three';
import { InputManager, type InputState } from './InputManager.ts';
import { TrickTracker } from './TrickTracker.ts';
import {
  computeMedal,
  loadLevelPersonalBest,
  RaceManager,
} from './RaceManager.ts';
import { PhysicsWorld } from '../physics/PhysicsWorld.ts';
import type { CourseDefinition } from '../physics/TerrainBuilder.ts';
import { LEVEL_1, LEVELS } from '../physics/Levels.ts';
import { SceneManager } from '../render/SceneManager.ts';
import type { SceneTheme } from '../render/Theme.ts';
import {
  TelemetryHUD,
  type LevelCardSummary,
  type RaceProgressData,
} from '../ui/TelemetryHUD.ts';
import { EngineAudio } from '../audio/EngineAudio.ts';

const MAX_FRAME_DELTA = 0.05; // cap at 50 ms to avoid spiral of death
const ZERO_INPUT: InputState = {
  throttle: 0,
  brake: 0,
  steer: 0,
  rearBrake: false,
  resetPressed: false,
  restartPressed: false,
  pausePressed: false,
};

export class Engine {
  private physics: PhysicsWorld;
  private readonly levels: readonly CourseDefinition[];
  private readonly input: InputManager;
  private readonly sceneManager: SceneManager;
  private readonly hud: TelemetryHUD;
  private readonly tricks = new TrickTracker();
  private race: RaceManager;
  private readonly audio: EngineAudio;

  private rafId: number | null = null;
  private lastTimeMs = 0;
  private accumulator = 0;
  private dustCooldown = 0;
  private fps = 60;
  private fpsFrames = 0;
  private fpsTimer = 0;
  private manualPaused = false;
  private hiddenPaused = false;
  private levelLoadSeq = 0;

  private readonly prevPos = new THREE.Vector3();
  private readonly currPos = new THREE.Vector3();
  private readonly interpPos = new THREE.Vector3();

  private readonly prevQuat = new THREE.Quaternion();
  private readonly currQuat = new THREE.Quaternion();
  private readonly interpQuat = new THREE.Quaternion();

  private readonly onVisibilityChange = (): void => {
    this.hiddenPaused = document.hidden;
    this.syncPauseState();
    if (!document.hidden) {
      this.lastTimeMs = performance.now();
    }
  };

  private constructor(
    physics: PhysicsWorld,
    levels: readonly CourseDefinition[],
    input: InputManager,
    sceneManager: SceneManager,
    hud: TelemetryHUD,
    audio: EngineAudio,
    race: RaceManager,
  ) {
    this.physics = physics;
    this.levels = levels;
    this.input = input;
    this.sceneManager = sceneManager;
    this.hud = hud;
    this.audio = audio;
    this.race = race;

    this.hiddenPaused = document.hidden;
    this.syncPauseState();
    document.addEventListener('visibilitychange', this.onVisibilityChange);

    this.syncSnapshotsFromPhysics(true);
    this.sceneManager.snapCamera(this.currPos, this.currQuat);
    this.refreshHudLevelMeta();
  }

  private static buildLevelCards(levels: readonly CourseDefinition[]): LevelCardSummary[] {
    return levels.map((lvl) => {
      const pb = loadLevelPersonalBest(lvl.id);
      const bestTime = pb?.bestTime ?? null;
      return {
        id: lvl.id,
        name: lvl.name,
        checkpointCount: Math.max(0, lvl.checkpoints.length - 1),
        bestTime,
        medal: computeMedal(bestTime, lvl.targetTimes ?? null),
        targetTimes: lvl.targetTimes ?? null,
      };
    });
  }

  static async create(
    container: HTMLElement,
    course: CourseDefinition = LEVEL_1,
    levels: readonly CourseDefinition[] = LEVELS,
  ): Promise<Engine> {
    const physics = await PhysicsWorld.create(course);
    const input = new InputManager();
    const sceneManager = new SceneManager(container, physics.terrain);
    const audio = new EngineAudio();
    const checkpointLabels = physics.terrain.course.checkpoints.map((cp) => cp.label);
    const race = new RaceManager(
      checkpointLabels,
      undefined,
      course.id,
      course.targetTimes ?? null,
    );

    let engineRef: Engine | null = null;
    const hud = new TelemetryHUD(
      container,
      {
        onToggleAudio: () => audio.toggle(),
        initialAudioEnabled: audio.isEnabled(),
        onToggleQuality: () => sceneManager.toggleQuality(),
        initialQuality: sceneManager.getQuality(),
        onSwitchTheme: (nextTheme: SceneTheme) => {
          const url = new URL(window.location.href);
          url.searchParams.set('theme', nextTheme);
          const currentId = engineRef?.getCurrentLevel().id ?? course.id;
          url.searchParams.set('level', currentId);
          window.location.assign(url.toString());
        },
        onSelectLevel: (levelId: string) => {
          const target = levels.find((l) => l.id === levelId);
          if (target && engineRef) {
            void engineRef.loadLevel(target);
          }
        },
        onPlay: () => {
          audio.unlock();
          engineRef?.handleFullRestart();
        },
        onRaceAgain: () => {
          audio.unlock();
          engineRef?.handleFullRestart();
        },
        onNextLevel: () => {
          audio.unlock();
          const current = engineRef?.getCurrentLevel();
          if (!current || !engineRef) return;
          const idx = levels.findIndex((l) => l.id === current.id);
          const next = idx >= 0 && idx + 1 < levels.length ? levels[idx + 1] : null;
          if (next) {
            void engineRef.loadLevel(next).then((loaded) => {
              if (loaded) engineRef?.handleFullRestart();
            });
          }
        },
        onResume: () => {
          engineRef?.setManualPaused(false);
        },
        onRestartFromPause: () => {
          audio.unlock();
          engineRef?.handleFullRestart();
        },
        onOpenLevelSelect: () => {
          engineRef?.returnToLevelSelect();
        },
      },
      sceneManager.theme,
      Engine.buildLevelCards(levels),
      course.id,
    );

    const engine = new Engine(physics, levels, input, sceneManager, hud, audio, race);
    engineRef = engine;
    return engine;
  }

  private syncPauseState(): void {
    this.race.setPaused(this.manualPaused || this.hiddenPaused);
  }

  private setManualPaused(paused: boolean): void {
    this.manualPaused = paused;
    this.syncPauseState();
    this.lastTimeMs = performance.now();
  }

  private returnToLevelSelect(): void {
    this.manualPaused = false;
    this.input.clearQueued();
    this.physics.restartCourse();
    this.tricks.onRestart();
    this.race.returnToTitle();
    this.syncPauseState();
    this.lastTimeMs = performance.now();
    this.sceneManager.particles.clear();
    this.sceneManager.resetRival();
    this.snapToCurrentState();
    this.refreshHudLevelMeta();
  }

  private refreshHudLevelMeta(): void {
    const current = this.physics.terrain.course;
    const idx = this.levels.findIndex((l) => l.id === current.id);
    const hasNextLevel = idx >= 0 && idx + 1 < this.levels.length;
    this.hud.setLevelMeta(
      Engine.buildLevelCards(this.levels),
      current.id,
      current.name,
      hasNextLevel,
    );
  }

  private updateUrlLevelParam(levelId: string): void {
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('level', levelId);
      window.history.replaceState(null, '', url.toString());
    } catch {
      // Ignore restricted history contexts
    }
  }

  async loadLevel(course: CourseDefinition): Promise<boolean> {
    const seq = ++this.levelLoadSeq;
    this.manualPaused = false;
    this.input.clearQueued();
    const nextPhysics = await PhysicsWorld.create(course);
    if (seq !== this.levelLoadSeq) {
      nextPhysics.dispose();
      return false;
    }
    const prevPhysics = this.physics;
    this.physics = nextPhysics;
    prevPhysics.dispose();

    this.sceneManager.loadCourse(nextPhysics.terrain);
    this.sceneManager.particles.clear();
    this.tricks.onRestart();

    const checkpointLabels = nextPhysics.terrain.course.checkpoints.map((cp) => cp.label);
    this.race = new RaceManager(
      checkpointLabels,
      undefined,
      course.id,
      course.targetTimes ?? null,
    );
    this.syncPauseState();
    this.lastTimeMs = performance.now();
    this.snapToCurrentState();
    this.updateUrlLevelParam(course.id);
    this.refreshHudLevelMeta();
    return true;
  }

  getCurrentLevel(): CourseDefinition {
    return this.physics.terrain.course;
  }

  private handleFullRestart(): void {
    this.manualPaused = false;
    this.input.clearQueued();
    this.physics.restartCourse();
    this.tricks.onRestart();
    this.race.restartRace();
    this.syncPauseState();
    this.lastTimeMs = performance.now();
    this.sceneManager.particles.clear();
    this.sceneManager.resetRival();
    this.snapToCurrentState();
  }

  private buildProgressData(
    playerZ: number,
    ghostPose: { pz: number } | null,
  ): RaceProgressData {
    const cps = this.physics.terrain.course.checkpoints;
    const startZ = cps[0]?.triggerZ ?? 0;
    const finishZ = cps[cps.length - 1]?.triggerZ ?? -1;
    const span = startZ - finishZ;
    const clamp01 = (v: number): number => Math.min(Math.max(v, 0), 1);
    const toProgress = (z: number): number => (span > 0.001 ? clamp01((startZ - z) / span) : 0);

    const checkpointMarks: number[] = [];
    for (let i = 1; i < cps.length - 1; i++) {
      checkpointMarks.push(toProgress(cps[i].triggerZ));
    }

    return {
      player: toProgress(playerZ),
      ghost: ghostPose ? toProgress(ghostPose.pz) : null,
      checkpoints: checkpointMarks,
    };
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

    // Esc or P toggles manual pause during RACING
    if (rawInput.pausePressed && raceState === 'RACING') {
      this.setManualPaused(!this.manualPaused);
    }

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
      const prevState = this.race.getState();
      this.race.step(
        postCheckpoint.index,
        postState.position,
        postState.rotation,
        this.tricks.getSnapshot().score,
        fixedDt,
      );
      if (prevState !== 'FINISHED' && this.race.getState() === 'FINISHED') {
        this.refreshHudLevelMeta();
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
      raceSnapshot.state,
      raceSnapshot.paused,
      raceSnapshot.countdownDisplay,
    );
    const progressData = this.buildProgressData(state.position.z, ghostPose);
    this.hud.update(state, checkpoint, trickSnapshot, raceSnapshot, this.fps, progressData);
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
