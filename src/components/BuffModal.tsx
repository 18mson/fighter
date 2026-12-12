import React from 'react';
import {
  BUFF_BY_ID,
  REPAIR_CAP_RATIO,
  SYNERGY_CATALOG,
  type BuffId,
  type BuffOfferCard,
  type BuffRarity,
  type BuffTag,
  type SynergyDefinition,
} from '../core/RoguelikeManager';
import { useGameStore } from '../store/gameStore';

const EMPTY_BUFFS: readonly BuffId[] = [];

const RARITY_META: Record<BuffRarity, { label: string; color: string }> = {
  common: { label: 'COMMON', color: '#94a3b8' },
  rare: { label: 'RARE', color: '#38bdf8' },
  epic: { label: 'EPIC', color: '#e879f9' },
};

type SynergyBoxState =
  | { tone: 'unlock'; synergy: SynergyDefinition; progress: string }
  | { tone: 'progress'; synergy: SynergyDefinition; progress: string }
  | { tone: 'active'; synergy: SynergyDefinition; progress: string }
  | { tone: 'none' };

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

  const reqProgress = (synergy: SynergyDefinition, extra?: BuffId): string =>
    synergy.requirements.map((r) => `${tagCountWith(r.tag, extra)}/${r.count}`).join(' + ');

  const synergyBox = (cardId: BuffId): SynergyBoxState => {
    if (!directorMode) return { tone: 'none' };
    let almost: Extract<SynergyBoxState, { tone: 'progress' }> | null = null;
    let active: Extract<SynergyBoxState, { tone: 'active' }> | null = null;
    let firstProgress: Extract<SynergyBoxState, { tone: 'progress' }> | null = null;
    for (const synergy of SYNERGY_CATALOG) {
      const activeNow = synergy.requirements.every((r) => tagCountWith(r.tag) >= r.count);
      const contributes = synergy.requirements.some((r) => BUFF_BY_ID[cardId].tags.includes(r.tag));
      if (activeNow) {
        if (contributes && !active) active = { tone: 'active', synergy, progress: reqProgress(synergy) };
        continue;
      }
      const unlocks = synergy.requirements.every((r) => tagCountWith(r.tag, cardId) >= r.count);
      if (unlocks) return { tone: 'unlock', synergy, progress: reqProgress(synergy) };
      if (!contributes) continue;
      const missing = synergy.requirements.reduce(
        (sum, r) => sum + Math.max(0, r.count - tagCountWith(r.tag)),
        0
      );
      const entry: Extract<SynergyBoxState, { tone: 'progress' }> = {
        tone: 'progress',
        synergy,
        progress: reqProgress(synergy),
      };
      if (!firstProgress) firstProgress = entry;
      if (missing === 1 && !almost) almost = entry;
    }
    return almost ?? active ?? firstProgress ?? { tone: 'none' };
  };

  if (!buffModal.open || !buffModal.cards) {
    return null;
  }

  const cards = buffModal.cards;
  const buffCards = cards.map((card, idx) => ({ card, idx })).filter((e) => e.card.kind === 'buff');
  const repairEntry = cards.map((card, idx) => ({ card, idx })).find((e) => e.card.kind === 'repair');

  const hullNow = Math.ceil(hullHealth);
  const hullPct = Math.max(0, Math.min(100, Math.round((hullHealth / Math.max(1, hullMax)) * 100)));
  const hullColor = hullPct <= 25 ? '#f87171' : hullPct <= 50 ? '#fbbf24' : '#34d399';

  const repairCard = repairEntry?.card.kind === 'repair' ? repairEntry.card : null;
  const previewHeal = repairCard
    ? Math.max(
        0,
        Math.min(
          Math.round(hullMax * repairCard.repairRatio),
          Math.ceil(hullMax * REPAIR_CAP_RATIO) - hullNow
        )
      )
    : 0;
  const previewResult = hullNow + previewHeal;
  const previewPct = Math.max(0, Math.min(100, (previewResult / Math.max(1, hullMax)) * 100));

  const buildCounts = new Map<BuffId, number>();
  for (const id of activeBuffs) buildCounts.set(id, (buildCounts.get(id) ?? 0) + 1);

  const synergyChips = directorMode
    ? SYNERGY_CATALOG.map((synergy) => {
        const isActive = synergy.requirements.every((r) => tagCountWith(r.tag) >= r.count);
        const progress = reqProgress(synergy);
        const anyProgress = synergy.requirements.some((r) => tagCountWith(r.tag) > 0);
        return { synergy, isActive, progress, anyProgress };
      }).filter((c) => c.isActive || c.anyProgress)
    : [];

  const renderBuffCard = (card: Extract<BuffOfferCard, { kind: 'buff' }>, idx: number) => {
    const ownedCount = activeBuffs.filter((id) => id === card.id).length;
    const rarity = RARITY_META[card.rarity];
    const box = synergyBox(card.id);
    const pipsShown = Math.min(card.maxStacks, 8);
    const atMax = ownedCount >= card.maxStacks;
    return (
      <button
        key={`${card.kind}:${card.id}`}
        type="button"
        data-kind={card.kind}
        data-rarity={card.rarity}
        className="group relative w-60 max-w-[86vw] overflow-hidden rounded-md bg-[#0a1224]/95 border text-slate-50 cursor-pointer text-left font-[inherit] transition-all duration-150 hover:-translate-y-1.5 focus-visible:outline-2 focus-visible:outline-white flex flex-col"
        style={{
          borderColor: `${rarity.color}99`,
          borderTop: `3px solid ${rarity.color}`,
          borderWidth: card.rarity === 'epic' ? 2 : 1,
          borderTopWidth: 3,
          boxShadow: `0 14px 34px rgba(0, 0, 0, 0.6), inset 0 0 24px ${card.accentColor}12${
            card.rarity === 'epic' ? `, 0 0 18px ${rarity.color}44` : ''
          }`,
        }}
        onClick={() => pickBuffIndex(idx)}
      >
        <div className="relative p-4 flex flex-col gap-3 flex-1">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-extrabold tracking-[0.22em]" style={{ color: rarity.color }}>
              {rarity.label}
            </span>
            <span className="px-2 py-0.5 text-[11px] font-bold border border-slate-500/70 bg-slate-900/90 text-slate-100 rounded-sm">
              {idx + 1}
            </span>
          </div>

          <div className="flex items-center gap-3">
            <div
              className="w-12 h-12 shrink-0 rounded-sm border flex items-center justify-center bg-black/50"
              style={{ borderColor: `${card.accentColor}99` }}
            >
              <span
                className="inline-flex items-center justify-center scale-[1.7]"
                dangerouslySetInnerHTML={{ __html: card.icon }}
              />
            </div>
            <div className="text-[15px] font-extrabold leading-tight tracking-wide text-white uppercase">
              {card.title}
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            <span className="px-2 py-0.5 text-[9px] font-bold tracking-[0.16em] text-slate-200 border border-slate-500/70 rounded-sm">
              {card.category}
            </span>
            {card.tradeoff && (
              <span className="px-2 py-0.5 text-[9px] font-bold tracking-[0.16em] text-red-300 border border-red-400/70 rounded-sm">
                TRADE-OFF
              </span>
            )}
          </div>

          <div className="text-[12px] leading-relaxed text-slate-300">
            {card.description}
            {card.tradeoff && (
              <div className="text-red-400 font-semibold mt-0.5">{card.tradeoff}</div>
            )}
          </div>

          <div className="flex-1" />

          <div>
            <div className="text-[9px] font-bold tracking-[0.24em] text-slate-400">STACK</div>
            <div className="flex items-center gap-2 mt-1">
              {card.maxStacks <= 8 && (
                <span className="flex gap-1">
                  {Array.from({ length: pipsShown }, (_, i) => (
                    <span
                      key={i}
                      className="w-4 h-1.5 rounded-full"
                      style={{
                        backgroundColor:
                          i < ownedCount
                            ? rarity.color
                            : i === ownedCount && !atMax
                              ? `${rarity.color}55`
                              : '#1e293b',
                        boxShadow: i === ownedCount && !atMax ? `0 0 6px ${rarity.color}88` : undefined,
                      }}
                    />
                  ))}
                </span>
              )}
              <span className="text-[11px] text-slate-300">
                {ownedCount > 0
                  ? atMax
                    ? `${ownedCount} / ${card.maxStacks} MAX`
                    : card.maxStacks <= 8
                      ? `${ownedCount} → ${ownedCount + 1} / ${card.maxStacks}`
                      : `${ownedCount} / ${card.maxStacks}`
                  : `NEW · max ${card.maxStacks}`}
              </span>
            </div>
          </div>

          {directorMode && (
            <div
              className={`px-2.5 py-2 border border-dashed rounded-sm text-[11px] ${
                box.tone === 'unlock'
                  ? 'border-amber-300/80 bg-amber-950/30 text-amber-200'
                  : box.tone === 'active'
                    ? 'border-emerald-400/60 bg-emerald-950/25 text-emerald-200'
                    : 'border-slate-600/80 text-slate-400'
              }`}
            >
              {box.tone === 'none' ? (
                <span>No synergy yet</span>
              ) : (
                <>
                  <span className="font-extrabold" style={{ color: card.accentColor }}>
                    {box.synergy.name.toUpperCase()}
                  </span>{' '}
                  <span>
                    {box.progress}
                    {box.tone === 'unlock'
                      ? ' → UNLOCK'
                      : box.tone === 'active'
                        ? ' · ACTIVE'
                        : box.synergy.requirements.reduce(
                              (sum, r) => sum + Math.max(0, r.count - tagCountWith(r.tag)),
                              0
                            ) === 1
                          ? ' · one more'
                          : ''}
                  </span>
                </>
              )}
            </div>
          )}
        </div>
      </button>
    );
  };

  const renderRepairCard = (card: Extract<BuffOfferCard, { kind: 'repair' }>, idx: number) => {
    const dim = previewHeal <= 0;
    return (
      <button
        key={`${card.kind}:${card.id}`}
        type="button"
        data-kind={card.kind}
        data-rarity={card.rarity}
        aria-label={`Repair hull: ${hullNow} to ${previewResult}`}
        className={`group relative w-60 max-w-[86vw] overflow-hidden rounded-md border border-emerald-400/70 bg-gradient-to-b from-emerald-950/80 to-[#0a1224]/95 text-slate-50 cursor-pointer text-left font-[inherit] transition-all duration-150 hover:-translate-y-1.5 focus-visible:outline-2 focus-visible:outline-white flex flex-col ${
          dim ? 'opacity-55' : ''
        }`}
        style={{ borderTop: '3px solid #4ade80', boxShadow: '0 14px 34px rgba(0,0,0,0.6), inset 0 0 28px rgba(74,222,128,0.10)' }}
        onClick={() => pickBuffIndex(idx)}
      >
        <div className="relative p-4 flex flex-col gap-3 flex-1">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-extrabold tracking-[0.22em] text-emerald-300">FIELD SERVICE</span>
            <span className="px-2 py-0.5 text-[11px] font-bold border border-slate-500/70 bg-slate-900/90 text-slate-100 rounded-sm">
              {idx + 1}
            </span>
          </div>

          <div className="flex items-center gap-3">
            <div className="w-12 h-12 shrink-0 rounded-sm border border-emerald-400/80 flex items-center justify-center bg-black/50">
              <span
                className="inline-flex items-center justify-center scale-[1.7]"
                dangerouslySetInnerHTML={{ __html: card.icon }}
              />
            </div>
            <div className="text-[15px] font-extrabold leading-tight tracking-wide text-white uppercase">
              {card.title}
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            <span className="px-2 py-0.5 text-[9px] font-bold tracking-[0.16em] text-slate-200 border border-slate-500/70 rounded-sm">
              HULL
            </span>
          </div>

          <div className="text-[12px] leading-relaxed text-slate-300">
            {card.description}
            <div className="text-slate-400 mt-0.5">Skips a buff this round.</div>
          </div>

          <div className="flex-1" />

          <div>
            <div className="text-[9px] font-bold tracking-[0.24em] text-slate-400">RESULT</div>
            <div className="text-xl font-extrabold mt-1 text-white">
              {hullNow} <span className="text-emerald-400">→</span>{' '}
              <span className="text-emerald-300">{previewResult}</span>{' '}
              <span className="text-sm text-slate-400">/{hullMax}</span>
            </div>
          </div>

          <div className="px-2.5 py-2 border border-dashed border-slate-600/80 rounded-sm text-[11px] text-slate-300">
            {previewHeal > 0 ? `+${previewHeal} hull` : 'Hull already above repair cap'}
          </div>
        </div>
      </button>
    );
  };

  return (
    <div
      id="buff-overlay"
      className="absolute inset-0 z-40 bg-[#040914]/90 backdrop-blur-sm flex pointer-events-auto overflow-y-auto"
    >
      <div className="m-auto flex flex-col items-center gap-5 w-full px-4 py-6">
      <div className="text-center w-full max-w-xl">
        <div className="inline-block px-3 py-1 border border-teal-400/60 bg-teal-950/50 text-[10px] font-bold tracking-[0.28em] text-teal-300 rounded-sm">
          SECTOR {buffModal.levelCleared} CLEARED // TACTICAL ARMORY
        </div>
        <div className="text-[26px] md:text-[34px] font-black tracking-[0.10em] text-white mt-3 leading-none">
          CHOOSE YOUR UPGRADE
        </div>

        <div className="mt-5 text-left">
          <div className="flex items-end justify-between text-[10px] font-bold tracking-[0.22em]">
            <span className="text-slate-300">HULL INTEGRITY</span>
            <span style={{ color: hullColor }}>
              {hullNow} / {hullMax} · {hullPct}%
            </span>
          </div>
          <div className="relative h-2.5 mt-1.5 bg-slate-800/90 border border-slate-600/60 overflow-visible rounded-sm">
            <div
              className="absolute left-0 top-0 h-full"
              style={{ width: `${hullPct}%`, backgroundColor: hullColor }}
            />
            {repairCard && previewHeal > 0 && (
              <div
                className="absolute top-0 h-full"
                style={{
                  left: `${hullPct}%`,
                  width: `${Math.max(0, previewPct - hullPct)}%`,
                  background:
                    'repeating-linear-gradient(45deg, #34d399 0 6px, #065f46 6px 12px)',
                }}
              />
            )}
            {repairCard && (
              <div
                className="absolute -top-1 h-4 w-px bg-white/80"
                style={{ left: `${REPAIR_CAP_RATIO * 100}%` }}
              />
            )}
          </div>
          {repairCard && (
            <div className="flex justify-between text-[10px] mt-1 text-slate-400">
              <span>
                Repair preview: {hullNow} → {previewResult}
              </span>
              <span>cap {Math.round(REPAIR_CAP_RATIO * 100)}%</span>
            </div>
          )}
        </div>
      </div>

      <div className="flex flex-wrap justify-center items-stretch gap-4 max-w-6xl">
        {buffCards.map(({ card, idx }) => renderBuffCard(card as Extract<BuffOfferCard, { kind: 'buff' }>, idx))}
        {repairEntry && (
          <>
            <div className="hidden md:flex flex-col items-center self-stretch py-2" aria-hidden="true">
              <div className="w-px flex-1 bg-slate-600/70" />
              <span className="py-2 text-[10px] font-bold tracking-[0.3em] text-slate-400">OR</span>
              <div className="w-px flex-1 bg-slate-600/70" />
            </div>
            {renderRepairCard(repairEntry.card as Extract<BuffOfferCard, { kind: 'repair' }>, repairEntry.idx)}
          </>
        )}
      </div>

      <div className="w-full max-w-6xl flex flex-wrap items-center gap-x-4 gap-y-2">
        <span className="text-[10px] font-bold tracking-[0.24em] text-slate-400">CURRENT BUILD</span>
        <span className="flex flex-wrap gap-1.5">
          {[...buildCounts.entries()].map(([id, count]) => (
            <span
              key={id}
              className="px-2 py-1 text-[11px] font-bold border border-slate-500/60 bg-slate-900/80 rounded-sm text-slate-100"
            >
              {BUFF_BY_ID[id]?.title ?? id} <span className="text-slate-400">×{count}</span>
            </span>
          ))}
          {synergyChips.map(({ synergy, isActive, progress }) => (
            <span
              key={synergy.id}
              className={`px-2 py-1 text-[11px] font-bold border rounded-sm ${
                isActive
                  ? 'border-amber-300/80 bg-amber-950/40 text-amber-200'
                  : 'border-teal-400/70 bg-teal-950/40 text-teal-200'
              }`}
            >
              {synergy.name.toUpperCase()} {isActive ? 'ACTIVE' : progress}
            </span>
          ))}
        </span>
        <span className="ml-auto text-[10px] font-bold tracking-[0.24em] text-slate-400">
          PRESS 1-{cards.length} OR CLICK
        </span>
      </div>
      </div>
    </div>
  );
};
