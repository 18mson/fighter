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
  | 'reactive_armor';

export type BuffCategory = 'OFFENSE' | 'DEFENSE' | 'MOBILITY' | 'TACTICAL';

export interface BuffDefinition {
  id: BuffId;
  title: string;
  category: BuffCategory;
  description: string;
  accentColor: string;
  icon: string;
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
}

function pxIcon(color: string, rects: readonly [number, number, number, number][]): string {
  const body = rects
    .map(([x, y, w, h]) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${color}"/>`)
    .join('');
  return `<svg viewBox="0 0 10 10" width="14" height="14" shape-rendering="crispEdges" aria-hidden="true">${body}</svg>`;
}

export const BUFF_CATALOG: readonly BuffDefinition[] = [
  {
    id: 'rapid_cannons',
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
    title: 'TITANIUM HULL',
    category: 'DEFENSE',
    description: '+25 Max HP & heal +25 HP',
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
    title: 'FIELD REPAIR',
    category: 'DEFENSE',
    description: 'Restore +50 HP immediately',
    accentColor: '#4ade80',
    icon: pxIcon('#4ade80', [
      [4, 1, 2, 8],
      [1, 4, 8, 2],
    ]),
  },
  {
    id: 'extended_reflex',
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
    title: 'NANITE WEAVE',
    category: 'DEFENSE',
    description: '-1.5s regen delay, +2 HP/s, +15% regen cap',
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
    title: 'OVERDRIVE',
    category: 'MOBILITY',
    description: '+25% top speed and +50% boost regeneration',
    accentColor: '#fb923c',
    icon: pxIcon('#fb923c', [[4, 0, 2, 3], [2, 3, 6, 2], [1, 5, 8, 2], [3, 7, 4, 2]]),
  },
  {
    id: 'reactive_armor',
    title: 'REACTIVE ARMOR',
    category: 'DEFENSE',
    description: 'Reduces incoming damage by 15%; repeat picks raise it to 30%',
    accentColor: '#facc15',
    icon: pxIcon('#facc15', [[2, 1, 6, 2], [1, 3, 8, 4], [2, 7, 6, 2], [4, 3, 2, 4]]),
  },
];

export const BUFF_BY_ID: Record<BuffId, BuffDefinition> = Object.fromEntries(
  BUFF_CATALOG.map((b) => [b.id, b])
) as Record<BuffId, BuffDefinition>;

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
  };
}

export class RoguelikeManager {
  level = 1;
  killsInLevel = 0;
  readonly activeBuffs: BuffId[] = [];
  modifiers: PlayerModifiers = createDefaultModifiers();

  get killsRequired(): number {
    return 3 + this.level * 2;
  }

  resetRun(): void {
    this.level = 1;
    this.killsInLevel = 0;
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

  /** Deterministically draws 3 distinct buff cards for the current level & seed. */
  drawThreeBuffs(seed: number): [BuffDefinition, BuffDefinition, BuffDefinition] {
    const rng = new SeededRandom((seed ^ Math.imul(this.level + 17, 2654435761)) >>> 0);
    const pool = [...BUFF_CATALOG];
    for (let i = pool.length - 1; i > 0; i--) {
      const j = rng.int(0, i);
      const tmp = pool[i];
      pool[i] = pool[j];
      pool[j] = tmp;
    }
    return [pool[0], pool[1], pool[2]];
  }

  /** Applies a chosen buff and returns any immediate HP heal amount. */
  applyBuff(id: BuffId): number {
    this.activeBuffs.push(id);
    const m = this.modifiers;
    switch (id) {
      case 'rapid_cannons':
        m.cannonCooldownMul *= 0.78;
        return 0;
      case 'heavy_spread':
        m.spreadShot = true;
        return 0;
      case 'fast_lock':
        m.lockTimeMul *= 0.78;
        return 0;
      case 'reinforced_hull':
        m.maxHealth += 25;
        return 25;
      case 'emergency_repair':
        return 50;
      case 'extended_reflex':
        m.evadeWindowBonus += 0.1;
        m.evadeCooldownMul *= 0.8;
        return 0;
      case 'afterburner_core':
        m.speedMul *= 1.15;
        m.boostRegenMul *= 1.35;
        return 0;
      case 'emp_flare':
        if (m.empUnlocked) {
          m.empCooldown = Math.max(6, m.empCooldown - 3);
        } else {
          m.empUnlocked = true;
        }
        return 0;
      case 'nanite_weave':
        m.regenDelay = Math.max(2.5, m.regenDelay - 1.5);
        m.regenRate += 2;
        m.regenCapRatio = Math.min(1, m.regenCapRatio + 0.15);
        return 0;
      case 'wingman_drone':
        m.wingmanCount = Math.min(2, m.wingmanCount + 1);
        return 0;
      case 'overdrive':
        m.speedMul = Math.min(1.6, m.speedMul * 1.25);
        m.boostRegenMul = Math.min(2.3, m.boostRegenMul * 1.5);
        return 0;
      case 'reactive_armor':
        m.reactiveArmorReduction = Math.min(0.3, m.reactiveArmorReduction + 0.15);
        return 0;
    }
  }
}
