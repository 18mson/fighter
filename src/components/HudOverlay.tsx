import React from 'react';
import { BUFF_BY_ID, type BuffId } from '../core/RoguelikeManager';
import type { EjectionPhase } from '../entities/EjectionSequence';
import { useGameStore } from '../store/gameStore';
import { radToDeg } from '../utils/MathUtils';

export type HudAction = 'cam' | 'weather' | 'quality' | 'mute' | 'debug';

interface HudOverlayProps {
  onAction: (action: HudAction) => void;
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

export const HudOverlay: React.FC<HudOverlayProps> = ({ onAction }) => {
  const state = useGameStore((s) => s.hud);
  if (!state) return null;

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
    quality,
    seed,
    weather,
    muted,
    score,
    deaths,
    trainingMode,
    ejectionPhase,
    ejectionRemainingSec,
    lockProgress,
    missileCooldown,
    cannonEnergy,
    cannonOverheated,
    incoming,
    evadeFeedback,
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

  const isCockpit = cameraMode === 'cockpit' && ejectionPhase === 'idle';

  const buffCounts = new Map<BuffId, number>();
  for (const id of activeBuffs) {
    buffCounts.set(id, (buffCounts.get(id) ?? 0) + 1);
  }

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
    if (evadeFeedback === 'evaded') {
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
          {evadeReady ? 'EVADE NOW! PRESS [X]' : 'ROLL RECHARGING...'}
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
            <button type="button" className="hud-btn" onClick={() => onAction('cam')}>
              {cameraMode.toUpperCase()}
            </button>
            <button type="button" className="hud-btn" onClick={() => onAction('quality')}>
              {quality.toUpperCase()}
            </button>
            {debugEnabled && (
              <button type="button" className="hud-btn" onClick={() => onAction('debug')}>
                INTEL
              </button>
            )}
          </div>
          {renderBuffIcons()}
        </div>
        </>
      ) : (
        <>
          <div className="hud-corner hud-top-left">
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

          <div className="hud-corner hud-top-right">
            <div className="hud-btn-row" title={`Seed ${seed}`}>
              <button type="button" className="hud-btn" onClick={() => onAction('cam')}>
                {cameraMode.toUpperCase()}
              </button>
              <button type="button" className="hud-btn" onClick={() => onAction('weather')}>
                {weather.toUpperCase()}
              </button>
              <button type="button" className="hud-btn" onClick={() => onAction('quality')}>
                {quality.toUpperCase()}
              </button>
              <button type="button" className="hud-btn" onClick={() => onAction('mute')}>
                {muted ? 'MUTED' : 'SFX'}
              </button>
              {debugEnabled && (
                <button type="button" className="hud-btn" onClick={() => onAction('debug')}>
                  INTEL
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
                  <span key={i} className={`hud-seg ${i < bstFilled ? 'bst' : ''}`} />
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
            <span className="hud-label">WASD</span> FLY &nbsp; <span className="hud-label">SPC</span> LASER &nbsp;{' '}
            <span className="hud-label">F</span> MSL &nbsp; <span className="hud-label">Z</span> REAR &nbsp;{' '}
            <span className="hud-label">X</span> EVADE &nbsp; <span className="hud-label">C/T/P</span>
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

      {boss && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 pointer-events-none w-72 max-w-[75vw] bg-slate-950/85 border border-red-500/70 px-3 py-1.5">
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
          <div>{PHASE_MESSAGES[ejectionPhase]}</div>
          {(ejectionRemainingSec ?? 0) > 0.05 && (
            <div className="text-[10px] text-sky-300 mt-0.5">
              RESPAWN IN {ejectionRemainingSec!.toFixed(1)}S
            </div>
          )}
        </div>
      )}

      {missileBanner}
    </div>
  );
};
