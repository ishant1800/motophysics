<p align="center">
  <img src="./docs/motophysics-logo.jpg" alt="MotoPhysics logo" width="320" />
</p>

# MotoPhysics

**MotoPhysics** is a 3D futuristic motorcycle stunt & time-trial racer powered by a custom raycast suspension model in **TypeScript**, **Three.js**, and **Rapier3D (WASM)**. Launch off skybridge ramps, clear multi-gap courses against a side-by-side AI rival, chain mid-air flips for combo points, and chase Gold medals — with **zero external assets** (every texture, skyscraper facade, particle, shader, and engine sound is generated procedurally in code).

## Features

- **Raycast Suspension Physics (`src/physics/`)** — Fixed 60 Hz deterministic simulation decoupled from rendering (zero `three` imports in `src/physics/`). Tuned spring-damper front/rear suspension, low-end launch torque curve, speed-sensitive steering & lean, roll stabilizer, and full air pitch/roll control.
- **Solid Side-by-Side AI Rival** — Race head-to-head from the `3-2-1` starting grid against an opaque Light-Cycle rival in distinct crimson/magenta (Neon) or charcoal/crimson/blue (Day) livery. Calibrated to competitive Silver–Gold pace across all 3 courses, following ramps, staggered lanes, and ballistic jump arcs with zero physics collision interference.
- **Cyberpunk Light-Cycle & Armored Rider** — Layered clearcoat armor plates with metallic flake normal maps, Fresnel rim lighting, hubless wheels with asymmetric spin marks, 2-bone IK arms locked onto steering clip-on bars, dynamic rider lean/tuck, and compact twin plasma thrusters.
- **3-Level Campaign & Medals** — Unlocked from the start with per-level checkpoint splits, track progress bar, medal badges, and persistent per-level Personal Bests stored in `localStorage` (`motophysics:pb:v1:<levelId>`, automatically migrating legacy Level 1 PBs).
- **Trick & Combo System** — Tracks flips, rolls, clean landing slope tolerances, airtime, and crash cancellation while preserving your high score across respawns and restarts.
- **Two Visual Themes & Quality Modes** — Switch between **Neon** (wet night asphalt, cyan/magenta glow, selective HDR bloom, glowing skyscrapers) and **Day** (sunlit dirt/turf, blue skies, reflective glass skyline), plus **Quality: High** (WebGL2 MSAA composer, Cascaded Shadow Maps, selective bloom, heat haze, god rays, motion blur, live CubeCamera reflections, planar water) and **Quality: Low**.
- **Procedural World & Audio** — Multi-tiered architectural skyscrapers with procedural `CanvasTexture` facades, rooftop greebles and pulsing beacons, dynamic water basins, animated neon chevron deck guides, dust/spark particle pools, and Web Audio API engine synthesis.

## Levels & Medal Times

| ID | Level | Checkpoints | Gold | Silver | Bronze |
| --- | --- | ---: | ---: | ---: | ---: |
| `level-1` | **City Warmup** | 3 | `16.0 s` | `18.5 s` | `23.5 s` |
| `level-2` | **Skybridge Gaps** | 4 | `29.0 s` | `33.5 s` | `41.5 s` |
| `level-3` | **Apex Gauntlet** | 4 | `29.5 s` | `34.0 s` | `42.5 s` |

## Controls

Keyboard required (desktop browser).

| Key | Action |
| --- | --- |
| `W` / `↑` | Throttle (pitch forward in air) |
| `S` / `↓` | Brake / Reverse (pitch back in air) |
| `A` / `←` | Steer / Roll left |
| `D` / `→` | Steer / Roll right |
| `Space` | Rear brake |
| `R` | Respawn at last checkpoint |
| `Shift` + `R` | Restart race from countdown |
| `Esc` / `P` | Pause / Resume (during race) |

## URL Query Parameters

- `?theme=neon` *(default)* or `?theme=day` — Select visual theme.
- `?level=level-1`, `?level=level-2`, or `?level=level-3` — Load directly into a level.

Example: `http://localhost:5173/?level=level-2&theme=day`

## Local Development

```bash
npm install
npm run dev
```

On Windows PowerShell (if script execution policy blocks `npm.ps1`), use `npm.cmd` instead.

### Build & Preview

```bash
npm run build
npm run preview
```

### Tests

```bash
node tests/trick-tracker.test.mjs
node tests/race-manager.test.mjs
```

### Packaging for itch.io

Use forward slashes inside the archive so Linux static hosts serve `./assets/*` cleanly (avoid Windows `Compress-Archive`):

```bash
npm run build
tar -a -cf motophysics-itch.zip -C dist .
```

## Project Structure

```text
src/
├── audio/
│   └── EngineAudio.ts          # Procedural Web Audio engine & landing SFX
├── core/
│   ├── Engine.ts               # Fixed-step loop, pause/reset, level loading
│   ├── InputManager.ts         # Keyboard sampling & edge-triggered actions
│   ├── RaceManager.ts          # Race state machine, medals, PB & ghost storage
│   └── TrickTracker.ts         # Flips, rolls, landing tolerances & combo score
├── physics/                    # Pure simulation (zero Three.js imports)
│   ├── BikeController.ts       # Raycast suspension bike dynamics & BIKE_CONFIG
│   ├── Levels.ts               # City Warmup, Skybridge Gaps, Apex Gauntlet
│   ├── PhysicsWorld.ts         # Rapier3D WASM world & checkpoint logic
│   └── TerrainBuilder.ts       # Single-source-of-truth course geometry generator
├── render/
│   ├── BikeMesh.ts             # Light-Cycle & armored rider (player & rival liveries)
│   ├── GhostBike.ts            # Solid rail-guided AI rival runner
│   ├── SceneManager.ts         # Renderer, CSM shadows, composer, CubeCamera, camera
│   ├── RoadsideProps.ts        # Procedural multi-tier skyline, facades & beacons
│   ├── WaterBasin.ts           # Reflective water surface adapted to course bounds
│   ├── ProceduralTextures.ts   # CanvasTexture PBR maps, flake normals & chevrons
│   ├── ParticlePool.ts         # Dust & spark instanced particles
│   ├── HeatHazePass.ts         # Exhaust-anchored heat distortion pass
│   ├── GodRaysPass.ts          # Subtle directional sun shafts pass
│   ├── MotionBlurPass.ts       # Bike-anchored velocity blur pass
│   └── Theme.ts                # Theme resolver (?theme=neon / ?theme=day)
├── ui/
│   └── TelemetryHUD.ts         # Title, Level Select, Pause, Finish & live HUD
├── main.ts
└── style.css
tests/
├── race-manager.test.mjs
└── trick-tracker.test.mjs
```

## Tech Stack

- **Language:** TypeScript (`~7.1`)
- **Rendering:** Three.js (`^0.188`) + EffectComposer post-processing & CSM
- **Physics:** `@dimforge/rapier3d-compat` (`^0.21`) WASM
- **Build Tool:** Vite (`^8.4`)
- **Audio:** Web Audio API (procedural synthesis)
