import { create } from 'zustand';

export type PracticeStepId =
  | 'movement'
  | 'speed'
  | 'camera'
  | 'laser'
  | 'missile'
  | 'rear'
  | 'evade';

export interface PracticeStepDef {
  id: PracticeStepId;
  title: string;
  description: string;
  objective: string;
  keys: readonly string[];
  enemyCount: number;
  enemiesCanFire: boolean;
}

export const PRACTICE_STEPS: readonly PracticeStepDef[] = [
  {
    id: 'movement',
    title: 'Flight Movement',
    description: 'Kendalikan arah pesawat untuk berbelok kiri/kanan dan menanjak/menukik.',
    objective: 'Belok kiri/kanan (A/D) dan pitch naik/turun (W/S)',
    keys: ['W', 'A', 'S', 'D'],
    enemyCount: 0,
    enemiesCanFire: false,
  },
  {
    id: 'speed',
    title: 'Boost & Airbrake',
    description: 'Gunakan afterburner untuk kecepatan penuh dan airbrake untuk memperlambat pesawat.',
    objective: 'Aktifkan Boost (Shift) dan Airbrake (B)',
    keys: ['Shift', 'B'],
    enemyCount: 0,
    enemiesCanFire: false,
  },
  {
    id: 'camera',
    title: 'Camera Perspectives',
    description: 'Ganti sudut pandang kamera antara Chase, Cockpit, dan Overhead.',
    objective: 'Tekan tombol C untuk mengganti mode kamera',
    keys: ['C'],
    enemyCount: 0,
    enemiesCanFire: false,
  },
  {
    id: 'laser',
    title: 'Laser Cannon & Overheat',
    description: 'Tahan Space untuk menembak laser. Perhatikan bar energi LSR—jika habis 0% akan Overheat dan harus menunggu 100%.',
    objective: 'Tembakkan laser minimal 5 kali',
    keys: ['Space'],
    enemyCount: 3,
    enemiesCanFire: false,
  },
  {
    id: 'missile',
    title: 'Lock-On & Homing Missile',
    description: 'Arahkan moncong pesawat ke target sampai muncul TARGET LOCKED!, lalu tekan F atau R untuk meluncurkan rudal.',
    objective: 'Kunci target dan luncurkan rudal dengan F / R',
    keys: ['F', 'R'],
    enemyCount: 3,
    enemiesCanFire: false,
  },
  {
    id: 'rear',
    title: 'Rear Counter-Missile',
    description: 'Luncurkan rudal belakang untuk mencegat rudal musuh yang mengejar dari belakang.',
    objective: 'Tekan Z untuk menembakkan rudal belakang',
    keys: ['Z'],
    enemyCount: 3,
    enemiesCanFire: false,
  },
  {
    id: 'evade',
    title: 'Barrel Roll Evade',
    description: 'Musuh akan menembakkan rudal ke arahmu! Tunggu indikator EVADE NOW lalu tekan X untuk menghindar. Tekan di saat ring menyala emas untuk PERFECT EVADE dan slow-mo.',
    objective: 'Lakukan barrel roll dengan X saat rudal datang, sedekat mungkin dengan dampak',
    keys: ['X'],
    enemyCount: 3,
    enemiesCanFire: true,
  },
];

export type PracticePhase = 'intro' | 'active' | 'finished';

interface PracticeStoreState {
  active: boolean;
  stepIndex: number;
  phase: PracticePhase;
  stepCompleted: boolean;
  progress: number;
  progressLabel: string;
  startPractice: () => void;
  beginStep: () => void;
  setProgress: (progress: number, progressLabel: string) => void;
  markStepCompleted: (progressLabel?: string) => void;
  nextStep: () => void;
  skipStep: () => void;
  stopPractice: () => void;
}

export const usePracticeStore = create<PracticeStoreState>((set, get) => ({
  active: false,
  stepIndex: 0,
  phase: 'intro',
  stepCompleted: false,
  progress: 0,
  progressLabel: '',

  startPractice: () =>
    set({
      active: true,
      stepIndex: 0,
      phase: 'intro',
      stepCompleted: false,
      progress: 0,
      progressLabel: '',
    }),

  beginStep: () =>
    set({
      phase: 'active',
    }),

  setProgress: (progress, progressLabel) =>
    set({
      progress: Math.max(0, Math.min(1, progress)),
      progressLabel,
    }),

  markStepCompleted: (progressLabel) =>
    set((s) => ({
      stepCompleted: true,
      progress: 1,
      progressLabel: progressLabel ?? s.progressLabel,
    })),

  nextStep: () => {
    const { stepIndex } = get();
    if (stepIndex + 1 < PRACTICE_STEPS.length) {
      set({
        stepIndex: stepIndex + 1,
        phase: 'intro',
        stepCompleted: false,
        progress: 0,
        progressLabel: '',
      });
    } else {
      set({
        phase: 'finished',
        stepCompleted: true,
        progress: 1,
      });
    }
  },

  skipStep: () => {
    get().nextStep();
  },

  stopPractice: () =>
    set({
      active: false,
      stepIndex: 0,
      phase: 'intro',
      stepCompleted: false,
      progress: 0,
      progressLabel: '',
    }),
}));
