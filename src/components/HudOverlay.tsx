import React, { useEffect, useState } from 'react';
import { BUFF_BY_ID, SYNERGY_CATALOG, type BuffId } from '../core/RoguelikeManager';
import type { EjectionPhase } from '../entities/EjectionSequence';
import { useGameStore } from '../store/gameStore';
import { radToDeg } from '../utils/MathUtils';
import { ControlsPanel } from './ControlsPanel';
import { loadSettings, saveSettings } from '../ui/SettingsPanel';
import { copySeedWithFallback } from '../ui/copySeed';
import type { AllBindings } from '../core/KeyBindings';

export type HudAction = 'cam' | 'weather' | 'quality' | 'mute' | 'debug' | 'pause' | 'skipCinematic' | 'headtrack' | 'headtrackRecenter';

interface HudOverlayProps {
  onAction: (action: HudAction) => void;
  bindings?: AllBindings;
  onBindingsChange?: (next: AllBindings) => void;
  onControlsPanelChange?: (open: boolean) => void;
}

const PHASE_MESSAGES: Record<EjectionPhase, string> = {
  idle: '',
  eject: 'EJECTING PILOT!',
  parachute: 'PARACHUTE DEPLOYED // RESCUE JET INBOUND',
  rendezvous: 'RESCUE JET ON APPROACH...',
  boarding: 'BOARDING NEW AIRCRAFT...',
  closing: 'CANOPY LOCKED // IGNITION',
  departure: 'RESCUE JET DEPARTING // STANDBY',
};

const PHASE_MESSAGES_MECH: Record<EjectionPhase, string> = {
  idle: '',
  eject: 'MECH DESTROYED // REPLACEMENT INBOUND',
  parachute: 'REPLACEMENT UNIT DESCENDING',
  rendezvous: 'REPLACEMENT ARRIVING...',
  boarding: 'LAUNCH BURN',
  closing: 'FLIGHT SYSTEMS READY',
  departure: 'REPLACEMENT DEPARTING // STANDBY',
};

export const HudOverlay: React.FC<HudOverlayProps> = ({
  onAction,
  bindings: bindingsProp,
  onBindingsChange,
  onControlsPanelChange,
}) => {
  const state = useGameStore((s) => s.hud);
  const rerollConfirm = useGameStore((s) => s.rerollConfirm);
  const [controlsOpen, setControlsOpen] = useState(false);
  const [internalBindings, setInternalBindings] = useState<AllBindings>(() => {
    if (bindingsProp) return bindingsProp;
    const s = loadSettings();
    return { keyboard: s.keyBindings, gamepad: s.gamepadBindings };
  });
  useEffect(() => {
    if (bindingsProp) setInternalBindings(bindingsProp);
  }, [bindingsProp]);
  useEffect(() => {
    onControlsPanelChange?.(controlsOpen);
  }, [controlsOpen, onControlsPanelChange]);
  useEffect(
    () => () => {
      onControlsPanelChange?.(false);
    },
    []
  );
  if (!state) return null;

  const handleBindingsChange = (next: AllBindings): void => {
    setInternalBindings(next);
    const s = loadSettings();
    s.keyBindings = next.keyboard;
    s.gamepadBindings = next.gamepad;
    saveSettings(s);
    onBindingsChange?.(next);
  };

  const {
    aircraft,
    maxHealth,
    level,
    killsInLevel,
    killsRequired,
    empUnlocked,
    empCooldown,
    repairUnlocked,
    repairCooldown,
    activeBuffs,
    cameraMode,
    cockpitHudVisible,
    quality,
    seed,
    weather,
    muted,
    score,
    deaths,
    trainingMode,
    ejectionPhase,
    ejectionRemainingSec,
    ejectionCharacter,
    mechHands,
    lockProgress,
    missileCooldown,
    cannonEnergy,
    cannonOverheated,
    incoming,
    evadeFeedback,
    perfectHealAmount,
    perfectChain,
    comboCount,
    grazeActive,
    transientBanner,
    paused,
    directorMode,
    runSeed,
    allowPause,
    cinematicActive,
    evadeReady,
    pvp,
    hitMarker,
    damageDirectionDegrees,
    networkQuality,
    debugEnabled,
    regenActive,
    regenCooldown,
    regenCapRatio,
    laserWarning,
    mission,
    objectiveHint,
    boss,
  } = state;

  const speedKts = Math.round(aircraft.speed * 1.4);
  const altMeters = Math.round(aircraft.position.z * 2.5);
  let headingDeg = Math.round(radToDeg(aircraft.yaw)) % 360;
  if (headingDeg < 0) headingDeg += 360;

  const hullSegsTotal = 8;
  const hullRatio = Math.max(0, Math.min(1, aircraft.health / Math.max(1, maxHealth)));
  const hullFilled = Math.ceil(hullRatio * hullSegsTotal);
  const hullClass = hullRatio <= 0.25 ? 'crit' : hullRatio <= 0.5 ? 'warn' : 'on';

  const bstSegsTotal = 6;
  const bstFilled = Math.round(Math.max(0, Math.min(1, aircraft.boost)) * bstSegsTotal);

  const lsrSegsTotal = 6;
  const lsrFilled = Math.round(Math.max(0, Math.min(1, cannonEnergy)) * lsrSegsTotal);
  const lsrPct = Math.round(Math.max(0, Math.min(1, cannonEnergy)) * 100);
  const lsrClass = cannonOverheated ? 'crit' : cannonEnergy <= 0.3 ? 'warn' : 'on';

  // Cockpit HUD only once the entry swoop has settled into the seat.
  const isCockpit = cameraMode === 'cockpit' && ejectionPhase === 'idle' && cockpitHudVisible !== false;

  const buffCounts = new Map<BuffId, number>();
  for (const id of activeBuffs) {
    buffCounts.set(id, (buffCounts.get(id) ?? 0) + 1);
  }

  const activeSynergies = directorMode
    ? SYNERGY_CATALOG.filter((s) =>
        s.requirements.every((r) => {
          let n = 0;
          for (const id of activeBuffs) if (BUFF_BY_ID[id]?.tags.includes(r.tag)) n += 1;
          return n >= r.count;
        })
      )
    : [];

  const renderBuffIcons = () => {
    if (activeBuffs.length === 0) return null;
    return (
      <div className="hud-buff-icons">
        {Array.from(buffCounts.entries()).map(([id, count]) => {
          const def = BUFF_BY_ID[id];
          if (!def) return null;
          return (
            <div
              key={id}
              className="hud-buff-icon"
              style={{ '--buff-accent': def.accentColor } as React.CSSProperties}
              title={`${def.title}: ${def.description}`}
            >
              <span
                className="inline-flex items-center"
                dangerouslySetInnerHTML={{ __html: def.icon }}
              />
              {count > 1 && <span className="hud-buff-count">x{count}</span>}
            </div>
          );
        })}
      </div>
    );
  };

  let missileBanner: React.ReactNode = null;
  if (ejectionPhase === 'idle') {
    if (evadeFeedback === 'perfect') {
      missileBanner = (
        <div className="absolute top-[24%] left-1/2 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap font-bold tracking-widest px-3.5 py-1.5 bg-amber-950/90 border border-yellow-300 text-yellow-200 text-xs">
          PERFECT EVADE!{perfectChain && perfectChain > 1 ? ` x${perfectChain}` : ''}
          {perfectHealAmount ? ` +${Math.round(perfectHealAmount)} HP` : ''}
        </div>
      );
    } else if (evadeFeedback === 'evaded') {
      missileBanner = (
        <div className="absolute top-[24%] left-1/2 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap font-bold tracking-widest px-3.5 py-1.5 bg-emerald-950/90 border border-emerald-400 text-emerald-200 text-xs">
          MISSILE EVADED!
        </div>
      );
    } else if (evadeFeedback === 'early') {
      missileBanner = (
        <div className="absolute top-[24%] left-1/2 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap font-bold tracking-widest px-3.5 py-1.5 bg-slate-800/90 border border-slate-400 text-slate-200 text-xs">
          TOO EARLY! WAIT FOR THE RING
        </div>
      );
    } else if (laserWarning) {
      missileBanner = (
        <div className="absolute top-[24%] left-1/2 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap font-bold tracking-[0.12em] px-4 py-2 bg-red-950/95 border-2 border-red-400 text-red-200 text-[13px]">
          LASER INBOUND! EVADE [X]
        </div>
      );
    } else if (incoming.inEvadeWindow) {
      missileBanner = (
        <div className="absolute top-[24%] left-1/2 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap font-bold tracking-[0.12em] px-4 py-2 bg-red-950/95 border-2 border-red-400 text-yellow-200 text-[13px]">
          {evadeReady ? `EVADE NOW! PRESS [${state.evadeKeyLabel ?? 'X'}]` : 'ROLL RECHARGING...'}
        </div>
      );
    } else if (incoming.count > 0) {
      const dist = Math.round(incoming.minDistance / 50) * 50;
      missileBanner = (
        <div className="absolute top-[24%] left-1/2 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap font-bold tracking-widest px-3.5 py-1.5 bg-amber-950/90 border border-amber-400 text-amber-200 text-[11px]">
          MISSILE INBOUND ({incoming.count}) // ~{dist}M
        </div>
      );
    } else if (lockProgress >= 1) {
      missileBanner = (
        <div className="absolute top-[24%] left-1/2 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap font-bold tracking-[0.12em] px-4 py-1.5 bg-emerald-950/90 border-2 border-emerald-400 text-emerald-200 text-xs">
          TARGET LOCKED! PRESS [F] TO LAUNCH
        </div>
      );
    } else if (lockProgress > 0.05) {
      const pct = Math.min(100, Math.round(lockProgress * 100));
      missileBanner = (
        <div className="absolute top-[24%] left-1/2 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap font-bold tracking-widest px-3 py-1 bg-slate-900/80 border border-sky-400 text-sky-200 text-[11px]">
          LOCKING TARGET {pct}%
        </div>
      );
    }
  }

  let pvpClock = '';
  let pvpLimitLabel = '';
  let pvpSorted: NonNullable<typeof pvp>['players'] = [];
  if (pvp) {
    const remaining = Math.max(0, Math.ceil(pvp.timeLimitSeconds - pvp.elapsed));
    pvpClock = `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}`;
    pvpLimitLabel = pvp.limit === 'kills' ? `FIRST TO ${pvp.killLimit}` : `TIME LIMIT ${pvpClock}`;
    pvpSorted = [...pvp.players].sort((a, b) => b.kills - a.kills || a.deaths - b.deaths || a.id - b.id);
  }

  return (
    <div id="hud-overlay">
      {isCockpit ? (
        <>
          {trainingMode && (
            <div className="hud-corner hud-top-left">
              <div className="hud-row">
                <span className="hud-label">CAMPAIGN // DEATHS</span>{' '}
                <span className="hud-value text-amber-300">{deaths ?? 0}</span>
              </div>
            </div>
          )}
          <div className="hud-corner hud-top-right">
          <div className="hud-btn-row">
            <button type="button" className="hud-btn" onClick={() => onAction('cam')} aria-label={`Camera: ${cameraMode}`} title={cameraMode.toUpperCase()}>
              <span className="hidden md:inline">{cameraMode.toUpperCase()}</span>
              <svg className="w-3.5 h-3.5 md:hidden" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M2 5h2l1.2-1.5h5.6L12 5h2v8H2V5zm6 6a2.5 2.5 0 100-5 2.5 2.5 0 000 5z"/></svg>
            </button>
            <button type="button" className="hud-btn" onClick={() => onAction('quality')} aria-label={`Quality: ${quality}`} title={quality.toUpperCase()}>
              <span className="hidden md:inline">{quality.toUpperCase()}</span>
              <span className="md:hidden font-bold">{quality[0].toUpperCase()}</span>
            </button>
            {allowPause && (
              <button type="button" className="hud-btn" onClick={() => onAction('pause')} aria-label={paused ? 'Resume' : 'Pause'} title={paused ? 'RESUME' : 'PAUSE'}>
                <span className="hidden md:inline">{paused ? 'RESUME' : 'PAUSE'}</span>
                {paused ? (
                  <svg className="w-3.5 h-3.5 md:hidden" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M4 2l9 6-9 6z"/></svg>
                ) : (
                  <svg className="w-3.5 h-3.5 md:hidden" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M3 2h4v12H3zM9 2h4v12H9z"/></svg>
                )}
              </button>
            )}
            {debugEnabled && (
              <button type="button" className="hud-btn" onClick={() => onAction('debug')} aria-label="Debug Intel" title="INTEL">
                <span className="hidden md:inline">INTEL</span>
                <svg className="w-3.5 h-3.5 md:hidden" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M2 3h12v10H2V3zm2 2v1h8V5H4zm0 3v1h5V8H4z"/></svg>
              </button>
            )}
          </div>
          {renderBuffIcons()}
        </div>
        </>
      ) : (
        <>
          <div className="hud-corner hud-top-left">
            <div className="hidden md:block">
              <div className="hud-row">
                <span>
                  <span className="hud-label">KILLS</span>{' '}
                  <span className="hud-value">{String(score).padStart(2, '0')}</span>
                </span>
                <span>
                  <span className="hud-label">HULL</span>{' '}
                  <span className="hud-segs">
                    {Array.from({ length: hullSegsTotal }, (_, i) => (
                      <span key={i} className={`hud-seg ${i < hullFilled ? hullClass : ''}`} />
                    ))}
                  </span>
                  <span className="hud-value ml-1">
                    {Math.ceil(aircraft.health)}/{maxHealth}
                  </span>
                  {regenActive ? (
                    <span className="hud-value text-cyan-300 ml-1">REGEN+</span>
                  ) : (regenCooldown ?? 0) > 0.05 && hullRatio < (regenCapRatio ?? 0.9) ? (
                    <span className="hud-label ml-1">RGN {Math.ceil(regenCooldown!)}S</span>
                  ) : null}
                </span>
              </div>
              <div className="hud-row">
                <span className="hud-label">LVL</span> <span className="hud-value hud-accent">{level}</span>
                <span className="hud-label">
                  ({killsInLevel}/{killsRequired})
                </span>
                <span className="hud-label">ALT</span> <span className="hud-value">{altMeters}M</span>
                <span className="hud-label">HDG</span>{' '}
                <span className="hud-value">{String(headingDeg).padStart(3, '0')}°</span>
                {trainingMode && (
                  <>
                    {' '}
                    <span className="hud-label">DEATHS</span>{' '}
                    <span className="hud-value text-amber-300">{deaths ?? 0}</span>
                  </>
                )}
              </div>
            </div>

            <div className="flex md:hidden flex-col gap-0.5 text-[11px] font-bold">
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1 text-amber-300" title="Kills">
                  <svg className="w-3 h-3" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 1v2.2A4.8 4.8 0 0112.8 8H15v1h-2.2A4.8 4.8 0 018 12.8V15H7v-2.2A4.8 4.8 0 012.2 9H0V8h2.2A4.8 4.8 0 017 3.2V1h1zm-.5 4a2.5 2.5 0 100 5 2.5 2.5 0 000-5z"/></svg>
                  {score}
                </span>
                <span className={`inline-flex items-center gap-1 ${hullRatio <= 0.25 ? 'text-red-400' : hullRatio <= 0.5 ? 'text-amber-300' : 'text-emerald-300'}`} title="Hull">
                  <svg className="w-3 h-3" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 14s-5.5-3.6-5.5-7.6A3.4 3.4 0 018 4a3.4 3.4 0 015.5 2.4C13.5 10.4 8 14 8 14z"/></svg>
                  {Math.round(aircraft.health)}
                  {regenActive && <span className="text-cyan-300">+</span>}
                </span>
                {trainingMode && (
                  <span className="inline-flex items-center gap-1 text-red-300" title="Deaths">
                    <svg className="w-3 h-3" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 1.5a4.5 4.5 0 00-4.5 4.5c0 1.7.9 3.2 2.2 4v2h4.6v-2c1.3-.8 2.2-2.3 2.2-4A4.5 4.5 0 008 1.5zM6 6.5a1 1 0 110-2 1 1 0 010 2zm4 0a1 1 0 110-2 1 1 0 010 2z"/></svg>
                    {deaths ?? 0}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2 text-[10px]">
                <span className="inline-flex items-center gap-0.5 text-sky-300" title="Level">
                  <svg className="w-3 h-3" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M3 2v12h1.5V9h6.5l-1.2-2.5L11 4H4.5V2H3z"/></svg>
                  L{level} {killsInLevel}/{killsRequired}
                </span>
                <span className={`inline-flex items-center gap-0.5 ${cannonOverheated ? 'text-red-400' : 'text-cyan-200'}`} title="Laser">
                  <svg className="w-3 h-3" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M9.5 1L3 9h4.5L6 15l7-8H8.5L9.5 1z"/></svg>
                  {lsrPct}%
                </span>
                <span className="inline-flex items-center gap-0.5 text-amber-200" title="Boost">
                  <svg className="w-3 h-3" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8.5 1.5C6 4.2 4.5 6.8 4.5 9.2A3.5 3.5 0 008 13a3.5 3.5 0 003.5-3.8c0-1.9-.9-3.7-2-5.1-.3 1.2-1 2-1.8 2.3.2-1.6.4-3.3.8-4.9z"/></svg>
                  {Math.round(aircraft.boost * 100)}%
                </span>
              </div>
            </div>
          </div>

          <div className="hud-corner hud-top-right">
            <div className="hud-btn-row" title={`Seed ${seed}`}>
              <button type="button" className="hud-btn" onClick={() => onAction('cam')} aria-label={`Camera: ${cameraMode}`} title={cameraMode.toUpperCase()}>
                <span className="hidden md:inline">{cameraMode.toUpperCase()}</span>
                <svg className="w-3.5 h-3.5 md:hidden" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M2 5h2l1.2-1.5h5.6L12 5h2v8H2V5zm6 6a2.5 2.5 0 100-5 2.5 2.5 0 000 5z"/></svg>
              </button>
              <button type="button" className="hud-btn" onClick={() => onAction('weather')} aria-label={`Weather: ${weather}`} title={weather.toUpperCase()}>
                <span className="hidden md:inline">{weather.toUpperCase()}</span>
                <svg className="w-3.5 h-3.5 md:hidden" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 2a3 3 0 012.8 2A2.5 2.5 0 0114 6.5 2.5 2.5 0 0111.5 9h-7A2.5 2.5 0 012 6.5a2.5 2.5 0 013.2-2.4A3 3 0 018 2z"/></svg>
              </button>
              <button type="button" className="hud-btn" onClick={() => onAction('quality')} aria-label={`Quality: ${quality}`} title={quality.toUpperCase()}>
                <span className="hidden md:inline">{quality.toUpperCase()}</span>
                <span className="md:hidden font-bold">{quality[0].toUpperCase()}</span>
              </button>
              <button type="button" className="hud-btn" onClick={() => onAction('mute')} aria-label={muted ? 'Unmute' : 'Mute'} title={muted ? 'MUTED' : 'SFX'}>
                <span className="hidden md:inline">{muted ? 'MUTED' : 'SFX'}</span>
                {muted ? (
                  <svg className="w-3.5 h-3.5 md:hidden text-red-300" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M2 6h3l4-3v10L5 10H2V6zm9.5.5L13 8l-1.5 1.5.7.7L13.7 8.7l1.5 1.5.7-.7L14.4 8l1.5-1.5-.7-.7-1.5 1.5-1.5-1.5-.7.7z"/></svg>
                ) : (
                  <svg className="w-3.5 h-3.5 md:hidden" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M2 6h3l4-3v10L5 10H2V6zm9.5-.8a4 4 0 010 5.6l-.8-.8a2.8 2.8 0 000-4l.8-.8z"/></svg>
                )}
              </button>
              <button
                type="button"
                className="hud-btn"
                onClick={() => onAction('headtrack')}
                aria-label="Webcam head tracking"
                title={state.headTrackingError || 'WEBCAM HEAD TRACKING'}
              >
                <span>
                  {state.headTrackingEnabled
                    ? state.headTrackingStatus === 'tracking'
                      ? 'HEAD ●'
                      : state.headTrackingStatus === 'error'
                        ? 'HEAD ERR'
                        : 'HEAD …'
                    : 'HEAD OFF'}
                </span>
              </button>
              {state.headTrackingEnabled && (
                <button type="button" className="hud-btn" onClick={() => onAction('headtrackRecenter')} aria-label="Recenter head tracking" title="RECENTER">
                  <span>CENTER</span>
                </button>
              )}
              {allowPause && (
                <button type="button" className="hud-btn" onClick={() => onAction('pause')} aria-label={paused ? 'Resume' : 'Pause'} title={paused ? 'RESUME' : 'PAUSE'}>
                  <span className="hidden md:inline">{paused ? 'RESUME' : 'PAUSE'}</span>
                  {paused ? (
                    <svg className="w-3.5 h-3.5 md:hidden" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M4 2l9 6-9 6z"/></svg>
                  ) : (
                    <svg className="w-3.5 h-3.5 md:hidden" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M3 2h4v12H3zM9 2h4v12H9z"/></svg>
                  )}
                </button>
              )}
              {debugEnabled && (
                <button type="button" className="hud-btn" onClick={() => onAction('debug')} aria-label="Debug Intel" title="INTEL">
                  <span className="hidden md:inline">INTEL</span>
                  <svg className="w-3.5 h-3.5 md:hidden" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M2 3h12v10H2V3zm2 2v1h8V5H4zm0 3v1h5V8H4z"/></svg>
                </button>
              )}
            </div>
            {renderBuffIcons()}
          </div>

          <div className="hud-corner hud-bottom-left">
            <span>
              <span className="hud-label">SPD</span> <span className="hud-value">{speedKts}</span>
            </span>
            <span>
              <span className="hud-label">BST</span>{' '}
              <span className="hud-segs">
                {Array.from({ length: bstSegsTotal }, (_, i) => (
                  <span key={i} className={`hud-seg ${i < bstFilled ? (aircraft.boostLockedOut ? 'crit' : 'bst') : ''}`} />
                ))}
              </span>
            </span>
            <span>
              <span className="hud-label">{cannonOverheated ? 'OVERHEAT' : 'LSR'}</span>{' '}
              <span className="hud-segs">
                {Array.from({ length: lsrSegsTotal }, (_, i) => (
                  <span key={i} className={`hud-seg ${i < lsrFilled ? lsrClass : ''}`} />
                ))}
              </span>
              {cannonOverheated && <span className="hud-value text-red-400 ml-1">{lsrPct}%</span>}
            </span>
            <span>
              <span className="hud-label">[F] MSL</span>{' '}
              <span className={`hud-value${lockProgress >= 1 ? ' hud-accent' : ''}`}>
                {missileCooldown > 0 ? `${Math.ceil(missileCooldown)}s` : lockProgress >= 1 ? 'LOCK' : 'RDY'}
              </span>
              {mechHands && (
                <span className="ml-2 inline-flex items-center gap-1 align-middle" title="Mech missile hands: fill = aiming, emptying = cooling down">
                  {(
                    [
                      ['L', mechHands.left],
                      ['R', mechHands.right],
                    ] as const
                  ).map(([label, hand]) => {
                    const frac = hand.aim > 0 ? hand.aim : hand.cooldown > 0 ? Math.max(0, 1 - hand.cooldown / 2) : 1;
                    return (
                      <span key={label} className="inline-flex items-center gap-0.5">
                        <span className="hud-label">{label}</span>
                        <span className="inline-block h-2 w-8 border border-emerald-300/60 bg-slate-900/70 align-middle">
                          <span
                            className="block h-full"
                            style={{
                              width: `${Math.round(frac * 100)}%`,
                              background: hand.aim > 0 ? '#22d3ee' : hand.cooldown > 0 ? '#64748b' : '#34d399',
                            }}
                          />
                        </span>
                      </span>
                    );
                  })}
                </span>
              )}
            </span>
            {(empUnlocked || repairUnlocked) && (
              <span>
                {empUnlocked && (
                  <>
                    {' '}
                    <span className="hud-label">[Q] EMP</span>{' '}
                    <span className="hud-value">
                      {empCooldown > 0 ? `${Math.ceil(empCooldown)}s` : 'RDY'}
                    </span>
                  </>
                )}
                {repairUnlocked && (
                  <>
                    {' '}
                    <span className="hud-label">[E] REP</span>{' '}
                    <span className="hud-value">
                      {repairCooldown > 0 ? `${Math.ceil(repairCooldown)}s` : 'RDY'}
                    </span>
                  </>
                )}
              </span>
            )}
          </div>

          <div className="hud-corner hud-bottom-right">
            <span className="hud-label">WASD</span> FLY &nbsp; <span className="hud-label">{state.fireCannonKeyLabel ?? 'SPC'}</span> LASER &nbsp;{' '}
            <span className="hud-label">{state.fireMissileKeyLabel ?? 'F'}</span> MSL &nbsp; <span className="hud-label">{state.rearMissileKeyLabel ?? 'Z'}</span> REAR &nbsp;{' '}
            <span className="hud-label">{state.evadeKeyLabel ?? 'X'}</span> EVADE &nbsp; <span className="hud-label">V/T/P</span>
            {debugEnabled ? ' / F1 INTEL' : ''}
          </div>
        </>
      )}

      {networkQuality && (
        <div
          className={`hud-network ${networkQuality.quality}`}
          role="status"
          aria-label={`Network ${networkQuality.quality}`}
        >
          {networkQuality.quality === 'host'
            ? 'HOST'
            : networkQuality.quality === 'background'
              ? 'HOST TAB WAS HIDDEN'
              : `NET ${networkQuality.rttMs}ms ±${networkQuality.jitterMs}ms · ${networkQuality.quality.toUpperCase()}${networkQuality.clockOffsetMs === null
                ? ''
                : ` · SYNC ${networkQuality.clockOffsetMs >= 0 ? '+' : ''}${networkQuality.clockOffsetMs}ms`
              }`}
        </div>
      )}

      {mission?.phase === 'briefing' && (
        <div className="absolute top-[14%] left-1/2 -translate-x-1/2 -translate-y-1/2 text-center pointer-events-none px-5 py-2.5 bg-slate-950/90 border border-sky-400/70">
          <div className="text-[11px] font-bold tracking-[0.2em] text-sky-300">
            LEVEL {level} — {mission.levelName.toUpperCase()}
          </div>
          <div className="text-xs font-bold tracking-[0.14em] text-white mt-0.5">
            MISSION: {mission.label}
          </div>
          {directorMode && runSeed !== undefined && (
            <div className="text-[10px] font-bold tracking-[0.18em] text-cyan-300/90 mt-0.5">
              SEED {runSeed}
            </div>
          )}
          {(mission.modifiers?.length ?? 0) > 0 && (
            <div className="mt-1.5 flex flex-col gap-0.5">
              {mission.modifiers!.map((m) => (
                <div key={m.name} className="text-[10px] font-bold tracking-[0.12em] text-amber-300">
                  {m.name.toUpperCase()}: <span className="text-amber-100/80">{m.description}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {mission?.phase === 'boss_intro' && (
        <div className="absolute top-[14%] left-1/2 -translate-x-1/2 -translate-y-1/2 text-center pointer-events-none px-6 py-3 bg-red-950/90 border-2 border-red-500">
          <div className="text-[11px] font-bold tracking-[0.22em] text-red-300">
            WARNING: BOSS APPROACHING
          </div>
          <div className="text-sm font-bold tracking-[0.16em] text-white mt-0.5">
            {mission.levelName.toUpperCase()}
          </div>
        </div>
      )}

      {objectiveHint && (
        <div
          className="absolute top-[14%] right-3 md:right-5 z-20 w-[min(76vw,19rem)] border border-sky-300/80 bg-slate-950/95 px-3 py-2 text-left shadow-lg pointer-events-none"
          role="status"
          aria-live="polite"
        >
          <div className="text-[10px] font-bold tracking-[0.16em] text-sky-300">OBJECTIVE TIP</div>
          <div className="mt-1 text-xs leading-relaxed font-semibold text-white">{objectiveHint}</div>
        </div>
      )}

      {boss && (
        <div className="absolute top-12 md:top-3 left-1/2 -translate-x-1/2 pointer-events-none w-72 max-w-[75vw] bg-slate-950/85 border border-red-500/70 px-3 py-1.5">
          <div className="flex items-center justify-between text-[10px] font-bold tracking-[0.14em] text-red-200 mb-1">
            <span>
              {boss.displayName}
              {boss.invulnerable ? ' [SHIELDED]' : ''}
            </span>
            <span>
              PHASE {boss.phase}/{boss.maxPhases}
            </span>
          </div>
          <div className="w-full h-2 bg-slate-800 overflow-hidden">
            <div
              className="h-full bg-red-500 transition-all duration-75"
              style={{ width: `${Math.max(0, Math.min(100, (boss.health / Math.max(1, boss.maxHealth)) * 100))}%` }}
            />
          </div>
        </div>
      )}

      {mission?.phase === 'cleared' && (
        <div className="absolute top-[14%] left-1/2 -translate-x-1/2 -translate-y-1/2 text-center pointer-events-none px-5 py-2 bg-emerald-950/90 border border-emerald-400">
          <div className="text-xs font-bold tracking-[0.2em] text-emerald-200">
            MISSION COMPLETE
          </div>
        </div>
      )}

      {pvp && (
        <>
          <section className="hud-pvp-board" aria-label="PvP scoreboard">
            <header>
              <b>PvP</b>
              <span>{pvpClock}</span>
              <span>{pvpLimitLabel}</span>
            </header>
            {pvpSorted.map((p) => (
              <div key={p.id} className={`hud-pvp-row${p.id === pvp.localPlayerId ? ' local' : ''}`}>
                <span>
                  {p.name}
                  {pvp.players.some((x) => x.team === p.team && x.id !== p.id) && (
                    <small> T{p.team}</small>
                  )}
                </span>
                <b>{p.kills}</b>
                <span>
                  {p.phase === 'respawning'
                    ? `R${Math.ceil(p.respawnTimer)}s`
                    : p.invulnerabilityTimer > 0
                      ? `S${Math.ceil(p.invulnerabilityTimer)}s`
                      : `${p.deaths}D`}
                </span>
              </div>
            ))}
          </section>

          {pvp.result && (
            <div className="hud-pvp-result" role="status" aria-live="polite">
              <span>MATCH COMPLETE</span>
              <strong>
                {pvp.result.winnerTeam !== null
                  ? `TEAM ${pvp.result.winnerTeam} WINS`
                  : (() => {
                    const winners = pvp.players.filter((p) => pvp.result!.winnerIds.includes(p.id));
                    return winners.length === 1 ? `${winners[0].name} WINS` : 'DRAW';
                  })()}
              </strong>
              <small>
                {pvp.result.reason === 'killLimit'
                  ? 'KILL LIMIT REACHED'
                  : pvp.result.reason === 'time'
                    ? 'TIME EXPIRED'
                    : 'OTHER PILOTS LEFT'}
              </small>
            </div>
          )}
        </>
      )}

      {hitMarker && (
        <div className="hud-hit-marker" role="img" aria-label="Hit confirmed">
          +
        </div>
      )}

      {damageDirectionDegrees !== null && (
        <div
          className="hud-damage-direction"
          role="img"
          aria-label="Damage from direction"
          style={{ transform: `translate(-50%,-50%) rotate(${damageDirectionDegrees}deg)` }}
        >
          ▲
        </div>
      )}

      {ejectionPhase !== 'idle' && (
        <div className="absolute top-[18%] left-1/2 -translate-x-1/2 -translate-y-1/2 px-4 py-2 bg-slate-900/90 border border-amber-400 text-amber-200 font-bold text-xs tracking-widest whitespace-nowrap text-center">
          <div>{(ejectionCharacter === 'mech-trooper' ? PHASE_MESSAGES_MECH : PHASE_MESSAGES)[ejectionPhase]}</div>
          {(ejectionRemainingSec ?? 0) > 0.05 && (
            <div className="text-[10px] text-sky-300 mt-0.5">
              RESPAWN IN {ejectionRemainingSec!.toFixed(1)}S
            </div>
          )}
        </div>
      )}

      {hullRatio <= 0.25 && ejectionPhase === 'idle' && <div className="hud-lowhp-vignette" aria-hidden="true" />}
      {!isCockpit && ejectionPhase === 'idle' && aircraft.altitudeAboveGround < 22 && aircraft.speed > 150 && (
        <>
          <div className="hud-speedline hud-speedline-left" aria-hidden="true" />
          <div className="hud-speedline hud-speedline-right" aria-hidden="true" />
        </>
      )}
      {transientBanner && ejectionPhase === 'idle' && (
        <div className="absolute top-[16%] left-1/2 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap font-bold tracking-[0.2em] px-4 py-2 bg-amber-950/90 border-2 border-yellow-300 text-yellow-200 text-sm z-10">
          {transientBanner}
        </div>
      )}
      {grazeActive && ejectionPhase === 'idle' && (
        <div className="absolute top-[31%] left-1/2 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap font-bold tracking-widest px-2.5 py-1 bg-cyan-950/85 border border-cyan-300 text-cyan-200 text-[11px]">
          GRAZE!
        </div>
      )}
      {comboCount !== undefined && comboCount >= 2 && ejectionPhase === 'idle' && (
        <div className="absolute top-[76px] left-3 font-bold tracking-widest text-amber-300 text-sm drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]">
          x{comboCount} COMBO
        </div>
      )}

      {paused && (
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
                onClick={() => onAction('pause')}
                aria-label="Resume"
              >
                RESUME
              </button>
              <button
                type="button"
                className="hud-btn pointer-events-auto"
                onClick={() => setControlsOpen(true)}
                aria-label="Controls"
              >
                CONTROLS
              </button>
            </div>
          </div>
        </div>
      )}

      <ControlsPanel
        open={controlsOpen}
        bindings={internalBindings}
        onChange={handleBindingsChange}
        onClose={() => setControlsOpen(false)}
      />

      {cinematicActive && ejectionPhase === 'idle' && (
        <>
          <div className="absolute top-0 inset-x-0 h-[6vh] bg-black z-20 pointer-events-none" aria-hidden="true" />
          <div className="absolute bottom-0 inset-x-0 h-[6vh] bg-black z-20 pointer-events-none" aria-hidden="true" />
          <button
            type="button"
            className="hud-btn pointer-events-auto absolute bottom-[7vh] right-3 z-30"
            onClick={() => onAction('skipCinematic')}
            aria-label="Skip cinematic"
            title="SKIP"
          >
            SKIP ▸▸
          </button>
        </>
      )}

      {rerollConfirm.open && (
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
      )}

      {missileBanner}
    </div>
  );
};
