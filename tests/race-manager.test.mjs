import assert from 'node:assert/strict';
import {
  RaceManager,
  LEGACY_PB_STORAGE_KEY,
  PB_STORAGE_KEY,
  PB_SCHEMA_VERSION,
  DEFAULT_LEVEL_ID,
  getPersonalBestStorageKey,
  computeMedal,
  getNextMedalTarget,
  loadLevelPersonalBest,
  RACE_FIXED_DT,
  COUNTDOWN_SECONDS,
  GHOST_SAMPLE_EVERY_STEPS,
} from '../src/core/RaceManager.ts';

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
  };
}

const LABELS = ['Start', 'Whoops', 'Gap Jump', 'Finish'];
const identityRot = { x: 0, y: 0, z: 0, w: 1 };

function runSteps(rm, count, cp, posFn = (i) => ({ x: 0, y: 1, z: -i * 0.2 }), score = 0) {
  for (let i = 0; i < count; i++) {
    rm.step(cp, posFn(i), identityRot, score, RACE_FIXED_DT);
  }
}

// 1) State transitions, input lock, deterministic timing, first-run splits (no delta)
{
  const storage = createMemoryStorage();
  const rm = new RaceManager(LABELS, storage);
  assert.equal(rm.getState(), 'TITLE');
  assert.equal(rm.isInputLocked(), true);
  assert.equal(rm.sampleGhostPose(), null);

  // Starts countdown
  rm.startRace();
  assert.equal(rm.getState(), 'COUNTDOWN');
  assert.equal(rm.isInputLocked(), true);
  assert.equal(rm.getSnapshot().countdownDisplay, '3');

  // Advance 1s -> 2, 2s -> 1, 3s -> RACING + GO!
  runSteps(rm, 60, 0);
  assert.equal(rm.getSnapshot().countdownDisplay, '2');
  runSteps(rm, 60, 0);
  assert.equal(rm.getSnapshot().countdownDisplay, '1');
  runSteps(rm, 60, 0);
  assert.equal(rm.getState(), 'RACING');
  assert.equal(rm.isInputLocked(), false);
  assert.equal(rm.getSnapshot().countdownDisplay, 'GO!');

  // Deterministic step-counted timing (120 steps = exact 2.00s)
  runSteps(rm, 120, 1);
  let snap = rm.getSnapshot();
  assert.ok(Math.abs(snap.raceTime - 120 * RACE_FIXED_DT) < 1e-9);
  assert.equal(snap.splitToast?.checkpointId, 1);
  assert.equal(snap.splitToast?.delta, null, 'First run with no PB must show no delta');

  // Reach CP2 at 4.00s (step 240)
  runSteps(rm, 120, 2);
  snap = rm.getSnapshot();
  assert.equal(snap.splitToast?.checkpointId, 2);
  assert.equal(snap.splitToast?.delta, null, 'First run CP2 must show no delta');

  // Reach Finish CP3 at exact 6.00s (step 360)
  runSteps(rm, 119, 2, (i) => ({ x: 0, y: 1, z: -150 - i }), 1500);
  runSteps(rm, 1, 3, () => ({ x: 0, y: 1, z: -305 }), 1500);
  snap = rm.getSnapshot();
  assert.equal(rm.getState(), 'FINISHED');
  assert.equal(rm.isInputLocked(), true);
  assert.equal(snap.finishSummary?.isNewPb, true);
  assert.equal(snap.finishSummary?.trickScore, 1500);
  assert.ok(Math.abs(snap.finishSummary.finalTime - 360 * RACE_FIXED_DT) < 1e-9);
  assert.equal(snap.finishSummary.splits.length, 3);
  assert.equal(snap.finishSummary.splits[0].delta, null);

  // Saved under the per-level versioned key shared across themes
  const level1Key = getPersonalBestStorageKey(DEFAULT_LEVEL_ID);
  assert.equal(level1Key, 'motophysics:pb:v1:level-1');
  assert.equal(storage.getItem(LEGACY_PB_STORAGE_KEY), null, 'New saves must write to per-level key, not legacy key');
  const saved = JSON.parse(storage.getItem(level1Key));
  assert.equal(saved.version, PB_SCHEMA_VERSION);
  assert.ok(saved.ghost.length >= Math.floor(360 / GHOST_SAMPLE_EVERY_STEPS));
  console.log('PASS 1) State transitions, deterministic step clock, first-run no-delta splits, and PB save');
}

// 2) Hidden-tab pause freezes race time and locks input, resumes cleanly
{
  const storage = createMemoryStorage();
  const rm = new RaceManager(LABELS, storage);
  rm.startRace();
  runSteps(rm, COUNTDOWN_SECONDS * 60, 0);
  assert.equal(rm.getState(), 'RACING');

  runSteps(rm, 60, 0);
  const tBeforePause = rm.getSnapshot().raceTime;
  rm.setPaused(true);
  assert.equal(rm.isInputLocked(), true);
  runSteps(rm, 300, 0);
  assert.equal(rm.getSnapshot().raceTime, tBeforePause, 'Timer must not advance while paused');

  rm.setPaused(false);
  assert.equal(rm.isInputLocked(), false);
  runSteps(rm, 30, 0);
  assert.ok(Math.abs(rm.getSnapshot().raceTime - (tBeforePause + 30 * RACE_FIXED_DT)) < 1e-9);
  console.log('PASS 2) Hidden-tab auto-pause freezes clock and locks input cleanly');
}

// 3) PB replacement: faster replaces, slower & unfinished ignored, ghost plays during RACING
{
  const storage = createMemoryStorage();
  const rm = new RaceManager(LABELS, storage);

  // Seed initial PB at exact 2.00s / 4.00s / 6.00s splits
  rm.startRace();
  runSteps(rm, 180, 0);
  runSteps(rm, 119, 0);
  runSteps(rm, 1, 1);
  runSteps(rm, 119, 1);
  runSteps(rm, 1, 2);
  runSteps(rm, 119, 2);
  runSteps(rm, 1, 3);
  const firstPbTime = rm.getPersonalBest().bestTime;
  assert.ok(Math.abs(firstPbTime - 6.0) < 1e-9);

  // Second run: slower (7.50s) -> positive delta, PB NOT replaced
  rm.restartRace();
  assert.equal(rm.getState(), 'COUNTDOWN');
  assert.equal(rm.getSnapshot().raceTime, 0);
  assert.equal(rm.getSnapshot().finishSummary, null);
  runSteps(rm, 180, 0);
  assert.ok(rm.sampleGhostPose() !== null, 'Ghost must be visible during RACING when PB exists');
  runSteps(rm, 149, 0);
  runSteps(rm, 1, 1);
  assert.ok(rm.getSnapshot().splitToast.delta > 0, 'Slower CP1 split must show positive delta');
  runSteps(rm, 149, 1);
  runSteps(rm, 1, 2);
  runSteps(rm, 149, 2);
  runSteps(rm, 1, 3);
  assert.equal(rm.getSnapshot().finishSummary.isNewPb, false);
  assert.ok(Math.abs(rm.getPersonalBest().bestTime - firstPbTime) < 1e-9, 'Slower run must not overwrite PB');

  // Unfinished run (restart mid-run) -> PB NOT replaced
  rm.restartRace();
  runSteps(rm, 180, 0);
  runSteps(rm, 60, 1);
  rm.restartRace();
  assert.ok(Math.abs(rm.getPersonalBest().bestTime - firstPbTime) < 1e-9, 'Unfinished run must not overwrite PB');

  // Third run: faster (4.50s) -> negative delta, PB replaced!
  runSteps(rm, 180, 0);
  runSteps(rm, 89, 0);
  runSteps(rm, 1, 1);
  assert.ok(rm.getSnapshot().splitToast.delta < 0, 'Faster CP1 split must show negative delta');
  runSteps(rm, 89, 1);
  runSteps(rm, 1, 2);
  runSteps(rm, 89, 2);
  runSteps(rm, 1, 3);
  assert.equal(rm.getSnapshot().finishSummary.isNewPb, true);
  assert.ok(Math.abs(rm.getPersonalBest().bestTime - 4.5) < 1e-9, 'Faster run must replace PB');

  // Confirm single shared storage key across themes (new RaceManager instance reads exact same PB)
  const reloaded = new RaceManager(LABELS, storage);
  assert.ok(Math.abs(reloaded.getPersonalBest().bestTime - 4.5) < 1e-9);
  console.log('PASS 3) PB replacement (faster only), deltas, ghost playback, and single shared key');
}

// 4) Corrupt / malformed / wrong-version / throwing localStorage handled safely
{
  const badPayloads = [
    '{not json',
    'null',
    '[]',
    JSON.stringify({ version: 999, bestTime: 5, splits: {}, trickScore: 0, ghost: [] }),
    JSON.stringify({ version: 1, bestTime: -5, splits: {}, trickScore: 0, ghost: [] }),
    JSON.stringify({ version: 1, bestTime: 5, splits: { '1': 'bad' }, trickScore: 0, ghost: [] }),
    JSON.stringify({ version: 1, bestTime: 5, splits: {}, trickScore: 0, ghost: [{ t: 0, px: 'x' }] }),
    JSON.stringify({
      version: 1,
      bestTime: 5,
      splits: {},
      trickScore: 0,
      ghost: [
        { t: 2, px: 0, py: 0, pz: 0, qx: 0, qy: 0, qz: 0, qw: 1 },
        { t: 1, px: 0, py: 0, pz: 0, qx: 0, qy: 0, qz: 0, qw: 1 },
      ],
    }),
  ];

  for (const payload of badPayloads) {
    const rm = new RaceManager(LABELS, createMemoryStorage({ [getPersonalBestStorageKey('level-1')]: payload }));
    assert.equal(rm.getPersonalBest(), null, `Corrupt payload must be rejected: ${payload}`);
    assert.equal(rm.getState(), 'TITLE');
  }

  // Throwing storage (blocked privacy mode / quota exceeded)
  const throwingStorage = {
    getItem() { throw new Error('SecurityError'); },
    setItem() { throw new Error('QuotaExceededError'); },
  };
  const rmSafe = new RaceManager(LABELS, throwingStorage);
  assert.equal(rmSafe.getPersonalBest(), null);
  rmSafe.startRace();
  runSteps(rmSafe, 180, 0);
  runSteps(rmSafe, 60, 3);
  assert.equal(rmSafe.getState(), 'FINISHED');
  console.log('PASS 4) Corrupt, malformed, wrong-version, and throwing localStorage handled safely');
}

// 5) Legacy PB migration (motophysics:pb:v1 -> motophysics:pb:v1:level-1)
{
  const legacyRecord = {
    version: PB_SCHEMA_VERSION,
    bestTime: 16.5,
    splits: { 1: 4.6, 2: 9.4, 3: 16.5 },
    trickScore: 2200,
    ghost: [
      { t: 0, px: 0, py: 1.5, pz: 0, qx: 0, qy: 0, qz: 0, qw: 1 },
      { t: 1, px: 0, py: 1.5, pz: -12, qx: 0, qy: 0, qz: 0, qw: 1 },
    ],
  };

  // 5a) Migrates legacy record when new level-1 key does not exist
  const storage = createMemoryStorage({ [LEGACY_PB_STORAGE_KEY]: JSON.stringify(legacyRecord) });
  const rm1 = new RaceManager(LABELS, storage, 'level-1');
  assert.ok(Math.abs(rm1.getPersonalBest().bestTime - 16.5) < 1e-9);
  assert.equal(rm1.getPersonalBest().trickScore, 2200);
  assert.ok(storage.getItem(getPersonalBestStorageKey('level-1')) !== null, 'Migrated record must be persisted to level-1 key');

  // 5b) Does NOT overwrite existing level-1 PB if the new key already exists
  const newerLevel1 = { ...legacyRecord, bestTime: 15.8 };
  const storageNoOverwrite = createMemoryStorage({
    [LEGACY_PB_STORAGE_KEY]: JSON.stringify(legacyRecord),
    [getPersonalBestStorageKey('level-1')]: JSON.stringify(newerLevel1),
  });
  const rmExisting = new RaceManager(LABELS, storageNoOverwrite, 'level-1');
  assert.ok(Math.abs(rmExisting.getPersonalBest().bestTime - 15.8) < 1e-9, 'Existing level-1 PB must not be overwritten by legacy key');

  // 5c) Corrupt legacy payload is ignored cleanly without creating a bad level-1 key
  const corruptStorage = createMemoryStorage({ [LEGACY_PB_STORAGE_KEY]: '{bad json' });
  const rmCorrupt = new RaceManager(LABELS, corruptStorage, 'level-1');
  assert.equal(rmCorrupt.getPersonalBest(), null);
  assert.equal(corruptStorage.getItem(getPersonalBestStorageKey('level-1')), null);
  console.log('PASS 5) Legacy PB migration preserves level-1 PB, never overwrites existing, and ignores corrupt data');
}

// 6) Per-level PB isolation (level-1 vs level-2)
{
  const storage = createMemoryStorage();
  const l2Labels = ['Start', 'First Bridge', 'Double Gap', 'High Rise', 'Finish'];

  const rm1 = new RaceManager(LABELS, storage, 'level-1');
  rm1.startRace();
  runSteps(rm1, 180, 0);
  runSteps(rm1, 120, 1);
  runSteps(rm1, 120, 2);
  runSteps(rm1, 119, 2);
  runSteps(rm1, 1, 3);
  assert.ok(Math.abs(rm1.getPersonalBest().bestTime - 6.0) < 1e-9);

  // Level 2 must NOT see Level 1's PB or legacy key
  const rm2 = new RaceManager(l2Labels, storage, 'level-2');
  assert.equal(rm2.getPersonalBest(), null, 'Level 2 must start with no PB even when Level 1 has one');
  rm2.startRace();
  runSteps(rm2, 180, 0);
  runSteps(rm2, 180, 1);
  runSteps(rm2, 180, 2);
  runSteps(rm2, 180, 3);
  runSteps(rm2, 179, 3);
  runSteps(rm2, 1, 4);
  assert.ok(Math.abs(rm2.getPersonalBest().bestTime - 12.0) < 1e-9);

  // Level 1 key remains untouched and distinct from Level 2 key
  assert.equal(storage.getItem(getPersonalBestStorageKey('level-1')) !== null, true);
  assert.equal(storage.getItem(getPersonalBestStorageKey('level-2')) !== null, true);
  assert.equal(PB_STORAGE_KEY, 'motophysics:pb:v1');
  const rm1Reload = new RaceManager(LABELS, storage, 'level-1');
  const rm2Reload = new RaceManager(l2Labels, storage, 'level-2');
  assert.ok(Math.abs(rm1Reload.getPersonalBest().bestTime - 6.0) < 1e-9);
  assert.ok(Math.abs(rm2Reload.getPersonalBest().bestTime - 12.0) < 1e-9);

  // Legacy key must NOT migrate into level-2
  const legacyOnlyStorage = createMemoryStorage({
    [LEGACY_PB_STORAGE_KEY]: JSON.stringify({
      version: PB_SCHEMA_VERSION,
      bestTime: 16.2,
      splits: { 1: 4.5, 2: 9.2, 3: 16.2 },
      trickScore: 0,
      ghost: [],
    }),
  });
  const rm2Legacy = new RaceManager(l2Labels, legacyOnlyStorage, 'level-2');
  assert.equal(rm2Legacy.getPersonalBest(), null, 'Legacy PB must never migrate to level-2');
  console.log('PASS 6) Per-level PB isolation verified (level-1 vs level-2 and legacy key isolation)');
}

// 7) Medal calculation (gold / silver / bronze / none), next-medal targets, FinishSummary, and returnToTitle
{
  const targets = { gold: 16.5, silver: 19.0, bronze: 24.0 };
  assert.equal(computeMedal(null, targets), 'none');
  assert.equal(computeMedal(0, targets), 'none');
  assert.equal(computeMedal(16.23, targets), 'gold');
  assert.equal(computeMedal(16.5, targets), 'gold', 'Boundary at gold time must award gold');
  assert.equal(computeMedal(16.51, targets), 'silver');
  assert.equal(computeMedal(19.0, targets), 'silver', 'Boundary at silver time must award silver');
  assert.equal(computeMedal(19.01, targets), 'bronze');
  assert.equal(computeMedal(24.0, targets), 'bronze', 'Boundary at bronze time must award bronze');
  assert.equal(computeMedal(24.01, targets), 'none');
  assert.equal(computeMedal(10, null), 'none');

  assert.equal(getNextMedalTarget(16.5, targets), null, 'Gold medal has no higher target');
  assert.deepEqual(getNextMedalTarget(17.2, targets), { tier: 'gold', time: 16.5 });
  assert.deepEqual(getNextMedalTarget(21.0, targets), { tier: 'silver', time: 19.0 });
  assert.deepEqual(getNextMedalTarget(27.5, targets), { tier: 'bronze', time: 24.0 });

  // FinishSummary populates medal & nextMedal from targetTimes
  const storage = createMemoryStorage();
  const rm = new RaceManager(LABELS, storage, 'level-1', { gold: 5.0, silver: 7.0, bronze: 10.0 });
  rm.startRace();
  runSteps(rm, 180, 0);
  runSteps(rm, 120, 1);
  runSteps(rm, 120, 2);
  runSteps(rm, 119, 2);
  runSteps(rm, 1, 3); // exact 6.00s -> silver, next = gold (5.0s)
  const sum = rm.getSnapshot().finishSummary;
  assert.equal(sum?.medal, 'silver');
  assert.deepEqual(sum?.nextMedal, { tier: 'gold', time: 5.0 });

  // loadLevelPersonalBest helper returns saved PB
  assert.ok(Math.abs(loadLevelPersonalBest('level-1', storage).bestTime - 6.0) < 1e-9);
  assert.equal(loadLevelPersonalBest('level-3', storage), null);

  // returnToTitle resets state & pause cleanly
  rm.returnToTitle();
  assert.equal(rm.getState(), 'TITLE');
  assert.equal(rm.isPaused(), false);
  assert.equal(rm.getSnapshot().finishSummary, null);
  console.log('PASS 7) Medal calculation (gold/silver/bronze/none), nextMedal, loadLevelPersonalBest, and returnToTitle');
}
