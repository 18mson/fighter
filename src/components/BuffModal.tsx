import React from 'react';
import { useGameStore } from '../store/gameStore';

export const BuffModal: React.FC = () => {
  const buffModal = useGameStore((s) => s.buffModal);
  const pickBuffIndex = useGameStore((s) => s.pickBuffIndex);

  if (!buffModal.open || !buffModal.cards) {
    return <div id="buff-overlay" className="hidden" />;
  }

  return (
    <div
      id="buff-overlay"
      className="absolute inset-0 z-40 bg-[#060b16]/85 backdrop-blur-xs flex flex-col items-center justify-center p-5 gap-4.5 pointer-events-auto"
    >
      <div className="text-center">
        <div className="text-[18px] font-extrabold tracking-[0.14em] text-teal-300 [text-shadow:0_0_12px_rgba(94,234,212,0.45)]">
          LEVEL {buffModal.levelCleared} CLEAR // SELECT UPGRADE
        </div>
        <div className="text-[11px] text-slate-400 mt-1 tracking-[0.08em]">
          CLICK A CARD OR PRESS [1] [2] [3]
        </div>
      </div>
      <div className="flex flex-wrap justify-center gap-3.5 max-w-[680px]">
        {buffModal.cards.map((card, idx) => (
          <button
            key={card.id}
            type="button"
            className="w-[196px] p-3.5 bg-slate-900/95 border-2 border-slate-400/35 text-slate-50 cursor-pointer text-left font-[inherit] transition-[transform,border-color,background-color] duration-110 hover:-translate-y-1 hover:bg-slate-800/98"
            style={{ '--card-accent': card.accentColor } as React.CSSProperties}
            onMouseEnter={(e) => {
              e.currentTarget.style.borderColor = card.accentColor;
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.borderColor = '';
            }}
            onClick={() => pickBuffIndex(idx)}
          >
            <div className="flex justify-between items-center mb-2 text-[10px] tracking-[0.1em]">
              <span
                className="inline-flex items-center gap-1.5 font-bold"
                style={{ color: card.accentColor }}
              >
                <span
                  className="inline-flex items-center"
                  dangerouslySetInnerHTML={{ __html: card.icon }}
                />
                {card.category}
              </span>
              <span className="px-1.5 py-px border border-slate-400/45 text-slate-300">
                [{idx + 1}]
              </span>
            </div>
            <div className="text-[13px] font-extrabold mb-1.5 tracking-[0.04em]">{card.title}</div>
            <div className="text-[11px] leading-[1.45] text-slate-300">{card.description}</div>
          </button>
        ))}
      </div>
    </div>
  );
};
