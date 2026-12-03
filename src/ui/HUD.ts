import { GAME_CONFIG } from '../core/GameConfig';
import { projectPoint } from '../engine/Projection';
import type { EjectionPhase } from '../entities/EjectionSequence';
import type { IncomingMissileStatus } from '../entities/MissileSystem';
import type { AircraftState, CameraMode, CameraState, Vector3 } from '../types';
import { radToDeg } from '../utils/MathUtils';
import type { WeatherMode } from '../world/Ocean';

export interface HudState {
  aircraft: AircraftState;
  cameraMode: CameraMode;
  seed: number;
  mouseSteer: boolean;
  weather: WeatherMode;
  muted: boolean;
  score: number;
  bestScore: number;
  ejectionPhase: EjectionPhase;
  lockProgress: number;
  incoming: IncomingMissileStatus;
  evadeFeedback: EvadeFeedback;
  evadeReady: boolean;
}

export type EvadeFeedback = 'none' | 'evaded' | 'early';

const RING_GREEN_R = 22;
const RING_MAX_R = 66;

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
  private readonly container: HTMLElement;
  private lastHtml = '';

  constructor(container: HTMLElement) {
    this.container = container;
  }

  update(state: HudState): void {
    const {
      aircraft,
      cameraMode,
      seed,
      mouseSteer,
      weather,
      muted,
      score,
      bestScore,
      ejectionPhase,
      lockProgress,
      incoming,
      evadeFeedback,
      evadeReady,
    } = state;
    const speedKts = Math.round(aircraft.speed * 1.4);
    const altMeters = Math.round(aircraft.position.z * 2.5);
    let headingDeg = Math.round(radToDeg(aircraft.yaw)) % 360;
    if (headingDeg < 0) headingDeg += 360;

    const throttlePct = Math.round(aircraft.throttle * 100);
    const boostPct = Math.round(aircraft.boost * 100);
    const healthPct = Math.max(0, Math.min(100, Math.round(aircraft.health)));
    const hpClass =
      healthPct <= 20 ? 'hp-crit' : healthPct <= 50 ? 'hp-warn' : 'hp-good';
    const modeLabel = cameraMode.toUpperCase();

    const phaseMessages: Record<EjectionPhase, string> = {
      idle: '',
      eject: 'EJECTING PILOT!',
      parachute: 'PARACHUTE DEPLOYED // RESCUE JET INBOUND',
      boarding: 'BOARDING NEW AIRCRAFT...',
      closing: 'CANOPY LOCKED // RESUMING FLIGHT',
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

    const html = `
      <div class="hud-corner hud-top-left">
        <div><span class="hud-label">SPD</span> <span class="hud-value">${speedKts} KTS</span></div>
        <div><span class="hud-label">ALT</span> <span class="hud-value">${altMeters} M</span></div>
        <div><span class="hud-label">HDG</span> <span class="hud-value">${String(headingDeg).padStart(3, '0')}°</span></div>
        <div><span class="hud-label">KILLS</span> <span class="hud-value hud-accent">${score}</span> <span class="hud-label">BEST ${bestScore}</span></div>
      </div>
      <div class="hud-corner hud-top-right">
        <div><span class="hud-label">CAM</span> <span class="hud-value hud-accent">${modeLabel}</span></div>
        <div><span class="hud-label">SKY</span> <span class="hud-value">${weather.toUpperCase()}</span></div>
        <div><span class="hud-label">SFX</span> <span class="hud-value">${muted ? 'MUTED' : 'ON'}</span> <span class="hud-label">MSE</span> <span class="hud-value">${mouseSteer ? 'ON' : 'DRAG'}</span></div>
        <div><span class="hud-label">SEED</span> <span class="hud-value">${seed}</span></div>
      </div>
      <div class="hud-corner hud-bottom-left">
        <div><span class="hud-label">HP ${healthPct}%</span>${healthPct <= 20 ? ' <span style="color:#f87171;font-weight:700">CRITICAL</span>' : healthPct <= 50 ? ' <span style="color:#fbbf24;font-weight:700">DAMAGED</span>' : ''}</div>
        <div class="hud-bar-track"><div class="hud-bar-fill ${hpClass}" style="width:${healthPct}%"></div></div>
        <div style="margin-top:6px"><span class="hud-label">THROTTLE ${throttlePct}%</span></div>
        <div class="hud-bar-track"><div class="hud-bar-fill" style="width:${throttlePct}%"></div></div>
        <div style="margin-top:6px"><span class="hud-label">BOOST ${boostPct}%</span></div>
        <div class="hud-bar-track"><div class="hud-bar-fill boost" style="width:${boostPct}%"></div></div>
      </div>
      <div class="hud-corner hud-bottom-right">
        <div><span class="hud-label">WASD</span> MANEUVER &nbsp; <span class="hud-label">Q/E</span> THR &nbsp; <span class="hud-label">SPACE</span> FIRE &nbsp; <span class="hud-label">X</span> EVADE</div>
        <div><span class="hud-label">SHIFT</span> BOOST &nbsp; <span class="hud-label">C</span> CAM &nbsp; <span class="hud-label">T</span> SKY &nbsp; <span class="hud-label">N</span> MUTE &nbsp; <span class="hud-label">F1</span> DBG</div>
      </div>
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
    const proj = projectPoint(targetPos, camera, {
      width: GAME_CONFIG.INTERNAL_WIDTH,
      height: GAME_CONFIG.INTERNAL_HEIGHT,
    });
    if (!proj.visible) return;

    const cx = Math.round(proj.screenX);
    const cy = Math.round(proj.screenY);
    const locked = lockProgress >= 0.98;
    const r = Math.round(24 - Math.min(1, lockProgress) * 12);
    const arm = 5;

    ctx.save();
    ctx.strokeStyle = locked ? '#ef4444' : '#fbbf24';
    ctx.lineWidth = 1.5;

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

    ctx.restore();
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

    let cx = GAME_CONFIG.INTERNAL_WIDTH * 0.5;
    let cy = GAME_CONFIG.INTERNAL_HEIGHT * 0.5;

    if (cameraMode !== 'cockpit') {
      const proj = projectPoint(playerPos, camera, {
        width: GAME_CONFIG.INTERNAL_WIDTH,
        height: GAME_CONFIG.INTERNAL_HEIGHT,
      });
      if (!proj.visible) return;
      cx = Math.round(proj.screenX);
      cy = Math.round(proj.screenY);
    }

    const p = Math.min(1, Math.max(0, ringProgress));
    const locked = incoming.inEvadeWindow;
    const outerR = Math.round(RING_GREEN_R + (1 - p) * (RING_MAX_R - RING_GREEN_R));
    const flash = Math.floor(timeSec * 12) % 2 === 0;

    ctx.save();

    // Static target ring (green) with cardinal ticks
    const greenColor = !evadeReady ? '#64748b' : locked ? '#4ade80' : '#22c55e';
    ctx.globalAlpha = locked ? 1 : 0.85;
    ctx.fillStyle = greenColor;
    pixelCircle(ctx, cx, cy, RING_GREEN_R, locked ? 2 : 1);
    for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]] as const) {
      const x0 = cx + dx * (RING_GREEN_R + 2);
      const y0 = cy + dy * (RING_GREEN_R + 2);
      ctx.fillRect(Math.min(x0, x0 + dx * 3), Math.min(y0, y0 + dy * 3), dx !== 0 ? 4 : 1, dy !== 0 ? 4 : 1);
    }

    // Shrinking outer ring: yellow → orange as it closes in, white/red flash once locked
    ctx.globalAlpha = 0.75 + 0.25 * p;
    if (locked) {
      ctx.globalAlpha = 1;
      ctx.fillStyle = !evadeReady ? '#94a3b8' : flash ? '#ffffff' : '#f87171';
      pixelCircle(ctx, cx, cy, RING_GREEN_R + 3, 2);
    } else {
      ctx.fillStyle = p > 0.66 ? '#fb923c' : '#fbbf24';
      pixelCircle(ctx, cx, cy, outerR, p > 0.25 ? 2 : 1);
    }

    ctx.globalAlpha = 1;
    if (locked) {
      ctx.font = 'bold 9px monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = !evadeReady ? '#94a3b8' : '#fef08a';
      ctx.fillText(evadeReady ? '[X] EVADE' : 'RECHARGING', cx, cy + RING_GREEN_R + 17);
    }
    ctx.restore();
  }

  renderCockpitOverlay(
    ctx: CanvasRenderingContext2D,
    camera: CameraState,
    aircraft: AircraftState
  ): void {
    const w = GAME_CONFIG.INTERNAL_WIDTH;
    const h = GAME_CONFIG.INTERNAL_HEIGHT;
    const cx = w * 0.5;
    const cy = h * 0.5;

    ctx.save();

    // Canopy struts
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(0, h);
    ctx.lineTo(cx - 115, 0);
    ctx.moveTo(w, h);
    ctx.lineTo(cx + 115, 0);
    ctx.stroke();

    // Lower dashboard silhouette
    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.moveTo(0, h);
    ctx.lineTo(0, h - 34);
    ctx.lineTo(cx - 140, h - 54);
    ctx.lineTo(cx + 140, h - 54);
    ctx.lineTo(w, h - 34);
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fill();

    // HUD reticle & artificial horizon pitch ladder
    ctx.translate(cx, cy);
    ctx.rotate(-camera.roll);

    ctx.strokeStyle = 'rgba(94, 234, 212, 0.78)';
    ctx.lineWidth = 1;

    // Center boresight
    ctx.beginPath();
    ctx.moveTo(-12, 0);
    ctx.lineTo(-4, 0);
    ctx.moveTo(4, 0);
    ctx.lineTo(12, 0);
    ctx.moveTo(0, -6);
    ctx.lineTo(0, -2);
    ctx.stroke();

    // Pitch reference bars
    const pitchPx = aircraft.pitch * 90;
    ctx.beginPath();
    ctx.moveTo(-36, pitchPx);
    ctx.lineTo(-18, pitchPx);
    ctx.moveTo(18, pitchPx);
    ctx.lineTo(36, pitchPx);
    ctx.stroke();

    ctx.restore();
  }
}
