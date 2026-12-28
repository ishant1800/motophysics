import { PHASE2_COURSE, type CourseDefinition } from './TerrainBuilder.ts';

/**
 * Level 2: Skybridge Gaps
 * Designed strictly within the measured bike envelope (flat top speed 87.5 km/h / 24.31 m/s):
 *   - Gap 1: 18m void (+2.5m step-up; measured max ~31.9m full / ~29.7m cut)
 *   - Double Staggered Gap 2A: 14m void (+1.0m step-up, ramp offset -2.0m left)
 *   - Double Staggered Gap 2B: 15m void (+1.5m step-up, ramp offset +2.0m right)
 *   - Gap 3: 20m void (+4.0m step-up; measured max ~35.8m full / ~33.2m cut)
 *   - Gap 4 (Finale): 21m void (+3.0m step-up; measured max ~35m full / ~32m cut)
 *
 * Elevation climbs 0m -> 2.5m -> 3.5m -> 5.0m -> 9.0m -> 12.0m across 4 checkpoints (CP1-CP4).
 */
export const SKYBRIDGE_GAPS_COURSE: CourseDefinition = {
  id: 'level-2',
  name: 'Skybridge Gaps',
  fallRespawnY: -6,
  targetTimes: { gold: 29.0, silver: 33.5, bronze: 41.5 },
  segments: [
    // Deck 1: Fast start straight & approach to Gap 1 (0m elevation)
    {
      kind: 'deck',
      name: 'deck-sky-start',
      zStart: 16,
      zEnd: -88,
      width: 24,
      topY: 0,
      thickness: 2,
      color: 0x566848,
      edgeMarkerBack: true,
    },
    // Ramp 1: Step-up launch (flush with gap edge at z = -88)
    {
      kind: 'ramp',
      name: 'sky-ramp-1',
      zStart: -72,
      length: 16,
      width: 12,
      startY: 0,
      endY: 3.8,
      curvePower: 1.45,
      segments: 24,
      color: 0xd47834,
    },

    // Deck 2: Landing 1 & approach to Double Staggered Gap 2A (open 18m void -88..-106, +2.5m elevation)
    {
      kind: 'deck',
      name: 'deck-sky-bridge-1',
      zStart: -106,
      zEnd: -186,
      width: 24,
      topY: 2.5,
      thickness: 2,
      color: 0x566848,
      edgeMarkerFront: true,
      edgeMarkerBack: true,
    },
    {
      kind: 'landing',
      name: 'sky-land-1',
      zStart: -106,
      backLength: 0,
      crestLength: 4,
      downLength: 26,
      width: 16,
      baseY: 2.5,
      height: 2.2,
      curvePower: 1.3,
      segments: 20,
      color: 0x7c8f58,
    },
    // Ramp 2A (staggered left xOffset: -2.0; overlaps straight line via width 12 -> x in [-8, +4])
    {
      kind: 'ramp',
      name: 'sky-ramp-2a',
      zStart: -172,
      length: 14,
      width: 12,
      xOffset: -2.0,
      startY: 2.5,
      endY: 5.9,
      curvePower: 1.45,
      segments: 22,
      color: 0xd47834,
    },

    // Deck 3: Mid-air stepping-stone bridge between staggered gaps (open 14m void -186..-200, +3.5m elevation)
    {
      kind: 'deck',
      name: 'deck-sky-stagger-mid',
      zStart: -200,
      zEnd: -256,
      width: 22,
      topY: 3.5,
      thickness: 2,
      color: 0x566848,
      edgeMarkerFront: true,
      edgeMarkerBack: true,
    },
    {
      kind: 'landing',
      name: 'sky-land-2a',
      zStart: -200,
      backLength: 0,
      crestLength: 4,
      downLength: 24,
      width: 16,
      xOffset: -1.5,
      baseY: 3.5,
      height: 2.4,
      curvePower: 1.3,
      segments: 20,
      color: 0x7c8f58,
    },
    // Ramp 2B (staggered right xOffset: +2.0; overlaps straight line via width 12 -> x in [-4, +8])
    {
      kind: 'ramp',
      name: 'sky-ramp-2b',
      zStart: -241,
      length: 15,
      width: 12,
      xOffset: 2.0,
      startY: 3.5,
      endY: 7.3,
      curvePower: 1.45,
      segments: 24,
      color: 0xe05d2c,
    },

    // Deck 4: Double gap landing & fast High-Rise approach (open 15m void -256..-271, +5.0m elevation)
    {
      kind: 'deck',
      name: 'deck-sky-double-out',
      zStart: -271,
      zEnd: -384,
      width: 24,
      topY: 5.0,
      thickness: 2,
      color: 0x566848,
      edgeMarkerFront: true,
      edgeMarkerBack: true,
    },
    {
      kind: 'landing',
      name: 'sky-land-2b',
      zStart: -271,
      backLength: 0,
      crestLength: 4,
      downLength: 24,
      width: 16,
      xOffset: 1.5,
      baseY: 5.0,
      height: 2.6,
      curvePower: 1.3,
      segments: 20,
      color: 0x7c8f58,
    },
    // Ramp 3: High-Rise step-up launch (+5.0m -> +11.2m lip)
    {
      kind: 'ramp',
      name: 'sky-ramp-3',
      zStart: -362,
      length: 22,
      width: 14,
      startY: 5.0,
      endY: 11.2,
      curvePower: 1.5,
      segments: 28,
      color: 0xe05d2c,
    },

    // Deck 5: High-Rise deck & finale skybridge approach (open 20m void -384..-404, +9.0m elevation)
    {
      kind: 'deck',
      name: 'deck-sky-high-rise',
      zStart: -404,
      zEnd: -518,
      width: 26,
      topY: 9.0,
      thickness: 2,
      color: 0x566848,
      edgeMarkerFront: true,
      edgeMarkerBack: true,
    },
    {
      kind: 'landing',
      name: 'sky-land-3',
      zStart: -404,
      backLength: 0,
      crestLength: 5,
      downLength: 32,
      width: 18,
      baseY: 9.0,
      height: 3.2,
      curvePower: 1.3,
      segments: 24,
      color: 0x7c8f58,
    },
    // Ramp 4: Finale Skybridge launch (+9.0m -> +14.6m lip)
    {
      kind: 'ramp',
      name: 'sky-ramp-4',
      zStart: -498,
      length: 20,
      width: 14,
      startY: 9.0,
      endY: 14.6,
      curvePower: 1.5,
      segments: 28,
      color: 0xe05d2c,
    },

    // Deck 6: Elevated finish run-out (open 21m void -518..-539, +12.0m elevation)
    {
      kind: 'deck',
      name: 'deck-sky-finish',
      zStart: -539,
      zEnd: -634,
      width: 30,
      topY: 12.0,
      thickness: 2,
      color: 0x566848,
      edgeMarkerFront: true,
      edgeMarkerBack: true,
    },
    {
      kind: 'landing',
      name: 'sky-land-4',
      zStart: -539,
      backLength: 0,
      crestLength: 6,
      downLength: 36,
      width: 20,
      baseY: 12.0,
      height: 3.4,
      curvePower: 1.35,
      segments: 26,
      color: 0x7c8f58,
    },
  ],
  checkpoints: [
    {
      id: 0,
      label: 'Start',
      triggerZ: 0,
      spawn: { x: 0, y: 1.5, z: 0 },
      halfWidth: 12,
      deckY: 0,
      showArch: false,
    },
    {
      id: 1,
      label: 'First Bridge',
      triggerZ: -146,
      spawn: { x: 0, y: 4.0, z: -146 },
      halfWidth: 12,
      deckY: 2.5,
      showArch: true,
    },
    {
      id: 2,
      label: 'Double Gap',
      triggerZ: -310,
      spawn: { x: 0, y: 6.5, z: -310 },
      halfWidth: 12,
      deckY: 5.0,
      showArch: true,
    },
    {
      id: 3,
      label: 'High Rise',
      triggerZ: -450,
      spawn: { x: 0, y: 10.5, z: -450 },
      halfWidth: 13,
      deckY: 9.0,
      showArch: true,
    },
    {
      id: 4,
      label: 'Finish',
      triggerZ: -592,
      spawn: { x: 0, y: 13.5, z: -592 },
      halfWidth: 15,
      deckY: 12.0,
      showArch: true,
    },
  ],
};

/**
 * Level 3: Apex Gauntlet
 * Designed strictly within the measured bike envelope (flat top speed 87.5 km/h / 24.31 m/s):
 *   - Technical double-set rhythm whoops (5x8.6m x 0.42m + 4x7.6m x 0.36m)
 *   - Gap 1: 18m void (+2.5m step-up)
 *   - Mega-Gap: 26m void (valley-to-valley at y=2.5m off a 28m/+8.2m mega ramp)
 *   - Final Sky-Ramp: 20m void (+4.0m step-up off a steep 22m/+7.7m sky-ramp)
 *
 * 4 checkpoints (CP1-CP4 Finish).
 */
export const APEX_GAUNTLET_COURSE: CourseDefinition = {
  id: 'level-3',
  name: 'Apex Gauntlet',
  fallRespawnY: -6,
  targetTimes: { gold: 29.5, silver: 34.0, bronze: 42.5 },
  segments: [
    // Deck 1: Start -> Double-set rhythm whoops -> CP1 -> Approach to Gap 1
    {
      kind: 'deck',
      name: 'deck-gauntlet-start',
      zStart: 16,
      zEnd: -184,
      width: 24,
      topY: 0,
      thickness: 2,
      color: 0x566848,
      edgeMarkerBack: true,
    },
    // Technical rhythm whoops set A (larger spacing & taller rollers)
    {
      kind: 'whoops',
      name: 'gauntlet-whoops-a',
      zStart: -18,
      width: 12,
      count: 5,
      wavelength: 8.6,
      amplitude: 0.42,
      baseY: 0,
      samplesPerWave: 14,
      color: 0xb8844c,
    },
    // Technical rhythm whoops set B (tighter cadence)
    {
      kind: 'whoops',
      name: 'gauntlet-whoops-b',
      zStart: -68,
      width: 12,
      count: 4,
      wavelength: 7.6,
      amplitude: 0.36,
      baseY: 0,
      samplesPerWave: 14,
      color: 0xb8844c,
    },
    // Ramp 1: Step-up launch into Apex Ridge (flush with gap edge at z = -184)
    {
      kind: 'ramp',
      name: 'gauntlet-ramp-1',
      zStart: -166,
      length: 18,
      width: 12,
      startY: 0,
      endY: 4.6,
      curvePower: 1.48,
      segments: 24,
      color: 0xd47834,
    },

    // Deck 2: Apex Ridge landing & Mega-Gap approach (18m void -184..-202, +2.5m elevation)
    {
      kind: 'deck',
      name: 'deck-gauntlet-ridge',
      zStart: -202,
      zEnd: -338,
      width: 24,
      topY: 2.5,
      thickness: 2,
      color: 0x566848,
      edgeMarkerFront: true,
      edgeMarkerBack: true,
    },
    {
      kind: 'landing',
      name: 'gauntlet-land-1',
      zStart: -202,
      backLength: 0,
      crestLength: 4,
      downLength: 28,
      width: 16,
      baseY: 2.5,
      height: 2.4,
      curvePower: 1.3,
      segments: 22,
      color: 0x7c8f58,
    },
    // Mega Ramp: Huge launch into the 24m Mega-Gap (+2.5m -> +10.2m lip)
    {
      kind: 'ramp',
      name: 'gauntlet-mega-ramp',
      zStart: -310,
      length: 28,
      width: 14,
      startY: 2.5,
      endY: 10.2,
      curvePower: 1.52,
      segments: 34,
      color: 0xe05d2c,
    },

    // Deck 3: Mega Valley landing & Final Sky-Ramp sprint (24m void -338..-362, y=2.5m)
    {
      kind: 'deck',
      name: 'deck-gauntlet-valley',
      zStart: -362,
      zEnd: -510,
      width: 26,
      topY: 2.5,
      thickness: 2,
      color: 0x566848,
      edgeMarkerFront: true,
      edgeMarkerBack: true,
    },
    {
      kind: 'landing',
      name: 'gauntlet-mega-land',
      zStart: -362,
      backLength: 0,
      crestLength: 2,
      downLength: 48,
      width: 20,
      baseY: 2.5,
      height: 4.8,
      curvePower: 1.3,
      segments: 28,
      color: 0x7c8f58,
    },
    // Steep Final Sky-Ramp (+2.5m -> +10.0m lip over 26m)
    {
      kind: 'ramp',
      name: 'gauntlet-sky-ramp',
      zStart: -484,
      length: 26,
      width: 14,
      startY: 2.5,
      endY: 10.0,
      curvePower: 1.52,
      segments: 32,
      color: 0xe05d2c,
    },

    // Deck 4: Elevated Finish Plateau (20m void -510..-530, +6.5m elevation)
    {
      kind: 'deck',
      name: 'deck-gauntlet-finish',
      zStart: -530,
      zEnd: -640,
      width: 30,
      topY: 6.5,
      thickness: 2,
      color: 0x566848,
      edgeMarkerFront: true,
      edgeMarkerBack: true,
    },
    {
      kind: 'landing',
      name: 'gauntlet-sky-land',
      zStart: -530,
      backLength: 0,
      crestLength: 4,
      downLength: 44,
      width: 20,
      baseY: 6.5,
      height: 3.4,
      curvePower: 1.32,
      segments: 26,
      color: 0x7c8f58,
    },
  ],
  checkpoints: [
    {
      id: 0,
      label: 'Start',
      triggerZ: 0,
      spawn: { x: 0, y: 1.5, z: 0 },
      halfWidth: 12,
      deckY: 0,
      showArch: false,
    },
    {
      id: 1,
      label: 'Rhythm',
      triggerZ: -112,
      spawn: { x: 0, y: 1.5, z: -112 },
      halfWidth: 12,
      deckY: 0,
      showArch: true,
    },
    {
      id: 2,
      label: 'Apex Ridge',
      triggerZ: -246,
      spawn: { x: 0, y: 4.0, z: -246 },
      halfWidth: 12,
      deckY: 2.5,
      showArch: true,
    },
    {
      id: 3,
      label: 'Mega Valley',
      triggerZ: -432,
      spawn: { x: 0, y: 4.0, z: -432 },
      halfWidth: 13,
      deckY: 2.5,
      showArch: true,
    },
    {
      id: 4,
      label: 'Finish',
      triggerZ: -594,
      spawn: { x: 0, y: 8.0, z: -594 },
      halfWidth: 15,
      deckY: 6.5,
      showArch: true,
    },
  ],
};

export const LEVEL_1: CourseDefinition = {
  ...PHASE2_COURSE,
  targetTimes: { gold: 16.0, silver: 18.5, bronze: 23.5 },
};
export const LEVEL_2: CourseDefinition = SKYBRIDGE_GAPS_COURSE;
export const LEVEL_3: CourseDefinition = APEX_GAUNTLET_COURSE;

export const LEVELS: readonly CourseDefinition[] = [LEVEL_1, LEVEL_2, LEVEL_3];

export function getLevelById(id: string | null | undefined): CourseDefinition {
  if (!id) return LEVEL_1;
  return LEVELS.find((lvl) => lvl.id === id) ?? LEVEL_1;
}
