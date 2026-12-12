import { SeededRandom } from './Random';

export type BuffId =
  | 'rapid_cannons'
  | 'heavy_spread'
  | 'fast_lock'
  | 'reinforced_hull'
  | 'emergency_repair'
  | 'extended_reflex'
  | 'afterburner_core'
  | 'emp_flare'
  | 'nanite_weave'
  | 'wingman_drone'
  | 'overdrive'
  | 'reactive_armor'
  | 'glass_cannon'
  | 'heavy_payload'
  | 'hot_rod'
  | 'chain_missile'
  | 'piercing_rounds'
  | 'salvo_lock'
  | 'vampiric_kills'
  | 'flare_mine'
  | 'perfect_dodger'
  | 'second_wind'
  | 'scrap_magnet'
  | 'sniper_barrel'
  | 'ablative_plating'
  | 'slipstream'
  | 'lock_battery';

export type BuffCategory = 'OFFENSE' | 'DEFENSE' | 'MOBILITY' | 'TACTICAL';
export type BuffRarity = 'common' | 'rare' | 'epic';
/** Hulls a buff may be excluded for (offer filtering; mech salvo lock is the current case). */
export type BuffCharacterId = 'pilot' | 'mech-trooper';
export type BuffTag = 'cannon' | 'missile' | 'defense' | 'mobility' | 'drone' | 'emp' | 'tactical';

/** Director offer weights per rarity (common ~60 / rare ~30 / epic ~10). */
export const RARITY_WEIGHTS: Record<BuffRarity, number> = { common: 60, rare: 30, epic: 10 };

export interface BuffDefinition {
  kind: 'buff';
  id: BuffId;
  title: string;
  category: BuffCategory;
  description: string;
  accentColor: string;
  icon: string;
  rarity: BuffRarity;
  tags: readonly BuffTag[];
  maxStacks: number;
  /** Downside shown in red in the UI, e.g. "-20 max hull". */
  tradeoff?: string;
  /** When set, this buff is never offered to these hulls. */
  excludeCharacters?: readonly BuffCharacterId[];
}

/** One card in a buff-pick offer: either a catalog buff or (from Fase 3) a repair card. */
export interface RepairOfferCard {
  kind: 'repair';
  id: 'repair';
  title: string;
  description: string;
  accentColor: string;
  icon: string;
  category: BuffCategory;
  rarity: 'common';
  tags: readonly BuffTag[];
  maxStacks: number;
  repairRatio: number;
}

export type BuffOfferCard = BuffDefinition | RepairOfferCard;
export type OfferCardId = BuffId | 'repair';

/** Fase 3 numbers (director single only; coop/legacy keeps the original heals). */
export const REPAIR_CARD_RATIO = 0.25;
export const REPAIR_CAP_RATIO = 0.8;
export const FIELD_REPAIR_RATIO = 0.3;
export const FIELD_REPAIR_CAP_RATIO = 0.75;
/** Director Nanite cap by stacks: 45% / 60% / 60% — never a full-hull regen. */
export function naniteDirectorCapRatio(stacks: number): number {
  return Math.min(0.6, 0.3 + 0.15 * Math.max(1, stacks));
}

export function makeRepairOfferCard(repairRatio = REPAIR_CARD_RATIO): RepairOfferCard {
  return {
    kind: 'repair',
    id: 'repair',
    title: 'REPAIR',
    description: `Restore ${Math.round(repairRatio * 100)}% hull (up to ${Math.round(REPAIR_CAP_RATIO * 100)}%)`,
    accentColor: '#4ade80',
    icon: pxIcon('#4ade80', [
      [4, 1, 2, 8],
      [1, 4, 8, 2],
    ]),
    category: 'DEFENSE',
    rarity: 'common',
    tags: ['defense'],
    maxStacks: 99,
    repairRatio,
  };
}

export interface PlayerModifiers {
  cannonCooldownMul: number;
  spreadShot: boolean;
  lockTimeMul: number;
  maxHealth: number;
  evadeWindowBonus: number;
  evadeCooldownMul: number;
  speedMul: number;
  boostRegenMul: number;
  empUnlocked: boolean;
  empCooldown: number;
  repairUnlocked: boolean;
  repairCooldown: number;
  repairAmount: number;
  wingmanCount: number;
  reactiveArmorReduction: number;
  regenDelay: number;
  regenRate: number;
  regenCapRatio: number;
  cannonDamageMult: number;
  missileDamageMult: number;
  cannonEnergyCostMul: number;
  missileCooldownMul: number;
  piercingRounds: number;
  chainMissile: boolean;
  chainDamageRatio: number;
  lockSlots: number;
  healOnKill: number;
  empFlareMine: boolean;
  perfectDodger: boolean;
  secondWind: boolean;
  scrapMagnet: boolean;
  /** Synergy-owned fields (recomputed from tags; 1/false = inactive). */
  synergyDamageMult: number;
  synergyEvadeCooldownMul: number;
  missileCritSynergy: boolean;
  droneEmpSynergy: boolean;
  naniteWeave: boolean;
}

function pxIcon(color: string, rects: readonly [number, number, number, number][]): string {
  const body = rects
    .map(([x, y, w, h]) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${color}"/>`)
    .join('');
  return `<svg viewBox="0 0 10 10" width="14" height="14" shape-rendering="crispEdges" aria-hidden="true">${body}</svg>`;
}

const BUFF_CATALOG_RAW: readonly Omit<BuffDefinition, 'kind'>[] = [
  {
    id: 'rapid_cannons',
    rarity: 'common',
    tags: ['cannon'],
    maxStacks: 5,
    title: 'RAPID CANNONS',
    category: 'OFFENSE',
    description: '+22% cannon fire rate',
    accentColor: '#f97316',
    icon: pxIcon('#f97316', [
      [2, 2, 2, 6],
      [6, 2, 2, 6],
      [2, 0, 2, 1],
      [6, 0, 2, 1],
      [1, 8, 8, 1],
    ]),
  },
  {
    id: 'heavy_spread',
    rarity: 'rare',
    tags: ['cannon'],
    maxStacks: 1,
    title: 'TRIPLE BARREL',
    category: 'OFFENSE',
    description: 'Adds a 3rd center cannon bolt',
    accentColor: '#ef4444',
    icon: pxIcon('#ef4444', [
      [4, 1, 2, 7],
      [1, 3, 2, 4],
      [7, 3, 2, 4],
      [3, 8, 4, 1],
    ]),
  },
  {
    id: 'fast_lock',
    rarity: 'common',
    tags: ['missile'],
    maxStacks: 5,
    title: 'FAST LOCK-ON',
    category: 'OFFENSE',
    description: '-22% homing missile lock time',
    accentColor: '#38bdf8',
    icon: pxIcon('#38bdf8', [
      [1, 1, 3, 1],
      [1, 1, 1, 3],
      [6, 1, 3, 1],
      [8, 1, 1, 3],
      [1, 8, 3, 1],
      [1, 6, 1, 3],
      [6, 8, 3, 1],
      [8, 6, 1, 3],
      [4, 4, 2, 2],
    ]),
  },
  {
    id: 'reinforced_hull',
    rarity: 'common',
    tags: ['defense'],
    maxStacks: 5,
    title: 'TITANIUM HULL',
    category: 'DEFENSE',
    description: '+25 max hull',
    accentColor: '#22c55e',
    icon: pxIcon('#22c55e', [
      [2, 1, 6, 2],
      [1, 2, 8, 3],
      [2, 5, 6, 2],
      [3, 7, 4, 1],
      [4, 8, 2, 1],
    ]),
  },
  {
    id: 'emergency_repair',
    rarity: 'common',
    tags: ['defense'],
    maxStacks: 99,
    title: 'FIELD REPAIR',
    category: 'DEFENSE',
    description: 'Restore hull immediately',
    accentColor: '#4ade80',
    icon: pxIcon('#4ade80', [
      [4, 1, 2, 8],
      [1, 4, 8, 2],
    ]),
  },
  {
    id: 'extended_reflex',
    rarity: 'common',
    tags: ['mobility'],
    maxStacks: 5,
    title: 'ACE REFLEXES',
    category: 'MOBILITY',
    description: '+0.10s evade window & -20% roll CD',
    accentColor: '#a855f7',
    icon: pxIcon('#a855f7', [
      [2, 2, 6, 1],
      [7, 3, 1, 4],
      [2, 7, 6, 1],
      [2, 4, 1, 3],
      [6, 1, 1, 1],
      [6, 4, 1, 1],
    ]),
  },
  {
    id: 'afterburner_core',
    rarity: 'common',
    tags: ['mobility'],
    maxStacks: 5,
    title: 'AFTERBURNER CORE',
    category: 'MOBILITY',
    description: '+15% top speed & +35% boost regen',
    accentColor: '#fbbf24',
    icon: pxIcon('#fbbf24', [
      [4, 1, 2, 2],
      [3, 3, 4, 2],
      [2, 5, 6, 2],
      [3, 7, 4, 2],
    ]),
  },
  {
    id: 'emp_flare',
    rarity: 'rare',
    tags: ['emp','tactical'],
    maxStacks: 3,
    title: 'EMP FLARE [Q]',
    category: 'TACTICAL',
    description: 'Unlock/upgrade [Q]: clears all incoming missiles',
    accentColor: '#2dd4bf',
    icon: pxIcon('#2dd4bf', [
      [4, 1, 2, 1],
      [4, 8, 2, 1],
      [1, 4, 1, 2],
      [8, 4, 1, 2],
      [2, 2, 1, 1],
      [7, 2, 1, 1],
      [2, 7, 1, 1],
      [7, 7, 1, 1],
      [4, 4, 2, 2],
    ]),
  },
  {
    id: 'nanite_weave',
    rarity: 'rare',
    tags: ['defense'],
    maxStacks: 3,
    title: 'NANITE WEAVE',
    category: 'DEFENSE',
    description: '-1.5s regen delay, +2 HP/s; director regen cap 45%/60%',
    accentColor: '#22d3ee',
    icon: pxIcon('#22d3ee', [
      [2, 1, 6, 1],
      [1, 2, 2, 6],
      [7, 2, 2, 6],
      [4, 3, 2, 4],
      [3, 4, 4, 2],
      [2, 8, 6, 1],
    ]),
  },
  {
    id: 'wingman_drone',
    rarity: 'rare',
    tags: ['drone'],
    maxStacks: 2,
    title: 'WINGMAN DRONE',
    category: 'TACTICAL',
    description: 'Escort drone orbits you, engages the nearest enemy: 8 damage every 1.2s, intercepts missiles',
    accentColor: '#67e8f9',
    icon: pxIcon('#67e8f9', [
      [4, 1, 2, 2], [1, 4, 2, 2], [7, 4, 2, 2], [4, 7, 2, 2], [4, 4, 2, 2],
    ]),
  },
  {
    id: 'overdrive',
    rarity: 'rare',
    tags: ['mobility'],
    maxStacks: 3,
    title: 'OVERDRIVE',
    category: 'MOBILITY',
    description: '+25% top speed and +50% boost regeneration',
    accentColor: '#fb923c',
    icon: pxIcon('#fb923c', [[4, 0, 2, 3], [2, 3, 6, 2], [1, 5, 8, 2], [3, 7, 4, 2]]),
  },
  {
    id: 'reactive_armor',
    rarity: 'rare',
    tags: ['defense'],
    maxStacks: 2,
    title: 'REACTIVE ARMOR',
    category: 'DEFENSE',
    description: 'Reduces incoming damage by 15%; repeat picks raise it to 30%',
    accentColor: '#facc15',
    icon: pxIcon('#facc15', [[2, 1, 6, 2], [1, 3, 8, 4], [2, 7, 6, 2], [4, 3, 2, 4]]),
  },
  {
    id: 'glass_cannon',
    rarity: 'epic',
    tags: ['cannon', 'missile'],
    maxStacks: 1,
    tradeoff: '-20 max hull',
    title: 'GLASS CANNON',
    category: 'OFFENSE',
    description: '+40% cannon & missile damage',
    accentColor: '#e879f9',
    icon: pxIcon('#e879f9', [[1, 1, 3, 3], [6, 6, 3, 3], [6, 1, 3, 3], [1, 6, 3, 3], [4, 4, 2, 2]]),
  },
  {
    id: 'heavy_payload',
    rarity: 'rare',
    tags: ['missile'],
    maxStacks: 3,
    tradeoff: 'lock-on 30% slower per stack',
    title: 'HEAVY PAYLOAD',
    category: 'OFFENSE',
    description: '+50% missile damage',
    accentColor: '#fb7185',
    icon: pxIcon('#fb7185', [[4, 1, 2, 5], [2, 6, 6, 2], [3, 8, 4, 1]]),
  },
  {
    id: 'hot_rod',
    rarity: 'common',
    tags: ['cannon'],
    maxStacks: 3,
    tradeoff: 'cannon energy drains 40% faster per stack',
    title: 'HOT ROD',
    category: 'OFFENSE',
    description: '+33% cannon fire rate',
    accentColor: '#f97316',
    icon: pxIcon('#fdba74', [[2, 2, 2, 6], [6, 2, 2, 6], [1, 8, 8, 1], [4, 0, 2, 2]]),
  },
  {
    id: 'chain_missile',
    rarity: 'epic',
    tags: ['missile'],
    maxStacks: 1,
    title: 'CHAIN MISSILE',
    category: 'OFFENSE',
    description: 'Missile kills explode onto the nearest other enemy for 50% damage',
    accentColor: '#38bdf8',
    icon: pxIcon('#38bdf8', [[1, 4, 3, 2], [4, 2, 3, 2], [7, 5, 2, 3], [3, 7, 3, 2]]),
  },
  {
    id: 'piercing_rounds',
    rarity: 'rare',
    tags: ['cannon'],
    maxStacks: 2,
    title: 'PIERCING ROUNDS',
    category: 'OFFENSE',
    description: 'Cannon bolts pass through +1 enemy per stack',
    accentColor: '#a3e635',
    icon: pxIcon('#a3e635', [[1, 4, 8, 2], [3, 2, 2, 6], [6, 2, 2, 6]]),
  },
  {
    id: 'salvo_lock',
    rarity: 'epic',
    tags: ['missile'],
    maxStacks: 1,
    excludeCharacters: ['mech-trooper'],
    title: 'SALVO LOCK',
    category: 'OFFENSE',
    description: 'Lock-on marks 3 targets at once; fire launches a parallel volley',
    accentColor: '#818cf8',
    icon: pxIcon('#818cf8', [[1, 1, 2, 2], [7, 1, 2, 2], [4, 7, 2, 2], [1, 7, 2, 2], [7, 7, 2, 2]]),
  },
  {
    id: 'vampiric_kills',
    rarity: 'rare',
    tags: ['defense'],
    maxStacks: 3,
    title: 'VAMPIRIC KILLS',
    category: 'DEFENSE',
    description: 'Every kill restores +3 hull per stack',
    accentColor: '#f43f5e',
    icon: pxIcon('#f43f5e', [[4, 1, 2, 8], [2, 3, 6, 2], [3, 6, 4, 2]]),
  },
  {
    id: 'flare_mine',
    rarity: 'epic',
    tags: ['emp'],
    maxStacks: 1,
    title: 'FLARE MINE',
    category: 'TACTICAL',
    description: 'EMP also leaves a burning zone that damages nearby enemies for 4s',
    accentColor: '#2dd4bf',
    icon: pxIcon('#2dd4bf', [[4, 4, 2, 2], [1, 1, 2, 2], [7, 1, 2, 2], [1, 7, 2, 2], [7, 7, 2, 2], [4, 1, 2, 1], [4, 8, 2, 1]]),
  },
  {
    id: 'perfect_dodger',
    rarity: 'rare',
    tags: ['mobility'],
    maxStacks: 2,
    title: 'PERFECT DODGER',
    category: 'MOBILITY',
    description: 'Perfect evade grants +25% damage for 4s',
    accentColor: '#c084fc',
    icon: pxIcon('#c084fc', [[2, 2, 6, 1], [7, 3, 1, 4], [2, 7, 6, 1], [2, 4, 1, 3], [4, 4, 2, 2]]),
  },
  {
    id: 'second_wind',
    rarity: 'epic',
    tags: ['defense'],
    maxStacks: 1,
    title: 'SECOND WIND',
    category: 'DEFENSE',
    description: 'Once per run, survive a killing blow at 30% hull',
    accentColor: '#fbbf24',
    icon: pxIcon('#fbbf24', [[4, 1, 2, 3], [2, 4, 6, 2], [3, 6, 4, 3]]),
  },
  {
    id: 'scrap_magnet',
    rarity: 'rare',
    tags: ['tactical'],
    maxStacks: 2,
    title: 'SCRAP MAGNET',
    category: 'TACTICAL',
    description: 'Boss kill offers +1 extra card at the next buff pick',
    accentColor: '#facc15',
    icon: pxIcon('#facc15', [[1, 4, 3, 2], [6, 4, 3, 2], [4, 2, 2, 6], [3, 1, 4, 1]]),
  },
  {
    id: 'sniper_barrel',
    rarity: 'rare',
    tags: ['cannon'],
    maxStacks: 3,
    tradeoff: 'cannon fire rate -13% per stack',
    title: 'SNIPER BARREL',
    category: 'OFFENSE',
    description: '+30% cannon damage per stack',
    accentColor: '#94a3b8',
    icon: pxIcon('#94a3b8', [[1, 4, 7, 2], [7, 3, 2, 4], [2, 2, 2, 2]]),
  },
  {
    id: 'ablative_plating',
    rarity: 'common',
    tags: ['defense'],
    maxStacks: 5,
    title: 'ABLATIVE PLATING',
    category: 'DEFENSE',
    description: '+15 max hull (no repair)',
    accentColor: '#34d399',
    icon: pxIcon('#34d399', [[1, 2, 8, 2], [2, 4, 6, 2], [3, 6, 4, 2]]),
  },
  {
    id: 'slipstream',
    rarity: 'common',
    tags: ['mobility'],
    maxStacks: 3,
    title: 'SLIPSTREAM',
    category: 'MOBILITY',
    description: 'Barrel-roll cooldown -15% per stack',
    accentColor: '#7dd3fc',
    icon: pxIcon('#7dd3fc', [[1, 2, 5, 1], [2, 4, 6, 1], [1, 6, 5, 1], [3, 8, 4, 1]]),
  },
  {
    id: 'lock_battery',
    rarity: 'common',
    tags: ['missile'],
    maxStacks: 3,
    title: 'LOCK BATTERY',
    category: 'OFFENSE',
    description: 'Missile relaunch cooldown -20% per stack',
    accentColor: '#67e8f9',
    icon: pxIcon('#67e8f9', [[2, 2, 2, 6], [6, 2, 2, 6], [1, 8, 8, 1], [4, 4, 2, 2]]),
  },
];

export const BUFF_CATALOG: readonly BuffDefinition[] = BUFF_CATALOG_RAW.map((b) => ({ ...b, kind: 'buff' as const }));

export const BUFF_BY_ID: Record<BuffId, BuffDefinition> = Object.fromEntries(
  BUFF_CATALOG.map((b) => [b.id, b])
) as Record<BuffId, BuffDefinition>;

export interface SynergyDefinition {
  id: string;
  name: string;
  description: string;
  requirements: readonly { tag: BuffTag; count: number }[];
}

/** Tag-count synergies (director only). Effects are wired into the synergy modifier fields. */
export const SYNERGY_CATALOG: readonly SynergyDefinition[] = [
  {
    id: 'missile_barrage',
    name: 'Missile Barrage',
    description: 'First missile hit after each launch crits for 2x damage',
    requirements: [{ tag: 'missile', count: 3 }],
  },
  {
    id: 'cannon_focus',
    name: 'Cannon Focus',
    description: '+15% all weapon damage',
    requirements: [{ tag: 'cannon', count: 3 }],
  },
  {
    id: 'mobility_dancer',
    name: 'Mobility Dancer',
    description: 'Barrel-roll cooldown -30%',
    requirements: [{ tag: 'mobility', count: 3 }],
  },
  {
    id: 'drone_emp_link',
    name: 'Drone EMP Link',
    description: 'Wingman drones detonate incoming missiles around you',
    requirements: [
      { tag: 'drone', count: 1 },
      { tag: 'emp', count: 1 },
    ],
  },
];

export interface SynergyProgress {
  synergy: SynergyDefinition;
  active: boolean;
  /** Stacks still needed across all requirements (0 when active). */
  missing: number;
  /** True when picking one more specific buff would activate it now. */
  unlocksWith?: BuffId;
}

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
