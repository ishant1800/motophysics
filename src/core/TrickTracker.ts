export type ToastKind = 'trick' | 'clean' | 'crash' | 'warn';

export interface ToastMessage {
  text: string;
  kind: ToastKind;
}

export interface TrickInput {
  frontGrounded: boolean;
  rearGrounded: boolean;
  pitchDeg: number;
  rollDeg: number;
  groundSlopeDeg: number;
  localAngVelX: number;
  localAngVelZ: number;
  impactSpeed: number;
  crashed: boolean;
  fellOutOfBounds: boolean;
}

export interface TrickStepEvents {
  banked: boolean;
  bankedPoints: number;
  hardLanding: boolean;
  impactSpeed: number;
}

export interface TrickSnapshot {
  score: number;
  highScore: number;
  combo: number;
  totalFlips: number;
  pendingPoints: number;
  toast: ToastMessage | null;
}

export const TRICK_CONFIG = {
  minAirtime: 0.4, // ignore hops shorter than 0.4s
  bothWheelsWindow: 0.25, // second wheel must touch within 0.25s
  maxLandingAngleDiffDeg: 20, // pitch vs ground slope & roll threshold
  cleanBankDelay: 0.5, // survive 0.5s after clean touchdown to bank points
  flipThresholdDeg: 320, // slope-to-slope full flip/roll threshold
  hardLandingSpeed: 6.5, // m/s closing speed threshold for sparks/thud
  toastDuration: 1.5, // seconds
  frontflipPoints: 500,
  backflipPoints: 500,
  barrelRollPoints: 450,
  cleanLandingBonus: 150,
} as const;

const DEG_TO_RAD = Math.PI / 180;

type LandingPhase = 'grounded' | 'airborne' | 'awaiting_both' | 'awaiting_bank';

export class TrickTracker {
  private score = 0;
  private highScore = 0;
  private combo = 0;
  private totalFlips = 0;

  private phase: LandingPhase = 'grounded';
  private airTime = 0;
  private pitchAccumRad = 0;
  private rollAccumRad = 0;
  private frontflips = 0;
  private backflips = 0;
  private barrelRolls = 0;
  private pendingPoints = 0;
  private pendingFlips = 0;
  private pendingHadTrick = false;
  private touchWindowTimer = 0;
  private bankTimer = 0;
  private landingSlopeOk = false;

  private toast: ToastMessage | null = null;
  private toastTimer = 0;

  private readonly flipThresholdRad = TRICK_CONFIG.flipThresholdDeg * DEG_TO_RAD;

  update(input: TrickInput, dt: number): TrickStepEvents {
    const events: TrickStepEvents = {
      banked: false,
      bankedPoints: 0,
      hardLanding: input.impactSpeed >= TRICK_CONFIG.hardLandingSpeed,
      impactSpeed: input.impactSpeed,
    };

    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) {
        this.toast = null;
        this.toastTimer = 0;
      }
    }

    if (input.crashed) {
      this.loseActiveCombo('CRASH', 'crash');
      return events;
    }

    if (input.fellOutOfBounds) {
      this.loseActiveCombo('OUT OF BOUNDS', 'crash');
      return events;
    }

    const bothAir = !input.frontGrounded && !input.rearGrounded;
    const bothGrounded = input.frontGrounded && input.rearGrounded;

    if (bothAir) {
      if (this.phase !== 'airborne') {
        // Re-entering air before 0.5s bank window loses unbanked tricks.
        if (this.phase === 'awaiting_bank' || this.phase === 'awaiting_both') {
          this.clearPendingTricks();
        }
        this.phase = 'airborne';
        this.airTime = 0;
        this.pitchAccumRad = 0;
        this.rollAccumRad = 0;
        this.frontflips = 0;
        this.backflips = 0;
        this.barrelRolls = 0;
        this.touchWindowTimer = 0;
        this.bankTimer = 0;
        this.landingSlopeOk = false;
      }

      this.airTime += dt;
      this.pitchAccumRad += input.localAngVelX * dt;
      this.rollAccumRad += input.localAngVelZ * dt;

      // Only count flips/rolls once airborne past the tiny-hop threshold.
      if (this.airTime >= TRICK_CONFIG.minAirtime) {
        this.checkNewRotations();
      }

      return events;
    }

    // At least one wheel is touching the ground.
    if (this.phase === 'airborne') {
      if (this.airTime < TRICK_CONFIG.minAirtime) {
        // Ignore tiny hops (< 0.4s).
        this.phase = 'grounded';
        this.clearAirAccumulators();
        return events;
      }

      const pitchDiff = Math.abs(input.pitchDeg - input.groundSlopeDeg);
      const rollDiff = Math.abs(input.rollDeg);
      this.landingSlopeOk =
        pitchDiff <= TRICK_CONFIG.maxLandingAngleDiffDeg &&
        rollDiff <= TRICK_CONFIG.maxLandingAngleDiffDeg;

      if (bothGrounded) {
        this.handleBothWheelsDown();
      } else {
        this.phase = 'awaiting_both';
        this.touchWindowTimer = 0;
      }
      return events;
    }

    if (this.phase === 'awaiting_both') {
      this.touchWindowTimer += dt;
      // Re-verify angle continuously while waiting for the second wheel.
      const pitchDiff = Math.abs(input.pitchDeg - input.groundSlopeDeg);
      const rollDiff = Math.abs(input.rollDeg);
      if (
        pitchDiff > TRICK_CONFIG.maxLandingAngleDiffDeg ||
        rollDiff > TRICK_CONFIG.maxLandingAngleDiffDeg
      ) {
        this.landingSlopeOk = false;
      }

      if (bothGrounded) {
        if (this.touchWindowTimer <= TRICK_CONFIG.bothWheelsWindow) {
          this.handleBothWheelsDown();
        } else {
          this.failLanding();
        }
      } else if (this.touchWindowTimer > TRICK_CONFIG.bothWheelsWindow) {
        this.failLanding();
      }
      return events;
    }

    if (this.phase === 'awaiting_bank') {
      this.bankTimer += dt;
      if (this.bankTimer >= TRICK_CONFIG.cleanBankDelay) {
        const awarded = this.bankPendingTricks();
        events.banked = awarded > 0;
        events.bankedPoints = awarded;
        this.phase = 'grounded';
      }
    }

    return events;
  }

  private checkNewRotations(): void {
    const newBack = Math.floor(Math.max(0, this.pitchAccumRad) / this.flipThresholdRad);
    if (newBack > this.backflips) {
      const added = newBack - this.backflips;
      this.backflips = newBack;
      this.pendingFlips += added;
      this.pendingPoints += added * TRICK_CONFIG.backflipPoints;
      this.pendingHadTrick = true;
      this.showToast(`BACKFLIP ×${this.backflips}`, 'trick');
    }

    const newFront = Math.floor(Math.max(0, -this.pitchAccumRad) / this.flipThresholdRad);
    if (newFront > this.frontflips) {
      const added = newFront - this.frontflips;
      this.frontflips = newFront;
      this.pendingFlips += added;
      this.pendingPoints += added * TRICK_CONFIG.frontflipPoints;
      this.pendingHadTrick = true;
      this.showToast(`FRONTFLIP ×${this.frontflips}`, 'trick');
    }

    const newRolls = Math.floor(Math.abs(this.rollAccumRad) / this.flipThresholdRad);
    if (newRolls > this.barrelRolls) {
      const added = newRolls - this.barrelRolls;
      this.barrelRolls = newRolls;
      this.pendingFlips += added;
      this.pendingPoints += added * TRICK_CONFIG.barrelRollPoints;
      this.pendingHadTrick = true;
      this.showToast(`BARREL ROLL ×${this.barrelRolls}`, 'trick');
    }
  }

  private handleBothWheelsDown(): void {
    if (!this.landingSlopeOk) {
      this.failLanding();
      return;
    }

    // Wait 0.5s cleanly grounded before banking points.
    this.phase = 'awaiting_bank';
    this.bankTimer = 0;
  }

  private failLanding(): void {
    if (this.pendingHadTrick || this.combo > 0) {
      this.showToast('SLOPPY LANDING', 'warn');
    }
    this.combo = 0;
    this.clearPendingTricks();
    this.clearAirAccumulators();
    this.phase = 'grounded';
  }

  private bankPendingTricks(): number {
    if (!this.pendingHadTrick) {
      // Clean air landing with no full flip/roll still gives clean landing bonus.
      const bonus = TRICK_CONFIG.cleanLandingBonus;
      this.score += bonus;
      this.highScore = Math.max(this.highScore, this.score);
      this.showToast(`CLEAN LANDING! +${bonus}`, 'clean');
      this.clearPendingTricks();
      this.clearAirAccumulators();
      return bonus;
    }

    this.combo += 1;
    const raw = this.pendingPoints + TRICK_CONFIG.cleanLandingBonus;
    const total = raw * this.combo;
    this.score += total;
    this.totalFlips += this.pendingFlips;
    this.highScore = Math.max(this.highScore, this.score);

    const comboText = this.combo > 1 ? ` ×${this.combo}` : '';
    this.showToast(`CLEAN LANDING!${comboText} +${total}`, 'clean');

    this.clearPendingTricks();
    this.clearAirAccumulators();
    return total;
  }

  private loseActiveCombo(reason: string, kind: ToastKind): void {
    this.combo = 0;
    this.clearPendingTricks();
    this.clearAirAccumulators();
    this.phase = 'grounded';
    this.showToast(reason, kind);
  }

  /** Called on R respawn (clears unbanked tricks & combo, keeps score & high score). */
  onRespawn(): void {
    this.combo = 0;
    this.clearPendingTricks();
    this.clearAirAccumulators();
    this.phase = 'grounded';
  }

  /** Called on Shift+R full restart (resets score/flips/combo, keeps session high score). */
  onRestart(): void {
    this.score = 0;
    this.totalFlips = 0;
    this.combo = 0;
    this.clearPendingTricks();
    this.clearAirAccumulators();
    this.phase = 'grounded';
    this.toast = null;
    this.toastTimer = 0;
  }

  private clearPendingTricks(): void {
    this.pendingPoints = 0;
    this.pendingFlips = 0;
    this.pendingHadTrick = false;
    this.bankTimer = 0;
    this.touchWindowTimer = 0;
  }

  private clearAirAccumulators(): void {
    this.airTime = 0;
    this.pitchAccumRad = 0;
    this.rollAccumRad = 0;
    this.frontflips = 0;
    this.backflips = 0;
    this.barrelRolls = 0;
    this.landingSlopeOk = false;
  }

  private showToast(text: string, kind: ToastKind): void {
    this.toast = { text, kind };
    this.toastTimer = TRICK_CONFIG.toastDuration;
  }

  getSnapshot(): TrickSnapshot {
    return {
      score: this.score,
      highScore: this.highScore,
      combo: this.combo,
      totalFlips: this.totalFlips,
      pendingPoints: this.pendingPoints,
      toast: this.toast ? { ...this.toast } : null,
    };
  }
}
