import { describe, expect, it } from 'vitest';
import { RoguelikeManager } from '../core/RoguelikeManager';
import { GAME_MODES } from './GameMode';
import { createNeutralIntent } from './InputIntent';
import { BRIEFING_DURATION, LevelDirector, buildRunTable } from './LevelDirector';
import { Simulation } from './Simulation';
import {
  ALL_LEVEL_DEFS,
  LEVEL_POOL_EARLY,
  LEVEL_POOL_LATE,
  LEVEL_POOL_MID,
  getLevelDef,
  getLevelDefById,
} from './levels/LevelDefs';
import { LEVEL_MODIFIERS, generateLevelModifiers } from './levels/LevelModifiers';
import { ENEMY_KINDS } from './enemies/EnemyKinds';

const FLAT = { getGroundHeightAt: () => 0 };
const DT = 1 / 60;

function stepTicks(sim: Simulation, ticks: number, playerId: number) {
  const intents = new Map([[playerId, createNeutralIntent()]]);
  for (let i = 0; i < ticks; i++) sim.step(DT, intents);
}

function findSeed(predicate: (d: LevelDirector) => boolean): number {
  for (let seed = 0; seed < 2000; seed++) {
    if (predicate(new LevelDirector(seed))) return seed;
  }
  throw new Error('no seed found');
}

describe('Run table from runSeed (Fase 2.1)', () => {
  it('is deterministic: same seed produces the identical table', () => {
    const a = buildRunTable(424242).map((d) => d.id);
    const b = buildRunTable(424242).map((d) => d.id);
    expect(a).toEqual(b);
    const da = new LevelDirector(777).slotTable.map((d) => d.id);
    const db = new LevelDirector(777).slotTable.map((d) => d.id);
    expect(da).toEqual(db);
  });

  it('different seeds almost always produce different runs', () => {
    const tables = new Set<string>();
    for (let seed = 0; seed < 60; seed++) {
      tables.add(buildRunTable(seed * 104729 + 5).map((d) => d.id).join(','));
    }
    expect(tables.size).toBeGreaterThan(45);
  });

  it('keeps boss anchors at slots 4/7/9/10', () => {
    for (let seed = 0; seed < 50; seed++) {
      const table = buildRunTable(seed * 31 + 1);
      expect(table).toHaveLength(10);
      const bossAt = (slotIdx: number) => {
        const m = table[slotIdx].mission;
        return m.type === 'boss' ? m.boss : null;
      };
      expect(bossAt(3)).toBe('bulwark');
      expect(bossAt(6)).toBe('carrier');
      expect(bossAt(8)).toBe('specter');
      expect(bossAt(9)).toBe('final');
    }
  });

  it('samples distinct defs from the right pools and only valid mission types per slot', () => {
    const ids = (defs: readonly { id: number }[]) => new Set(defs.map((d) => d.id));
    const early = ids(LEVEL_POOL_EARLY);
    const mid = ids(LEVEL_POOL_MID);
    const late = ids(LEVEL_POOL_LATE);
    for (let seed = 0; seed < 80; seed++) {
      const table = buildRunTable(seed * 97 + 13);
      const slotIds = table.map((d) => d.id);
      expect(new Set(slotIds.slice(0, 3)).size).toBe(3);
      expect(new Set(slotIds.slice(4, 6)).size).toBe(2);
      for (const d of slotIds.slice(0, 3)) expect(early.has(d)).toBe(true);
      for (const d of slotIds.slice(4, 6)) expect(mid.has(d)).toBe(true);
      expect(late.has(slotIds[7])).toBe(true);
      // Mission type valid per slot: boss only on anchor slots.
      table.forEach((def, i) => {
        const isAnchor = [3, 6, 8, 9].includes(i);
        expect(def.mission.type === 'boss').toBe(isAnchor);
        expect(ALL_LEVEL_DEFS.some((d) => d.id === def.id)).toBe(true);
      });
    }
  });

  it('survive append waves come from LevelDef.appendRoster (Crossfire legacy, variants differ)', () => {
    const crossfire = getLevelDefById(8);
    expect(crossfire.appendRoster).toEqual([
      { kind: 'striker', count: 1 },
      { kind: 'drone', count: 2 },
      { kind: 'laser_gunner', count: 1 },
      { kind: 'weaver', count: 1 },
    ]);
    const refuel = getLevelDefById(14);
    const ember = getLevelDefById(15);
    expect(refuel.appendRoster).not.toEqual(crossfire.appendRoster);
    expect(ember.appendRoster).not.toEqual(crossfire.appendRoster);
    expect(ember.appendRoster).not.toEqual(refuel.appendRoster);

    // Director serves the def's roster, not a hardcoded mix.
    const dir = new LevelDirector(1);
    dir.startLevel(8);
    dir.levelDef = ember;
    dir.phase = 'combat';
    dir.surviveTimer = 30;
    dir.waveTimer = 0.01;
    const res = dir.update(0.1, 5);
    expect(res.appendWave).toEqual(ember.appendRoster);
    // Deprecated alias resolves identically.
    expect(getLevelDef(15)).toBe(ember);
  });

  it('briefing hints live on the level defs (no per-slot hardcode needed)', () => {
    expect(getLevelDefById(3).objectiveHint).toContain('Warder');
    expect(getLevelDefById(5).objectiveHint).toContain('Warder');
    expect(getLevelDefById(6).objectiveHint).toContain('Warder');
    expect(getLevelDefById(7).objectiveHint).toContain('Carrier');
  });
});

describe('Level modifiers (Fase 2.2)', () => {
  it('generator is seeded, distinct, 0-2 per slot, and empty through the director on boss slots', () => {
    for (let seed = 0; seed < 100; seed++) {
      const mods = generateLevelModifiers(seed, 2);
      expect(mods.length).toBeLessThanOrEqual(2);
      expect(new Set(mods.map((m) => m.id)).size).toBe(mods.length);
      expect(generateLevelModifiers(seed, 2).map((m) => m.id)).toEqual(mods.map((m) => m.id));
      const dir = new LevelDirector(seed * 13 + 7);
      for (const slot of [4, 7, 9, 10]) expect(dir.getModifiersForSlot(slot)).toHaveLength(0);
      for (let slot = 1; slot <= 10; slot++) {
        expect(dir.getModifiersForSlot(slot).length).toBeLessThanOrEqual(2);
      }
    }
    expect(LEVEL_MODIFIERS.length).toBeGreaterThanOrEqual(4);
  });

  it('shielded_wave gives every spawned enemy +40 shield', () => {
    const seed = findSeed((d) => d.getModifiersForSlot(1).some((m) => m.id === 'shielded_wave'));
    const sim = new Simulation({ seed, mode: GAME_MODES.single, terrain: FLAT });
    const p = sim.addPlayer('Ace');
    stepTicks(sim, Math.ceil(BRIEFING_DURATION / DT) + 2, p.id);
    expect(sim.levelDirector!.phase).toBe('combat');
    const alive = sim.enemies.getEnemies().filter((e) => e.alive);
    expect(alive.length).toBeGreaterThan(0);
    for (const e of alive) expect(e.shield ?? 0).toBeGreaterThanOrEqual(40);
  });

  it('hardened multiplies enemy hull by 1.5', () => {
    const seed = findSeed((d) => d.getModifiersForSlot(1).some((m) => m.id === 'hardened'));
    const sim = new Simulation({ seed, mode: GAME_MODES.single, terrain: FLAT });
    const p = sim.addPlayer('Ace');
    stepTicks(sim, Math.ceil(BRIEFING_DURATION / DT) + 2, p.id);
    const alive = sim.enemies.getEnemies().filter((e) => e.alive && e.kind);
    expect(alive.length).toBeGreaterThan(0);
    for (const e of alive) {
      expect(e.maxHealth).toBe(Math.round(ENEMY_KINDS[e.kind!].maxHealth * 1.5));
    }
  });

  it('overcharged makes spawned enemies faster than their kind base', () => {
    const seed = findSeed((d) => d.getModifiersForSlot(1).some((m) => m.id === 'overcharged'));
    const sim = new Simulation({ seed, mode: GAME_MODES.single, terrain: FLAT });
    const p = sim.addPlayer('Ace');
    stepTicks(sim, Math.ceil(BRIEFING_DURATION / DT) + 2, p.id);
    const alive = sim.enemies.getEnemies().filter((e) => e.alive && e.kind);
    expect(alive.length).toBeGreaterThan(0);
    for (const e of alive) expect(e.speed).toBeGreaterThan(ENEMY_KINDS[e.kind!].speed);
  });

  it('swarm adds extra drones beyond the roster', () => {
    const seed = findSeed((d) => d.getModifiersForSlot(1).some((m) => m.id === 'swarm'));
    const sim = new Simulation({ seed, mode: GAME_MODES.single, terrain: FLAT });
    const p = sim.addPlayer('Ace');
    const dir = sim.levelDirector!;
    stepTicks(sim, Math.ceil(BRIEFING_DURATION / DT) + 2, p.id);
    const rosterTotal = (dir.levelDef.roster ?? []).reduce((s, r) => s + r.count, 0);
    expect(sim.enemies.getAliveCount()).toBeGreaterThan(rosterTotal);
  });

  it('a reward modifier upgrades one card rarity (repair card still present)', () => {
    const seed = findSeed((d) => d.getModifiersForSlot(1).some((m) => m.rewardBonus));
    const sim = new Simulation({ seed, mode: GAME_MODES.single, terrain: FLAT });
    const p = sim.addPlayer('Ace');
    const dir = sim.levelDirector!;
    expect(dir.getCurrentModifiers().some((m) => m.rewardBonus)).toBe(true);
    dir.phase = 'cleared';
    dir.phaseTimer = 0.01;
    for (let t = 0; t < 10 && !p.pendingBuffs; t++) {
      sim.step(DT, new Map([[p.id, createNeutralIntent()]]));
    }
    expect(p.pendingBuffs).toHaveLength(4);
    expect(p.pendingBuffs![3].kind).toBe('repair');
    // Exactly one of the 3 buff cards is one rarity tier above the un-upgraded draw.
    const baseline = new RoguelikeManager().drawOfferCards(seed, 1, 0, 3, { character: 'pilot' });
    const tier = { common: 0, rare: 1, epic: 2 } as const;
    let upgraded = 0;
    for (let i = 0; i < 3; i++) {
      const got = p.pendingBuffs![i];
      const base = baseline[i];
      if (got.kind === 'buff' && base.kind === 'buff') {
        expect(got.id).toBe(base.id);
        if (tier[got.rarity] - tier[base.rarity] === 1) upgraded += 1;
      }
    }
    expect(upgraded).toBe(baseline.some((b) => b.kind === 'buff' && b.rarity !== 'epic') ? 1 : 0);
  });
});
