import { getProjectionViewport, projectPoint } from '../engine/Projection';
import { SpriteStackRenderer } from '../engine/SpriteStack';
import {
  CANOPY_OPEN_SECONDS,
  createRescueJetRenderers,
  renderJetWithCanopy,
  type RescueJetRenderers,
} from '../sprites/AircraftSprite';
import { createPilotAtlas } from '../sprites/PilotSprite';
import type { CameraState, RenderableItem, Vector3 } from '../types';
import { clamp, wrapAngle } from '../utils/MathUtils';

export type EjectionPhase =
  | 'idle'
  | 'eject'
  | 'parachute'
  | 'rendezvous'
  | 'boarding'
  | 'closing'
  | 'departure';

export const RESCUE_TIMELINE = {
  EJECT_END: 0.9,
  PARACHUTE_END: 3.6,
  RENDEZVOUS_END: 5.0,
  BOARDING_END: 5.7,
  CLOSING_END: 6.3,
  TOTAL: 8.0,
} as const;

export const JET_RENDER_SCALE = 1.0;
/**
 * Pilot size relative to jet voxels. Kept small enough that the seated pilot
 * (head ~12 voxels above its pivot) fits under the canopy (top ~z=5.7 in jet
 * voxels over a seat at z=1.2) and inside the cockpit cavity width.
 */
export const PILOT_TO_JET_UNIT = 0.36;
export const PILOT_RENDER_SCALE = JET_RENDER_SCALE * PILOT_TO_JET_UNIT * (16 / 48);

/** Seat position expressed in pilot voxel coordinates inside the jet's local frame (jet seat is at ~f=7.1, z=1.2). */
export const PILOT_SEAT_OFFSET = {
  x: 0,
  f: 7.1 / PILOT_TO_JET_UNIT,
  z: 1.2 / PILOT_TO_JET_UNIT,
} as const;

const JET_WORLD_PER_VOXEL = (32 / 48) * JET_RENDER_SCALE;
const PILOT_WORLD_PER_VOXEL = JET_WORLD_PER_VOXEL * PILOT_TO_JET_UNIT;
/** Boarding hover distance, preserved in jet-voxel terms (~4.2) as the pilot shrinks. */
const PILOT_BOARD_DROP_VOXELS = 4.2 / PILOT_TO_JET_UNIT;

function smoothstep01(t: number): number {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
}

function hermite(t: number, p0: number, m0: number, p1: number, m1: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    (2 * t3 - 3 * t2 + 1) * p0 +
    (t3 - 2 * t2 + t) * m0 +
    (-2 * t3 + 3 * t2) * p1 +
    (t3 - t2) * m1
  );
}

interface LocalPos {
  f: number;
  r: number;
  u: number;
}

export class EjectionSequence {
  private active = false;
  private elapsed = 0;
  private phase: EjectionPhase = 'idle';
  private totalDuration: number = RESCUE_TIMELINE.TOTAL;
  private heightMul = 1.0;

  private originPos: Vector3 = { x: 0, y: 0, z: 0 };
  private jetYaw = 0;
  private sinYaw = 0;
  private cosYaw = 1;

  private pilotPos: Vector3 = { x: 0, y: 0, z: 0 };
  private pilotOffset: { x: number; f: number; z: number } = { ...PILOT_SEAT_OFFSET };
  private jetPos: Vector3 = { x: 0, y: 0, z: 0 };
  private jetVisible = false;
  private jetSpeed = 220;
  private canopyOpen = 0;
  private parachuteOpen = 0;
  private jetRoll = 0;
  private jetPitch = 0;
  private pilotPitch = 0;
  private pilotRoll = 0;
  private attachedToJet = false;
  private seated = false;

  private pilotStand: SpriteStackRenderer | null = null;
  private pilotSit: SpriteStackRenderer | null = null;
  private rescueRenderers: RescueJetRenderers | null = null;

  private ensureRenderers(): void {
    if (this.rescueRenderers && this.pilotStand) return;
    if (typeof document === 'undefined') return;
    const ps = createPilotAtlas('standing');
    const pt = createPilotAtlas('seated');
    this.pilotStand = new SpriteStackRenderer(ps.canvas, ps.stack);
    this.pilotSit = new SpriteStackRenderer(pt.canvas, pt.stack);
    this.rescueRenderers = createRescueJetRenderers();
  }

  private localToWorld(l: LocalPos): Vector3 {
    return {
      x: this.originPos.x + l.f * this.sinYaw + l.r * this.cosYaw,
      y: this.originPos.y + l.f * this.cosYaw - l.r * this.sinYaw,
      z: this.originPos.z + l.u,
    };
  }

  /** Computes continuous pilot position in the crash-local frame (f, r, u) for t in [0, 5.0]. */
  computePilotLocal(t: number): LocalPos {
    const f = 17.8 * t;
    const hm = this.heightMul;
    if (t <= RESCUE_TIMELINE.EJECT_END) {
      // The pilot stays seated while the canopy swings open on its hinge, then
      // launches through the opening — never through a closed canopy.
      const launchDur = RESCUE_TIMELINE.EJECT_END - CANOPY_OPEN_SECONDS;
      const s = clamp((t - CANOPY_OPEN_SECONDS) / launchDur, 0, 1);
      const u = s <= 0 ? 6 : hermite(s, 6, 170 * hm * launchDur, 76 * hm, -12 * hm * launchDur);
      return { f, r: 0, u };
    }

    const u = (76 - 12 * (t - RESCUE_TIMELINE.EJECT_END)) * hm;
    // Gentle pendulum sway that smoothly damps to exactly r = 0 before boarding
    const swayFade = 1 - smoothstep01((t - 3.6) / 1.1);
    const r = Math.sin((t - RESCUE_TIMELINE.EJECT_END) * 2.1) * 4.2 * swayFade;
    return { f, r, u };
  }

  /** Computes continuous rescue jet trajectory in the crash-local frame (f, r, u). */
  computeJetLocal(t: number): { pos: LocalPos; roll: number; pitch: number; speed: number; visible: boolean } {
    const pAt5 = this.computePilotLocal(RESCUE_TIMELINE.RENDEZVOUS_END);
    const seatWorldF = 7.1 * JET_WORLD_PER_VOXEL;
    const seatWorldZ = 1.2 * JET_WORLD_PER_VOXEL;
    const f5 = pAt5.f - seatWorldF;
    const u5 = pAt5.u - (seatWorldZ + PILOT_BOARD_DROP_VOXELS * PILOT_WORLD_PER_VOXEL);

    if (t < 1.8) {
      return { pos: { f: -140, r: 165, u: 12 }, roll: -0.45, pitch: 0.05, speed: 90, visible: false };
    }

    if (t <= RESCUE_TIMELINE.RENDEZVOUS_END) {
      // Swoop smoothly from offscreen lower-right of witness camera to right beneath pilot at t = 5.0
      const span = RESCUE_TIMELINE.RENDEZVOUS_END - 1.8;
      const s = clamp((t - 1.8) / span, 0, 1);
      // Spawn behind/right relative to witness cam so entry comes cleanly from lower-right frame
      const f = hermite(s, -110, 95 * span, f5, 55 * span);
      const r = hermite(s, 145, -18 * span, 0, 0);
      const u = hermite(s, 12, 16 * span, u5, -12 * span);
      const bank = Math.sin(s * Math.PI) * -0.44 * (1 - smoothstep01((s - 0.55) / 0.45));
      const pitch = -0.08 * (1 - s);
      return { pos: { f, r, u }, roll: bank, pitch, speed: 55 + (1 - s) * 65, visible: true };
    }

    if (t <= RESCUE_TIMELINE.BOARDING_END) {
      const dtB = t - RESCUE_TIMELINE.BOARDING_END;
      const s = (t - RESCUE_TIMELINE.RENDEZVOUS_END) / (RESCUE_TIMELINE.BOARDING_END - RESCUE_TIMELINE.RENDEZVOUS_END);
      void dtB;
      // Smooth acceleration from 55 -> 75 u/s while holding level wing & gentle descent leveling to 0
      const uSlope0 = -12 * (RESCUE_TIMELINE.BOARDING_END - RESCUE_TIMELINE.RENDEZVOUS_END);
      const f = f5 + 55 * s * 0.7 + 10 * s * s * 0.7;
      const u = hermite(s, u5, uSlope0, u5 - 3.0, 0);
      return { pos: { f, r: 0, u }, roll: 0, pitch: (1 - s) * -0.04, speed: 55 + 20 * s, visible: true };
    }

    const fAt57 = f5 + 45.5;
    const uAt57 = u5 - 3.0;
    if (t <= RESCUE_TIMELINE.CLOSING_END) {
      const s = (t - RESCUE_TIMELINE.BOARDING_END) / (RESCUE_TIMELINE.CLOSING_END - RESCUE_TIMELINE.BOARDING_END);
      const f = fAt57 + 75 * s * 0.6 + 15 * s * s * 0.6;
      return { pos: { f, r: 0, u: uAt57 }, roll: 0, pitch: 0.03 * smoothstep01(s), speed: 75 + 30 * s, visible: true };
    }

    // Departure: ignite full afterburner, climb & accelerate cleanly to handoff speed 220 with zero pitch/roll jump
    const fAt63 = fAt57 + 54.0;
    const dtDep = t - RESCUE_TIMELINE.CLOSING_END;
    const depDur = RESCUE_TIMELINE.TOTAL - RESCUE_TIMELINE.CLOSING_END;
    const s = clamp(dtDep / depDur, 0, 1);
    const vStart = 105;
    const vEnd = 220;
    // Integral of smoothstepped speed from 105 -> 220: s^3 - 0.5*s^4
    const f = fAt63 + vStart * dtDep + (vEnd - vStart) * depDur * (s * s * s - 0.5 * s * s * s * s);
    const u = hermite(s, uAt57, 0, uAt57 + 44, 0);
    const pitch = Math.sin(s * Math.PI) * 0.2;
    const speed = vStart + (vEnd - vStart) * smoothstep01(s);
    return { pos: { f, r: 0, u }, roll: 0, pitch, speed, visible: true };
  }

  private evaluateAt(t: number): void {
    const clampedT = clamp(t, 0, RESCUE_TIMELINE.TOTAL);
    const jet = this.computeJetLocal(clampedT);
    this.jetPos = this.localToWorld(jet.pos);
    this.jetVisible = jet.visible;
    this.jetRoll = jet.roll;
    this.jetPitch = jet.pitch;
    this.jetSpeed = jet.speed;

    if (clampedT < RESCUE_TIMELINE.EJECT_END) {
      this.phase = 'eject';
      const launchDur = RESCUE_TIMELINE.EJECT_END - CANOPY_OPEN_SECONDS;
      const u = clamp((clampedT - CANOPY_OPEN_SECONDS) / launchDur, 0, 1);
      const ease = 1 - (1 - u) * (1 - u);
      this.pilotPitch = -Math.PI * 2 * ease;
      this.pilotRoll = 0.25 * Math.sin(clampedT * 9) * u;
      this.parachuteOpen = 0;
      this.canopyOpen = smoothstep01(clampedT / CANOPY_OPEN_SECONDS);
      this.attachedToJet = false;
      this.seated = false;
      this.pilotPos = this.localToWorld(this.computePilotLocal(clampedT));
    } else if (clampedT < RESCUE_TIMELINE.PARACHUTE_END) {
      this.phase = 'parachute';
      const sub = clampedT - RESCUE_TIMELINE.EJECT_END;
      this.parachuteOpen = smoothstep01(sub / 0.45);
      this.pilotPitch = 0;
      this.pilotRoll = 0.16 * Math.sin(sub * 2.6);
      this.canopyOpen = 0;
      this.attachedToJet = false;
      this.seated = false;
      this.pilotPos = this.localToWorld(this.computePilotLocal(clampedT));
    } else if (clampedT < RESCUE_TIMELINE.RENDEZVOUS_END) {
      this.phase = 'rendezvous';
      const sub = (clampedT - RESCUE_TIMELINE.PARACHUTE_END) / (RESCUE_TIMELINE.RENDEZVOUS_END - RESCUE_TIMELINE.PARACHUTE_END);
      this.parachuteOpen = clampedT > 4.75 ? 1 - smoothstep01((clampedT - 4.75) / 0.45) : 1;
      this.pilotPitch = 0;
      this.pilotRoll = 0.1 * Math.sin((clampedT - RESCUE_TIMELINE.EJECT_END) * 2.6) * (1 - smoothstep01(sub));
      this.canopyOpen = smoothstep01((clampedT - 3.85) / 0.75);
      this.attachedToJet = false;
      this.seated = false;
      this.pilotPos = this.localToWorld(this.computePilotLocal(clampedT));
    } else if (clampedT < RESCUE_TIMELINE.BOARDING_END) {
      this.phase = 'boarding';
      const sub = (clampedT - RESCUE_TIMELINE.RENDEZVOUS_END) / (RESCUE_TIMELINE.BOARDING_END - RESCUE_TIMELINE.RENDEZVOUS_END);
      this.parachuteOpen = clamp(1 - sub * 3.2, 0, 1);
      this.canopyOpen = 1;
      this.attachedToJet = true;
      this.seated = sub > 0.55;
      this.pilotPitch = 0;
      this.pilotRoll = 0;

      const drop = PILOT_BOARD_DROP_VOXELS * (1 - smoothstep01(sub));
      this.pilotOffset = {
        x: PILOT_SEAT_OFFSET.x,
        f: PILOT_SEAT_OFFSET.f,
        z: PILOT_SEAT_OFFSET.z + drop,
      };
      this.pilotPos = this.localToWorld({
        f: jet.pos.f + 7.1 * JET_WORLD_PER_VOXEL,
        r: jet.pos.r,
        u: jet.pos.u + (PILOT_SEAT_OFFSET.z + drop) * PILOT_WORLD_PER_VOXEL,
      });
    } else if (clampedT < RESCUE_TIMELINE.CLOSING_END) {
      this.phase = 'closing';
      const sub = (clampedT - RESCUE_TIMELINE.BOARDING_END) / (RESCUE_TIMELINE.CLOSING_END - RESCUE_TIMELINE.BOARDING_END);
      this.canopyOpen = 1 - smoothstep01(sub);
      this.parachuteOpen = 0;
      this.attachedToJet = true;
      this.seated = true;
      this.pilotOffset = { ...PILOT_SEAT_OFFSET };
      this.pilotPos = this.localToWorld({
        f: jet.pos.f + 7.1 * JET_WORLD_PER_VOXEL,
        r: jet.pos.r,
        u: jet.pos.u + 1.2 * JET_WORLD_PER_VOXEL,
      });
    } else {
      this.phase = 'departure';
      this.canopyOpen = 0;
      this.parachuteOpen = 0;
      this.attachedToJet = true;
      this.seated = true;
      this.pilotOffset = { ...PILOT_SEAT_OFFSET };
      this.pilotPos = { ...this.jetPos };
    }
  }

  isActive(): boolean {
    return this.active;
  }

  getPhase(): EjectionPhase {
    return this.phase;
  }

  getElapsed(): number {
    return this.elapsed;
  }

  getPilotPosition(): Vector3 {
    return this.pilotPos;
  }

  getJetPosition(): Vector3 {
    return this.jetPos;
  }

  getJetSpeed(): number {
    return this.jetSpeed;
  }

  getPilotOffset(): { x: number; f: number; z: number } {
    return this.pilotOffset;
  }

  getFocusPosition(): Vector3 {
    if (this.phase === 'eject' || this.phase === 'parachute') {
      return this.pilotPos;
    }
    return this.jetPos;
  }

  getJetYaw(): number {
    return this.jetYaw;
  }

  getRemainingSeconds(): number {
    if (!this.active) return 0;
    return Math.max(0, ((RESCUE_TIMELINE.TOTAL - this.elapsed) / RESCUE_TIMELINE.TOTAL) * this.totalDuration);
  }

  start(crashPos: Vector3, yaw: number, opts?: { totalDuration?: number; heightMul?: number }): void {
    this.active = true;
    this.elapsed = 0;
    this.totalDuration = Math.max(0.5, opts?.totalDuration ?? RESCUE_TIMELINE.TOTAL);
    this.heightMul = Math.max(0.5, opts?.heightMul ?? 1.0);
    this.originPos = { ...crashPos };
    this.jetYaw = yaw;
    this.sinYaw = Math.sin(yaw);
    this.cosYaw = Math.cos(yaw);
    this.evaluateAt(0);
  }

  /** Network/snapshot support: the sequence is a pure function of (origin, yaw, elapsed). */
  exportState(): { active: boolean; elapsed: number; origin: Vector3; yaw: number; totalDuration?: number; heightMul?: number } {
    return {
      active: this.active,
      elapsed: this.elapsed,
      origin: { ...this.originPos },
      yaw: this.jetYaw,
      totalDuration: this.totalDuration,
      heightMul: this.heightMul,
    };
  }

  importState(st: { active: boolean; elapsed: number; origin: Vector3; yaw: number; totalDuration?: number; heightMul?: number }): void {
    if (!st.active) {
      this.active = false;
      this.phase = 'idle';
      return;
    }
    this.start(st.origin, st.yaw, { totalDuration: st.totalDuration, heightMul: st.heightMul });
    this.elapsed = st.elapsed;
    this.evaluateAt(st.elapsed);
  }

  update(dt: number): {
    completed: boolean;
    finalPos: Vector3;
    finalYaw: number;
    finalSpeed: number;
    finalPitch: number;
  } {
    if (!this.active) {
      return {
        completed: false,
        finalPos: this.jetPos,
        finalYaw: this.jetYaw,
        finalSpeed: this.jetSpeed,
        finalPitch: 0,
      };
    }

    this.elapsed += dt * (RESCUE_TIMELINE.TOTAL / this.totalDuration);
    if (this.elapsed >= RESCUE_TIMELINE.TOTAL) {
      this.evaluateAt(RESCUE_TIMELINE.TOTAL);
      this.active = false;
      this.phase = 'idle';
      return {
        completed: true,
        finalPos: { ...this.jetPos },
        finalYaw: this.jetYaw,
        finalSpeed: 220,
        finalPitch: 0,
      };
    }

    this.evaluateAt(this.elapsed);
    return {
      completed: false,
      finalPos: this.jetPos,
      finalYaw: this.jetYaw,
      finalSpeed: this.jetSpeed,
      finalPitch: this.jetPitch,
    };
  }

  collectRenderables(
    camera: CameraState,
    cameraYaw: number,
    spriteRenderer: SpriteStackRenderer,
    out: RenderableItem[],
    timeSec = 0,
    depthBuffer?: Float32Array,
    getGroundHeight?: (x: number, y: number) => number,
    width?: number,
    height?: number
  ): void {
    if (!this.active) return;

    const vp = getProjectionViewport();
    const w = width ?? vp.width;
    const h = height ?? vp.height;

    this.ensureRenderers();
    const yawRel = wrapAngle(this.jetYaw - cameraYaw);
    const base = { cameraPitch: camera.pitch, cameraRoll: camera.roll };

    const isOccluded = (px: number, py: number, depth: number, tol: number): boolean => {
      if (!depthBuffer) return false;
      const sx = Math.min(w - 1, Math.max(0, Math.round(px)));
      const sy = Math.min(h - 1, Math.max(0, Math.round(py)));
      return depth > depthBuffer[sy * w + sx] + tol;
    };

    // 1. Rescue jet + seated/boarding pilot inside jet transform + hinged canopy + shadow + afterburners
    if (this.jetVisible) {
      if (getGroundHeight) {
        const gz = getGroundHeight(this.jetPos.x, this.jetPos.y);
        const sProj = projectPoint({ x: this.jetPos.x, y: this.jetPos.y, z: gz + 0.5 }, camera, { width: w, height: h });
        if (sProj.visible && !isOccluded(sProj.screenX, sProj.screenY, sProj.depth, 16)) {
          const agl = Math.max(0, this.jetPos.z - gz);
          const fade = Math.max(0.2, 0.62 - agl * 0.0016);
          out.push({
            depth: sProj.depth - 0.1,
            draw: (ctx) => {
              spriteRenderer.renderShadow(
                ctx,
                {
                  screenX: sProj.screenX,
                  screenY: sProj.screenY,
                  scale: sProj.scale * JET_RENDER_SCALE,
                  relativeYaw: yawRel,
                  aircraftPitch: this.jetPitch,
                  aircraftRoll: this.jetRoll,
                  ...base,
                },
                fade
              );
            },
          });
        }
      }

      const jetProj = projectPoint(this.jetPos, camera, { width: w, height: h });
      if (jetProj.visible && !isOccluded(jetProj.screenX, jetProj.screenY, jetProj.depth, 20)) {
        const openAmt = this.canopyOpen;
        const jetScale = jetProj.scale * JET_RENDER_SCALE;
        const pilotScale = jetProj.scale * PILOT_RENDER_SCALE;
        const flameLevel = this.phase === 'departure' ? 2 : 1;
        const attached = this.attachedToJet;
        const seated = this.seated;
        const pilotOff = { ...this.pilotOffset };

        const jp = {
          screenX: jetProj.screenX,
          screenY: jetProj.screenY,
          scale: jetScale,
          relativeYaw: yawRel,
          aircraftPitch: this.jetPitch,
          aircraftRoll: this.jetRoll,
          ...base,
        };

        out.push({
          depth: jetProj.depth,
          draw: (ctx) => {
            const renderers = this.rescueRenderers;
            if (!renderers) {
              spriteRenderer.render(ctx, { ...jp, flameLevel, flameTime: timeSec });
              return;
            }
            renderJetWithCanopy(ctx, renderers, { ...jp, flameLevel, flameTime: timeSec }, openAmt, (c) => {
              if (!attached) return;
              const pr = seated ? this.pilotSit : this.pilotStand;
              pr?.render(c, {
                screenX: jetProj.screenX,
                screenY: jetProj.screenY,
                scale: pilotScale,
                relativeYaw: yawRel,
                aircraftPitch: this.jetPitch,
                aircraftRoll: this.jetRoll,
                ...base,
                part: { pitch: 0, hingeF: 0, hingeZ: 0, slideF: 0, offset: pilotOff },
              });
            });
          },
        });
      }
    }

    // 2. Free pilot + parachute (+ terrain shadow) before pilot attaches to jet transform at boarding
    if (this.attachedToJet) return;

    const pilotProj = projectPoint(this.pilotPos, camera, { width: w, height: h });
    if (!pilotProj.visible || isOccluded(pilotProj.screenX, pilotProj.screenY, pilotProj.depth, 16)) {
      return;
    }

    if (getGroundHeight) {
      const gz = getGroundHeight(this.pilotPos.x, this.pilotPos.y);
      const psProj = projectPoint({ x: this.pilotPos.x, y: this.pilotPos.y, z: gz + 0.5 }, camera, { width: w, height: h });
      if (psProj.visible && !isOccluded(psProj.screenX, psProj.screenY, psProj.depth, 12)) {
        const sr = Math.max(2, Math.round((this.parachuteOpen > 0.2 ? 6 : 3) * psProj.scale));
        out.push({
          depth: psProj.depth + 0.2,
          draw: (ctx) => {
            ctx.fillStyle = '#081020';
            const ix = Math.round(psProj.screenX);
            const iy = Math.round(psProj.screenY);
            for (let dy = -sr; dy <= sr; dy++) {
              for (let dx = -sr; dx <= sr; dx++) {
                if (dx * dx + dy * dy <= sr * sr && ((dx + dy) & 1) === 0) {
                  ctx.fillRect(ix + dx, iy + dy, 1, 1);
                }
              }
            }
          },
        });
      }
    }

    const amt = this.parachuteOpen;
    const chute = amt > 0.05 ? this.buildChute(camera, amt, w, h) : null;
    const pScale = pilotProj.scale * PILOT_RENDER_SCALE;
    const pPitch = this.pilotPitch;
    const pRoll = this.pilotRoll;

    out.push({
      depth: pilotProj.depth - 0.5,
      draw: (ctx) => {
        // Risers first, under everything: every rope stays beneath the canopy
        // (far-side risers pass behind the dome) and beneath the pilot at the
        // shoulders, instead of being painted over the canopy voxels.
        chute?.risers(ctx);
        chute?.canopy(ctx);
        this.pilotStand?.render(ctx, {
          screenX: pilotProj.screenX,
          screenY: pilotProj.screenY,
          scale: pScale,
          relativeYaw: yawRel,
          aircraftPitch: pPitch,
          aircraftRoll: pRoll,
          ...base,
        });
      },
    });
  }

  /**
   * Voxel parachute (Minecraft style, like the terrain/clouds): a stepped dome
   * of square blocks — top faces bright by gore panel (red / cream / navy),
   * rim blocks with darker side faces — and segmented voxel risers converging
   * to the pilot's shoulders.
   */
  private buildChute(
    camera: CameraState,
    amt: number,
    width: number,
    height: number
  ): { canopy: (ctx: CanvasRenderingContext2D) => void; risers: (ctx: CanvasRenderingContext2D) => void } | null {
    const o = { width, height };
    const R = 15 * amt * (1 + 0.2 * Math.sin(Math.min(1, amt) * Math.PI));
    const H = 26 * amt;
    const rx = this.cosYaw;
    const ry = -this.sinYaw;
    const fx = this.sinYaw;
    const fy = this.cosYaw;
    const sway = this.pilotRoll * H * 0.9;
    const cx = this.pilotPos.x + rx * sway;
    const cy = this.pilotPos.y + ry * sway;
    const rimZ = this.pilotPos.z + H;
    const capH = R * 0.5;
    if (R < 1) return null;

    // Gore panels around the canopy, quantized to 24 sectors like the reference.
    const GORES: readonly (readonly [number, number, number])[] = [
      [214, 36, 26],
      [214, 36, 26],
      [242, 234, 216],
      [38, 54, 94],
    ];
    const shade = (c: readonly [number, number, number], f: number): string =>
      `rgb(${Math.min(255, (c[0] * f) | 0)},${Math.min(255, (c[1] * f) | 0)},${Math.min(255, (c[2] * f) | 0)})`;

    // One rigid terraced voxel dome: each cell is a flat-topped block at a
    // quantized tier height; neighbours share edges and vertical skirt quads
    // close the drops between tiers and at the rim. The canopy is a single
    // cohesive surface — no loose per-block rects with gaps between them.
    const N = 8;
    const LAYERS = 4;
    const step = R / N;
    const layerH = capH / LAYERS;
    interface Cell {
      ix: number;
      iy: number;
      zTop: number;
      corners: { wx: number; wy: number }[];
      pts: { x: number; y: number; d: number }[];
      d: number;
      topCol: string;
      sideCol: string;
    }
    const cells = new Map<string, Cell>();
    const projAt = (wx: number, wy: number, wz: number) => projectPoint({ x: wx, y: wy, z: wz }, camera, o);
    for (let iy = -N; iy < N; iy++) {
      for (let ix = -N; ix < N; ix++) {
        const lx = (ix + 0.5) * step; // local forward (cell centre)
        const ly = (iy + 0.5) * step; // local right
        const r2 = (lx * lx + ly * ly) / (R * R);
        if (r2 > 1) continue;
        const level = Math.max(0, Math.min(LAYERS, Math.round(LAYERS * Math.sqrt(Math.max(0, 1 - r2)))));
        const zTop = rimZ + level * layerH;
        const cornerLocals: [number, number][] = [
          [ix, iy],
          [ix + 1, iy],
          [ix + 1, iy + 1],
          [ix, iy + 1],
        ];
        const corners = cornerLocals.map(([gx, gy]) => ({
          wx: cx + fx * gx * step + rx * gy * step,
          wy: cy + fy * gx * step + ry * gy * step,
        }));
        const pts: { x: number; y: number; d: number }[] = [];
        let ok = true;
        for (const c of corners) {
          const pr = projAt(c.wx, c.wy, zTop);
          if (!pr.visible) { ok = false; break; }
          pts.push({ x: pr.screenX, y: pr.screenY, d: pr.depth });
        }
        if (!ok) continue;
        const sector = Math.floor((((Math.atan2(ly, lx) + Math.PI) / (2 * Math.PI)) * 24) % 24);
        const gore = GORES[sector % 4];
        const f = 0.68 + 0.32 * (level / LAYERS);
        cells.set(`${ix},${iy}`, {
          ix, iy, zTop, corners, pts,
          d: (pts[0].d + pts[1].d + pts[2].d + pts[3].d) / 4,
          topCol: shade(gore, f),
          sideCol: shade(gore, f * 0.58),
        });
      }
    }
    if (cells.size === 0) return null;

    interface Face { pts: { x: number; y: number }[]; d: number; col: string }
    const faces: Face[] = [];
    // Edge (cornerA, cornerB, neighbour cell): skirt drops to the neighbour's
    // tier, or to the rim circle when there is no neighbour.
    const EDGES: [number, number, number, number][] = [
      [0, 1, 0, -1],
      [1, 2, 1, 0],
      [2, 3, 0, 1],
      [3, 0, -1, 0],
    ];
    for (const cell of cells.values()) {
      faces.push({ pts: cell.pts, d: cell.d, col: cell.topCol });
      for (const [ci, cj, dx, dy] of EDGES) {
        const ncell = cells.get(`${cell.ix + dx},${cell.iy + dy}`);
        const bottomZ = ncell ? ncell.zTop : rimZ;
        if (bottomZ >= cell.zTop - 1e-6) continue;
        const a = cell.corners[ci];
        const b = cell.corners[cj];
        const pa = projAt(a.wx, a.wy, bottomZ);
        const pb = projAt(b.wx, b.wy, bottomZ);
        if (!pa.visible || !pb.visible) continue;
        faces.push({
          pts: [cell.pts[ci], cell.pts[cj], { x: pb.screenX, y: pb.screenY }, { x: pa.screenX, y: pa.screenY }],
          d: cell.d,
          col: cell.sideCol,
        });
      }
    }
    if (faces.length === 0) return null;
    faces.sort((p, q) => q.d - p.d);
    // Risers: 8 rim attachments converge to the two shoulders/hands, drawn as
    // chains of small square voxel segments instead of smooth lines.
    const shoulder = (side: number) =>
      projectPoint(
        {
          x: this.pilotPos.x + fx * -0.5 + rx * side * 3.5,
          y: this.pilotPos.y + fy * -0.5 + ry * side * 3.5,
          z: this.pilotPos.z + 4,
        },
        camera,
        o
      );
    const shoulderL = shoulder(-1);
    const shoulderR = shoulder(1);
    const riserPaths: { x0: number; y0: number; x1: number; y1: number; s: number }[] = [];
    for (let a = 0; a < 8; a++) {
      const ang = (a / 8) * Math.PI * 2;
      const lx = Math.cos(ang) * R * 0.98;
      const ly = Math.sin(ang) * R * 0.98;
      const att = projectPoint({ x: cx + fx * lx + rx * ly, y: cy + fy * lx + ry * ly, z: rimZ }, camera, o);
      const sh = ly >= 0 ? shoulderR : shoulderL;
      if (!att.visible || !sh.visible) continue;
      riserPaths.push({
        x0: att.screenX,
        y0: att.screenY,
        x1: sh.screenX,
        y1: sh.screenY,
        s: Math.max(1.2, step * att.scale * 0.45),
      });
    }

    const canopy = (ctx: CanvasRenderingContext2D): void => {
      // One continuous terraced surface: fill each face and stroke it with the
      // same colour so shared edges seal without hairline cracks.
      ctx.lineJoin = 'round';
      for (const face of faces) {
        ctx.fillStyle = face.col;
        ctx.strokeStyle = face.col;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(face.pts[0].x, face.pts[0].y);
        for (let i = 1; i < face.pts.length; i++) ctx.lineTo(face.pts[i].x, face.pts[i].y);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
    };
    const risers = (ctx: CanvasRenderingContext2D): void => {
      ctx.fillStyle = '#3a4149';
      for (const p of riserPaths) {
        const dx = p.x1 - p.x0;
        const dy = p.y1 - p.y0;
        const len = Math.hypot(dx, dy);
        if (len < 1) continue;
        const seg = Math.max(1.5, p.s);
        const steps = Math.max(2, Math.round(len / (seg * 0.85)));
        const dot = Math.max(1, Math.round(seg * 0.8));
        for (let i = 0; i <= steps; i++) {
          const t = i / steps;
          ctx.fillRect(Math.round(p.x0 + dx * t - dot / 2), Math.round(p.y0 + dy * t - dot / 2), dot, dot);
        }
      }
    };
    return { canopy, risers };
  }
}
