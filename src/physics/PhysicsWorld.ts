import RAPIER from '@dimforge/rapier3d-compat';
import type { InputState } from '../core/InputManager.ts';
import { BikeController, type BikeState } from './BikeController.ts';
import {
  buildTerrainData,
  PHASE2_COURSE,
  type CourseDefinition,
  type TerrainData,
} from './TerrainBuilder.ts';

export interface CheckpointState {
  index: number;
  total: number;
  label: string;
}

export interface StepResult {
  respawned: boolean;
  crashed: boolean;
  fellOutOfBounds: boolean;
  impactSpeed: number;
}

export class PhysicsWorld {
  readonly world: RAPIER.World;
  readonly terrain: TerrainData;
  readonly bike: BikeController;
  readonly fixedTimestep = 1 / 60;

  private checkpointIndex = 0;

  private constructor(world: RAPIER.World, terrain: TerrainData) {
    this.world = world;
    this.world.timestep = this.fixedTimestep;
    this.terrain = terrain;

    this.createTerrainColliders();
    this.bike = new BikeController(this.world);
    this.bike.reset(this.getCurrentSpawn());
  }

  static async create(course: CourseDefinition = PHASE2_COURSE): Promise<PhysicsWorld> {
    await RAPIER.init();
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    const terrain = buildTerrainData(course);
    return new PhysicsWorld(world, terrain);
  }

  private createTerrainColliders(): void {
    const { boxes, meshes } = this.terrain;

    for (const box of boxes) {
      const boxDesc = RAPIER.ColliderDesc.cuboid(
        box.halfExtents.x,
        box.halfExtents.y,
        box.halfExtents.z,
      )
        .setTranslation(box.center.x, box.center.y, box.center.z)
        .setFriction(0.95)
        .setRestitution(0.0);
      this.world.createCollider(boxDesc);
    }

    for (const mesh of meshes) {
      const meshDesc = RAPIER.ColliderDesc.trimesh(mesh.vertices, mesh.indices)
        .setFriction(0.9)
        .setRestitution(0.0);
      this.world.createCollider(meshDesc);
    }
  }

  private getCurrentSpawn() {
    const checkpoints = this.terrain.course.checkpoints;
    return checkpoints[this.checkpointIndex].spawn;
  }

  /**
   * Advances physics by one fixed timestep.
   * Returns read-only step outcome (respawned, crashed, fellOutOfBounds, impactSpeed).
   */
  step(input: InputState): StepResult {
    this.bike.step(input, this.fixedTimestep);
    this.world.step();
    this.bike.syncState();

    const state = this.bike.getState();
    const { checkpoints, fallRespawnY } = this.terrain.course;
    const impactSpeed = state.impactSpeed;

    // Advance checkpoint progression monotonically when crossing trigger planes.
    while (this.checkpointIndex + 1 < checkpoints.length) {
      const next = checkpoints[this.checkpointIndex + 1];
      if (
        state.position.z <= next.triggerZ &&
        Math.abs(state.position.x) <= next.halfWidth &&
        state.position.y >= next.deckY - 1.5
      ) {
        this.checkpointIndex += 1;
      } else {
        break;
      }
    }

    // Crash: chassis contacted terrain while upside down or past safe tilt threshold.
    if (state.crashed) {
      this.respawnAtCheckpoint();
      return {
        respawned: true,
        crashed: true,
        fellOutOfBounds: false,
        impactSpeed,
      };
    }

    // Falling into a gap or off the deck respawns at the last reached checkpoint.
    if (state.position.y < fallRespawnY) {
      this.respawnAtCheckpoint();
      return {
        respawned: true,
        crashed: false,
        fellOutOfBounds: true,
        impactSpeed,
      };
    }

    return {
      respawned: false,
      crashed: false,
      fellOutOfBounds: false,
      impactSpeed,
    };
  }

  respawnAtCheckpoint(): void {
    this.bike.reset(this.getCurrentSpawn());
  }

  restartCourse(): void {
    this.checkpointIndex = 0;
    this.bike.reset(this.getCurrentSpawn());
  }

  getCheckpointState(): CheckpointState {
    const checkpoints = this.terrain.course.checkpoints;
    const current = checkpoints[this.checkpointIndex];
    return {
      index: this.checkpointIndex,
      total: checkpoints.length - 1,
      label: current.label,
    };
  }

  getBikeState(): BikeState {
    return this.bike.getState();
  }

  dispose(): void {
    this.world.free();
  }
}
