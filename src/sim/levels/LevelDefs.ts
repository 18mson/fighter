import type { LevelDef } from './MissionTypes';

export const LEVEL_DEFS: readonly LevelDef[] = [
  {
    id: 1,
    name: 'First Contact',
    mission: { type: 'eliminate', count: 4 },
    roster: [{ kind: 'interceptor', count: 4 }],
  },
  {
    id: 2,
    name: 'Wolf Pack',
    mission: { type: 'eliminate', count: 6 },
    roster: [
      { kind: 'interceptor', count: 3 },
      { kind: 'striker', count: 2 },
      { kind: 'weaver', count: 1 },
    ],
    objectiveHint: 'Weaver (ungu) menembakkan rudal tunggal yang sangat mudah berbelok. Rudalnya lambat, evade lebih awal dari biasanya.',
  },
  {
    id: 3,
    name: 'Laser Alley',
    mission: { type: 'eliminate', count: 8 },
    roster: [
      { kind: 'interceptor', count: 4 },
      { kind: 'striker', count: 1 },
      { kind: 'weaver', count: 1 },
      { kind: 'laser_gunner', count: 1 },
      { kind: 'warder', count: 1 },
    ],
    objectiveHint: 'RUDAL: pecahkan perisai Warder. Setelah gelembung biru padam, habisi dengan laser.',
  },
  {
    id: 4,
    name: 'BOSS: Bulwark',
    mission: { type: 'boss', boss: 'bulwark' },
    roster: [],
  },
  {
    id: 5,
    name: 'Hunters',
    mission: { type: 'priority', kind: 'lancer', count: 3 },
    roster: [
      { kind: 'lancer', count: 3 },
      { kind: 'interceptor', count: 3 },
      { kind: 'warder', count: 1 },
      { kind: 'gunship', count: 1 },
    ],
    objectiveHint: 'Warder ikut menjaga area: pecahkan perisainya dengan rudal, lalu habisi dengan laser. Gunship hijau besar menembakkan fan cannon lebar, serang dari samping.',
  },
  {
    id: 6,
    name: 'Shield Wall',
    mission: { type: 'eliminate', count: 10 },
    roster: [
      { kind: 'aegis', count: 2 },
      { kind: 'striker', count: 3 },
      { kind: 'laser_gunner', count: 2 },
      { kind: 'warder', count: 2 },
      { kind: 'gunship', count: 1 },
    ],
    objectiveHint: 'Ada dua Warder. Gunakan rudal untuk membuka perisai mereka, lalu lanjutkan dengan laser.',
  },
  {
    id: 7,
    name: 'BOSS: Carrier',
    mission: { type: 'boss', boss: 'carrier' },
    roster: [{ kind: 'drone', count: 2 }],
    objectiveHint: 'Carrier kebal selama drone pelindung masih hidup. Hancurkan semua drone pelindung, lalu serang Carrier.',
  },
  {
    id: 8,
    name: 'Crossfire',
    mission: { type: 'survive', seconds: 75 },
    roster: [
      { kind: 'interceptor', count: 2 },
      { kind: 'striker', count: 2 },
      { kind: 'drone', count: 3 },
    ],
    appendRoster: [
      { kind: 'striker', count: 1 },
      { kind: 'drone', count: 2 },
      { kind: 'laser_gunner', count: 1 },
      { kind: 'weaver', count: 1 },
    ],
  },
  {
    id: 9,
    name: 'BOSS: Specter',
    mission: { type: 'boss', boss: 'specter' },
    roster: [{ kind: 'laser_gunner', count: 2 }],
  },
  {
    id: 10,
    name: 'BOSS FINAL: Iron Man',
    mission: { type: 'boss', boss: 'final' },
    roster: [],
  },
];

/** Variant levels drawn into early/mid/late slots (Fase 2). Ids do not equal slots. */
export const LEVEL_VARIANTS: readonly LevelDef[] = [
  {
    id: 11,
    name: 'Crosswind',
    mission: { type: 'eliminate', count: 5 },
    roster: [
      { kind: 'striker', count: 2 },
      { kind: 'weaver', count: 1 },
      { kind: 'interceptor', count: 2 },
    ],
    objectiveHint: 'Striker bergerak cepat dan menyerang dari samping. Weaver terbang tidak beraturan dan rudalnya menyesuaikan belokanmu, tembak jatuh keduanya dengan cannon.',
  },
  {
    id: 12,
    name: 'Picket Line',
    mission: { type: 'priority', kind: 'interceptor', count: 4 },
    roster: [
      { kind: 'interceptor', count: 4 },
      { kind: 'warder', count: 1 },
    ],
    objectiveHint: 'Incar interceptor-nya. Warder di belakang hanya bisa dibuka perisainya dengan rudal.',
  },
  {
    id: 13,
    name: 'Aegis Screen',
    mission: { type: 'eliminate', count: 8 },
    roster: [
      { kind: 'aegis', count: 2 },
      { kind: 'warder', count: 1 },
      { kind: 'interceptor', count: 3 },
      { kind: 'striker', count: 2 },
    ],
    objectiveHint: 'Perisai Aegis lebih kuat terhadap rudal — tembak dengan laser/cannon untuk membukanya.',
  },
  {
    id: 14,
    name: 'Refuel Run',
    mission: { type: 'survive', seconds: 60 },
    roster: [
      { kind: 'interceptor', count: 3 },
      { kind: 'drone', count: 2 },
      { kind: 'weaver', count: 1 },
    ],
    appendRoster: [
      { kind: 'interceptor', count: 2 },
      { kind: 'drone', count: 1 },
    ],
  },
  {
    id: 15,
    name: 'Emberstorm',
    mission: { type: 'survive', seconds: 60 },
    roster: [
      { kind: 'striker', count: 2 },
      { kind: 'drone', count: 2 },
      { kind: 'weaver', count: 1 },
      { kind: 'laser_gunner', count: 1 },
    ],
    appendRoster: [
      { kind: 'laser_gunner', count: 2 },
      { kind: 'drone', count: 2 },
      { kind: 'gunship', count: 1 },
    ],
  },
];

export const ALL_LEVEL_DEFS: readonly LevelDef[] = [...LEVEL_DEFS, ...LEVEL_VARIANTS];

/** Slots 1-3 are sampled (distinct) from this pool; canonical defs are ids 1/2/3. */
export const LEVEL_POOL_EARLY: readonly LevelDef[] = [
  LEVEL_DEFS[0],
  LEVEL_DEFS[1],
  LEVEL_DEFS[2],
  LEVEL_VARIANTS[0],
  LEVEL_VARIANTS[1],
];
/** Slots 5-6 are sampled (distinct) from this pool; canonical defs are ids 5/6. */
export const LEVEL_POOL_MID: readonly LevelDef[] = [
  LEVEL_DEFS[4],
  LEVEL_DEFS[5],
  LEVEL_VARIANTS[2],
  LEVEL_VARIANTS[3],
];
/** Slot 8 is sampled from this pool; canonical def is id 8. */
export const LEVEL_POOL_LATE: readonly LevelDef[] = [LEVEL_DEFS[7], LEVEL_VARIANTS[4]];

/** Boss anchors never move: slot 4 Bulwark, 7 Carrier, 9 Specter, 10 Iron Man. */
export const BOSS_ANCHOR_BY_SLOT: Readonly<Record<number, LevelDef>> = {
  4: LEVEL_DEFS[3],
  7: LEVEL_DEFS[6],
  9: LEVEL_DEFS[8],
  10: LEVEL_DEFS[9],
};

/** Looks a def up by its identity `id` (not by run slot). Falls back to a generic sector def. */
export function getLevelDefById(id: number): LevelDef {
  const found = ALL_LEVEL_DEFS.find((d) => d.id === id);
  if (found) return found;
  return {
    id,
    name: `Sector ${id}`,
    mission: { type: 'eliminate', count: 4 + id * 2 },
  };
}

/** @deprecated Use getLevelDefById — the argument is a def id, not a run slot. */
export function getLevelDef(level: number): LevelDef {
  return getLevelDefById(level);
}
