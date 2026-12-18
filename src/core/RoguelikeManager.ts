import { SeededRandom } from './Random';
import {
  BUFF_BY_ID,
  BUFF_CATALOG,
  RARITY_WEIGHTS,
  SYNERGY_CATALOG,
  type BuffCharacterId,
  type BuffDefinition,
  type BuffId,
  type BuffOfferCard,
  type BuffTag,
  type PlayerModifiers,
  type SynergyDefinition,
  type SynergyProgress,
} from './BuffCatalog';

export * from './BuffCatalog';

export function createDefaultModifiers(): PlayerModifiers {
  return {
    cannonCooldownMul: 1,
    spreadShot: false,
    lockTimeMul: 1,
    maxHealth: 100,
    evadeWindowBonus: 0,
    evadeCooldownMul: 1,
    speedMul: 1,
    boostRegenMul: 1,
    empUnlocked: false,
    empCooldown: 14,
    repairUnlocked: false,
    repairCooldown: 18,
    repairAmount: 35,
    wingmanCount: 0,
    reactiveArmorReduction: 0,
    regenDelay: 6.0,
    regenRate: 3.0,
    regenCapRatio: 0.9,
    cannonDamageMult: 1,
    missileDamageMult: 1,
    cannonEnergyCostMul: 1,
    missileCooldownMul: 1,
    piercingRounds: 0,
    chainMissile: false,
    chainDamageRatio: 0.5,
    lockSlots: 1,
    healOnKill: 0,
    empFlareMine: false,
    perfectDodger: false,
    secondWind: false,
    scrapMagnet: false,
    synergyDamageMult: 1,
    synergyEvadeCooldownMul: 1,
    missileCritSynergy: false,
    droneEmpSynergy: false,
    naniteWeave: false,
  };
}

export class RoguelikeManager {
  level = 1;
  killsInLevel = 0;
  /** Number of buff-pick offers answered this run; part of the director offer seed. */
  pickCount = 0;
  /** Second Wind consumed already this run (director only). */
  secondWindUsed = false;
  /** Scrap Magnet: next director offer gains +1 card. */
  extraOfferPending = false;
  /** Synergies only recompute in director runs; set by Simulation. Coop stays legacy. */
  synergiesEnabled = false;
  /**
   * Fase 3 HP-as-resource rules (director single, not training): no auto-regen,
   * no perfect-heal, Titanium gives max hull only, repair cards offered.
   * Set by Simulation; false for coop/pvp/training snapshots.
   * WARNING: if director is ever played online, this flag MUST join the snapshot
   * (like synergiesEnabled), or replicas will apply legacy heals.
   */
  hpResourceMode = false;
  readonly activeBuffs: BuffId[] = [];
  modifiers: PlayerModifiers = createDefaultModifiers();

  get killsRequired(): number {
    return 3 + this.level * 2;
  }

  resetRun(): void {
    this.level = 1;
    this.killsInLevel = 0;
    this.pickCount = 0;
    this.secondWindUsed = false;
    this.extraOfferPending = false;
    this.activeBuffs.length = 0;
    this.modifiers = createDefaultModifiers();
  }

  /** Records a kill and returns true if the current level is now complete. */
  recordKill(): boolean {
    this.killsInLevel += 1;
    return this.killsInLevel >= this.killsRequired;
  }

  advanceLevel(): void {
    this.level += 1;
    this.killsInLevel = 0;
  }

  stackCount(id: BuffId): number {
    let n = 0;
    for (const b of this.activeBuffs) if (b === id) n += 1;
    return n;
  }

  /** Total stacks across owned buffs carrying `tag` (synergy input). */
  tagCount(tag: BuffTag, extraId?: BuffId): number {
    let n = 0;
    for (const b of this.activeBuffs) if (BUFF_BY_ID[b].tags.includes(tag)) n += 1;
    if (extraId && BUFF_BY_ID[extraId].tags.includes(tag)) n += 1;
    return n;
  }

  private synergyActive(s: SynergyDefinition, extraId?: BuffId): boolean {
    return s.requirements.every((r) => this.tagCount(r.tag, extraId) >= r.count);
  }

  getActiveSynergies(): SynergyDefinition[] {
    return SYNERGY_CATALOG.filter((s) => this.synergyActive(s));
  }

  /** Per-synergy progress for the UI; `unlocksWith` marks a candidate pick that would activate it. */
  getSynergyProgress(candidateId?: BuffId): SynergyProgress[] {
    return SYNERGY_CATALOG.map((s) => {
      const active = this.synergyActive(s);
      let missing = 0;
      for (const r of s.requirements) missing += Math.max(0, r.count - this.tagCount(r.tag));
      const unlocksWith =
        candidateId && !active && this.synergyActive(s, candidateId) ? candidateId : undefined;
      return { synergy: s, active, missing, unlocksWith };
    });
  }

  /** Re-derive synergy-owned modifier fields from owned tags. No-op (defaults) outside director runs. */
  recomputeSynergies(): void {
    const m = this.modifiers;
    if (!this.synergiesEnabled) {
      m.synergyDamageMult = 1;
      m.synergyEvadeCooldownMul = 1;
      m.missileCritSynergy = false;
      m.droneEmpSynergy = false;
      return;
    }
    const active = new Set(this.getActiveSynergies().map((s) => s.id));
    m.missileCritSynergy = active.has('missile_barrage');
    m.synergyDamageMult = active.has('cannon_focus') ? 1.15 : 1;
    m.synergyEvadeCooldownMul = active.has('mobility_dancer') ? 0.7 : 1;
    m.droneEmpSynergy = active.has('drone_emp_link');
  }

  /** The original 12 buffs: the legacy (coop) pool, unchanged by Fase 1 additions. */
  static readonly LEGACY_BUFF_IDS: ReadonlySet<BuffId> = new Set([
    'rapid_cannons', 'heavy_spread', 'fast_lock', 'reinforced_hull', 'emergency_repair',
    'extended_reflex', 'afterburner_core', 'emp_flare', 'nanite_weave', 'wingman_drone',
    'overdrive', 'reactive_armor',
  ]);

  /** Deterministically draws 3 distinct buff cards for the current level & seed (legacy coop). */
  drawThreeBuffs(seed: number): [BuffDefinition, BuffDefinition, BuffDefinition] {
    const rng = new SeededRandom((seed ^ Math.imul(this.level + 17, 2654435761)) >>> 0);
    const pool = BUFF_CATALOG.filter((b) => RoguelikeManager.LEGACY_BUFF_IDS.has(b.id));
    for (let i = pool.length - 1; i > 0; i--) {
      const j = rng.int(0, i);
      const tmp = pool[i];
      pool[i] = pool[j];
      pool[j] = tmp;
    }
    return [pool[0], pool[1], pool[2]];
  }

  /**
   * Director-mode offer: 1-4 distinct cards seeded from the run seed, slot and pick
   * index (NOT from score, so a replayed seed reproduces the same offers).
   * Legacy coop keeps using drawThreeBuffs() with its original seed formula.
   */
  drawOfferCards(
    runSeed: number,
    slotLevel: number,
    pickIndex: number,
    count = 3,
    opts?: { character?: BuffCharacterId; upgradeRarityCount?: number }
  ): BuffOfferCard[] {
    const seed =
      (runSeed ^
        Math.imul(slotLevel + 101, 2654435761) ^
        Math.imul(pickIndex + 7, 2246822519)) >>>
      0;
    const rng = new SeededRandom(seed);
    // Respect maxStacks (and hull exclusions), then draw without replacement weighted by rarity.
    const pool = BUFF_CATALOG.filter(
      (b) =>
        this.stackCount(b.id) < b.maxStacks &&
        !(opts?.character && b.excludeCharacters?.includes(opts.character))
    );
    const drawn: BuffOfferCard[] = [];
    const want = Math.max(1, Math.min(count, pool.length));
    while (drawn.length < want && pool.length > 0) {
      let total = 0;
      for (const b of pool) total += RARITY_WEIGHTS[b.rarity];
      let roll = rng.next() * total;
      let picked = pool.length - 1;
      for (let i = 0; i < pool.length; i++) {
        roll -= RARITY_WEIGHTS[pool[i].rarity];
        if (roll < 0) {
          picked = i;
          break;
        }
      }
      drawn.push(pool[picked]);
      pool.splice(picked, 1);
    }
    // Rarity upgrades (Scrap Magnet / reward modifiers): raise drawn cards one tier,
    // skipping epics, without changing which cards were drawn.
    let upgrades = opts?.upgradeRarityCount ?? 0;
    for (let i = 0; i < drawn.length && upgrades > 0; i++) {
      const card = drawn[i];
      if (card.kind !== 'buff' || card.rarity === 'epic') continue;
      drawn[i] = { ...card, rarity: card.rarity === 'common' ? 'rare' : 'epic' };
      upgrades -= 1;
    }
    return drawn;
  }

  /** Records that a repair card was picked (keeps the offer-seed pick index moving). */
  recordRepairPick(): void {
    this.pickCount += 1;
  }

  /** Applies a chosen buff and returns any immediate HP heal amount. */
  applyBuff(id: BuffId): number {
    this.activeBuffs.push(id);
    this.pickCount += 1;
    const m = this.modifiers;
    let heal = 0;
    switch (id) {
      case 'rapid_cannons':
        m.cannonCooldownMul *= 0.78;
        break;
      case 'heavy_spread':
        m.spreadShot = true;
        break;
      case 'fast_lock':
        m.lockTimeMul *= 0.78;
        break;
      case 'reinforced_hull':
        m.maxHealth += 25;
        heal = this.hpResourceMode ? 0 : 25;
        break;
      case 'emergency_repair':
        heal = 50;
        break;
      case 'extended_reflex':
        m.evadeWindowBonus += 0.1;
        m.evadeCooldownMul *= 0.8;
        break;
      case 'afterburner_core':
        m.speedMul *= 1.15;
        m.boostRegenMul *= 1.35;
        break;
      case 'emp_flare':
        if (m.empUnlocked) {
          m.empCooldown = Math.max(6, m.empCooldown - 3);
        } else {
          m.empUnlocked = true;
        }
        break;
      case 'nanite_weave':
        m.naniteWeave = true;
        m.regenDelay = Math.max(2.5, m.regenDelay - 1.5);
        m.regenRate += 2;
        m.regenCapRatio = Math.min(1, m.regenCapRatio + 0.15);
        break;
      case 'wingman_drone':
        m.wingmanCount = Math.min(2, m.wingmanCount + 1);
        break;
      case 'overdrive':
        m.speedMul = Math.min(1.6, m.speedMul * 1.25);
        m.boostRegenMul = Math.min(2.3, m.boostRegenMul * 1.5);
        break;
      case 'reactive_armor':
        m.reactiveArmorReduction = Math.min(0.3, m.reactiveArmorReduction + 0.15);
        break;
      case 'glass_cannon':
        m.cannonDamageMult *= 1.4;
        m.missileDamageMult *= 1.4;
        m.maxHealth = Math.max(50, m.maxHealth - 20);
        break;
      case 'heavy_payload':
        m.missileDamageMult *= 1.5;
        m.lockTimeMul *= 1.3;
        break;
      case 'hot_rod':
        m.cannonCooldownMul *= 0.75;
        m.cannonEnergyCostMul *= 1.4;
        break;
      case 'chain_missile':
        m.chainMissile = true;
        m.chainDamageRatio = 0.5;
        break;
      case 'piercing_rounds':
        m.piercingRounds += 1;
        break;
      case 'salvo_lock':
        m.lockSlots = 3;
        break;
      case 'vampiric_kills':
        m.healOnKill += 3;
        break;
      case 'flare_mine':
        m.empFlareMine = true;
        break;
      case 'perfect_dodger':
        m.perfectDodger = true;
        break;
      case 'second_wind':
        m.secondWind = true;
        this.secondWindUsed = false;
        break;
      case 'scrap_magnet':
        m.scrapMagnet = true;
        break;
      case 'sniper_barrel':
        m.cannonDamageMult *= 1.3;
        m.cannonCooldownMul *= 1.15;
        break;
      case 'ablative_plating':
        m.maxHealth += 15;
        break;
      case 'slipstream':
        m.evadeCooldownMul *= 0.85;
        break;
      case 'lock_battery':
        m.missileCooldownMul *= 0.8;
        break;
    }
    this.recomputeSynergies();
    return heal;
  }
}
