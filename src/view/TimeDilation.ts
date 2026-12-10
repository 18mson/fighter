/** Slowest time scale reached during a perfect-evade dilation. */
export const DILATION_MIN_SCALE = 0.25;
/** Seconds of real time spent easing from 1 to the minimum scale. */
export const DILATION_ATTACK_SEC = 0.06;
/** Real-time elapsed at which the hold ends and release begins. */
export const DILATION_HOLD_END_SEC = 0.65;
/** Total real-time duration of one dilation pulse. */
export const DILATION_TOTAL_SEC = 1.15;

export interface DilationPulse {
  /** Slowest time scale reached. */
  minScale: number;
  /** Seconds of real time spent easing from 1 to the minimum scale. */
  attackSec: number;
  /** Real-time elapsed at which the hold ends and release begins. */
  holdEndSec: number;
  /** Total real-time duration of the pulse. */
  totalSec: number;
}

/** The standard perfect-evade pulse. */
export const DEFAULT_DILATION_PULSE: DilationPulse = {
  minScale: DILATION_MIN_SCALE,
  attackSec: DILATION_ATTACK_SEC,
  holdEndSec: DILATION_HOLD_END_SEC,
  totalSec: DILATION_TOTAL_SEC,
};

function clampPulse(p: DilationPulse): DilationPulse {
  const minScale = Math.max(0.05, Math.min(1, p.minScale));
  const attackSec = Math.max(0, p.attackSec);
  const holdEndSec = Math.max(attackSec, p.holdEndSec);
  const totalSec = Math.max(holdEndSec + 0.01, p.totalSec);
  return { minScale, attackSec, holdEndSec, totalSec };
}

function smoothstep01(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
}

/**
 * Time scale as a function of real seconds since the pulse triggered:
 * fast attack to the minimum, a hold, then an eased release back to 1.
 * Pure function of elapsed time so presentation never depends on sim ticks.
 */
export function dilationEnvelope(elapsedSec: number, pulse: DilationPulse = DEFAULT_DILATION_PULSE): number {
  const p = clampPulse(pulse);
  if (elapsedSec <= 0 || elapsedSec >= p.totalSec) return 1;
  if (elapsedSec < p.attackSec) {
    const t = smoothstep01(p.attackSec > 0 ? elapsedSec / p.attackSec : 1);
    return 1 + (p.minScale - 1) * t;
  }
  if (elapsedSec < p.holdEndSec) return p.minScale;
  const t = smoothstep01((elapsedSec - p.holdEndSec) / (p.totalSec - p.holdEndSec));
  return p.minScale + (1 - p.minScale) * t;
}

/**
 * One-shot slow-motion pulse measured in wall-clock time. Presentation only:
 * the simulation still advances in fixed steps, just fewer of them per real
 * second while the pulse is active.
 */
export class TimeDilation {
  private startedAtMs: number | null = null;
  private pulse: DilationPulse = DEFAULT_DILATION_PULSE;

  /** Starts a pulse. Returns false if one is already running (no stacking). */
  trigger(nowMs = performance.now(), pulse: DilationPulse = DEFAULT_DILATION_PULSE): boolean {
    if (this.isActive(nowMs)) return false;
    this.pulse = clampPulse(pulse);
    this.startedAtMs = nowMs;
    return true;
  }

  cancel(): void {
    this.startedAtMs = null;
  }

  isActive(nowMs = performance.now()): boolean {
    return this.startedAtMs !== null && nowMs - this.startedAtMs < this.pulse.totalSec * 1000;
  }

  getScale(nowMs = performance.now()): number {
    if (this.startedAtMs === null) return 1;
    const elapsed = (nowMs - this.startedAtMs) / 1000;
    if (elapsed >= this.pulse.totalSec) {
      this.startedAtMs = null;
      return 1;
    }
    return dilationEnvelope(elapsed, this.pulse);
  }
}
