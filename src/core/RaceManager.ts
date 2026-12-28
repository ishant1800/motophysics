export type RaceState = 'TITLE' | 'COUNTDOWN' | 'RACING' | 'FINISHED';
export type MedalTier = 'gold' | 'silver' | 'bronze' | 'none';

export interface MedalTargetTimes {
  gold: number;
  silver: number;
  bronze: number;
}

export interface NextMedalTarget {
  tier: Exclude<MedalTier, 'none'>;
  time: number;
}

export interface GhostSample {
  t: number;
  px: number;
  py: number;
  pz: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
}

export interface InterpolatedGhostPose {
  px: number;
  py: number;
  pz: number;
  qax: number;
  qay: number;
  qaz: number;
  qaw: number;
  qbx: number;
  qby: number;
  qbz: number;
  qbw: number;
  alpha: number;
}

export interface PersonalBestRecord {
  version: typeof PB_SCHEMA_VERSION;
  bestTime: number;
  splits: Record<number, number>;
  trickScore: number;
  ghost: GhostSample[];
}

export interface SplitToast {
  checkpointId: number;
  label: string;
  time: number;
  delta: number | null;
}

export interface FinishSplitRow {
  id: number;
  label: string;
  time: number;
  delta: number | null;
}

export interface FinishSummary {
  finalTime: number;
  bestTime: number;
  isNewPb: boolean;
  medal: MedalTier;
  nextMedal: NextMedalTarget | null;
  trickScore: number;
  splits: FinishSplitRow[];
}

export interface RaceSnapshot {
  state: RaceState;
  paused: boolean;
  raceTime: number;
  countdownDisplay: string | null;
  bestTime: number | null;
  splitToast: SplitToast | null;
  finishSummary: FinishSummary | null;
  hasGhost: boolean;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const LEGACY_PB_STORAGE_KEY = 'motophysics:pb:v1';
export const PB_STORAGE_KEY = LEGACY_PB_STORAGE_KEY;
export const PB_SCHEMA_VERSION = 1;
export const DEFAULT_LEVEL_ID = 'level-1';

export function getPersonalBestStorageKey(levelId: string): string {
  return `${LEGACY_PB_STORAGE_KEY}:${levelId}`;
}

export function computeMedal(
  timeSeconds: number | null | undefined,
  targetTimes?: MedalTargetTimes | null,
): MedalTier {
  if (!isFiniteNumber(timeSeconds) || timeSeconds <= 0 || !targetTimes) return 'none';
  if (timeSeconds <= targetTimes.gold) return 'gold';
  if (timeSeconds <= targetTimes.silver) return 'silver';
  if (timeSeconds <= targetTimes.bronze) return 'bronze';
  return 'none';
}

export function getNextMedalTarget(
  timeSeconds: number,
  targetTimes?: MedalTargetTimes | null,
): NextMedalTarget | null {
  if (!isFiniteNumber(timeSeconds) || timeSeconds <= 0 || !targetTimes) return null;
  if (timeSeconds <= targetTimes.gold) return null;
  if (timeSeconds <= targetTimes.silver) return { tier: 'gold', time: targetTimes.gold };
  if (timeSeconds <= targetTimes.bronze) return { tier: 'silver', time: targetTimes.silver };
  return { tier: 'bronze', time: targetTimes.bronze };
}

function migrateLegacyLevel1(storage: StorageLike | null, levelId: string): void {
  if (!storage || levelId !== DEFAULT_LEVEL_ID) return;
  try {
    const key = getPersonalBestStorageKey(levelId);
    if (storage.getItem(key) !== null) return;
    const legacyRaw = storage.getItem(LEGACY_PB_STORAGE_KEY);
    if (!legacyRaw) return;
    const parsed = parsePersonalBest(legacyRaw);
    if (parsed) {
      storage.setItem(key, JSON.stringify(parsed));
    }
  } catch {
    // Ignore storage access / quota errors gracefully
  }
}

export function loadLevelPersonalBest(
  levelId: string,
  storage: StorageLike | null = getDefaultStorage(),
): PersonalBestRecord | null {
  if (!storage) return null;
  try {
    migrateLegacyLevel1(storage, levelId);
    return parsePersonalBest(storage.getItem(getPersonalBestStorageKey(levelId)));
  } catch {
    return null;
  }
}
export const RACE_FIXED_DT = 1 / 60;
export const COUNTDOWN_SECONDS = 3;
export const GHOST_SAMPLE_EVERY_STEPS = 3; // 20 Hz at 60 Hz physics step
const MAX_GHOST_SAMPLES = 3600; // 3 minutes at 20 Hz
const SPLIT_TOAST_DURATION = 2.4;
const GO_BANNER_DURATION = 0.7;

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isValidGhostSample(value: unknown): value is GhostSample {
  if (!value || typeof value !== 'object') return false;
  const s = value as Record<string, unknown>;
  return (
    isFiniteNumber(s.t) &&
    s.t >= 0 &&
    isFiniteNumber(s.px) &&
    isFiniteNumber(s.py) &&
    isFiniteNumber(s.pz) &&
    isFiniteNumber(s.qx) &&
    isFiniteNumber(s.qy) &&
    isFiniteNumber(s.qz) &&
    isFiniteNumber(s.qw)
  );
}

function parsePersonalBest(raw: string | null): PersonalBestRecord | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const rec = parsed as Record<string, unknown>;
    if (rec.version !== PB_SCHEMA_VERSION) return null;
    if (!isFiniteNumber(rec.bestTime) || rec.bestTime <= 0) return null;
    if (!isFiniteNumber(rec.trickScore) || rec.trickScore < 0) return null;
    if (!rec.splits || typeof rec.splits !== 'object' || Array.isArray(rec.splits)) {
      return null;
    }

    const splits: Record<number, number> = {};
    for (const [key, val] of Object.entries(rec.splits as Record<string, unknown>)) {
      const id = Number(key);
      if (!Number.isInteger(id) || id < 0 || !isFiniteNumber(val) || val < 0) {
        return null;
      }
      splits[id] = val;
    }

    if (!Array.isArray(rec.ghost)) return null;
    const ghost: GhostSample[] = [];
    let lastT = -1;
    for (const item of rec.ghost) {
      if (!isValidGhostSample(item) || item.t < lastT) return null;
      lastT = item.t;
      ghost.push({
        t: item.t,
        px: item.px,
        py: item.py,
        pz: item.pz,
        qx: item.qx,
        qy: item.qy,
        qz: item.qz,
        qw: item.qw,
      });
    }

    return {
      version: PB_SCHEMA_VERSION,
      bestTime: rec.bestTime,
      splits,
      trickScore: rec.trickScore,
      ghost,
    };
  } catch {
    return null;
  }
}

function getDefaultStorage(): StorageLike | null {
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis) {
      return globalThis.localStorage;
    }
  } catch {
    // Blocked or unavailable storage (e.g., private browsing / restricted iframe)
  }
  return null;
}

export class RaceManager {
  private readonly levelId: string;
  private readonly checkpointLabels: string[];
  private readonly finishCheckpointIndex: number;
  private readonly storage: StorageLike | null;
  private readonly storageKey: string;
  private readonly targetTimes: MedalTargetTimes | null;

  private state: RaceState = 'TITLE';
  private paused = false;
  private countdownSteps = 0;
  private raceSteps = 0;
  private goBannerSteps = 0;
  private lastRecordedCheckpoint = 0;
  private currentSplits: Record<number, number> = {};
  private currentGhost: GhostSample[] = [];
  private ghostPlaybackCursor = 0;
  private pb: PersonalBestRecord | null;

  private splitToast: SplitToast | null = null;
  private splitToastTimer = 0;
  private finishSummary: FinishSummary | null = null;

  constructor(
    checkpointLabels: string[],
    storage: StorageLike | null = getDefaultStorage(),
    levelId: string = DEFAULT_LEVEL_ID,
    targetTimes: MedalTargetTimes | null = null,
  ) {
    this.levelId = levelId;
    this.checkpointLabels = checkpointLabels;
    this.finishCheckpointIndex = Math.max(0, checkpointLabels.length - 1);
    this.storage = storage;
    this.storageKey = getPersonalBestStorageKey(levelId);
    this.targetTimes = targetTimes;
    this.pb = loadLevelPersonalBest(levelId, storage);
  }

  getLevelId(): string {
    return this.levelId;
  }

  private savePersonalBest(record: PersonalBestRecord): void {
    if (!this.storage) return;
    try {
      this.storage.setItem(this.storageKey, JSON.stringify(record));
    } catch {
      // Ignore quota / security errors gracefully
    }
  }

  getState(): RaceState {
    return this.state;
  }

  isPaused(): boolean {
    return this.paused;
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
  }

  isInputLocked(): boolean {
    return this.state !== 'RACING' || this.paused;
  }

  getPersonalBest(): PersonalBestRecord | null {
    return this.pb;
  }

  startRace(): void {
    this.paused = false;
    this.resetRunState();
    this.state = 'COUNTDOWN';
  }

  restartRace(): void {
    this.paused = false;
    this.resetRunState();
    this.state = 'COUNTDOWN';
  }

  returnToTitle(): void {
    this.paused = false;
    this.resetRunState();
    this.state = 'TITLE';
  }

  private resetRunState(): void {
    this.countdownSteps = 0;
    this.raceSteps = 0;
    this.goBannerSteps = 0;
    this.lastRecordedCheckpoint = 0;
    this.currentSplits = {};
    this.currentGhost = [];
    this.ghostPlaybackCursor = 0;
    this.splitToast = null;
    this.splitToastTimer = 0;
    this.finishSummary = null;
  }

  /**
   * Advances the deterministic race state machine by one fixed physics step.
   */
  step(
    checkpointIndex: number,
    bikePos: { x: number; y: number; z: number },
    bikeRot: { x: number; y: number; z: number; w: number },
    trickScore: number,
    fixedDt: number = RACE_FIXED_DT,
  ): void {
    if (this.paused) return;

    if (this.splitToastTimer > 0) {
      this.splitToastTimer -= fixedDt;
      if (this.splitToastTimer <= 0) {
        this.splitToast = null;
        this.splitToastTimer = 0;
      }
    }

    if (this.goBannerSteps > 0) {
      this.goBannerSteps -= 1;
    }

    if (this.state === 'TITLE' || this.state === 'FINISHED') {
      return;
    }

    if (this.state === 'COUNTDOWN') {
      this.countdownSteps += 1;
      if (this.countdownSteps * fixedDt >= COUNTDOWN_SECONDS) {
        this.state = 'RACING';
        this.goBannerSteps = Math.round(GO_BANNER_DURATION / fixedDt);
        this.recordGhostSample(0, bikePos, bikeRot);
      }
      return;
    }

    // RACING: deterministic step-based race clock
    this.raceSteps += 1;
    const raceTime = this.raceSteps * fixedDt;

    if (this.raceSteps % GHOST_SAMPLE_EVERY_STEPS === 0) {
      this.recordGhostSample(raceTime, bikePos, bikeRot);
    }

    if (checkpointIndex > this.lastRecordedCheckpoint) {
      for (let cp = this.lastRecordedCheckpoint + 1; cp <= checkpointIndex; cp++) {
        this.currentSplits[cp] = raceTime;
        const prevBestSplit = this.pb?.splits[cp];
        const delta =
          isFiniteNumber(prevBestSplit) ? raceTime - prevBestSplit : null;
        this.splitToast = {
          checkpointId: cp,
          label: this.checkpointLabels[cp] ?? `CP ${cp}`,
          time: raceTime,
          delta,
        };
        this.splitToastTimer = SPLIT_TOAST_DURATION;
      }
      this.lastRecordedCheckpoint = checkpointIndex;
    }

    if (checkpointIndex >= this.finishCheckpointIndex) {
      this.recordGhostSample(raceTime, bikePos, bikeRot);
      this.finishRace(raceTime, trickScore);
    }
  }

  private recordGhostSample(
    t: number,
    pos: { x: number; y: number; z: number },
    rot: { x: number; y: number; z: number; w: number },
  ): void {
    if (this.currentGhost.length >= MAX_GHOST_SAMPLES) return;
    this.currentGhost.push({
      t,
      px: +pos.x.toFixed(3),
      py: +pos.y.toFixed(3),
      pz: +pos.z.toFixed(3),
      qx: +rot.x.toFixed(4),
      qy: +rot.y.toFixed(4),
      qz: +rot.z.toFixed(4),
      qw: +rot.w.toFixed(4),
    });
  }

  private finishRace(finalTime: number, trickScore: number): void {
    const prevPb = this.pb;
    const isNewPb = prevPb === null || finalTime < prevPb.bestTime;

    const splitRows: FinishSplitRow[] = [];
    for (let cp = 1; cp <= this.finishCheckpointIndex; cp++) {
      const time = this.currentSplits[cp] ?? finalTime;
      const prevSplit = prevPb?.splits[cp];
      const delta = isFiniteNumber(prevSplit) ? time - prevSplit : null;
      splitRows.push({
        id: cp,
        label: this.checkpointLabels[cp] ?? `CP ${cp}`,
        time,
        delta,
      });
    }

    if (isNewPb) {
      const nextPb: PersonalBestRecord = {
        version: PB_SCHEMA_VERSION,
        bestTime: finalTime,
        splits: { ...this.currentSplits },
        trickScore,
        ghost: [...this.currentGhost],
      };
      this.pb = nextPb;
      this.savePersonalBest(nextPb);
    }

    this.finishSummary = {
      finalTime,
      bestTime: this.pb?.bestTime ?? finalTime,
      isNewPb,
      medal: computeMedal(finalTime, this.targetTimes),
      nextMedal: getNextMedalTarget(finalTime, this.targetTimes),
      trickScore,
      splits: splitRows,
    };
    this.state = 'FINISHED';
  }

  sampleGhostPose(): InterpolatedGhostPose | null {
    if (this.state !== 'RACING') return null;
    const samples = this.pb?.ghost;
    if (!samples || samples.length < 2) return null;

    const t = this.raceSteps * RACE_FIXED_DT;
    const lastIdx = samples.length - 1;
    if (t >= samples[lastIdx].t) {
      const last = samples[lastIdx];
      return {
        px: last.px,
        py: last.py,
        pz: last.pz,
        qax: last.qx,
        qay: last.qy,
        qaz: last.qz,
        qaw: last.qw,
        qbx: last.qx,
        qby: last.qy,
        qbz: last.qz,
        qbw: last.qw,
        alpha: 0,
      };
    }

    while (
      this.ghostPlaybackCursor + 1 < lastIdx &&
      samples[this.ghostPlaybackCursor + 1].t < t
    ) {
      this.ghostPlaybackCursor += 1;
    }

    const a = samples[this.ghostPlaybackCursor];
    const b = samples[Math.min(this.ghostPlaybackCursor + 1, lastIdx)];
    const span = Math.max(b.t - a.t, 1e-6);
    const alpha = Math.min(Math.max((t - a.t) / span, 0), 1);

    return {
      px: a.px + (b.px - a.px) * alpha,
      py: a.py + (b.py - a.py) * alpha,
      pz: a.pz + (b.pz - a.pz) * alpha,
      qax: a.qx,
      qay: a.qy,
      qaz: a.qz,
      qaw: a.qw,
      qbx: b.qx,
      qby: b.qy,
      qbz: b.qz,
      qbw: b.qw,
      alpha,
    };
  }

  getSnapshot(): RaceSnapshot {
    let countdownDisplay: string | null = null;
    if (this.state === 'COUNTDOWN') {
      const remaining = COUNTDOWN_SECONDS - this.countdownSteps * RACE_FIXED_DT;
      countdownDisplay = `${Math.max(1, Math.ceil(remaining))}`;
    } else if (this.state === 'RACING' && this.goBannerSteps > 0) {
      countdownDisplay = 'GO!';
    }

    return {
      state: this.state,
      paused: this.paused,
      raceTime: this.raceSteps * RACE_FIXED_DT,
      countdownDisplay,
      bestTime: this.pb?.bestTime ?? null,
      splitToast: this.splitToast ? { ...this.splitToast } : null,
      finishSummary: this.finishSummary
        ? {
            ...this.finishSummary,
            splits: this.finishSummary.splits.map((s) => ({ ...s })),
          }
        : null,
      hasGhost: Boolean(this.pb && this.pb.ghost.length >= 2),
    };
  }
}

export function formatRaceTime(seconds: number): string {
  const clamped = Math.max(0, seconds);
  const mins = Math.floor(clamped / 60);
  const secs = Math.floor(clamped % 60);
  const hundredths = Math.floor((clamped - Math.floor(clamped)) * 100);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(hundredths).padStart(2, '0')}`;
}

export function formatDelta(delta: number): string {
  const sign = delta <= 0 ? '-' : '+';
  return `${sign}${Math.abs(delta).toFixed(2)}s`;
}
