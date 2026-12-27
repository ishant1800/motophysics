import RAPIER from '@dimforge/rapier3d-compat';
import type { InputState } from '../core/InputManager.ts';
import { BikeController, type BikeState } from './BikeController.ts';
import { buildTerrainData, type TerrainData } from './TerrainBuilder.ts';

export class PhysicsWorld {
  readonly world: RAPIER.World;
  readonly terrain: TerrainData;
  readonly bike: BikeController;
  readonly fixedTimestep = 1 / 60;

  private constructor(world: RAPIER.World, terrain: TerrainData) {
    this.world = world;
    this.world.timestep = this.fixedTimestep;
    this.terrain = terrain;

    this.createTerrainColliders();
    this.bike = new BikeController(this.world);
  }

  static async create(): Promise<PhysicsWorld> {
    await RAPIER.init();
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    const terrain = buildTerrainData();
    return new PhysicsWorld(world, terrain);
  }

  private createTerrainColliders(): void {
    const { ground, ramps } = this.terrain;

    const groundDesc = RAPIER.ColliderDesc.cuboid(
      ground.halfExtents.x,
      ground.halfExtents.y,
      ground.halfExtents.z,
    )
      .setTranslation(ground.center.x, ground.center.y, ground.center.z)
      .setFriction(0.95)
      .setRestitution(0.0);
    this.world.createCollider(groundDesc);

    for (const ramp of ramps) {
      const rampDesc = RAPIER.ColliderDesc.trimesh(ramp.vertices, ramp.indices)
        .setFriction(0.9)
        .setRestitution(0.0);
      this.world.createCollider(rampDesc);
    }
  }

  step(input: InputState): void {
    this.bike.step(input, this.fixedTimestep);
    this.world.step();
    this.bike.syncState();
  }

  resetBike(): void {
    this.bike.reset();
  }

  getBikeState(): BikeState {
    return this.bike.getState();
  }

  dispose(): void {
    this.world.free();
  }
}
