import { projectPoint } from '../engine/Projection';
import { SpriteStackRenderer } from '../engine/SpriteStack';
import { CANOPY_HINGE, createRescueJetAtlases } from '../sprites/AircraftSprite';
import { createPilotAtlas } from '../sprites/PilotSprite';
import type { CameraState, RenderableItem, Vector3 } from '../types';
import { clamp, lerp, wrapAngle } from '../utils/MathUtils';

export type EjectionPhase =
  | 'idle'
  | 'eject'
  | 'parachute'
  | 'boarding'
  | 'closing';

export class EjectionSequence {
  private active = false;
  private elapsed = 0;
  private phase: EjectionPhase = 'idle';

  private pilotPos: Vector3 = { x: 0, y: 0, z: 0 };
  private pilotVelZ = 0;
  private jetPos: Vector3 = { x: 0, y: 0, z: 0 };
  private jetYaw = 0;
  private canopyOpen = 0; // 0 = closed, 1 = open
  private parachuteOpen = 0;
  private jetRoll = 0;
  private jetPitch = 0;
  private pilotPitch = 0;
  private pilotRoll = 0;
  private seated = false;
  private pilotStand: SpriteStackRenderer | null = null;
  private pilotSit: SpriteStackRenderer | null = null;

  private openBodyRenderer: SpriteStackRenderer | null = null;
  private canopyRenderer: SpriteStackRenderer | null = null;

  private ensureRenderers(): void {
    if (this.openBodyRenderer && this.canopyRenderer && this.pilotStand) return;
    const ps = createPilotAtlas('standing'), pt = createPilotAtlas('seated');
    this.pilotStand = new SpriteStackRenderer(ps.canvas, ps.stack);
    this.pilotSit = new SpriteStackRenderer(pt.canvas, pt.stack);
    const rescue = createRescueJetAtlases();
    this.openBodyRenderer = new SpriteStackRenderer(
      rescue.bodyOpen.canvas,
      rescue.bodyOpen.stack
    );
    this.canopyRenderer = new SpriteStackRenderer(
      rescue.canopyOnly.canvas,
      rescue.canopyOnly.stack
    );
  }

  isActive(): boolean {
    return this.active;
  }

  getPhase(): EjectionPhase {
    return this.phase;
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

  start(crashPos: Vector3, yaw: number): void {
    this.active = true;
    this.elapsed = 0;
    this.phase = 'eject';
    this.jetYaw = yaw;
    this.canopyOpen = 0;
    this.parachuteOpen = 0;
    this.jetRoll = -0.4;
    this.jetPitch = 0;
    this.pilotPitch = 0;
    this.pilotRoll = 0;
    this.seated = false;

    this.pilotPos = {
      x: crashPos.x,
      y: crashPos.y,
      z: crashPos.z + 6,
    };
    this.pilotVelZ = 190;

    // Rescue jet spawns behind and to the left, flying in toward the pilot
    const sinYaw = Math.sin(yaw);
    const cosYaw = Math.cos(yaw);
    const rightX = cosYaw;
    const rightY = -sinYaw;

    this.jetPos = {
      x: crashPos.x - sinYaw * 340 - rightX * 120,
      y: crashPos.y - cosYaw * 340 - rightY * 120,
      z: crashPos.z + 110,
    };
  }

  update(dt: number): { completed: boolean; finalPos: Vector3; finalYaw: number } {
    if (!this.active) {
      return { completed: false, finalPos: this.jetPos, finalYaw: this.jetYaw };
    }

    this.elapsed += dt;
    const e = this.elapsed;
    const ease = (v: number) => 1 - Math.pow(1 - clamp(v, 0, 1), 2);
    const k = clamp(dt * 3, 0, 1);
    let rollT = 0, pitchT = 0;
    if (e < 0.85) { rollT = -0.4 * (1 - ease(e / 0.85)); pitchT = 0.05; this.pilotPitch = -Math.PI * 2 * ease(e / 0.85); this.pilotRoll = 0.25 * Math.sin(e * 9); }
    else if (e < 2.25) { rollT = 0.09 * Math.sin(e * 3); pitchT = 0.14; this.pilotPitch = 0; this.pilotRoll = 0.15 * Math.sin(e * 3.4) * (1 - (e - 0.85) / 2.8); }
    else { this.pilotPitch = 0; this.pilotRoll = 0; }
    this.jetRoll += (rollT - this.jetRoll) * k;
    this.jetPitch += (pitchT - this.jetPitch) * k;
    const sinYaw = Math.sin(this.jetYaw);
    const cosYaw = Math.cos(this.jetYaw);

    if (this.elapsed < 0.85) {
      // Phase 1: Pilot ejects upward
      this.phase = 'eject';
      this.pilotVelZ -= 155 * dt;
      this.pilotPos.z += this.pilotVelZ * dt;
      this.pilotPos.x += sinYaw * 16 * dt;
      this.pilotPos.y += cosYaw * 16 * dt;

      // Rescue jet approaches
      const targetJetX = this.pilotPos.x - sinYaw * 95;
      const targetJetY = this.pilotPos.y - cosYaw * 95;
      this.jetPos.x = lerp(this.jetPos.x, targetJetX, dt * 1.9);
      this.jetPos.y = lerp(this.jetPos.y, targetJetY, dt * 1.9);
      this.jetPos.z = lerp(this.jetPos.z, this.pilotPos.z - 6, dt * 1.8);
    } else if (this.elapsed < 2.25) {
      // Phase 2: Parachute deploys, rescue jet arrives & opens canopy
      this.phase = 'parachute';
      const t = (this.elapsed - 0.85) / 1.4;
      this.parachuteOpen = clamp(t * 3.5, 0, 1);

      this.pilotPos.z -= 12 * dt;
      this.pilotPos.x += sinYaw * 24 * dt;
      this.pilotPos.y += cosYaw * 24 * dt;

      // Rescue jet slides right beneath the descending pilot
      const rendezvousX = this.pilotPos.x;
      const rendezvousY = this.pilotPos.y;
      const rendezvousZ = this.pilotPos.z - 18;
      this.jetPos.x = lerp(this.jetPos.x, rendezvousX, dt * 3.8);
      this.jetPos.y = lerp(this.jetPos.y, rendezvousY, dt * 3.8);
      this.jetPos.z = lerp(this.jetPos.z, rendezvousZ, dt * 3.5);

      this.canopyOpen = clamp((t - 0.35) * 2.2, 0, 1);
    } else if (this.elapsed < 3.15) {
      // Phase 3: Pilot drops into the open cockpit
      this.phase = 'boarding';
      const t = (this.elapsed - 2.25) / 0.9;
      this.parachuteOpen = clamp(1 - t * 3.0, 0, 1);
      this.canopyOpen = 1;

      this.jetPos.x += sinYaw * 55 * dt;
      this.jetPos.y += cosYaw * 55 * dt;

      const seatX = this.jetPos.x + sinYaw * 4.2;
      const seatY = this.jetPos.y + cosYaw * 4.2;
      const seatZ = this.jetPos.z + 1.1;
      const a = clamp(t * 1.6, 0, 1), b = clamp(t * 1.4, 0, 1);
      this.pilotPos.x = lerp(this.pilotPos.x, seatX, a * 0.35 + 0.05);
      this.pilotPos.y = lerp(this.pilotPos.y, seatY, a * 0.35 + 0.05);
      this.pilotPos.z = lerp(this.pilotPos.z, seatZ + 7 * Math.sin(Math.PI * clamp(1 - b, 0, 1)) * 0.5, b * 0.4 + 0.08);
      this.seated = t > 0.55;
    } else if (this.elapsed < 3.75) {
      // Phase 4: Canopy glass closes & locks
      this.phase = 'closing';
      const t = (this.elapsed - 3.15) / 0.6;
      this.canopyOpen = clamp(1 - t, 0, 1);
      this.parachuteOpen = 0;

      this.jetPos.x += sinYaw * 85 * dt;
      this.jetPos.y += cosYaw * 85 * dt;
      this.seated = true;
      this.pilotPos = {
        x: this.jetPos.x + sinYaw * 4.2,
        y: this.jetPos.y + cosYaw * 4.2,
        z: this.jetPos.z + 1.1,
      };
    } else {
      // Sequence complete!
      this.active = false;
      this.phase = 'idle';
      this.canopyOpen = 0;
      return {
        completed: true,
        finalPos: { ...this.jetPos },
        finalYaw: this.jetYaw,
      };
    }

    return { completed: false, finalPos: this.jetPos, finalYaw: this.jetYaw };
  }

  collectRenderables(
    camera: CameraState,
    cameraYaw: number,
    spriteRenderer: SpriteStackRenderer,
    out: RenderableItem[],
    width = 640,
    height = 360
  ): void {
    if (!this.active) return;

    this.ensureRenderers();
    const yawRel = wrapAngle(this.jetYaw - cameraYaw);
    const base = { cameraPitch: camera.pitch, cameraRoll: camera.roll };
    const pilotProj = projectPoint(this.pilotPos, camera, { width, height });
    const seated = this.seated;
    const drawPilot = (ctx: CanvasRenderingContext2D): void => {
      if (!pilotProj.visible) return;
      (seated ? this.pilotSit : this.pilotStand)?.render(ctx, {
        screenX: pilotProj.screenX, screenY: pilotProj.screenY, scale: pilotProj.scale * 0.2, relativeYaw: yawRel,
        aircraftPitch: seated ? 0 : this.pilotPitch, aircraftRoll: seated ? 0 : this.pilotRoll, ...base,
      });
    };

    // 1. Rescue jet: body -> (seated pilot) -> hinged canopy, so the glass covers the pilot when it shuts
    const jetProj = projectPoint(this.jetPos, camera, { width, height });
    if (jetProj.visible) {
      const openAmt = this.canopyOpen;
      const jp = { screenX: jetProj.screenX, screenY: jetProj.screenY, scale: jetProj.scale * 0.88, relativeYaw: yawRel, aircraftPitch: this.jetPitch, aircraftRoll: this.jetRoll, ...base };
      out.push({
        depth: jetProj.depth,
        draw: (ctx) => {
          if (openAmt <= 0.02) { spriteRenderer.render(ctx, jp); return; }
          this.openBodyRenderer?.render(ctx, jp);
          if (seated) drawPilot(ctx);
          const o = openAmt * openAmt * (3 - 2 * openAmt);
          this.canopyRenderer?.render(ctx, { ...jp, part: { pitch: o * 1.05, hingeF: CANOPY_HINGE.f, hingeZ: CANOPY_HINGE.z, slideF: -o * 1.6 } });
        },
      });
    }

    // 2. Free pilot + 3D parachute (until he settles into the seat)
    if (seated || !pilotProj.visible) return;
    const amt = this.parachuteOpen;
    const chute = amt > 0.05 ? this.buildChute(camera, amt, width, height) : null;
    out.push({
      depth: pilotProj.depth - 0.5,
      draw: (ctx) => {
        chute?.(ctx);
        drawPilot(ctx);
      },
    });
  }

  /** Projected dome mesh (4 rings x 8 gores) with shaded orange/white panels + riser lines to the shoulders. */
  private buildChute(camera: CameraState, amt: number, width: number, height: number): ((ctx: CanvasRenderingContext2D) => void) | null {
    const RINGS = 4, SEGS = 8, o = { width, height };
    const R = 15 * amt * (1 + 0.2 * Math.sin(Math.min(1, amt) * Math.PI)), H = 26 * amt;
    const rx = Math.cos(this.jetYaw), ry = -Math.sin(this.jetYaw), sway = this.pilotRoll * H * 0.9;
    const cx = this.pilotPos.x + rx * sway, cy = this.pilotPos.y + ry * sway, cz = this.pilotPos.z + H;
    const vs: { x: number; y: number; d: number }[][] = [];
    for (let k = 0; k < RINGS; k++) {
      const th = (k / (RINGS - 1)) * Math.PI * 0.44, row: { x: number; y: number; d: number }[] = [];
      for (let s = 0; s <= SEGS; s++) {
        const ph = (s / SEGS) * Math.PI * 2, rr = R * Math.sin(th) * (k === RINGS - 1 && s % 2 ? 0.93 : 1);
        const p = projectPoint({ x: cx + rr * Math.cos(ph), y: cy + rr * Math.sin(ph), z: cz + R * 0.62 * Math.cos(th) }, camera, o);
        if (!p.visible) return null;
        row.push({ x: Math.round(p.screenX), y: Math.round(p.screenY), d: p.depth });
      }
      vs.push(row);
    }
    const quads: { pts: { x: number; y: number }[]; d: number; col: string }[] = [];
    for (let k = 0; k < RINGS - 1; k++) for (let s = 0; s < SEGS; s++) {
      const a = vs[k][s], b = vs[k + 1][s], c = vs[k + 1][s + 1], e = vs[k][s + 1];
      const thm = ((k + 0.5) / (RINGS - 1)) * Math.PI * 0.44, phm = ((s + 0.5) / SEGS) * Math.PI * 2;
      const dot = (-0.4 * Math.sin(thm) * Math.cos(phm) - 0.5 * Math.sin(thm) * Math.sin(phm) + 0.77 * Math.cos(thm)) / 1.01;
      const f = 0.58 + 0.5 * Math.max(0, dot), base = s % 2 ? [248, 250, 252] : [249, 115, 22];
      quads.push({ pts: [a, b, c, e], d: (a.d + b.d + c.d + e.d) / 4, col: `rgb(${Math.min(255, base[0] * f | 0)},${Math.min(255, base[1] * f | 0)},${Math.min(255, base[2] * f | 0)})` });
    }
    quads.sort((p, q) => q.d - p.d);
    const lines: number[][] = [];
    for (let s = 0; s < SEGS; s++) {
      const sh = projectPoint({ x: this.pilotPos.x + rx * (s % 2 ? 1 : -1), y: this.pilotPos.y + ry * (s % 2 ? 1 : -1), z: this.pilotPos.z + 3.2 }, camera, o);
      if (sh.visible) lines.push([vs[RINGS - 1][s].x, vs[RINGS - 1][s].y, Math.round(sh.screenX), Math.round(sh.screenY)]);
    }
    return (ctx) => {
      ctx.strokeStyle = 'rgba(226,232,240,0.85)'; ctx.lineWidth = 1; ctx.beginPath();
      for (const l of lines) { ctx.moveTo(l[0], l[1]); ctx.lineTo(l[2], l[3]); }
      ctx.stroke();
      ctx.strokeStyle = 'rgba(60,20,5,0.35)';
      for (const q of quads) {
        ctx.fillStyle = q.col; ctx.beginPath(); ctx.moveTo(q.pts[0].x, q.pts[0].y);
        for (let i = 1; i < 4; i++) ctx.lineTo(q.pts[i].x, q.pts[i].y);
        ctx.closePath(); ctx.fill(); ctx.stroke();
      }
    };
  }
}
