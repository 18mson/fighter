import { CRT_GLASS, GLOBE_QUAD, DISPLAY_SCREEN, ENTER, JOIN_LABEL, KEYPAD, PED_PLATE, STATUS } from './geometry';
import type { Quad } from './homography';

/** Reference stage. Every coordinate in this file lives in this fixed 1372×784 space. */
export const STAGE_W = 1372;
export const STAGE_H = 784;

export type PanelId =
  | 'title' | 'profileLabel' | 'profile' | 'hostLabel' | 'host'
  | 'settingsLabel' | 'settings' | 'roomsLabel' | 'rooms' | 'refresh' | 'globe'
  | 'joinLabel' | 'joinDisplay' | 'keypad' | 'enter' | 'offlineLabel' | 'offline' | 'status';

export interface PanelDef {
  id: PanelId;
  /** Native (unwarped) size in px; content is laid out at this size, then warped onto `quad`. */
  w: number;
  h: number;
  quad: Quad;
}

const q = (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number): Quad =>
  [{ x: a, y: b }, { x: c, y: d }, { x: e, y: f }, { x: g, y: h }];

/** Default quads measured from the reference artwork (TL, TR, BR, BL). Tune with the calibration tool (F2). */
export const DEFAULT_PANELS: PanelDef[] = [
  { id: 'title', w: 710, h: 104, quad: q(213, 32, 922, 48, 920, 134, 222, 141) },
  { id: 'profileLabel', w: 230, h: 30, quad: q(120, 255, 346, 262, 346, 288, 121, 282) },
  { id: 'profile', w: 168, h: 130, quad: CRT_GLASS },
  { id: 'hostLabel', w: 130, h: 26, quad: q(498, 238, 628, 236, 628, 262, 498, 264) },
  { id: 'host', w: 392, h: 206, quad: q(366, 262, 746, 257, 758, 418, 386, 468) },
  { id: 'settingsLabel', w: 170, h: 28, quad: q(828, 156, 988, 158, 988, 184, 828, 182) },
  { id: 'settings', w: 214, h: 226, quad: q(797, 187, 1011, 183, 1001, 396, 804, 408) },
  { id: 'roomsLabel', w: 200, h: 26, quad: q(806, 398, 1002, 394, 1002, 420, 806, 424) },
  { id: 'rooms', w: 196, h: 98, quad: q(791, 440, 932, 436, 930, 500, 792, 506) },
  { id: 'refresh', w: 112, h: 38, quad: q(925, 440, 1038, 428, 1038, 462, 928, 472) },
  { id: 'globe', w: 140, h: 140, quad: GLOBE_QUAD },
  { id: 'joinLabel', w: 190, h: 34, quad: JOIN_LABEL },
  { id: 'joinDisplay', w: 296, h: 62, quad: DISPLAY_SCREEN },
  { id: 'keypad', w: 150, h: 170, quad: KEYPAD },
  { id: 'enter', w: 166, h: 78, quad: ENTER },
  { id: 'offlineLabel', w: 160, h: 28, quad: q(1092, 476, 1250, 480, 1250, 504, 1092, 502) },
  { id: 'offline', w: 196, h: 90, quad: PED_PLATE },
  { id: 'status', w: 600, h: 24, quad: STATUS },
];

const KEY = 'fm-layout-v2';

export function loadPanels(): PanelDef[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULT_PANELS.map(clone);
    const over = JSON.parse(raw) as Partial<Record<PanelId, Quad>>;
    return DEFAULT_PANELS.map((p) => ({ ...clone(p), quad: over[p.id] ?? p.quad }));
  } catch {
    return DEFAULT_PANELS.map(clone);
  }
}

export function savePanels(panels: PanelDef[]): void {
  const out: Partial<Record<PanelId, Quad>> = {};
  for (const p of panels) out[p.id] = p.quad;
  try { localStorage.setItem(KEY, JSON.stringify(out)); } catch { /* storage disabled */ }
}

export function resetPanels(): void {
  try { localStorage.removeItem(KEY); } catch { /* storage disabled */ }
}

const clone = (p: PanelDef): PanelDef => ({ ...p, quad: p.quad.map((pt) => ({ ...pt })) as Quad });

/** Colour tokens sampled from the reference. */
export const TOKENS = {
  holoCyan: '#8ffff0',
  holoCyanDim: '#4fd5c4',
  holoFill: 'rgba(14,62,64,0.62)',
  holoFillDeep: 'rgba(8,38,42,0.78)',
  metal: '#5d6258',
  metalDark: '#3b3f3a',
  metalLight: '#8a8d7c',
  sunset: '#e8734f',
  warn: '#ff8e7e',
} as const;
