import { getProjectionViewport, projectPoint } from '../engine/Projection';
import { SpriteStackRenderer } from '../engine/SpriteStack';
import { CANOPY_HINGE, createRescueJetAtlases } from '../sprites/AircraftSprite';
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
/** Exact unit scale ratio mapping 16x16 pilot voxels cleanly into 48x48 jet voxels (~0.68). */
export const PILOT_TO_JET_UNIT = 0.68;
export const PILOT_RENDER_SCALE = JET_RENDER_SCALE * PILOT_TO_JET_UNIT * (16 / 48);

/** Seat position expressed in pilot voxel coordinates inside the jet's local frame (jet seat is at ~f=7.1, z=1.2). */
export const PILOT_SEAT_OFFSET = {
  x: 0,
  f: 7.1 / PILOT_TO_JET_UNIT,
  z: 1.2 / PILOT_TO_JET_UNIT,
} as const;

const JET_WORLD_PER_VOXEL = (32 / 48) * JET_RENDER_SCALE;
const PILOT_WORLD_PER_VOXEL = JET_WORLD_PER_VOXEL * PILOT_TO_JET_UNIT;
const PILOT_BOARD_DROP_VOXELS = 6.2;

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
  private openBodyRenderer: SpriteStackRenderer | null = null;
  private canopyRenderer: SpriteStackRenderer | null = null;

  private ensureRenderers(): void {
    if (this.openBodyRenderer && this.canopyRenderer && this.pilotStand) return;
    if (typeof document === 'undefined') return;
    const ps = createPilotAtlas('standing');
    const pt = createPilotAtlas('seated');
    this.pilotStand = new SpriteStackRenderer(ps.canvas, ps.stack);
    this.pilotSit = new SpriteStackRenderer(pt.canvas, pt.stack);
    const rescue = createRescueJetAtlases();
    this.openBodyRenderer = new SpriteStackRenderer(rescue.bodyOpen.canvas, rescue.bodyOpen.stack);
    this.canopyRenderer = new SpriteStackRenderer(rescue.canopyOnly.canvas, rescue.canopyOnly.stack);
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
      const s = clamp(t / RESCUE_TIMELINE.EJECT_END, 0, 1);
      const u = hermite(s, 6, 170 * hm * RESCUE_TIMELINE.EJECT_END, 76 * hm, -12 * hm * RESCUE_TIMELINE.EJECT_END);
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
      const u = clampedT / RESCUE_TIMELINE.EJECT_END;
      const ease = 1 - (1 - u) * (1 - u);
      this.pilotPitch = -Math.PI * 2 * ease;
      this.pilotRoll = 0.25 * Math.sin(clampedT * 9);
      this.parachuteOpen = 0;
      this.canopyOpen = 0;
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
            if (openAmt <= 0.02) {
              spriteRenderer.render(ctx, { ...jp, flameLevel, flameTime: timeSec });
              return;
            }
            this.openBodyRenderer?.render(ctx, { ...jp, flameLevel, flameTime: timeSec });
            if (attached) {
              const pr = seated ? this.pilotSit : this.pilotStand;
              pr?.render(ctx, {
                screenX: jetProj.screenX,
                screenY: jetProj.screenY,
                scale: pilotScale,
                relativeYaw: yawRel,
                aircraftPitch: this.jetPitch,
                aircraftRoll: this.jetRoll,
                ...base,
                part: { pitch: 0, hingeF: 0, hingeZ: 0, slideF: 0, offset: pilotOff },
              });
            }
            const o = openAmt * openAmt * (3 - 2 * openAmt);
            this.canopyRenderer?.render(ctx, {
              ...jp,
              part: { pitch: o * 1.05, hingeF: CANOPY_HINGE.f, hingeZ: CANOPY_HINGE.z, slideF: -o * 1.6 },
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
        chute?.(ctx);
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

  /** Projected dome mesh (4 rings x 8 gores) with shaded orange/white panels + riser lines to the shoulders. */
  private buildChute(
    camera: CameraState,
    amt: number,
    width: number,
    height: number
  ): ((ctx: CanvasRenderingContext2D) => void) | null {
    const RINGS = 4;
    const SEGS = 8;
    const o = { width, height };
    const R = 15 * amt * (1 + 0.2 * Math.sin(Math.min(1, amt) * Math.PI));
    const H = 26 * amt;
    const rx = this.cosYaw;
    const ry = -this.sinYaw;
    const sway = this.pilotRoll * H * 0.9;
    const cx = this.pilotPos.x + rx * sway;
    const cy = this.pilotPos.y + ry * sway;
    const cz = this.pilotPos.z + H;
    const vs: { x: number; y: number; d: number }[][] = [];
    for (let k = 0; k < RINGS; k++) {
      const th = (k / (RINGS - 1)) * Math.PI * 0.44;
      const row: { x: number; y: number; d: number }[] = [];
      for (let s = 0; s <= SEGS; s++) {
        const ph = (s / SEGS) * Math.PI * 2;
        const rr = R * Math.sin(th) * (k === RINGS - 1 && s % 2 ? 0.93 : 1);
        const p = projectPoint(
          { x: cx + rr * Math.cos(ph), y: cy + rr * Math.sin(ph), z: cz + R * 0.62 * Math.cos(th) },
          camera,
          o
        );
        if (!p.visible) return null;
        row.push({ x: Math.round(p.screenX), y: Math.round(p.screenY), d: p.depth });
      }
      vs.push(row);
    }
    const quads: { pts: { x: number; y: number }[]; d: number; col: string }[] = [];
    for (let k = 0; k < RINGS - 1; k++) {
      for (let s = 0; s < SEGS; s++) {
        const a = vs[k][s];
        const b = vs[k + 1][s];
        const c = vs[k + 1][s + 1];
        const e = vs[k][s + 1];
        const thm = ((k + 0.5) / (RINGS - 1)) * Math.PI * 0.44;
        const phm = ((s + 0.5) / SEGS) * Math.PI * 2;
        const dot =
          (-0.4 * Math.sin(thm) * Math.cos(phm) -
            0.5 * Math.sin(thm) * Math.sin(phm) +
            0.77 * Math.cos(thm)) /
          1.01;
        const f = 0.58 + 0.5 * Math.max(0, dot);
        const base = s % 2 ? [248, 250, 252] : [249, 115, 22];
        quads.push({
          pts: [a, b, c, e],
          d: (a.d + b.d + c.d + e.d) / 4,
          col: `rgb(${Math.min(255, (base[0] * f) | 0)},${Math.min(255, (base[1] * f) | 0)},${Math.min(255, (base[2] * f) | 0)})`,
        });
      }
    }
    quads.sort((p, q) => q.d - p.d);
    const lines: number[][] = [];
    for (let s = 0; s < SEGS; s++) {
      const sh = projectPoint(
        {
          x: this.pilotPos.x + rx * (s % 2 ? 1 : -1),
          y: this.pilotPos.y + ry * (s % 2 ? 1 : -1),
          z: this.pilotPos.z + 3.2,
        },
        camera,
        o
      );
      if (sh.visible) {
        lines.push([vs[RINGS - 1][s].x, vs[RINGS - 1][s].y, Math.round(sh.screenX), Math.round(sh.screenY)]);
      }
    }
    return (ctx) => {
      ctx.strokeStyle = 'rgba(226,232,240,0.85)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (const l of lines) {
        ctx.moveTo(l[0], l[1]);
        ctx.lineTo(l[2], l[3]);
      }
      ctx.stroke();
      ctx.strokeStyle = 'rgba(60,20,5,0.35)';
      for (const q of quads) {
        ctx.fillStyle = q.col;
        ctx.beginPath();
        ctx.moveTo(q.pts[0].x, q.pts[0].y);
        for (let i = 1; i < 4; i++) ctx.lineTo(q.pts[i].x, q.pts[i].y);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
    };
  }
}
