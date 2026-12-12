import { describe, expect, it } from 'vitest';
import {
  BUFF_CATALOG,
  RARITY_WEIGHTS,
  SYNERGY_CATALOG,
  RoguelikeManager,
  type RepairOfferCard,
} from './RoguelikeManager';
import { useGameStore } from '../store/gameStore';

describe('Buff catalog model (Fase 1.1)', () => {
  it('has at least 25 buffs, all with rarity/tags/maxStacks', () => {
    expect(BUFF_CATALOG.length).toBeGreaterThanOrEqual(25);
    for (const b of BUFF_CATALOG) {
      expect(['common', 'rare', 'epic']).toContain(b.rarity);
      expect(b.tags.length).toBeGreaterThan(0);
      expect(b.maxStacks).toBeGreaterThanOrEqual(1);
    }
    expect(RARITY_WEIGHTS).toEqual({ common: 60, rare: 30, epic: 10 });
  });

  it('keeps the original 12 buffs with their pre-existing clamps as maxStacks', () => {
    const byId = new Map(BUFF_CATALOG.map((b) => [b.id, b]));
    expect(byId.get('wingman_drone')?.maxStacks).toBe(2);
    expect(byId.get('reactive_armor')?.maxStacks).toBe(2);
    expect(byId.get('heavy_spread')?.maxStacks).toBe(1);
    for (const id of RoguelikeManager.LEGACY_BUFF_IDS) expect(byId.has(id)).toBe(true);
  });
});

describe('Director offer draw (Fase 1.1/1.5)', () => {
  it('is deterministic for the same runSeed+slot+pickIndex and varies with pickIndex', () => {
    const a = new RoguelikeManager().drawOfferCards(12345, 3, 2, 3).map((c) => c.id);
    const b = new RoguelikeManager().drawOfferCards(12345, 3, 2, 3).map((c) => c.id);
    expect(a).toEqual(b);
    const seen = new Set<string>();
    for (let pick = 0; pick < 12; pick++) {
      seen.add(new RoguelikeManager().drawOfferCards(12345, 3, pick, 3).map((c) => c.id).join(','));
    }
    expect(seen.size).toBeGreaterThan(6);
  });

  it('never duplicates a card in one offer and honours the requested count 1-4', () => {
    for (let seed = 0; seed < 200; seed++) {
      const rm = new RoguelikeManager();
      for (const count of [1, 2, 3, 4]) {
        const cards = rm.drawOfferCards(seed * 7919 + 13, 1 + (seed % 10), seed % 5, count);
        expect(cards).toHaveLength(count);
        expect(new Set(cards.map((c) => c.id)).size).toBe(count);
        expect(cards.every((c) => c.kind === 'buff')).toBe(true);
      }
    }
  });

  it('respects maxStacks', () => {
    const rm = new RoguelikeManager();
    rm.applyBuff('wingman_drone');
    rm.applyBuff('wingman_drone');
    rm.applyBuff('heavy_spread');
    for (let seed = 0; seed < 200; seed++) {
      const ids = rm.drawOfferCards(seed, 2, 3, 4).map((c) => c.id);
      expect(ids).not.toContain('wingman_drone');
      expect(ids).not.toContain('heavy_spread');
    }
  });

  it('weights rarities roughly common 60 / rare 30 / epic 10', () => {
    const counts: Record<string, number> = { common: 0, rare: 0, epic: 0 };
    let total = 0;
    for (let seed = 0; seed < 600; seed++) {
      for (const card of new RoguelikeManager().drawOfferCards(seed * 31 + 7, 4, 0, 3)) {
        if (card.kind !== 'buff') continue;
        counts[card.rarity] += 1;
        total += 1;
      }
    }
    expect(counts.epic / total).toBeGreaterThan(0.04);
    expect(counts.epic / total).toBeLessThan(0.2);
    expect(counts.common / total).toBeGreaterThan(counts.rare / total);
    expect(counts.rare / total).toBeGreaterThan(counts.epic / total);
  });

  it('legacy drawThreeBuffs still only offers the original 12 (coop unchanged)', () => {
    const rm = new RoguelikeManager();
    for (let seed = 0; seed < 200; seed++) {
      const cards = rm.drawThreeBuffs(seed);
      expect(cards).toHaveLength(3);
      expect(new Set(cards.map((c) => c.id)).size).toBe(3);
      for (const c of cards) expect(RoguelikeManager.LEGACY_BUFF_IDS.has(c.id)).toBe(true);
    }
  });
});

describe('New buff modifier effects (Fase 1.2)', () => {
  it('glass_cannon: damage up, hull down', () => {
    const rm = new RoguelikeManager();
    rm.applyBuff('glass_cannon');
    expect(rm.modifiers.cannonDamageMult).toBeCloseTo(1.4);
    expect(rm.modifiers.missileDamageMult).toBeCloseTo(1.4);
    expect(rm.modifiers.maxHealth).toBe(80);
  });

  it('heavy_payload: missile damage up, lock slower', () => {
    const rm = new RoguelikeManager();
    rm.applyBuff('heavy_payload');
    expect(rm.modifiers.missileDamageMult).toBeCloseTo(1.5);
    expect(rm.modifiers.lockTimeMul).toBeCloseTo(1.3);
  });

  it('hot_rod: fire rate up, energy cost up', () => {
    const rm = new RoguelikeManager();
    rm.applyBuff('hot_rod');
    expect(rm.modifiers.cannonCooldownMul).toBeCloseTo(0.75);
    expect(rm.modifiers.cannonEnergyCostMul).toBeCloseTo(1.4);
  });

  it('gameplay flags: chain, piercing, salvo, vampiric, flare, perfect dodger, second wind, scrap', () => {
    const rm = new RoguelikeManager();
    rm.applyBuff('chain_missile');
    expect(rm.modifiers.chainMissile).toBe(true);
    rm.applyBuff('piercing_rounds');
    rm.applyBuff('piercing_rounds');
    expect(rm.modifiers.piercingRounds).toBe(2);
    rm.applyBuff('salvo_lock');
    expect(rm.modifiers.lockSlots).toBe(3);
    rm.applyBuff('vampiric_kills');
    expect(rm.modifiers.healOnKill).toBe(3);
    rm.applyBuff('flare_mine');
    expect(rm.modifiers.empFlareMine).toBe(true);
    rm.applyBuff('perfect_dodger');
    expect(rm.modifiers.perfectDodger).toBe(true);
    rm.applyBuff('second_wind');
    expect(rm.modifiers.secondWind).toBe(true);
    expect(rm.secondWindUsed).toBe(false);
    rm.applyBuff('scrap_magnet');
    expect(rm.modifiers.scrapMagnet).toBe(true);
  });

  it('stat fillers: sniper, ablative, slipstream, lock battery', () => {
    const rm = new RoguelikeManager();
    rm.applyBuff('sniper_barrel');
    expect(rm.modifiers.cannonDamageMult).toBeCloseTo(1.3);
    expect(rm.modifiers.cannonCooldownMul).toBeCloseTo(1.15);
    expect(rm.applyBuff('ablative_plating')).toBe(0);
    expect(rm.modifiers.maxHealth).toBe(115);
    rm.applyBuff('slipstream');
    expect(rm.modifiers.evadeCooldownMul).toBeCloseTo(0.85);
    rm.applyBuff('lock_battery');
    expect(rm.modifiers.missileCooldownMul).toBeCloseTo(0.8);
  });

  it('defaults keep damage multipliers at 1 (coop/pvp unchanged)', () => {
    const m = new RoguelikeManager().modifiers;
    expect(m.cannonDamageMult).toBe(1);
    expect(m.missileDamageMult).toBe(1);
    expect(m.cannonEnergyCostMul).toBe(1);
    expect(m.missileCooldownMul).toBe(1);
    expect(m.synergyDamageMult).toBe(1);
  });
});

describe('Synergies (Fase 1.3/1.5)', () => {
  it('catalogue has the four tag synergies', () => {
    expect(SYNERGY_CATALOG.map((s) => s.id)).toEqual([
      'missile_barrage',
      'cannon_focus',
      'mobility_dancer',
      'drone_emp_link',
    ]);
  });

  it('missile_barrage activates exactly at 3 missile-tagged stacks', () => {
    const rm = new RoguelikeManager();
    rm.synergiesEnabled = true;
    rm.applyBuff('fast_lock');
    rm.applyBuff('fast_lock');
    expect(rm.modifiers.missileCritSynergy).toBe(false);
    expect(rm.getActiveSynergies().map((s) => s.id)).not.toContain('missile_barrage');
    rm.applyBuff('fast_lock');
    expect(rm.modifiers.missileCritSynergy).toBe(true);
    expect(rm.getActiveSynergies().map((s) => s.id)).toContain('missile_barrage');
  });

  it('cannon_focus and mobility_dancer scale only at threshold', () => {
    const rm = new RoguelikeManager();
    rm.synergiesEnabled = true;
    rm.applyBuff('rapid_cannons');
    rm.applyBuff('rapid_cannons');
    expect(rm.modifiers.synergyDamageMult).toBe(1);
    rm.applyBuff('rapid_cannons');
    expect(rm.modifiers.synergyDamageMult).toBeCloseTo(1.15);

    const rm2 = new RoguelikeManager();
    rm2.synergiesEnabled = true;
    rm2.applyBuff('afterburner_core');
    rm2.applyBuff('slipstream');
    expect(rm2.modifiers.synergyEvadeCooldownMul).toBe(1);
    rm2.applyBuff('slipstream');
    expect(rm2.modifiers.synergyEvadeCooldownMul).toBeCloseTo(0.7);
  });

  it('drone_emp_link needs both drone and emp', () => {
    const rm = new RoguelikeManager();
    rm.synergiesEnabled = true;
    rm.applyBuff('wingman_drone');
    expect(rm.modifiers.droneEmpSynergy).toBe(false);
    rm.applyBuff('emp_flare');
    expect(rm.modifiers.droneEmpSynergy).toBe(true);
  });

  it('stays inert when synergies are not enabled (legacy coop)', () => {
    const rm = new RoguelikeManager();
    rm.applyBuff('fast_lock');
    rm.applyBuff('fast_lock');
    rm.applyBuff('fast_lock');
    expect(rm.modifiers.missileCritSynergy).toBe(false);
    expect(rm.modifiers.synergyDamageMult).toBe(1);
  });

  it('progress reports unlocksWith and missing count for the UI', () => {
    const rm = new RoguelikeManager();
    rm.synergiesEnabled = true;
    rm.applyBuff('fast_lock');
    rm.applyBuff('fast_lock');
    const progress = rm.getSynergyProgress('fast_lock');
    const barrage = progress.find((p) => p.synergy.id === 'missile_barrage')!;
    expect(barrage.active).toBe(false);
    expect(barrage.missing).toBe(1);
    expect(barrage.unlocksWith).toBe('fast_lock');
    const other = rm.getSynergyProgress('rapid_cannons');
    expect(other.find((p) => p.synergy.id === 'missile_barrage')!.unlocksWith).toBeUndefined();
  });
});

describe('Hull exclusions (polish)', () => {
  it('salvo_lock is never offered to the Mech Trooper, but can appear for the pilot', () => {
    let pilotSawSalvo = false;
    for (let seed = 0; seed < 300; seed++) {
      const mechIds = new RoguelikeManager()
        .drawOfferCards(seed * 17 + 3, 2, 0, 4, { character: 'mech-trooper' })
        .map((c) => c.id);
      expect(mechIds).not.toContain('salvo_lock');
      const pilotIds = new RoguelikeManager()
        .drawOfferCards(seed * 17 + 3, 2, 0, 4, { character: 'pilot' })
        .map((c) => c.id);
      if (pilotIds.includes('salvo_lock')) pilotSawSalvo = true;
    }
    expect(pilotSawSalvo).toBe(true);
  });
});

describe('Variable-size offers (Fase 1 prep)', () => {
  it('store pickBuffIndex works for a 4th card and passes the whole card', () => {
    const rm = new RoguelikeManager();
    const cards = rm.drawOfferCards(99, 1, 0, 4);
    expect(cards).toHaveLength(4);
    let picked: string | null = null;
    useGameStore.getState().openBuffModal(1, cards, (card) => {
      picked = `${card.kind}:${card.id}`;
    });
    expect(useGameStore.getState().pickBuffIndex(3)).toBe(true);
    expect(picked).toBe(`buff:${cards[3].id}`);
    expect(useGameStore.getState().buffModal.open).toBe(false);
  });

  it('a repair card shape is valid offer material', () => {
    const card: RepairOfferCard = {
      kind: 'repair',
      id: 'repair',
      title: 'REPAIR',
      description: '+25% hull',
      accentColor: '#4ade80',
      icon: '',
      category: 'DEFENSE',
      rarity: 'common',
      tags: ['defense'],
      maxStacks: 99,
      repairRatio: 0.25,
    };
    expect(card.kind).toBe('repair');
  });
});
