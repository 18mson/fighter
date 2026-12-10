/** Slowest time scale reached during a perfect-evade dilation. */
export const DILATION_MIN_SCALE = 0.25;
/** Seconds of real time spent easing from 1 to the minimum scale. */
export const DILATION_ATTACK_SEC = 0.06;
/** Real-time elapsed at which the hold ends and release begins. */
export const DILATION_HOLD_END_SEC = 0.65;
/** Total real-time duration of one dilation pulse. */
export const DILATION_TOTAL_SEC = 1.15;

function smoothstep01(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
}

/**
 * Time scale as a function of real seconds since the pulse triggered:
 * fast attack to the minimum, a hold, then an eased release back to 1.
 * Pure function of elapsed time so presentation never depends on sim ticks.
 */
export function dilationEnvelope(elapsedSec: number): number {
  if (elapsedSec <= 0 || elapsedSec >= DILATION_TOTAL_SEC) return 1;
  if (elapsedSec < DILATION_ATTACK_SEC) {
    const t = smoothstep01(elapsedSec / DILATION_ATTACK_SEC);
    return 1 + (DILATION_MIN_SCALE - 1) * t;
  }
  if (elapsedSec < DILATION_HOLD_END_SEC) return DILATION_MIN_SCALE;
  const t = smoothstep01((elapsedSec - DILATION_HOLD_END_SEC) / (DILATION_TOTAL_SEC - DILATION_HOLD_END_SEC));
  return DILATION_MIN_SCALE + (1 - DILATION_MIN_SCALE) * t;
}

/**
 * One-shot slow-motion pulse measured in wall-clock time. Presentation only:
 * the simulation still advances in fixed steps, just fewer of them per real
 * second while the pulse is active.
 */
export class TimeDilation {
  private startedAtMs: number | null = null;

  /** Starts a pulse. Returns false if one is already running (no stacking). */
  trigger(nowMs = performance.now()): boolean {
    if (this.isActive(nowMs)) return false;
    this.startedAtMs = nowMs;
    return true;
  }

  cancel(): void {
    this.startedAtMs = null;
  }

  isActive(nowMs = performance.now()): boolean {
    return this.startedAtMs !== null && nowMs - this.startedAtMs < DILATION_TOTAL_SEC * 1000;
  }

  getScale(nowMs = performance.now()): number {
    if (this.startedAtMs === null) return 1;
    const elapsed = (nowMs - this.startedAtMs) / 1000;
    if (elapsed >= DILATION_TOTAL_SEC) {
      this.startedAtMs = null;
      return 1;
    }
    return dilationEnvelope(elapsed);
  }
}
