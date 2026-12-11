import React from 'react';
import { useGameStore } from '../store/gameStore';

interface GameOverModalProps {
  onRetry: () => void;
  onMenu: () => void;
}

export const GameOverModal: React.FC<GameOverModalProps> = ({ onRetry, onMenu }) => {
  const gameOver = useGameStore((s) => s.gameOver);
  const closeGameOver = useGameStore((s) => s.closeGameOver);

  if (!gameOver.open) return null;

  const totalSec = Math.max(0, Math.floor(gameOver.elapsedSec));
  const mm = String(Math.floor(totalSec / 60)).padStart(2, '0');
  const ss = String(totalSec % 60).padStart(2, '0');

  const victory = Boolean(gameOver.victory);

  return (
    <div
      id="gameover-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-label={victory ? 'Run Complete' : 'Game Over'}
    >
      <div
        className={`w-full max-w-sm border-2 ${victory ? 'border-amber-400/90' : 'border-red-500/80'} bg-slate-900/95 p-6 text-center shadow-2xl`}
      >
        <div className={`text-2xl font-bold tracking-[0.22em] ${victory ? 'text-amber-300' : 'text-red-400'}`}>
          {victory ? 'RUN COMPLETE' : 'GAME OVER'}
        </div>
        <div className="mt-1 text-xs tracking-widest text-slate-400">
          {victory ? 'ALL SECTORS CLEARED' : 'AIRCRAFT DESTROYED'}
        </div>
        {gameOver.characterUnlocked && (
          <div className="mt-3 border border-emerald-400/70 bg-emerald-400/10 px-3 py-2 text-xs font-bold tracking-[0.18em] text-emerald-300">
            MECH TROOPER UNLOCKED
            <div className="mt-0.5 text-[10px] font-normal tracking-widest text-emerald-200/80">
              Pick it in the main menu under CHARACTER
            </div>
          </div>
        )}

        <div className="mt-5 grid grid-cols-4 gap-2 border-y border-slate-700/70 py-3 text-xs">
          <div>
            <div className="text-slate-400 tracking-wider">LEVEL</div>
            <div className="mt-0.5 text-base font-bold text-sky-300">{gameOver.level}</div>
          </div>
          <div>
            <div className="text-slate-400 tracking-wider">KILLS</div>
            <div className="mt-0.5 text-base font-bold text-amber-300">{gameOver.kills}</div>
          </div>
          <div>
            <div className="text-slate-400 tracking-wider">TIME</div>
            <div className="mt-0.5 text-base font-bold text-emerald-300">
              {mm}:{ss}
            </div>
          </div>
          <div>
            <div className="text-slate-400 tracking-wider">DEATHS</div>
            <div className="mt-0.5 text-base font-bold text-red-300">{gameOver.deaths ?? 0}</div>
          </div>
        </div>

        <div className="mt-5 flex gap-3 justify-center">
          <button
            type="button"
            className="px-5 py-2 text-xs font-bold tracking-[0.16em] bg-sky-500 hover:bg-sky-400 text-slate-950 transition-colors cursor-pointer"
            onClick={() => {
              closeGameOver();
              onRetry();
            }}
          >
            {victory ? 'PLAY AGAIN' : 'RETRY'}
          </button>
          <button
            type="button"
            className="px-5 py-2 text-xs font-bold tracking-[0.16em] border border-slate-500 hover:border-slate-300 text-slate-200 transition-colors cursor-pointer"
            onClick={() => {
              closeGameOver();
              onMenu();
            }}
          >
            MENU
          </button>
        </div>
      </div>
    </div>
  );
};
