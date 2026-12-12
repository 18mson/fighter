import type { RunSummary } from '../sim/RunSummary';

export const RUN_STATS_KEY = 'figter.runStats';

export interface RunStats {
  runs: number;
  deepestLevel: number;
  fastestVictorySec: number | null;
}

export interface RunStatsStorage {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
}

const browserStorage: RunStatsStorage = {
  getItem(k: string): string | null {
    try {
      return typeof localStorage === 'undefined' ? null : localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  setItem(k: string, v: string): void {
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(k, v);
    } catch {
      /* storage disabled */
    }
  },
};

export function loadRunStats(storage: RunStatsStorage = browserStorage): RunStats {
  try {
    const raw = storage.getItem(RUN_STATS_KEY);
    if (!raw) return { runs: 0, deepestLevel: 0, fastestVictorySec: null };
    const parsed = JSON.parse(raw) as Partial<RunStats>;
    return {
      runs: typeof parsed.runs === 'number' ? Math.max(0, Math.floor(parsed.runs)) : 0,
      deepestLevel:
        typeof parsed.deepestLevel === 'number' ? Math.max(0, Math.floor(parsed.deepestLevel)) : 0,
      fastestVictorySec:
        typeof parsed.fastestVictorySec === 'number' && parsed.fastestVictorySec > 0
          ? parsed.fastestVictorySec
          : null,
    };
  } catch {
    return { runs: 0, deepestLevel: 0, fastestVictorySec: null };
  }
}

export function recordRun(summary: RunSummary, storage: RunStatsStorage = browserStorage): RunStats {
  const stats = loadRunStats(storage);
  stats.runs += 1;
  stats.deepestLevel = Math.max(stats.deepestLevel, summary.levelReached);
  if (summary.outcome === 'victory') {
    const elapsed = Math.round(summary.elapsedSec);
    if (stats.fastestVictorySec === null || elapsed < stats.fastestVictorySec) {
      stats.fastestVictorySec = elapsed;
    }
  }
  try {
    storage.setItem(RUN_STATS_KEY, JSON.stringify(stats));
  } catch {
    /* storage disabled */
  }
  return stats;
}
