/**
 * Canonical run-seed helpers (Fase 4):
 * - one runSeed per run; the simulation seed IS the runSeed;
 * - the island/world seed is derived from runSeed + slot level;
 * - daily runs derive their seed from the UTC date.
 */

/** Island seed for a given run slot (1-based), derived deterministically from the run seed. */
export function deriveWorldSeed(runSeed: number, slotLevel: number): number {
  const seed = (runSeed ^ Math.imul(slotLevel + 1, 2654435761)) >>> 0;
  return seed === 0 ? 1 : seed;
}

/** A fresh random run seed for new runs (UI layer only; the sim itself never rolls dice). */
export function randomRunSeed(): number {
  return Math.floor(Math.random() * 900000) + 100000;
}

/** Seed of the day from the UTC date (YYYYMMDD hashed); stable all day, changes next day. */
export function dailySeedForDate(date: Date = new Date()): number {
  const yyyymmdd =
    date.getUTCFullYear() * 10000 + (date.getUTCMonth() + 1) * 100 + date.getUTCDate();
  let h = (yyyymmdd ^ 0x9e3779b9) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 2246822519) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 3266489917) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  return h === 0 ? 1 : h;
}

/**
 * Validates a user-typed seed: decimal digits only, fits uint32.
 * Returns null for empty/garbage/out-of-range input.
 */
export function parseRunSeedInput(raw: string): number | null {
  const text = raw.trim();
  if (!/^\d{1,10}$/.test(text)) return null;
  const value = Number(text);
  if (!Number.isSafeInteger(value) || value > 0xffffffff) return null;
  return value >>> 0;
}
