import React from 'react';
import { PRACTICE_STEPS, usePracticeStore } from '../store/practiceStore';

interface PracticeOverlayProps {
  onExitMenu: () => void;
  onStartFreeFlight: () => void;
}

export const PracticeOverlay: React.FC<PracticeOverlayProps> = ({
  onExitMenu,
  onStartFreeFlight,
}) => {
  const active = usePracticeStore((s) => s.active);
  const stepIndex = usePracticeStore((s) => s.stepIndex);
  const phase = usePracticeStore((s) => s.phase);
  const stepCompleted = usePracticeStore((s) => s.stepCompleted);
  const progress = usePracticeStore((s) => s.progress);
  const progressLabel = usePracticeStore((s) => s.progressLabel);
  const beginStep = usePracticeStore((s) => s.beginStep);
  const nextStep = usePracticeStore((s) => s.nextStep);
  const skipStep = usePracticeStore((s) => s.skipStep);

  if (!active) return null;

  const step = PRACTICE_STEPS[stepIndex];
  const isLastStep = stepIndex + 1 >= PRACTICE_STEPS.length;

  if (phase === 'finished') {
    return (
      <div className="absolute inset-0 z-40 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4 pointer-events-auto">
        <div className="w-full max-w-md rounded-xl border-2 border-teal-300/75 bg-slate-900/95 p-6 shadow-2xl flex flex-col gap-4 text-center">
          <div className="text-xs font-bold tracking-[0.18em] text-teal-300">
            PRACTICE COMPLETE // ALL {PRACTICE_STEPS.length} STEPS
          </div>
          <h2 className="text-xl font-extrabold text-white tracking-wide">
            Semua Kontrol Dikuasai!
          </h2>
          <p className="text-xs leading-relaxed text-slate-300">
            Kamu siap bertempur di mode offline maupun multiplayer arena.
          </p>
          <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
            <button
              type="button"
              onClick={(e) => {
                e.currentTarget.blur();
                onStartFreeFlight();
              }}
              className="flex-1 min-h-11 px-4 py-2 rounded-md border border-teal-300 bg-teal-700 hover:bg-teal-600 text-xs font-bold tracking-wider text-cyan-50 cursor-pointer transition"
            >
              Mulai Training Deck
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.currentTarget.blur();
                onExitMenu();
              }}
              className="flex-1 min-h-11 px-4 py-2 rounded-md border border-slate-500/60 bg-slate-800 hover:bg-slate-700 text-xs font-bold tracking-wider text-slate-200 cursor-pointer transition"
            >
              Kembali ke Menu
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (phase === 'intro' && step) {
    const enemyBadge =
      step.enemyCount === 0
        ? 'Area Aman · Tanpa Musuh'
        : step.enemiesCanFire
          ? 'Latihan Menghindar · Musuh Menembak Rudal'
          : 'Target Latihan · Musuh Tidak Menembak';

    return (
      <div className="absolute inset-0 z-40 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4 pointer-events-auto">
        <div className="w-full max-w-lg rounded-xl border-2 border-teal-300/70 bg-slate-900/95 p-5 sm:p-6 shadow-2xl flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-bold tracking-[0.14em] text-teal-300">
              PRACTICE // STEP {stepIndex + 1} / {PRACTICE_STEPS.length} (PAUSED)
            </span>
            <span className="px-2 py-0.5 rounded-full border border-slate-600 bg-slate-800 text-[10px] text-slate-300">
              {enemyBadge}
            </span>
          </div>

          <div>
            <h2 className="text-lg sm:text-xl font-extrabold text-white tracking-wide">
              {step.title}
            </h2>
            <p className="mt-1.5 text-xs sm:text-[13px] leading-relaxed text-slate-300">
              {step.description}
            </p>
          </div>

          <div className="rounded-lg border border-teal-400/30 bg-slate-950/70 p-3 flex flex-col gap-2">
            <div className="text-[11px] font-bold tracking-wider text-teal-200">
              KONTROL &amp; TARGET
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {step.keys.map((k) => (
                <kbd
                  key={k}
                  className="px-2.5 py-1 rounded border border-slate-500/70 bg-slate-800 text-xs font-bold text-teal-200 shadow-xs"
                >
                  {k}
                </kbd>
              ))}
              <span className="text-xs text-slate-300 ml-1">{step.objective}</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <button
              type="button"
              onClick={(e) => {
                e.currentTarget.blur();
                onExitMenu();
              }}
              className="min-h-10 px-3 py-1.5 rounded-md border border-slate-600 bg-slate-800/80 hover:bg-slate-700 text-xs text-slate-300 cursor-pointer transition"
            >
              Keluar
            </button>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={(e) => {
                  e.currentTarget.blur();
                  skipStep();
                }}
                className="min-h-10 px-3.5 py-1.5 rounded-md border border-slate-500/70 bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200 cursor-pointer transition"
              >
                Skip Step [Tab]
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.currentTarget.blur();
                  beginStep();
                }}
                className="min-h-10 px-4 py-1.5 rounded-md border border-teal-300 bg-teal-700 hover:bg-teal-600 text-xs font-bold tracking-wider text-cyan-50 cursor-pointer transition"
              >
                Mulai Latihan [Enter]
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (!step) return null;

  return (
    <div className="absolute top-3 left-1/2 -translate-x-1/2 z-35 w-[min(92vw,440px)] pointer-events-auto">
      <div
        className={`rounded-lg border px-3.5 py-2.5 shadow-xl backdrop-blur-xs flex flex-col gap-2 transition-colors ${
          stepCompleted
            ? 'border-emerald-400 bg-emerald-950/90 text-emerald-50'
            : 'border-teal-300/60 bg-slate-900/90 text-slate-100'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[10px] font-bold tracking-[0.12em] text-teal-300">
              STEP {stepIndex + 1}/{PRACTICE_STEPS.length} · {step.title.toUpperCase()}
            </div>
            <div className="text-xs font-semibold truncate mt-0.5">
              {progressLabel || step.objective}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {stepCompleted ? (
              <button
                type="button"
                onClick={(e) => {
                  e.currentTarget.blur();
                  nextStep();
                }}
                className="min-h-8 px-3 py-1 rounded border border-emerald-300 bg-emerald-600 hover:bg-emerald-500 text-[11px] font-bold tracking-wider text-white cursor-pointer transition"
              >
                {isLastStep ? 'Selesai → [Enter]' : 'Next Step → [Enter]'}
              </button>
            ) : (
              <button
                type="button"
                onClick={(e) => {
                  e.currentTarget.blur();
                  skipStep();
                }}
                className="min-h-8 px-2.5 py-1 rounded border border-slate-500/60 bg-slate-800/90 hover:border-teal-300 text-[11px] font-semibold text-slate-200 cursor-pointer transition"
              >
                Skip →
              </button>
            )}
          </div>
        </div>

        <div className="w-full h-1.5 rounded-full bg-slate-950/80 overflow-hidden">
          <div
            className={`h-full transition-all duration-150 ${
              stepCompleted ? 'bg-emerald-400' : 'bg-teal-300'
            }`}
            style={{ width: `${Math.round(progress * 100)}%` }}
          />
        </div>
      </div>
    </div>
  );
};
