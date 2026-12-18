/** Pure wall-clock visual envelope for the Perfect Evade screen-impact FX. */
export class PerfectEvadeFx {
  punch = 0;
  flash = 0;
  tilt = 0;
  speedLines = 0;
  counterRemaining = 0;

  private elapsed = 0;
  private active = false;
  private scale = 1;
  private tiltSign = 1;

  trigger(chain = 1, rollSign = 1): void {
    const clampedChain = Math.max(1, Math.min(3, Math.floor(chain)));
    this.scale = 1 + 0.15 * (clampedChain - 1);
    this.tiltSign = rollSign < 0 ? -1 : 1;
    this.elapsed = 0;
    this.active = true;
    this.punch = 0;
    this.flash = Math.min(1, this.scale);
    this.speedLines = Math.min(1, this.scale);
    this.tilt = 0;
  }

  update(realDtSec: number): void {
    if (realDtSec <= 0) return;
    if (this.counterRemaining > 0) {
      this.counterRemaining = Math.max(0, this.counterRemaining - realDtSec);
    }
    if (!this.active) return;

    this.elapsed += realDtSec;
    const t = this.elapsed;

    // Punch: rises in 0.05s, then decays over ~0.5s.
    const rawPunch =
      t < 0.05
        ? t / 0.05
        : Math.max(0, 1 - (t - 0.05) / 0.5);
    this.punch = Math.min(1, rawPunch * this.scale);

    // Flash: decays over ~0.25s.
    this.flash = Math.min(1, Math.max(0, 1 - t / 0.25) * this.scale);

    // Speed lines: decay over ~0.7s.
    this.speedLines = Math.min(1, Math.max(0, 1 - t / 0.7) * this.scale);

    // Dutch tilt follows punch envelope, signed by evade roll direction.
    this.tilt = this.tiltSign * this.punch * 0.05;

    if (t >= 0.75) {
      this.resetFx();
    }
  }

  reset(): void {
    this.resetFx();
    this.counterRemaining = 0;
  }

  private resetFx(): void {
    this.active = false;
    this.elapsed = 0;
    this.punch = 0;
    this.flash = 0;
    this.tilt = 0;
    this.speedLines = 0;
  }
}
