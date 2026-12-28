import assert from 'node:assert/strict';
import {
  RaceManager,
  PB_STORAGE_KEY,
  PB_SCHEMA_VERSION,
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

  // Saved under the single versioned key shared across themes
  const saved = JSON.parse(storage.getItem(PB_STORAGE_KEY));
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
    const rm = new RaceManager(LABELS, createMemoryStorage({ [PB_STORAGE_KEY]: payload }));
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
