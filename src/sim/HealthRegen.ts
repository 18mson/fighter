export const REGEN_DEFAULT_DELAY = 6.0;
export const REGEN_DEFAULT_RATE = 3.0;
export const REGEN_DEFAULT_CAP_RATIO = 0.9;
export const REGEN_MIN_DELAY = 2.5;

/**
 * Automatic hull health recovery with a damage-reset cooldown and configurable cap.
 */
export class HealthRegen {
  delayTimer = 0;
  active = false;

  onDamage(delaySeconds: number): void {
    this.delayTimer = Math.max(0, delaySeconds);
    this.active = false;
  }

  reset(): void {
    this.delayTimer = 0;
    this.active = false;
  }

  update(
    dt: number,
    health: number,
    maxHealth: number,
    alive: boolean,
    regenRate: number,
    regenCapRatio: number
  ): number {
    if (!alive || health <= 0) {
      this.active = false;
      return health;
    }

    const cap = maxHealth * Math.min(1, Math.max(0, regenCapRatio));
    if (health >= cap) {
      this.delayTimer = 0;
      this.active = false;
      return health;
    }

    if (this.delayTimer > 0) {
      this.delayTimer = Math.max(0, this.delayTimer - dt);
      this.active = false;
      return health;
    }

    this.active = true;
    return Math.min(cap, health + regenRate * dt);
  }
}
