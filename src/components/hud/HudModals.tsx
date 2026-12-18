import React from 'react';
import { BUFF_BY_ID, type BuffId, type SynergyDefinition } from '../../core/RoguelikeManager';
import { useGameStore } from '../../store/gameStore';
import { copySeedWithFallback } from '../../ui/copySeed';

export interface PauseModalProps {
  directorMode: boolean;
  runSeed?: number;
  buffCounts: Map<BuffId, number>;
  activeSynergies: readonly SynergyDefinition[];
  onResume: () => void;
  onOpenControls: () => void;
}

export const PauseModal: React.FC<PauseModalProps> = ({
  directorMode,
  runSeed,
  buffCounts,
  activeSynergies,
  onResume,
  onOpenControls,
}) => (
  <div className="absolute inset-0 flex items-center justify-center bg-black/45" aria-label="Paused">
    <div className="px-6 py-4 bg-slate-900/95 border-2 border-cyan-300 text-center">
      <div className="font-bold tracking-[0.3em] text-cyan-200 text-lg">PAUSED</div>
      <div className="text-[11px] tracking-widest text-slate-300 mt-1">PRESS ESC TO RESUME</div>
      {directorMode && runSeed !== undefined && (
        <div className="mt-2 flex items-center justify-center gap-2 text-[11px] tracking-widest text-cyan-200">
          <span>
            RUN SEED <span className="font-bold text-white">{runSeed}</span>
          </span>
          <button
            type="button"
            className="hud-btn pointer-events-auto"
            aria-label="Copy run seed"
            onClick={() => {
              void copySeedWithFallback(runSeed);
            }}
          >
            COPY
          </button>
        </div>
      )}
      {buffCounts.size > 0 && (
        <div className="mt-3 max-w-xs text-left" aria-label="Current build">
          <div className="text-[9px] font-bold tracking-[0.22em] text-slate-400">BUILD</div>
          <div className="mt-1 flex flex-col gap-0.5">
            {Array.from(buffCounts.entries()).map(([id, count]) => {
              const def = BUFF_BY_ID[id];
              if (!def) return null;
              return (
                <div key={id} className="flex items-center justify-between gap-3 text-[11px] text-slate-200">
                  <span style={{ color: def.accentColor }}>{def.title}</span>
                  <span className="text-slate-400">
                    x{count}/{def.maxStacks}
                  </span>
                </div>
              );
            })}
          </div>
          {activeSynergies.length > 0 && (
            <div className="mt-2 flex flex-col gap-0.5">
              {activeSynergies.map((s) => (
                <div key={s.id} className="text-[10px] font-bold tracking-wide text-amber-300">
                  SYNERGY: {s.name.toUpperCase()} — {s.description}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
      <div className="flex items-center justify-center gap-2 mt-3">
        <button
          type="button"
          className="hud-btn pointer-events-auto"
          onClick={onResume}
          aria-label="Resume"
        >
          RESUME
        </button>
        <button
          type="button"
          className="hud-btn pointer-events-auto"
          onClick={onOpenControls}
          aria-label="Controls"
        >
          CONTROLS
        </button>
      </div>
    </div>
  </div>
);

export const RerollConfirmModal: React.FC = () => (
  <div
    className="absolute inset-0 z-50 flex items-center justify-center bg-black/65 pointer-events-auto"
    role="alertdialog"
    aria-label="Confirm new run seed"
  >
    <div className="px-6 py-5 bg-slate-900/95 border-2 border-amber-400/80 text-center max-w-sm mx-4">
      <div className="font-bold tracking-[0.24em] text-amber-300 text-base">SEED BARU?</div>
      <div className="text-[11px] tracking-wide text-slate-300 mt-2 leading-relaxed">
        Run saat ini akan hilang dan run baru dimulai dengan seed acak baru.
      </div>
      <div className="flex items-center justify-center gap-2 mt-4">
        <button
          type="button"
          className="hud-btn pointer-events-auto"
          aria-label="Start new run with a new seed"
          onClick={() => useGameStore.getState().confirmReroll()}
        >
          SEED BARU
        </button>
        <button
          type="button"
          className="hud-btn pointer-events-auto"
          aria-label="Cancel reroll"
          onClick={() => useGameStore.getState().closeRerollConfirm()}
        >
          BATAL
        </button>
      </div>
      <div className="text-[10px] tracking-widest text-slate-500 mt-3">ENTER: SEED BARU · ESC: BATAL</div>
    </div>
  </div>
);
