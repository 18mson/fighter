import React from 'react';
import { useGameStore } from '../store/gameStore';
import { BUFF_BY_ID } from '../core/RoguelikeManager';

interface GameOverModalProps {
  onRetry: () => void;
  /** Director runs: restart with a fresh seed (null) or replay this run's seed. */
  onRetryWithSeed?: (runSeed: number | null) => void;
  onMenu: () => void;
}

export const GameOverModal: React.FC<GameOverModalProps> = ({ onRetry, onRetryWithSeed, onMenu }) => {
  const gameOver = useGameStore((s) => s.gameOver);
  const closeGameOver = useGameStore((s) => s.closeGameOver);
  const [copied, setCopied] = React.useState(false);

  if (!gameOver.open) return null;
  const summary = gameOver.summary;

  const copySeed = async () => {
    if (!summary) return;
    try {
      await navigator.clipboard.writeText(String(summary.runSeed));
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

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
        className={`w-full ${summary ? 'max-w-md max-h-[92vh] overflow-y-auto' : 'max-w-sm'} border-2 ${victory ? 'border-amber-400/90' : 'border-red-500/80'} bg-slate-900/95 p-6 text-center shadow-2xl`}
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

        {summary && (
          <div className="mt-4 text-left text-xs">
            <div className="flex items-center justify-between border border-cyan-400/40 bg-cyan-950/40 px-3 py-2">
              <span className="tracking-widest text-cyan-200">
                SEED <span className="font-bold text-white">{summary.runSeed}</span>
              </span>
              <button
                type="button"
                onClick={() => void copySeed()}
                className="px-2 py-1 text-[10px] font-bold tracking-widest border border-cyan-300/60 text-cyan-100 hover:bg-cyan-400/20 cursor-pointer"
              >
                {copied ? 'COPIED' : 'COPY SEED'}
              </button>
            </div>

            <div className="mt-2 grid grid-cols-2 gap-2">
              <div className="border border-slate-700/70 px-2 py-1.5">
                <span className="text-slate-400 tracking-wider">DAMAGE TAKEN </span>
                <span className="font-bold text-red-300">{summary.damageTaken}</span>
              </div>
              <div className="border border-slate-700/70 px-2 py-1.5">
                <span className="text-slate-400 tracking-wider">SECTOR </span>
                <span className="font-bold text-sky-200">{summary.levelName}</span>
              </div>
            </div>
            {summary.deathCause && (
              <div className="mt-2 text-red-300 font-bold tracking-wide">{summary.deathCause}</div>
            )}

            {summary.buffs.length > 0 && (
              <div className="mt-3">
                <div className="text-slate-400 tracking-widest">BUILD</div>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {summary.buffs.map((b) => (
                    <span
                      key={b.id}
                      className="px-1.5 py-0.5 border border-slate-500/60 bg-slate-800/70 text-slate-100 font-bold"
                      style={{ color: BUFF_BY_ID[b.id]?.accentColor }}
                    >
                      {BUFF_BY_ID[b.id]?.title ?? b.id} x{b.stacks}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {summary.synergies.length > 0 && (
              <div className="mt-2 flex flex-col gap-0.5">
                {summary.synergies.map((name) => (
                  <div key={name} className="font-bold tracking-wide text-amber-300">
                    SYNERGY: {name.toUpperCase()}
                  </div>
                ))}
              </div>
            )}

            {summary.levels.length > 0 && (
              <div className="mt-3">
                <div className="text-slate-400 tracking-widest">LEVELS</div>
                <div className="mt-1 max-h-32 overflow-y-auto border border-slate-700/70 divide-y divide-slate-800">
                  {summary.levels.map((l) => (
                    <div key={l.slot} className="flex justify-between gap-2 px-2 py-1 text-[11px]">
                      <span className="text-slate-200">
                        LV{l.slot} {l.levelName}
                      </span>
                      <span className="text-slate-400">
                        hull {l.hullEnd}/{l.maxHull} · dmg {l.damageTaken}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        <div className="mt-5 flex gap-3 justify-center flex-wrap">
          {summary && onRetryWithSeed ? (
            <>
              <button
                type="button"
                className="px-4 py-2 text-xs font-bold tracking-[0.14em] bg-sky-500 hover:bg-sky-400 text-slate-950 transition-colors cursor-pointer"
                onClick={() => {
                  closeGameOver();
                  onRetryWithSeed(null);
                }}
              >
                RUN LAGI (SEED BARU)
              </button>
              <button
                type="button"
                className="px-4 py-2 text-xs font-bold tracking-[0.14em] border border-cyan-300/70 hover:bg-cyan-400/20 text-cyan-100 transition-colors cursor-pointer"
                onClick={() => {
                  closeGameOver();
                  onRetryWithSeed(summary.runSeed);
                }}
              >
                ULANG SEED INI
              </button>
            </>
          ) : (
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
          )}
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
