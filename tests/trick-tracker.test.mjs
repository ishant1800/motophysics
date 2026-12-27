import assert from 'node:assert/strict';
import { TrickTracker, TRICK_CONFIG } from '../src/core/TrickTracker.ts';
import { PhysicsWorld } from '../src/physics/PhysicsWorld.ts';

const DT = 1 / 60;
const DEG_TO_RAD = Math.PI / 180;

function baseInput(overrides = {}) {
  return {
    frontGrounded: true,
    rearGrounded: true,
    pitchDeg: 0,
    rollDeg: 0,
    groundSlopeDeg: 0,
    localAngVelX: 0,
    localAngVelZ: 0,
    impactSpeed: 0,
    crashed: false,
    fellOutOfBounds: false,
    ...overrides,
  };
}

function stepMany(tracker, count, input) {
  let lastEvents = null;
  for (let i = 0; i < count; i++) {
    lastEvents = tracker.update(input, DT);
  }
  return lastEvents;
}

// 1) Backflip, frontflip, and barrel roll via local angular velocity accumulation
{
  const tracker = new TrickTracker();
  const omega = (360 * DEG_TO_RAD) / 1.0; // 360 deg/s

  // Backflip (+localAngVelX) over 1.0s airtime
  stepMany(tracker, 60, baseInput({ frontGrounded: false, rearGrounded: false, localAngVelX: omega }));
  assert.equal(tracker.getSnapshot().toast?.text, 'BACKFLIP ×1');
  assert.equal(tracker.getSnapshot().score, 0, 'Score must not bank before clean 0.5s window');

  // Clean both-wheel touchdown matching slope, wait 0.4s (still unbanked!)
  stepMany(tracker, 24, baseInput({ pitchDeg: -10, groundSlopeDeg: -10 }));
  assert.equal(tracker.getSnapshot().score, 0, 'Score must remain unbanked at 0.4s');

  // Pass 0.5s window -> banked!
  const ev = stepMany(tracker, 10, baseInput({ pitchDeg: -10, groundSlopeDeg: -10 }));
  const expected = (TRICK_CONFIG.backflipPoints + TRICK_CONFIG.cleanLandingBonus) * 1;
  assert.equal(tracker.getSnapshot().score, expected);
  assert.equal(tracker.getSnapshot().combo, 1);
  assert.equal(tracker.getSnapshot().totalFlips, 1);
  assert.equal(tracker.getSnapshot().highScore, expected);
  assert.equal(Boolean(ev), true);

  // Barrel roll (+localAngVelZ) chaining into combo ×2
  stepMany(tracker, 60, baseInput({ frontGrounded: false, rearGrounded: false, localAngVelZ: omega }));
  assert.equal(tracker.getSnapshot().toast?.text, 'BARREL ROLL ×1');
  stepMany(tracker, 35, baseInput());
  const expected2 = expected + (TRICK_CONFIG.barrelRollPoints + TRICK_CONFIG.cleanLandingBonus) * 2;
  assert.equal(tracker.getSnapshot().score, expected2);
  assert.equal(tracker.getSnapshot().combo, 2);
  assert.equal(tracker.getSnapshot().totalFlips, 2);
  assert.equal(tracker.getSnapshot().highScore, expected2);

  // Frontflip (-localAngVelX) with second wheel touching within 0.25s (10 ticks = 0.167s)
  stepMany(tracker, 60, baseInput({ frontGrounded: false, rearGrounded: false, localAngVelX: -omega }));
  assert.equal(tracker.getSnapshot().toast?.text, 'FRONTFLIP ×1');
  stepMany(tracker, 10, baseInput({ frontGrounded: true, rearGrounded: false }));
  stepMany(tracker, 35, baseInput());
  const expected3 = expected2 + (TRICK_CONFIG.frontflipPoints + TRICK_CONFIG.cleanLandingBonus) * 3;
  assert.equal(tracker.getSnapshot().score, expected3);
  assert.equal(tracker.getSnapshot().combo, 3);
  assert.equal(tracker.getSnapshot().totalFlips, 3);
  console.log('PASS 1) Flip/roll accumulation, slope tolerance, and combo banking');
}

// 2) Ignore tiny hops (< 0.4s airtime)
{
  const tracker = new TrickTracker();
  const fastOmega = (900 * DEG_TO_RAD); // would rotate 300°+ in 0.33s if not ignored
  stepMany(tracker, 20, baseInput({ frontGrounded: false, rearGrounded: false, localAngVelX: fastOmega })); // 0.333s
  stepMany(tracker, 40, baseInput());
  const snap = tracker.getSnapshot();
  assert.equal(snap.score, 0, 'Tiny hop must not score points');
  assert.equal(snap.totalFlips, 0, 'Tiny hop must not count flips');
  assert.equal(snap.combo, 0, 'Tiny hop must not increment combo');
  console.log('PASS 2) Tiny hops (< 0.4s) ignored');
}

// 3) Crash within the 0.5s post-touchdown window loses unbanked combo & preserves high score
{
  const tracker = new TrickTracker();
  const omega = (360 * DEG_TO_RAD);

  // First bank one clean backflip so highScore > 0
  stepMany(tracker, 60, baseInput({ frontGrounded: false, rearGrounded: false, localAngVelX: omega }));
  stepMany(tracker, 35, baseInput());
  const bankedScore = tracker.getSnapshot().score;
  assert.ok(bankedScore > 0);

  // Second backflip: touch down cleanly, wait 0.25s (< 0.5s), then CRASH!
  stepMany(tracker, 60, baseInput({ frontGrounded: false, rearGrounded: false, localAngVelX: omega }));
  stepMany(tracker, 15, baseInput());
  assert.equal(tracker.getSnapshot().score, bankedScore, 'Still unbanked during 0.5s window');
  tracker.update(baseInput({ crashed: true }), DT);
  const afterCrash = tracker.getSnapshot();
  assert.equal(afterCrash.score, bankedScore, 'Unbanked trick points must be lost on crash');
  assert.equal(afterCrash.combo, 0, 'Combo must reset on crash');
  assert.equal(afterCrash.pendingPoints, 0, 'Pending points must clear on crash');
  assert.equal(afterCrash.highScore, bankedScore, 'High score must be preserved on crash');
  assert.equal(afterCrash.toast?.text, 'CRASH');
  console.log('PASS 3) Crash inside 0.5s window cancels unbanked combo & preserves high score');
}

// 4) Sloppy landing (> 20° from ground slope or second wheel > 0.25s late)
{
  const tracker = new TrickTracker();
  const omega = (360 * DEG_TO_RAD);

  // Steep pitch mismatch (> 20° from slope)
  stepMany(tracker, 60, baseInput({ frontGrounded: false, rearGrounded: false, localAngVelX: omega }));
  stepMany(tracker, 40, baseInput({ pitchDeg: 18, groundSlopeDeg: -10 })); // 28° off
  assert.equal(tracker.getSnapshot().score, 0, 'Off-slope landing must not bank');
  assert.equal(tracker.getSnapshot().toast?.text, 'SLOPPY LANDING');

  // Second wheel touches after 0.25s window (20 ticks = 0.333s)
  stepMany(tracker, 60, baseInput({ frontGrounded: false, rearGrounded: false, localAngVelX: omega }));
  stepMany(tracker, 20, baseInput({ frontGrounded: true, rearGrounded: false }));
  stepMany(tracker, 40, baseInput());
  assert.equal(tracker.getSnapshot().score, 0, 'Delayed second wheel must not bank');
  assert.equal(tracker.getSnapshot().combo, 0);
  console.log('PASS 4) Sloppy landing (>20° slope diff / >0.25s wheel gap) rejected');
}

// 5) Reset (R) and Restart (Shift+R) clear active combo while preserving session high score
{
  const tracker = new TrickTracker();
  const omega = (360 * DEG_TO_RAD);

  stepMany(tracker, 60, baseInput({ frontGrounded: false, rearGrounded: false, localAngVelX: omega }));
  stepMany(tracker, 35, baseInput());
  const best = tracker.getSnapshot().highScore;
  assert.ok(best > 0);

  // Start another unbanked trick then trigger R (onRespawn)
  stepMany(tracker, 60, baseInput({ frontGrounded: false, rearGrounded: false, localAngVelX: omega }));
  tracker.onRespawn();
  let snap = tracker.getSnapshot();
  assert.equal(snap.combo, 0, 'R must reset active combo');
  assert.equal(snap.pendingPoints, 0, 'R must clear unbanked points');
  assert.equal(snap.score, best, 'R keeps banked score');
  assert.equal(snap.highScore, best, 'R keeps session high score');

  // Shift+R (onRestart) resets run score/flips/combo, keeps highScore
  tracker.onRestart();
  snap = tracker.getSnapshot();
  assert.equal(snap.score, 0, 'Shift+R resets run score');
  assert.equal(snap.totalFlips, 0, 'Shift+R resets run flips');
  assert.equal(snap.combo, 0, 'Shift+R resets combo');
  assert.equal(snap.highScore, best, 'Shift+R preserves session high score');
  console.log('PASS 5) R and Shift+R clear active combo and preserve high score');
}

// 6) Real PhysicsWorld: zero false crashes across full course, real upside-down crash triggers respawn
{
  const pw = await PhysicsWorld.create();
  const idle = { throttle: 0, brake: 0, steer: 0, rearBrake: false, resetPressed: false, restartPressed: false };
  const gas = { throttle: 1, brake: 0, steer: 0, rearBrake: false, resetPressed: false, restartPressed: false };

  for (let i = 0; i < 60; i++) pw.step(idle);
  let sawImpact = 0;
  let falseCrashes = 0;
  for (let i = 0; i < 1600 && pw.getCheckpointState().index < 3; i++) {
    const res = pw.step(gas);
    if (res.crashed) falseCrashes++;
    sawImpact = Math.max(sawImpact, res.impactSpeed);
  }
  assert.equal(falseCrashes, 0, 'Normal full-course run must not trigger false crashes');
  assert.ok(sawImpact > 3, `Expected measurable landing impactSpeed, got ${sawImpact}`);

  // Force upside-down drop near ground and verify real crash + respawn
  pw.restartCourse();
  pw.bike.body.setTranslation({ x: 0, y: 1.0, z: 0 }, true);
  pw.bike.body.setRotation({ x: 0, y: 0, z: 1, w: 0 }, true); // 180° rolled upside-down
  pw.bike.body.setLinvel({ x: 0, y: -4, z: 0 }, true);
  let crashedOnce = false;
  for (let i = 0; i < 120; i++) {
    const res = pw.step(idle);
    if (res.crashed) {
      crashedOnce = true;
      assert.equal(res.respawned, true);
      assert.equal(pw.getBikeState().position.y, 1.5);
      break;
    }
  }
  assert.equal(crashedOnce, true, 'Upside-down ground contact must trigger crash & respawn');
  pw.dispose();
  console.log(`PASS 6) PhysicsWorld: 0 false crashes (maxImpact=${sawImpact.toFixed(2)} m/s), upside-down crash detected & respawned`);
}
