import { describe, expect, it } from 'vitest';
import { dailySeedForDate, deriveWorldSeed, parseRunSeedInput } from './runSeed';
import { loadRunStats, recordRun, RUN_STATS_KEY, type RunStatsStorage } from './runStats';
import type { RunSummary } from '../sim/RunSummary';
import { useGameStore } from '../store/gameStore';

describe('Canonical run seed (Fase 4)', () => {
  it('deriveWorldSeed is deterministic per runSeed+slot and differs across slots', () => {
    expect(deriveWorldSeed(12345, 1)).toBe(deriveWorldSeed(12345, 1));
    const slots = new Set([1, 2, 3, 4, 5, 10].map((s) => deriveWorldSeed(12345, s)));
    expect(slots.size).toBe(6);
    expect(deriveWorldSeed(999, 1)).not.toBe(deriveWorldSeed(12345, 1));
  });

  it('daily seed is stable within a UTC day and changes the next day', () => {
    const morning = dailySeedForDate(new Date(Date.UTC(2026, 11, 12, 1, 0, 0)));
    const night = dailySeedForDate(new Date(Date.UTC(2026, 11, 12, 23, 59, 59)));
    const nextDay = dailySeedForDate(new Date(Date.UTC(2026, 11, 13, 0, 0, 0)));
    expect(morning).toBe(night);
    expect(nextDay).not.toBe(morning);
    expect(morning).toBeGreaterThan(0);
  });

  it('parseRunSeedInput validates numeric uint32 seeds', () => {
    expect(parseRunSeedInput('12345')).toBe(12345);
    expect(parseRunSeedInput(' 42 ')).toBe(42);
    expect(parseRunSeedInput('0')).toBe(0);
    expect(parseRunSeedInput('4294967295')).toBe(4294967295);
    expect(parseRunSeedInput('')).toBeNull();
    expect(parseRunSeedInput('abc')).toBeNull();
    expect(parseRunSeedInput('-1')).toBeNull();
    expect(parseRunSeedInput('12.5')).toBeNull();
    expect(parseRunSeedInput('4294967296')).toBeNull();
    expect(parseRunSeedInput('99999999999')).toBeNull();
  });
});

describe('Reroll confirmation state (phase 4 polish)', () => {
  it('open + confirm runs the callback once and closes; close cancels', () => {
    const store = useGameStore.getState();
    store.closeRerollConfirm();
    expect(useGameStore.getState().rerollConfirm.open).toBe(false);

    let calls = 0;
    store.openRerollConfirm(() => {
      calls += 1;
    });
    expect(useGameStore.getState().rerollConfirm.open).toBe(true);
    useGameStore.getState().confirmReroll();
    expect(calls).toBe(1);
    expect(useGameStore.getState().rerollConfirm.open).toBe(false);
    // Confirming again (stale callback) must not fire twice.
    useGameStore.getState().confirmReroll();
    expect(calls).toBe(1);

    store.openRerollConfirm(() => {
      calls += 1;
    });
    store.closeRerollConfirm();
    expect(useGameStore.getState().rerollConfirm.open).toBe(false);
    expect(calls).toBe(1);
  });
});

describe('Best-run stats (figter.runStats)', () => {
  function fakeStorage(): RunStatsStorage & { map: Map<string, string> } {
    const map = new Map<string, string>();
    return {
      map,
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => void map.set(k, v),
    };
  }

  const summary = (over: Partial<RunSummary>): RunSummary =>
    ({
      runSeed: 1,
      outcome: 'defeat',
      levelReached: 3,
      levelName: 'Laser Alley',
      elapsedSec: 200,
      kills: 20,
      damageTaken: 100,
      buffs: [],
      synergies: [],
      levels: [],
      ...over,
    }) as RunSummary;

  it('records runs, deepest level and fastest victory', () => {
    const storage = fakeStorage();
    expect(loadRunStats(storage)).toEqual({ runs: 0, deepestLevel: 0, fastestVictorySec: null });
    recordRun(summary({ levelReached: 3 }), storage);
    recordRun(summary({ levelReached: 7, outcome: 'victory', elapsedSec: 600 }), storage);
    recordRun(summary({ levelReached: 10, outcome: 'victory', elapsedSec: 500 }), storage);
    recordRun(summary({ levelReached: 2, outcome: 'victory', elapsedSec: 900 }), storage);
    const stats = loadRunStats(storage);
    expect(stats).toEqual({ runs: 4, deepestLevel: 10, fastestVictorySec: 500 });
    expect(storage.map.has(RUN_STATS_KEY)).toBe(true);
  });

  it('tolerates corrupted storage', () => {
    const storage = fakeStorage();
    storage.setItem(RUN_STATS_KEY, '{not json');
    expect(loadRunStats(storage)).toEqual({ runs: 0, deepestLevel: 0, fastestVictorySec: null });
  });
});
