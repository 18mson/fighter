import type { QualityPreset } from '../core/GameConfig';
import { BUFF_BY_ID, type BuffId } from '../core/RoguelikeManager';
import { getProjectionViewport, projectPoint, worldToCameraSpace } from '../engine/Projection';
import type { EjectionPhase } from '../entities/EjectionSequence';
import type { EnemyAircraft } from '../entities/EnemyManager';
import type { IncomingMissileStatus } from '../entities/MissileSystem';
import type { AircraftState, CameraMode, CameraState, Vector3 } from '../types';
import { radToDeg } from '../utils/MathUtils';
import type { WeatherMode } from '../world/Ocean';
import type { MatchResult } from '../sim/GameMode';
import type { NetworkQuality } from '../core/MatchDriver';

export interface HudState {
  aircraft: AircraftState;
  maxHealth: number;
  level: number;
  killsInLevel: number;
  killsRequired: number;
  empUnlocked: boolean;
  empCooldown: number;
  repairUnlocked: boolean;
  repairCooldown: number;
  activeBuffs: readonly BuffId[];
  cameraMode: CameraMode;
  quality: QualityPreset;
  seed: number;
  mouseSteer: boolean;
  weather: WeatherMode;
  muted: boolean;
  score: number;
  bestScore: number;
  ejectionPhase: EjectionPhase;
  lockProgress: number;
  missileCooldown: number;
  cannonEnergy: number;
  cannonOverheated: boolean;
  incoming: IncomingMissileStatus;
  evadeFeedback: EvadeFeedback;
  evadeReady: boolean;
  pvp: null | {
    localPlayerId: number;
    elapsed: number;
    timeLimitSeconds: number;
    limit: 'kills' | 'time';
    killLimit: number;
    result: MatchResult | null;
    players: { id: number; name: string; team: number; kills: number; deaths: number; phase: string; respawnTimer: number; invulnerabilityTimer: number }[];
  };
  hitMarker: boolean;
  damageDirectionDegrees: number | null;
  networkQuality: NetworkQuality | null;
  debugEnabled: boolean;
}

const HTML_ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = (value: string): string => value.replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);

export interface CockpitRadarBlip {
  dx: number;
  dy: number;
  kind: 'enemy' | 'missile' | 'ally' | 'rival';
}

export type EvadeFeedback = 'none' | 'evaded' | 'early';

const BASE_RING_GREEN_R = 14;
const BASE_RING_MAX_R = 42;

/** Crisp midpoint circle made of integer pixels (no antialiasing, matches the pixel-art look). */
function pixelCircle(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  thickness: number
): void {
  for (let t = 0; t < thickness; t++) {
    const rad = r - t;
    let x = rad;
    let y = 0;
    let err = 1 - rad;
    while (x >= y) {
      ctx.fillRect(cx + x, cy + y, 1, 1);
      ctx.fillRect(cx + y, cy + x, 1, 1);
      ctx.fillRect(cx - y, cy + x, 1, 1);
      ctx.fillRect(cx - x, cy + y, 1, 1);
      ctx.fillRect(cx - x, cy - y, 1, 1);
      ctx.fillRect(cx - y, cy - x, 1, 1);
      ctx.fillRect(cx + y, cy - x, 1, 1);
      ctx.fillRect(cx + x, cy - y, 1, 1);
      y++;
      if (err < 0) {
        err += 2 * y + 1;
      } else {
        x--;
        err += 2 * (y - x) + 1;
      }
    }
  }
}

export class HUD {
  private readonly container?: HTMLElement;
  private lastHtml = '';

  constructor(container?: HTMLElement) {
    this.container = container;
  }

  update(state: HudState): void {
    if (!this.container) return;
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
      ejectionPhase,
      lockProgress,
      incoming,
      evadeFeedback,
      evadeReady,
      pvp,
      hitMarker,
      damageDirectionDegrees,
      networkQuality,
      debugEnabled,
    } = state;
    const speedKts = Math.round(aircraft.speed * 1.4);
    const altMeters = Math.round(aircraft.position.z * 2.5);
    let headingDeg = Math.round(radToDeg(aircraft.yaw)) % 360;
    if (headingDeg < 0) headingDeg += 360;

    const hullSegsTotal = 8;
    const hullRatio = Math.max(0, Math.min(1, aircraft.health / Math.max(1, maxHealth)));
    const hullFilled = Math.ceil(hullRatio * hullSegsTotal);
    const hullClass = hullRatio <= 0.25 ? 'crit' : hullRatio <= 0.5 ? 'warn' : 'on';
    let hullHtml = '<span class="hud-segs">';
    for (let i = 0; i < hullSegsTotal; i++) {
      hullHtml += `<span class="hud-seg ${i < hullFilled ? hullClass : ''}"></span>`;
    }
    hullHtml += '</span>';

    const bstSegsTotal = 6;
    const bstFilled = Math.round(Math.max(0, Math.min(1, aircraft.boost)) * bstSegsTotal);
    let bstHtml = '<span class="hud-segs">';
    for (let i = 0; i < bstSegsTotal; i++) {
      bstHtml += `<span class="hud-seg ${i < bstFilled ? 'bst' : ''}"></span>`;
    }
    bstHtml += '</span>';

    const isCockpit = cameraMode === 'cockpit' && ejectionPhase === 'idle';
    const debugButton = debugEnabled ? '<button class="hud-btn" data-hud-action="debug">INTEL</button>' : '';
    const networkHtml = networkQuality
      ? `<div class="hud-network ${networkQuality.quality}" role="status" aria-label="Network ${networkQuality.quality}">${networkQuality.quality === 'host' ? 'HOST' : networkQuality.quality === 'background' ? 'HOST TAB WAS HIDDEN' : `NET ${networkQuality.rttMs}ms ±${networkQuality.jitterMs}ms · ${networkQuality.quality.toUpperCase()}${networkQuality.clockOffsetMs === null ? '' : ` · SYNC ${networkQuality.clockOffsetMs >= 0 ? '+' : ''}${networkQuality.clockOffsetMs}ms`}`}</div>`
      : '';

    const phaseMessages: Record<EjectionPhase, string> = {
      idle: '',
      eject: 'EJECTING PILOT!',
      parachute: 'PARACHUTE DEPLOYED // RESCUE JET INBOUND',
      rendezvous: 'RESCUE JET ON APPROACH...',
      boarding: 'BOARDING NEW AIRCRAFT...',
      closing: 'CANOPY LOCKED // IGNITION',
      departure: 'RESCUE JET DEPARTING // STANDBY',
    };

    const crashBanner =
      ejectionPhase !== 'idle'
        ? `<div style="position:absolute;top:18%;left:50%;transform:translate(-50%,-50%);padding:8px 16px;background:rgba(15,23,42,0.88);border:1px solid #fbbf24;color:#fde68a;font-weight:700;font-size:12px;letter-spacing:0.1em;white-space:nowrap;">${phaseMessages[ejectionPhase]}</div>`
        : '';

    let missileBanner = '';
    if (ejectionPhase === 'idle') {
      const base =
        'position:absolute;top:24%;left:50%;transform:translate(-50%,-50%);font-weight:700;letter-spacing:0.1em;white-space:nowrap;';
      if (evadeFeedback === 'evaded') {
        missileBanner = `<div style="${base}padding:6px 14px;background:rgba(6,78,59,0.88);border:1px solid #34d399;color:#a7f3d0;font-size:12px;">MISSILE EVADED!</div>`;
      } else if (evadeFeedback === 'early') {
        missileBanner = `<div style="${base}padding:6px 14px;background:rgba(30,41,59,0.9);border:1px solid #94a3b8;color:#e2e8f0;font-size:12px;">TOO EARLY! WAIT FOR THE RING</div>`;
      } else if (incoming.inEvadeWindow) {
        const text = evadeReady ? 'EVADE NOW! PRESS [X]' : 'ROLL RECHARGING...';
        missileBanner = `<div style="${base}padding:8px 16px;background:rgba(127,29,29,0.92);border:2px solid #f87171;color:#fef08a;font-size:13px;letter-spacing:0.12em;">${text}</div>`;
      } else if (incoming.count > 0) {
        // Rounded to 50 m so the banner doesn't rebuild every frame
        const dist = Math.round(incoming.minDistance / 50) * 50;
        missileBanner = `<div style="${base}padding:6px 14px;background:rgba(120,53,15,0.88);border:1px solid #fbbf24;color:#fde68a;font-size:11px;">MISSILE INBOUND (${incoming.count}) // ~${dist}M</div>`;
      } else if (lockProgress > 0.05) {
        const pct = Math.min(100, Math.round(lockProgress * 100));
        missileBanner = `<div style="${base}padding:5px 12px;background:rgba(15,23,42,0.82);border:1px solid #38bdf8;color:#bae6fd;font-size:11px;">LOCKING TARGET ${pct}%</div>`;
      }
    }

    const empTag = empUnlocked
      ? ` <span class="hud-label">[Q] EMP</span> <span class="hud-value">${empCooldown > 0 ? `${Math.ceil(empCooldown)}s` : 'RDY'}</span>`
      : '';
    const repTag = repairUnlocked
      ? ` <span class="hud-label">[E] REP</span> <span class="hud-value">${repairCooldown > 0 ? `${Math.ceil(repairCooldown)}s` : 'RDY'}</span>`
      : '';

    let buffIconsHtml = '';
    if (activeBuffs.length > 0) {
      const counts = new Map<BuffId, number>();
      for (const id of activeBuffs) {
        counts.set(id, (counts.get(id) ?? 0) + 1);
      }
      const items: string[] = [];
      for (const [id, count] of counts.entries()) {
        const def = BUFF_BY_ID[id];
        if (!def) continue;
        const badge = count > 1 ? `<span class="hud-buff-count">x${count}</span>` : '';
        items.push(
          `<div class="hud-buff-icon" style="--buff-accent:${def.accentColor}" title="${def.title}: ${def.description}">${def.icon}${badge}</div>`
        );
      }
      buffIconsHtml = `<div class="hud-buff-icons">${items.join('')}</div>`;
    }

    const cornerHtml = isCockpit
      ? `
      <div class="hud-corner hud-top-right">
        <div class="hud-btn-row">
          <button class="hud-btn" data-hud-action="cam">${cameraMode.toUpperCase()}</button>
          <button class="hud-btn" data-hud-action="quality">${quality.toUpperCase()}</button>
          ${debugButton}
        </div>
        ${buffIconsHtml}
      </div>`
      : `
      <div class="hud-corner hud-top-left">
        <div class="hud-row">
          <span><span class="hud-label">KILLS</span> <span class="hud-value">${String(score).padStart(2, '0')}</span></span>
          <span><span class="hud-label">HULL</span> ${hullHtml}</span>
        </div>
        <div class="hud-row">
          <span class="hud-label">LVL</span> <span class="hud-value hud-accent">${level}</span>
          <span class="hud-label">(${killsInLevel}/${killsRequired})</span>
          <span class="hud-label">ALT</span> <span class="hud-value">${altMeters}M</span>
          <span class="hud-label">HDG</span> <span class="hud-value">${String(headingDeg).padStart(3, '0')}°</span>
        </div>
      </div>
      <div class="hud-corner hud-top-right">
        <div class="hud-btn-row" title="Seed ${seed}">
          <button class="hud-btn" data-hud-action="cam">${cameraMode.toUpperCase()}</button>
          <button class="hud-btn" data-hud-action="weather">${weather.toUpperCase()}</button>
          <button class="hud-btn" data-hud-action="quality">${quality.toUpperCase()}</button>
          <button class="hud-btn" data-hud-action="mute">${muted ? 'MUTED' : 'SFX'}</button>
          ${debugButton}
        </div>
        ${buffIconsHtml}
      </div>
      <div class="hud-corner hud-bottom-left">
        <span><span class="hud-label">SPD</span> <span class="hud-value">${speedKts}</span></span>
        <span><span class="hud-label">BST</span> ${bstHtml}</span>
        ${empUnlocked || repairUnlocked ? `<span>${empTag}${repTag}</span>` : ''}
      </div>
      <div class="hud-corner hud-bottom-right">
        <span class="hud-label">WASD</span> FLY &nbsp; <span class="hud-label">SPC</span> FIRE &nbsp; <span class="hud-label">Z</span> REAR &nbsp; <span class="hud-label">X</span> EVADE &nbsp; <span class="hud-label">C/T/P</span>${debugEnabled ? ' / F1 INTEL' : ''}
      </div>
    `;

    let pvpHtml = '';
    if (pvp) {
      const remaining = Math.max(0, Math.ceil(pvp.timeLimitSeconds - pvp.elapsed));
      const clock = `${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}`;
      const rows = [...pvp.players]
        .sort((a, b) => b.kills - a.kills || a.deaths - b.deaths || a.id - b.id)
        .map((p) => `<div class="hud-pvp-row${p.id === pvp.localPlayerId ? ' local' : ''}"><span>${escapeHtml(p.name)}${pvp.players.some((x) => x.team === p.team && x.id !== p.id) ? ` <small>T${p.team}</small>` : ''}</span><b>${p.kills}</b><span>${p.phase === 'respawning' ? `R${Math.ceil(p.respawnTimer)}s` : p.invulnerabilityTimer > 0 ? `S${Math.ceil(p.invulnerabilityTimer)}s` : `${p.deaths}D`}</span></div>`)
        .join('');
      const limitLabel = pvp.limit === 'kills' ? `FIRST TO ${pvp.killLimit}` : `TIME LIMIT ${clock}`;
      pvpHtml = `<section class="hud-pvp-board" aria-label="PvP scoreboard"><header><b>PvP</b><span>${clock}</span><span>${limitLabel}</span></header>${rows}</section>`;
      if (pvp.result) {
        const winners = pvp.players.filter((p) => pvp.result!.winnerIds.includes(p.id));
        const title = pvp.result.winnerTeam !== null
          ? `TEAM ${pvp.result.winnerTeam} WINS`
          : winners.length === 1 ? `${escapeHtml(winners[0].name)} WINS` : 'DRAW';
        const reason = pvp.result.reason === 'killLimit' ? 'KILL LIMIT REACHED' : pvp.result.reason === 'time' ? 'TIME EXPIRED' : 'OTHER PILOTS LEFT';
        pvpHtml += `<div class="hud-pvp-result" role="status" aria-live="polite"><span>MATCH COMPLETE</span><strong>${title}</strong><small>${reason}</small></div>`;
      }
    }
    const feedbackHtml = `${hitMarker ? '<div class="hud-hit-marker" role="img" aria-label="Hit confirmed">+</div>' : ''}${
      damageDirectionDegrees === null ? '' : `<div class="hud-damage-direction" role="img" aria-label="Damage from direction" style="transform:translate(-50%,-50%) rotate(${damageDirectionDegrees}deg)">▲</div>`
    }`;

    const html = `
      ${cornerHtml}
      ${networkHtml}
      ${pvpHtml}
      ${feedbackHtml}
      ${crashBanner}
      ${missileBanner}
    `;

    if (html !== this.lastHtml) {
      this.container.innerHTML = html;
      this.lastHtml = html;
    }
  }

  renderLockReticle(
    ctx: CanvasRenderingContext2D,
    camera: CameraState,
    targetPos: Vector3,
    lockProgress: number
  ): void {
    const vp = getProjectionViewport();
    const proj = projectPoint(targetPos, camera, vp);
    if (!proj.visible) return;

    const sy = vp.height / 216;
    const cx = Math.round(proj.screenX);
    const cy = Math.round(proj.screenY);
    const locked = lockProgress >= 0.98;
    const r = Math.max(6, Math.round((15 - Math.min(1, lockProgress) * 7) * sy));
    const arm = Math.max(3, Math.round(4 * sy));

    ctx.save();
    ctx.strokeStyle = locked ? '#ef4444' : '#fbbf24';
    ctx.lineWidth = 1;

    // Corner brackets
    ctx.beginPath();
    ctx.moveTo(cx - r, cy - r + arm);
    ctx.lineTo(cx - r, cy - r);
    ctx.lineTo(cx - r + arm, cy - r);

    ctx.moveTo(cx + r - arm, cy - r);
    ctx.lineTo(cx + r, cy - r);
    ctx.lineTo(cx + r, cy - r + arm);

    ctx.moveTo(cx - r, cy + r - arm);
    ctx.lineTo(cx - r, cy + r);
    ctx.lineTo(cx - r + arm, cy + r);

    ctx.moveTo(cx + r - arm, cy + r);
    ctx.lineTo(cx + r, cy + r);
    ctx.lineTo(cx + r, cy + r - arm);
    ctx.stroke();

    // Inner tracking diamond around locked/locking enemy (matching reference)
    const dr = Math.max(4, r - 3);
    ctx.strokeStyle = locked ? 'rgba(239, 68, 68, 0.85)' : 'rgba(251, 191, 36, 0.55)';
    ctx.beginPath();
    ctx.moveTo(cx, cy - dr);
    ctx.lineTo(cx + dr, cy);
    ctx.lineTo(cx, cy + dr);
    ctx.lineTo(cx - dr, cy);
    ctx.closePath();
    ctx.stroke();

    ctx.restore();
  }

  /**
   * Renders crisp dark-bordered red pixel edge markers indicating offscreen enemies.
   */
  renderEnemyEdgeMarkers(
    ctx: CanvasRenderingContext2D,
    camera: CameraState,
    enemies: readonly EnemyAircraft[]
  ): void {
    for (let i = 0; i < enemies.length; i++) {
      const e = enemies[i];
      if (!e.alive) continue;
      this.drawOffscreenMarker(ctx, camera, e.position, '#ef4444');
    }
  }

  /** Name and health bar above other pilots who are on screen (teal = teammate, orange = rival). */
  renderPlayerTags(
    ctx: CanvasRenderingContext2D,
    camera: CameraState,
    players: readonly {
      name: string;
      team: number;
      phase: string;
      state: { position: Vector3; health: number };
      progression: { modifiers: { maxHealth: number } };
    }[],
    localTeam: number
  ): void {
    const vp = getProjectionViewport();
    const k = vp.height / 216;
    for (const p of players) {
      if (p.phase !== 'alive') continue;
      const proj = projectPoint(p.state.position, camera, vp);
      if (!proj.visible) continue;
      const dist = Math.hypot(
        p.state.position.x - camera.position.x,
        p.state.position.y - camera.position.y,
        p.state.position.z - camera.position.z
      );
      if (dist > 1800) continue;

      const color = p.team === localTeam ? '#5eead4' : '#fb923c';
      const cx = Math.round(proj.screenX);
      const top = Math.round(proj.screenY - 16 * k);
      const barW = Math.round(24 * k);
      const barH = Math.max(1, Math.round(2 * k));
      const frac = Math.max(0, Math.min(1, p.state.health / Math.max(1, p.progression.modifiers.maxHealth)));

      ctx.save();
      ctx.font = `bold ${Math.max(6, Math.round(6 * k))}px monospace`;
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(2,6,23,0.75)';
      ctx.fillText(p.name, cx + 1, top + 1);
      ctx.fillStyle = color;
      ctx.fillText(p.name, cx, top);
      ctx.fillStyle = 'rgba(2,6,23,0.75)';
      ctx.fillRect(cx - Math.floor(barW / 2) - 1, top + 3, barW + 2, barH + 2);
      ctx.fillStyle = frac > 0.35 ? color : '#ef4444';
      ctx.fillRect(cx - Math.floor(barW / 2), top + 4, Math.round(barW * frac), barH);
      ctx.restore();
    }
  }

  /** Draws screen-edge indicators for other human pilots when they are offscreen. */
  renderPlayerEdgeMarkers(
    ctx: CanvasRenderingContext2D,
    camera: CameraState,
    players: readonly { state: { position: Vector3 }; team: number; phase: string }[],
    localTeam: number
  ): void {
    for (let i = 0; i < players.length; i++) {
      const p = players[i];
      if (p.phase !== 'alive') continue;
      const color = p.team === localTeam ? '#5eead4' : '#fb923c';
      this.drawOffscreenMarker(ctx, camera, p.state.position, color);
    }
  }

  private drawOffscreenMarker(
    ctx: CanvasRenderingContext2D,
    camera: CameraState,
    position: Vector3,
    color: string
  ): void {
    const { width, height } = getProjectionViewport();
    const halfW = width * 0.5;
    const halfH = height * 0.5;
    const margin = 5;
    const innerBoundX = halfW - margin;
    const innerBoundY = halfH - margin;

    const cam = worldToCameraSpace(position, camera);
    if (cam.depth > 8) {
      const scale = camera.focalLength / cam.depth;
      const sx = halfW + cam.x * scale;
      const sy = halfH - cam.z * scale;
      if (sx >= margin && sx <= width - margin && sy >= margin && sy <= height - margin) {
        return; // Already visible inside viewport
      }
    }

    let dx = cam.x;
    let dy = -cam.z;
    if (cam.depth <= 8 && Math.abs(dx) < 1e-3 && Math.abs(dy) < 1e-3) {
      dy = 1;
    } else if (cam.depth <= 0 && Math.abs(dy) < Math.abs(dx) * 0.25) {
      dy = Math.abs(dy) + 12;
    }

    const absX = Math.abs(dx);
    const absY = Math.abs(dy);
    if (absX < 1e-4 && absY < 1e-4) return;

    const tx = absX > 1e-4 ? innerBoundX / absX : 1e9;
    const ty = absY > 1e-4 ? innerBoundY / absY : 1e9;
    const tEdge = Math.min(tx, ty);

    const ex = Math.round(Math.max(margin, Math.min(width - margin, halfW + dx * tEdge)));
    const ey = Math.round(Math.max(margin, Math.min(height - margin, halfH + dy * tEdge)));

    ctx.fillStyle = '#0a0f1c';
    ctx.fillRect(ex - 3, ey - 3, 6, 6);
    ctx.fillStyle = color;
    ctx.fillRect(ex - 2, ey - 2, 4, 4);
  }

  /**
   * Evasion timing indicator, drawn over the player aircraft.
   *
   * The outer ring is driven by TIME-to-impact (not distance): it always starts at the same
   * size (RING_MAX_R) when the missile is RING_SHOW_TTI seconds away and shrinks linearly until
   * it sits exactly on the green ring at the moment the evade window opens
   * (TTI = EVADE_TTI_MAX). It never shrinks past the green ring; once locked it pulses.
   */
  renderEvasionRings(
    ctx: CanvasRenderingContext2D,
    camera: CameraState,
    cameraMode: CameraMode,
    playerPos: Vector3,
    incoming: IncomingMissileStatus,
    ringProgress: number,
    timeSec: number,
    evadeReady: boolean
  ): void {
    if (!incoming.ringVisible) return;

    const vp = getProjectionViewport();
    const sy = vp.height / 216;
    const ringGreenR = Math.round(BASE_RING_GREEN_R * sy);
    const ringMaxR = Math.round(BASE_RING_MAX_R * sy);
    let cx = Math.round(vp.width * 0.5);
    let cy = Math.round(vp.height * 0.5);

    if (cameraMode !== 'cockpit') {
      const proj = projectPoint(playerPos, camera, vp);
      if (!proj.visible) return;
      cx = Math.round(proj.screenX);
      cy = Math.round(proj.screenY);
    }

    const p = Math.min(1, Math.max(0, ringProgress));
    const locked = incoming.inEvadeWindow;
    const outerR = Math.round(ringGreenR + (1 - p) * (ringMaxR - ringGreenR));
    const flash = Math.floor(timeSec * 12) % 2 === 0;

    ctx.save();

    // Static target ring (green) with cardinal ticks
    const greenColor = !evadeReady ? '#64748b' : locked ? '#4ade80' : '#22c55e';
    ctx.globalAlpha = locked ? 1 : 0.85;
    ctx.fillStyle = greenColor;
    pixelCircle(ctx, cx, cy, ringGreenR, locked ? 2 : 1);
    for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]] as const) {
      const x0 = cx + dx * (ringGreenR + 2);
      const y0 = cy + dy * (ringGreenR + 2);
      ctx.fillRect(Math.min(x0, x0 + dx * 2), Math.min(y0, y0 + dy * 2), dx !== 0 ? 3 : 1, dy !== 0 ? 3 : 1);
    }

    // Shrinking outer ring: yellow -> orange as it closes in, white/red flash once locked
    ctx.globalAlpha = 0.75 + 0.25 * p;
    if (locked) {
      ctx.globalAlpha = 1;
      ctx.fillStyle = !evadeReady ? '#94a3b8' : flash ? '#ffffff' : '#f87171';
      pixelCircle(ctx, cx, cy, ringGreenR + 2, 2);
    } else {
      ctx.fillStyle = p > 0.66 ? '#fb923c' : '#fbbf24';
      pixelCircle(ctx, cx, cy, outerR, p > 0.25 ? 2 : 1);
    }

    ctx.globalAlpha = 1;
    if (locked) {
      ctx.font = 'bold 7px monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = !evadeReady ? '#94a3b8' : '#fef08a';
      ctx.fillText(evadeReady ? '[X] EVADE' : 'RECHARGING', cx, cy + ringGreenR + 11);
    }
    ctx.restore();
  }

  renderCockpitOverlay(
    ctx: CanvasRenderingContext2D,
    camera: CameraState,
    aircraft: AircraftState,
    options?: {
      maxHealth: number;
      level: number;
      killsInLevel: number;
      killsRequired: number;
      incomingCount: number;
      empUnlocked: boolean;
      empCooldown: number;
      repairUnlocked: boolean;
      repairCooldown: number;
      blips: CockpitRadarBlip[];
    }
  ): void {
    const { width: w, height: h } = getProjectionViewport();
    const cx = Math.round(w * 0.5);
    const cy = Math.round(h * 0.5);
    const sy = h / 216;

    // Subtle G-force / inertia shift of the physical airframe around the pilot
    const gx = Math.max(-6, Math.min(6, -aircraft.roll * 6.5));
    const gy = Math.max(-5, Math.min(5, aircraft.pitch * 7.2));

    ctx.save();
    ctx.translate(Math.round(gx), Math.round(gy));

    // 1. Subtle canopy glass glare streaks
    ctx.fillStyle = 'rgba(186, 230, 253, 0.06)';
    ctx.beginPath();
    ctx.moveTo(Math.round(w * 0.06), 6);
    ctx.lineTo(Math.round(w * 0.20), 6);
    ctx.lineTo(Math.round(w * 0.12), Math.round(h * 0.30));
    ctx.lineTo(Math.round(w * 0.03), Math.round(h * 0.30));
    ctx.closePath();
    ctx.fill();

    // 2. Curved canopy arch & side rails
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = Math.max(4, Math.round(6 * sy));
    ctx.beginPath();
    ctx.moveTo(-8, h + 6);
    ctx.lineTo(Math.round(w * 0.18), Math.round(h * 0.06));
    ctx.quadraticCurveTo(cx, -5, Math.round(w * 0.82), Math.round(h * 0.06));
    ctx.lineTo(w + 8, h + 6);
    ctx.stroke();

    ctx.strokeStyle = '#334155';
    ctx.lineWidth = Math.max(2, Math.round(2.5 * sy));
    ctx.beginPath();
    ctx.moveTo(-6, h + 6);
    ctx.lineTo(Math.round(w * 0.185), Math.round(h * 0.065));
    ctx.quadraticCurveTo(cx, -3, Math.round(w * 0.815), Math.round(h * 0.065));
    ctx.lineTo(w + 6, h + 6);
    ctx.stroke();

    // 3. Contoured glare shield & instrument console
    const shieldSideY = h - Math.round(50 * sy);
    const shieldMidY = h - Math.round(58 * sy);
    const shieldCenterY = h - Math.round(64 * sy);
    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.moveTo(-8, h + 8);
    ctx.lineTo(-8, shieldSideY);
    ctx.lineTo(cx - Math.round(78 * sy), shieldMidY);
    ctx.lineTo(cx - Math.round(44 * sy), shieldCenterY);
    ctx.lineTo(cx + Math.round(44 * sy), shieldCenterY);
    ctx.lineTo(cx + Math.round(78 * sy), shieldMidY);
    ctx.lineTo(w + 8, shieldSideY);
    ctx.lineTo(w + 8, h + 8);
    ctx.closePath();
    ctx.fill();

    // Glare shield metallic lip
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(-8, shieldSideY);
    ctx.lineTo(cx - Math.round(78 * sy), shieldMidY);
    ctx.lineTo(cx - Math.round(44 * sy), shieldCenterY);
    ctx.lineTo(cx + Math.round(44 * sy), shieldCenterY);
    ctx.lineTo(cx + Math.round(78 * sy), shieldMidY);
    ctx.lineTo(w + 8, shieldSideY);
    ctx.stroke();

    // 4. HUD Combiner Glass frame mounted on center glare shield
    const combW = Math.round(104 * sy);
    const combH = Math.round(90 * sy);
    const combX = cx - Math.round(combW * 0.5);
    const combY = Math.round(h * 0.25);
    ctx.fillStyle = 'rgba(56, 189, 248, 0.06)';
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 1;
    ctx.fillRect(combX, combY, combW, combH);
    ctx.strokeRect(combX, combY, combW, combH);

    // 5. Left MFD — Tactical Radar Scope
    const mfdMargin = Math.max(12, Math.round(w * 0.08));
    const mfdW = Math.round(62 * sy);
    const mfdH = Math.round(46 * sy);
    const mfdY = h - mfdH - Math.round(8 * sy);
    const lmX = mfdMargin;
    const lmY = mfdY;
    ctx.fillStyle = '#03140d';
    ctx.fillRect(lmX, lmY, mfdW, mfdH);
    ctx.strokeStyle = '#166534';
    ctx.lineWidth = 1;
    ctx.strokeRect(lmX, lmY, mfdW, mfdH);

    const rcx = Math.round(lmX + mfdW * 0.5);
    const rcy = Math.round(lmY + mfdH * 0.5 + 2);
    const radarR = Math.round(16 * sy);
    ctx.strokeStyle = 'rgba(74, 222, 128, 0.25)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(rcx, rcy, radarR, 0, Math.PI * 2);
    ctx.stroke();
    // Player center chevron
    ctx.fillStyle = '#4ade80';
    ctx.fillRect(rcx - 1, rcy - 1, 2, 3);

    if (options) {
      const cosY = Math.cos(aircraft.yaw);
      const sinY = Math.sin(aircraft.yaw);
      const radarScale = radarR / 1200;
      for (const b of options.blips) {
        const rx = (b.dx * cosY - b.dy * sinY) * radarScale;
        const ry = (b.dx * sinY + b.dy * cosY) * radarScale;
        const px = Math.round(rcx + Math.max(-mfdW * 0.4, Math.min(mfdW * 0.4, rx)));
        const py = Math.round(rcy - Math.max(-mfdH * 0.35, Math.min(mfdH * 0.35, ry)));
        ctx.fillStyle =
          b.kind === 'missile'
            ? '#fbbf24'
            : b.kind === 'ally'
              ? '#5eead4'
              : b.kind === 'rival'
                ? '#fb923c'
                : '#ef4444';
        ctx.fillRect(px - 1, py - 1, 2, 2);
      }
    }
    ctx.fillStyle = '#4ade80';
    ctx.font = 'bold 6px monospace';
    ctx.textAlign = 'left';
    ctx.fillText('RADAR', lmX + 3, lmY + 7);

    // 6. Right MFD — Systems, Level & RWR
    const rmX = w - mfdMargin - mfdW;
    const rmY = mfdY;
    ctx.fillStyle = '#071422';
    ctx.fillRect(rmX, rmY, mfdW, mfdH);
    ctx.strokeStyle = '#155e75';
    ctx.lineWidth = 1;
    ctx.strokeRect(rmX, rmY, mfdW, mfdH);

    const maxHp = options?.maxHealth ?? 100;
    const hpRatio = Math.max(0, Math.min(1, aircraft.health / Math.max(1, maxHp)));
    ctx.fillStyle = '#5eead4';
    ctx.font = 'bold 6px monospace';
    ctx.fillText(`LVL ${options?.level ?? 1} (${options?.killsInLevel ?? 0}/${options?.killsRequired ?? 5})`, rmX + 3, rmY + 8);

    // HP bar inside MFD
    ctx.fillStyle = '#94a3b8';
    ctx.fillText(`HP ${Math.round(aircraft.health)}`, rmX + 3, rmY + 16);
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(rmX + 3, rmY + 18, mfdW - 6, 3);
    ctx.fillStyle = hpRatio <= 0.2 ? '#ef4444' : hpRatio <= 0.5 ? '#fbbf24' : '#22c55e';
    ctx.fillRect(rmX + 3, rmY + 18, Math.round((mfdW - 6) * hpRatio), 3);

    // Boost bar inside MFD
    ctx.fillStyle = '#94a3b8';
    ctx.fillText(`BST ${Math.round(aircraft.boost * 100)}%`, rmX + 3, rmY + 27);
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(rmX + 3, rmY + 29, mfdW - 6, 3);
    ctx.fillStyle = '#fbbf24';
    ctx.fillRect(rmX + 3, rmY + 29, Math.round((mfdW - 6) * aircraft.boost), 3);

    // Skills & RWR
    const qTxt = options?.empUnlocked
      ? options.empCooldown > 0
        ? `Q:${Math.ceil(options.empCooldown)}`
        : 'Q:RDY'
      : 'Q:--';
    const eTxt = options?.repairUnlocked
      ? options.repairCooldown > 0
        ? `E:${Math.ceil(options.repairCooldown)}`
        : 'E:RDY'
      : 'E:--';
    ctx.fillStyle = '#cbd5e1';
    ctx.fillText(`${qTxt} ${eTxt}`, rmX + 3, rmY + 38);

    if (options && options.incomingCount > 0) {
      ctx.fillStyle = '#ef4444';
      ctx.fillRect(rmX + 3, rmY + 40, mfdW - 6, 6);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(`RWR:${options.incomingCount}`, rmX + 5, rmY + 45);
    }

    // 7. Center Artificial Horizon & Digital Flight Tapes on Combiner Glass
    ctx.restore();
    ctx.save();

    const spd = Math.round(aircraft.speed * 1.4);
    const alt = Math.round(aircraft.position.z * 2.5);
    let hdg = Math.round(radToDeg(aircraft.yaw)) % 360;
    if (hdg < 0) hdg += 360;

    ctx.fillStyle = 'rgba(74, 222, 128, 0.9)';
    ctx.strokeStyle = 'rgba(74, 222, 128, 0.85)';
    ctx.font = 'bold 7px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`${String(hdg).padStart(3, '0')}°`, cx, combY + 9);
    ctx.textAlign = 'left';
    ctx.fillText(`${spd}`, combX + 4, cy + 2);
    ctx.textAlign = 'right';
    ctx.fillText(`${alt}`, combX + combW - 4, cy + 2);

    // Clip pitch ladder to combiner glass
    ctx.beginPath();
    ctx.rect(combX + 2, combY + 11, combW - 4, combH - 13);
    ctx.clip();

    ctx.translate(cx, cy);
    ctx.rotate(-camera.roll);
    ctx.lineWidth = 1;

    // Boresight
    ctx.beginPath();
    ctx.moveTo(-8, 0);
    ctx.lineTo(-3, 0);
    ctx.moveTo(3, 0);
    ctx.lineTo(8, 0);
    ctx.moveTo(0, -4);
    ctx.lineTo(0, -1);
    ctx.stroke();

    // Horizon & pitch ladder
    const pitchPx = aircraft.pitch * 56 * sy;
    const hHalf = Math.round(28 * sy);
    const gHalf = Math.round(8 * sy);
    const pHalf = Math.round(16 * sy);
    const stepY = Math.round(14 * sy);
    ctx.beginPath();
    ctx.moveTo(-hHalf, pitchPx);
    ctx.lineTo(-gHalf, pitchPx);
    ctx.moveTo(gHalf, pitchPx);
    ctx.lineTo(hHalf, pitchPx);
    ctx.moveTo(-pHalf, pitchPx - stepY);
    ctx.lineTo(-6, pitchPx - stepY);
    ctx.moveTo(6, pitchPx - stepY);
    ctx.lineTo(pHalf, pitchPx - stepY);
    ctx.moveTo(-pHalf, pitchPx + stepY);
    ctx.lineTo(-6, pitchPx + stepY);
    ctx.moveTo(6, pitchPx + stepY);
    ctx.lineTo(pHalf, pitchPx + stepY);
    ctx.stroke();

    ctx.restore();
  }
}
