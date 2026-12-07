import React from 'react';
import { useGameStore } from '../store/gameStore';

export const BuffModal: React.FC = () => {
  const buffModal = useGameStore((s) => s.buffModal);
  const pickBuffIndex = useGameStore((s) => s.pickBuffIndex);

  if (!buffModal.open || !buffModal.cards) {
    return <div id="buff-overlay" className="hidden" />;
  }

  return (
    <div id="buff-overlay">
      <div className="buff-header">
        <div className="buff-title">LEVEL {buffModal.levelCleared} CLEAR // SELECT UPGRADE</div>
        <div className="buff-subtitle">CLICK A CARD OR PRESS [1] [2] [3]</div>
      </div>
      <div className="buff-cards">
        {buffModal.cards.map((card, idx) => (
          <button
            key={card.id}
            type="button"
            className="buff-card"
            style={{ '--card-accent': card.accentColor } as React.CSSProperties}
            onClick={() => pickBuffIndex(idx)}
          >
            <div className="buff-card-top">
              <span className="buff-card-cat">
                {card.icon} {card.category}
              </span>
              <span className="buff-card-key">[{idx + 1}]</span>
            </div>
            <div className="buff-card-name">{card.title}</div>
            <div className="buff-card-desc">{card.description}</div>
          </button>
        ))}
      </div>
    </div>
  );
};
