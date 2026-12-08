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
      { kind: 'interceptor', count: 4 },
      { kind: 'striker', count: 2 },
    ],
  },
  {
    id: 3,
    name: 'Laser Alley',
    mission: { type: 'eliminate', count: 8 },
    roster: [
      { kind: 'interceptor', count: 4 },
      { kind: 'striker', count: 2 },
      { kind: 'laser_gunner', count: 1 },
      { kind: 'warder', count: 1 },
    ],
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
    ],
  },
  {
    id: 6,
    name: 'Shield Wall',
    mission: { type: 'eliminate', count: 10 },
    roster: [
      { kind: 'aegis', count: 2 },
      { kind: 'striker', count: 4 },
      { kind: 'laser_gunner', count: 2 },
      { kind: 'warder', count: 2 },
    ],
  },
  {
    id: 7,
    name: 'BOSS: Carrier',
    mission: { type: 'boss', boss: 'carrier' },
    roster: [{ kind: 'drone', count: 2 }],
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

export function getLevelDef(level: number): LevelDef {
  const found = LEVEL_DEFS.find((d) => d.id === level);
  if (found) return found;
  return {
    id: level,
    name: `Sector ${level}`,
    mission: { type: 'eliminate', count: 4 + level * 2 },
  };
}
