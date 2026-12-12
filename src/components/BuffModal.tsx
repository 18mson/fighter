import React from 'react';
import {
  BUFF_BY_ID,
  SYNERGY_CATALOG,
  type BuffId,
  type BuffRarity,
  type BuffTag,
} from '../core/RoguelikeManager';
import { useGameStore } from '../store/gameStore';

const EMPTY_BUFFS: readonly BuffId[] = [];

const RARITY_META: Record<BuffRarity, { label: string; color: string }> = {
  common: { label: 'COMMON', color: '#94a3b8' },
  rare: { label: 'RARE', color: '#38bdf8' },
  epic: { label: 'EPIC', color: '#e879f9' },
};

export const BuffModal: React.FC = () => {
  const buffModal = useGameStore((s) => s.buffModal);
  const pickBuffIndex = useGameStore((s) => s.pickBuffIndex);
  const activeBuffs = useGameStore((s) => s.hud?.activeBuffs ?? EMPTY_BUFFS);
  const directorMode = useGameStore((s) => s.hud?.directorMode ?? false);
  const hullHealth = useGameStore((s) => s.hud?.aircraft.health ?? 0);
  const hullMax = useGameStore((s) => s.hud?.maxHealth ?? 100);

  const tagCountWith = (tag: BuffTag, extra?: BuffId): number => {
    let n = extra && BUFF_BY_ID[extra].tags.includes(tag) ? 1 : 0;
    for (const id of activeBuffs) if (BUFF_BY_ID[id].tags.includes(tag)) n += 1;
    return n;
  };

  const synergyHint = (cardId: BuffId): string | null => {
    if (!directorMode) return null;
    let almost: string | null = null;
    for (const synergy of SYNERGY_CATALOG) {
      const activeNow = synergy.requirements.every((r) => tagCountWith(r.tag) >= r.count);
      if (activeNow) continue;
      const unlocks = synergy.requirements.every((r) => tagCountWith(r.tag, cardId) >= r.count);
      if (unlocks) return `UNLOCKS SYNERGY: ${synergy.name.toUpperCase()}`;
      const missing = synergy.requirements.reduce(
        (sum, r) => sum + Math.max(0, r.count - tagCountWith(r.tag)),
        0
      );
      const contributes = synergy.requirements.some(
        (r) => BUFF_BY_ID[cardId].tags.includes(r.tag) && tagCountWith(r.tag) < r.count
      );
      if (contributes && missing === 1 && !almost) almost = `1 lagi untuk ${synergy.name}`;
    }
    return almost;
  };

  if (!buffModal.open || !buffModal.cards) {
    return null;
  }

  return (
    <div
      id="buff-overlay"
      className="absolute inset-0 z-40 bg-[#040914]/88 backdrop-blur-sm flex flex-col items-center justify-center p-4 gap-5 pointer-events-auto"
    >
      <div className="text-center">
        <div className="inline-block px-3 py-0.5 mb-1.5 border border-teal-400/50 bg-teal-950/50 text-[10px] font-bold tracking-[0.22em] text-teal-300">
          SECTOR CLEAR // TACTICAL ARMORY
        </div>
        <div className="text-[20px] font-extrabold tracking-[0.16em] text-white [text-shadow:0_0_16px_rgba(94,234,212,0.55)]">
          LEVEL {buffModal.levelCleared} UPGRADE
        </div>
        <div className="text-[11px] text-slate-400 mt-1 tracking-widest">
          SELECT MODULE OR PRESS [1]–[{buffModal.cards.length}]
        </div>
        <div
          className={`text-[12px] font-bold tracking-[0.18em] mt-1.5 ${
            hullHealth / Math.max(1, hullMax) <= 0.25
              ? 'text-red-400'
              : hullHealth / Math.max(1, hullMax) <= 0.5
                ? 'text-amber-300'
                : 'text-emerald-300'
          }`}
          aria-label="Current hull"
        >
          HULL {Math.ceil(hullHealth)}/{hullMax} · {Math.round((hullHealth / Math.max(1, hullMax)) * 100)}%
        </div>
      </div>

      <div className="flex flex-wrap justify-center gap-4 max-w-185">
        {buffModal.cards.map((card, idx) => {
          const ownedCount = card.kind === 'buff' ? activeBuffs.filter((id) => id === card.id).length : 0;
          const rarity = RARITY_META[card.rarity];
          const hint = card.kind === 'buff' ? synergyHint(card.id) : null;
          const hintUnlocks = hint?.startsWith('UNLOCKS') ?? false;
          return (
            <button
              key={`${card.kind}:${card.id}`}
              type="button"
              data-kind={card.kind}
              data-rarity={card.rarity}
              className="group relative w-54 overflow-hidden rounded-sm bg-slate-950/92 border border-slate-500/40 text-slate-50 cursor-pointer text-left font-[inherit] transition-all duration-150 hover:-translate-y-1.5 focus-visible:outline-2 focus-visible:outline-white"
              style={{
                '--card-accent': card.accentColor,
                borderColor: `${rarity.color}88`,
                borderWidth: card.rarity === 'epic' ? 2 : 1,
                boxShadow: `0 10px 28px rgba(0, 0, 0, 0.65), inset 0 0 24px ${card.accentColor}14${
                  card.rarity === 'epic' ? `, 0 0 18px ${rarity.color}55` : ''
                }`,
              } as React.CSSProperties}
              onMouseEnter={(e) => {
                e.currentTarget.style.borderColor = card.accentColor;
                e.currentTarget.style.boxShadow = `0 14px 34px rgba(0, 0, 0, 0.78), 0 0 20px ${card.accentColor}55, inset 0 0 28px ${card.accentColor}26`;
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.borderColor = '';
                e.currentTarget.style.boxShadow = `0 10px 28px rgba(0, 0, 0, 0.65), inset 0 0 24px ${card.accentColor}14`;
              }}
              onClick={() => pickBuffIndex(idx)}
            >
              {/* Top category accent bar */}
              <div className="h-1 w-full" style={{ backgroundColor: card.accentColor }} />

              {/* Subtle radial glow */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -top-10 left-1/2 -translate-x-1/2 w-40 h-28 rounded-full opacity-20 blur-xl transition-opacity group-hover:opacity-40"
                style={{ backgroundColor: card.accentColor }}
              />

              {/* Corner tactical brackets */}
              <span
                aria-hidden="true"
                className="pointer-events-none absolute top-2 left-1.5 w-2 h-2 border-t-2 border-l-2 opacity-70"
                style={{ borderColor: card.accentColor }}
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute top-2 right-1.5 w-2 h-2 border-t-2 border-r-2 opacity-70"
                style={{ borderColor: card.accentColor }}
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute bottom-1.5 left-1.5 w-2 h-2 border-b-2 border-l-2 opacity-70"
                style={{ borderColor: card.accentColor }}
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute bottom-1.5 right-1.5 w-2 h-2 border-b-2 border-r-2 opacity-70"
                style={{ borderColor: card.accentColor }}
              />

              <div className="relative p-3.5 flex flex-col gap-2.5">
                {/* Header row: category + stack badge + keybind */}
                <div className="flex items-center justify-between gap-1 text-[9px] tracking-[0.12em]">
                  <span
                    className="px-1.5 py-0.5 font-extrabold border"
                    style={{
                      color: card.accentColor,
                      borderColor: `${card.accentColor}66`,
                      backgroundColor: `${card.accentColor}18`,
                    }}
                  >
                    {card.category}
                  </span>
                  <span
                    className="px-1.5 py-0.5 font-extrabold border"
                    style={{
                      color: rarity.color,
                      borderColor: `${rarity.color}88`,
                      backgroundColor: `${rarity.color}18`,
                    }}
                  >
                    {rarity.label}
                  </span>
                  <div className="flex items-center gap-1">
                    <span
                      className={`px-1.5 py-0.5 font-bold border ${ownedCount > 0
                        ? 'border-amber-400/60 bg-amber-950/60 text-amber-200'
                        : 'border-emerald-400/50 bg-emerald-950/50 text-emerald-300'
                        }`}
                    >
                      {card.kind === 'repair'
                        ? 'REPAIR'
                        : ownedCount > 0
                          ? `STACK ${ownedCount}/${card.maxStacks}`
                          : 'NEW'}
                    </span>
                    <span className="px-1.5 py-0.5 border border-slate-400/50 bg-slate-900/90 text-slate-200 font-bold">
                      [{idx + 1}]
                    </span>
                  </div>
                </div>

                {/* Enlarged pixel emblem medallion */}
                <div className="flex items-center gap-3 py-1">
                  <div
                    className="w-11 h-11 shrink-0 rounded-xs border flex items-center justify-center bg-slate-900/90"
                    style={{
                      borderColor: `${card.accentColor}88`,
                      boxShadow: `inset 0 0 12px ${card.accentColor}2a`,
                    }}
                  >
                    <span
                      className="inline-flex items-center justify-center scale-[1.8]"
                      dangerouslySetInnerHTML={{ __html: card.icon }}
                    />
                  </div>
                  <div className="text-[13px] font-extrabold leading-tight tracking-wider text-white">
                    {card.title}
                  </div>
                </div>

                {/* Description */}
                <div className="text-[11px] leading-[1.45] text-slate-300 border-t border-slate-800/90 pt-2">
                  {card.description}
                </div>

                {/* Tags */}
                <div className="flex flex-wrap gap-1">
                  {card.tags.map((tag) => (
                    <span
                      key={tag}
                      className="px-1 py-px text-[8px] font-bold tracking-[0.12em] text-slate-300 border border-slate-600/70 bg-slate-900/80"
                    >
                      {tag.toUpperCase()}
                    </span>
                  ))}
                </div>

                {/* Trade-off (red) */}
                {card.kind === 'buff' && card.tradeoff && (
                  <div className="text-[10px] font-bold tracking-wide text-red-400">{card.tradeoff}</div>
                )}

                {/* Synergy progress for this pick */}
                {hint && (
                  <div
                    className={`text-[10px] font-bold tracking-wide ${
                      hintUnlocks ? 'text-amber-300' : 'text-cyan-300'
                    }`}
                  >
                    {hint}
                  </div>
                )}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
};
