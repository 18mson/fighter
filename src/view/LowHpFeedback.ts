/**
 * Low-hull feedback state (visual/audio only, never touches the simulation).
 *
 * Turns the local hull ratio into a smoothed 0..1 `intensity`, a heartbeat `pulse`
 * waveform (lub-dub), a one-frame `beatTrigger` for audio, and a one-frame `relieved`
 * flag when the hull recovers out of the danger zone.
 */

/** Hull ratio at (or above) which feedback is fully off. */
export const LOW_HP_START_RATIO = 0.35;
/** Hull ratio at (or below) which feedback is at full strength. */
export const LOW_HP_FULL_RATIO = 0.12;

const RISE_PER_SEC = 4;
const FALL_PER_SEC = 1.2;
const DEAD_FALL_PER_SEC = 4;
const MIN_BEAT_HZ = 1.0;
const MAX_BEAT_HZ = 2.2;
const ACTIVE_EPS = 0.02;
const RELIEF_EPS = 0.05;

/** 0 above 35% hull, ramping linearly to 1 at 12% hull or below. 0 when dead. */
export function lowHpTarget(hp: number, maxHp: number): number {
  if (!(hp > 0) || !(maxHp > 0)) return 0;
  const ratio = hp / maxHp;
  if (ratio >= LOW_HP_START_RATIO) return 0;
  if (ratio <= LOW_HP_FULL_RATIO) return 1;
  return (LOW_HP_START_RATIO - ratio) / (LOW_HP_START_RATIO - LOW_HP_FULL_RATIO);
}

/** Heartbeat envelope for a cycle phase in [0, 1): a strong "lub" at 0 and a softer "dub" at ~0.16. */
export function heartbeatPulse(phase: number): number {
  const lub = Math.exp(-phase * 9);
  const d = phase - 0.16;
  const dub = d >= 0 ? 0.65 * Math.exp(-d * 11) : 0;
  return Math.min(1, Math.max(lub, dub));
}

export class LowHpFeedback {
  intensity = 0;
  pulse = 0;
  /** True for exactly one update() when a heartbeat should sound. */
  beatTrigger = false;
  /** True for exactly one update() when the hull recovers out of the danger zone. */
  relieved = false;

  private phase = 0;

  update(dt: number, hp: number, maxHp: number, alive: boolean): void {
    this.beatTrigger = false;
    this.relieved = false;
    if (!(dt > 0)) return;

    const prev = this.intensity;
    const target = alive ? lowHpTarget(hp, maxHp) : 0;
    if (target > prev) {
      this.intensity = Math.min(target, prev + RISE_PER_SEC * dt);
    } else if (target < prev) {
      const rate = alive ? FALL_PER_SEC : DEAD_FALL_PER_SEC;
      this.intensity = Math.max(target, prev - rate * dt);
    }

    if (alive && prev > RELIEF_EPS && this.intensity <= RELIEF_EPS && target <= RELIEF_EPS) {
      this.relieved = true;
    }

    if (this.intensity < ACTIVE_EPS) {
      // Idle: park the phase so the first beat lands shortly after feedback starts.
      this.phase = 0.85;
      this.pulse = 0;
      return;
    }

    const hz = MIN_BEAT_HZ + (MAX_BEAT_HZ - MIN_BEAT_HZ) * this.intensity;
    this.phase += hz * dt;
    if (this.phase >= 1) {
      this.phase -= Math.floor(this.phase);
      if (alive) this.beatTrigger = true;
    }
    this.pulse = heartbeatPulse(this.phase);
  }

  reset(): void {
    this.intensity = 0;
    this.pulse = 0;
    this.beatTrigger = false;
    this.relieved = false;
    this.phase = 0;
  }
}
