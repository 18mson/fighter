import { GAME_CONFIG } from '../core/GameConfig';
import type { EjectionPhase } from '../entities/EjectionSequence';
import type { AircraftState, CameraMode, CameraState } from '../types';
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
    } = state;
    const speedKts = Math.round(aircraft.speed * 1.4);
    const altMeters = Math.round(aircraft.position.z * 2.5);
    let headingDeg = Math.round(radToDeg(aircraft.yaw)) % 360;
    if (headingDeg < 0) headingDeg += 360;

    const throttlePct = Math.round(aircraft.throttle * 100);
    const boostPct = Math.round(aircraft.boost * 100);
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
        <div><span class="hud-label">THROTTLE ${throttlePct}%</span></div>
        <div class="hud-bar-track"><div class="hud-bar-fill" style="width:${throttlePct}%"></div></div>
        <div style="margin-top:6px"><span class="hud-label">BOOST ${boostPct}%</span></div>
        <div class="hud-bar-track"><div class="hud-bar-fill boost" style="width:${boostPct}%"></div></div>
      </div>
      <div class="hud-corner hud-bottom-right">
        <div><span class="hud-label">WASD</span> MANEUVER &nbsp; <span class="hud-label">Q/E</span> THR &nbsp; <span class="hud-label">SPACE</span> FIRE</div>
        <div><span class="hud-label">SHIFT</span> BOOST &nbsp; <span class="hud-label">C</span> CAM &nbsp; <span class="hud-label">T</span> SKY &nbsp; <span class="hud-label">N</span> MUTE &nbsp; <span class="hud-label">F1</span> DBG</div>
      </div>
      ${crashBanner}
    `;

    if (html !== this.lastHtml) {
      this.container.innerHTML = html;
      this.lastHtml = html;
    }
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
