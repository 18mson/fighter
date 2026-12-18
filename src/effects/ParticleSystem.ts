import { projectPoint } from '../engine/Projection';
import type { AircraftState, CameraState, RenderableItem, Vector3 } from '../types';

interface Particle {
  active: boolean;
  position: Vector3;
  velocity: Vector3;
  life: number;
  maxLife: number;
  size: number;
  color: string;
}

interface Tracer {
  active: boolean;
  from: Vector3;
  to: Vector3;
  age: number;
  life: number;
}

interface DelayedSpark {
  active: boolean;
  position: Vector3;
  timer: number;
  count: number;
}

const MAX_PARTICLES = 240;
const MAX_TRACERS = 24;
const MAX_DELAYED_SPARKS = 16;
/** World units per second a wingman tracer streaks toward its target. */
export const TRACER_SPEED = 720;

export class ParticleSystem {
  private readonly pool: Particle[] = [];
  private readonly tracers: Tracer[] = [];
  private readonly delayedSparks: DelayedSpark[] = [];
  private emitTimer = 0;
  private lowHpSparkTimer = 0;
  private readonly remoteExhaustTimers = new Map<number, number>();

  constructor() {
    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.pool.push({
        active: false,
        position: { x: 0, y: 0, z: 0 },
        velocity: { x: 0, y: 0, z: 0 },
        life: 0,
        maxLife: 1,
        size: 2,
        color: '#ffffff',
      });
    }
    for (let i = 0; i < MAX_TRACERS; i++) {
      this.tracers.push({ active: false, from: { x: 0, y: 0, z: 0 }, to: { x: 0, y: 0, z: 0 }, age: 0, life: 1 });
    }
    for (let i = 0; i < MAX_DELAYED_SPARKS; i++) {
      this.delayedSparks.push({ active: false, position: { x: 0, y: 0, z: 0 }, timer: 0, count: 0 });
    }
  }

  /**
   * Streaks a tracer bolt from `from` to `to` and schedules the impact spark
   * for the moment it arrives, so damage feedback lands on visual contact.
   */
  fireTracer(from: Vector3, to: Vector3, sparkCount = 6): void {
    const dist = Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z);
    const life = Math.max(0.05, dist / TRACER_SPEED);
    const tracer = this.tracers.find((t) => !t.active);
    if (tracer) {
      tracer.active = true;
      tracer.from = { ...from };
      tracer.to = { ...to };
      tracer.age = 0;
      tracer.life = life;
    }
    const delayed = this.delayedSparks.find((d) => !d.active);
    if (delayed) {
      delayed.active = true;
      delayed.position = { ...to };
      delayed.timer = life;
      delayed.count = sparkCount;
    }
  }

  emitExplosion(center: Vector3, count = 26): void {
    const colors = ['#fef08a', '#fbbf24', '#f97316', '#ef4444', '#475569'];
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const spd = 28 + Math.random() * 95;
      this.spawn(
        { ...center },
        {
          x: Math.cos(angle) * spd,
          y: Math.sin(angle) * spd,
          z: (Math.random() - 0.35) * 90,
        },
        0.35 + Math.random() * 0.45,
        3 + Math.random() * 4,
        colors[i % colors.length]
      );
    }
  }

  /** Dark smoke + burning ember trail for falling damaged aircraft wreckage. */
  emitFireSmoke(center: Vector3): void {
    const isFire = Math.random() > 0.48;
    this.spawn(
      {
        x: center.x + (Math.random() - 0.5) * 8,
        y: center.y + (Math.random() - 0.5) * 8,
        z: center.z + (Math.random() - 0.5) * 6,
      },
      {
        x: (Math.random() - 0.5) * 14,
        y: (Math.random() - 0.5) * 14,
        z: 14 + Math.random() * 18,
      },
      isFire ? 0.32 : 0.95,
      isFire ? 4.5 : 6.5,
      isFire
        ? Math.random() > 0.5
          ? '#fbbf24'
          : '#f97316'
        : Math.random() > 0.5
          ? '#1e293b'
          : '#475569'
    );
  }

  /** Small bright burst for near-misses / dodged missiles (no smoke, short lived). */
  emitSpark(center: Vector3, count = 10): void {
    const colors = ['#ffffff', '#fef9c3', '#fde047', '#e0f2fe'];
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const spd = 45 + Math.random() * 90;
      this.spawn(
        { ...center },
        {
          x: Math.cos(angle) * spd,
          y: Math.sin(angle) * spd,
          z: (Math.random() - 0.3) * 80,
        },
        0.18 + Math.random() * 0.22,
        1.6 + Math.random() * 1.6,
        colors[i % colors.length]
      );
    }
  }

  emitArmorFlash(center: Vector3): void {
    const colors = ['#fef08a', '#facc15', '#fb923c'];
    for (let i = 0; i < 12; i++) {
      const angle = (i / 12) * Math.PI * 2;
      const speed = 70 + (i % 3) * 18;
      this.spawn(
        { ...center },
        { x: Math.cos(angle) * speed, y: Math.sin(angle) * speed, z: (i % 2 === 0 ? 1 : -1) * 24 },
        0.24,
        3,
        colors[i % colors.length]
      );
    }
  }

  /** Thin vapor puff / ring emitted during high-speed departure climb. */
  emitDepartureVapor(center: Vector3, yaw: number): void {
    const sinY = Math.sin(yaw);
    const cosY = Math.cos(yaw);
    const tail = {
      x: center.x - sinY * 14,
      y: center.y - cosY * 14,
      z: center.z - 0.5,
    };
    this.spawn(
      tail,
      {
        x: -sinY * 18 + (Math.random() - 0.5) * 8,
        y: -cosY * 18 + (Math.random() - 0.5) * 8,
        z: (Math.random() - 0.5) * 6,
      },
      0.34,
      2.6,
      Math.random() > 0.45 ? '#e2e8f0' : '#bae6fd'
    );
  }

  updateRemoteExhaust(playerId: number, aircraft: AircraftState, dt: number): void {
    if (aircraft.health <= 0) return;
    const interval = aircraft.isBoosting ? 0.035 : 0.075;
    const timer = (this.remoteExhaustTimers.get(playerId) ?? 0) + dt;
    if (timer < interval) {
      this.remoteExhaustTimers.set(playerId, timer);
      return;
    }
    this.remoteExhaustTimers.set(playerId, timer % interval);

    const sinYaw = Math.sin(aircraft.yaw);
    const cosYaw = Math.cos(aircraft.yaw);
    const cosPitch = Math.cos(aircraft.pitch);
    const sinPitch = Math.sin(aircraft.pitch);
    const fwdX = sinYaw * cosPitch;
    const fwdY = cosYaw * cosPitch;
    const fwdZ = sinPitch;
    const position = {
      x: aircraft.position.x - fwdX * 16,
      y: aircraft.position.y - fwdY * 16,
      z: aircraft.position.z - fwdZ * 16 + 2,
    };
    this.spawn(
      position,
      {
        x: -fwdX * (aircraft.isBoosting ? 20 : 10) + (Math.random() - 0.5) * 5,
        y: -fwdY * (aircraft.isBoosting ? 20 : 10) + (Math.random() - 0.5) * 5,
        z: -fwdZ * 12 + (Math.random() - 0.5) * 4,
      },
      aircraft.isBoosting ? 0.24 : 0.15,
      aircraft.isBoosting ? 2.8 : 1.7,
      aircraft.isBoosting ? '#fbbf24' : '#cbd5e1'
    );
  }

  /** Vapor shed from both wingtips while the airframe hangs at a knife-edge attitude. */
  emitWingtipVapor(state: AircraftState): void {
    const sinYaw = Math.sin(state.yaw);
    const cosYaw = Math.cos(state.yaw);
    const cp = Math.cos(state.pitch);
    const fwd = { x: sinYaw * cp, y: cosYaw * cp, z: Math.sin(state.pitch) };
    // Right vector in the horizontal plane, matching the sprite's bank axis.
    const rx = cosYaw;
    const ry = -sinYaw;
    for (const side of [-1, 1]) {
      const tip = {
        x: state.position.x + rx * side * 20 - fwd.x * 6,
        y: state.position.y + ry * side * 20 - fwd.y * 6,
        z: state.position.z - fwd.z * 6,
      };
      this.spawn(
        tip,
        {
          x: -fwd.x * 26 + rx * side * 10,
          y: -fwd.y * 26 + ry * side * 10,
          z: -fwd.z * 26 + 6,
        },
        0.3,
        2.2,
        side > 0 ? '#e2e8f0' : '#bae6fd'
      );
    }
  }

  /** Flat ring of sparks expanding outward (reactive armor, big kills). */
  emitShockwaveRing(center: Vector3, count = 18): void {
    const colors = ['#a5f3fc', '#ffffff', '#bae6fd'];
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2;
      const spd = 95 + (i % 3) * 22;
      this.spawn(
        { ...center },
        { x: Math.cos(angle) * spd, y: Math.sin(angle) * spd, z: 6 },
        0.34,
        2.2,
        colors[i % colors.length]
      );
    }
  }

  /** Backward cone burst from the exhaust when afterburner ignites. */
  emitBoostBurst(state: AircraftState): void {
    const sinYaw = Math.sin(state.yaw);
    const cosYaw = Math.cos(state.yaw);
    const cp = Math.cos(state.pitch);
    const fwd = { x: sinYaw * cp, y: cosYaw * cp, z: Math.sin(state.pitch) };
    const tail = {
      x: state.position.x - fwd.x * 17,
      y: state.position.y - fwd.y * 17,
      z: state.position.z - fwd.z * 17,
    };
    const colors = ['#fef9c3', '#fb923c', '#f8fafc'];
    for (let i = 0; i < 10; i++) {
      const spread = (i - 4.5) * 9;
      this.spawn(
        { ...tail },
        {
          x: -fwd.x * 55 + cosYaw * spread,
          y: -fwd.y * 55 - sinYaw * spread,
          z: -fwd.z * 55 + spread * 0.3,
        },
        0.28,
        2.4,
        colors[i % colors.length]
      );
    }
  }

  emitMuzzleFlash(position: Vector3, yaw: number, pitch: number): void {
    const cosPitch = Math.cos(pitch);
    const flash = {
      x: position.x + Math.sin(yaw) * cosPitch * 20,
      y: position.y + Math.cos(yaw) * cosPitch * 20,
      z: position.z + Math.sin(pitch) * 20,
    };
    for (let i = 0; i < 4; i++) {
      this.spawn(
        { ...flash },
        { x: (Math.random() - 0.5) * 10, y: (Math.random() - 0.5) * 10, z: (Math.random() - 0.5) * 8 },
        0.07,
        3.5,
        i % 2 === 0 ? '#fef08a' : '#fb923c'
      );
    }
  }

  private spawn(
    position: Vector3,
    velocity: Vector3,
    maxLife: number,
    size: number,
    color: string
  ): void {
    for (let i = 0; i < this.pool.length; i++) {
      const p = this.pool[i];
      if (!p.active) {
        p.active = true;
        p.position.x = position.x;
        p.position.y = position.y;
        p.position.z = position.z;
        p.velocity.x = velocity.x;
        p.velocity.y = velocity.y;
        p.velocity.z = velocity.z;
        p.life = maxLife;
        p.maxLife = maxLife;
        p.size = size;
        p.color = color;
        return;
      }
    }
  }

  /**
   * `hullRatio` (0..1) drives airframe damage smoke; defaults to health/100 for a stock hull.
   * `lowHpIntensity` (0..1, from LowHpFeedback) thickens smoke and adds sparks near death.
   */
  update(
    aircraft: AircraftState,
    dt: number,
    groundHeight: number,
    hullRatio: number = aircraft.health / 100,
    lowHpIntensity = 0
  ): void {
    this.emitTimer += dt;
    this.lowHpSparkTimer = lowHpIntensity > 0.7 ? this.lowHpSparkTimer + dt : 0;
    const emitInterval = aircraft.isBoosting ? 0.02 : 0.045;

    if (this.emitTimer >= emitInterval) {
      this.emitTimer = 0;
      const sinYaw = Math.sin(aircraft.yaw);
      const cosYaw = Math.cos(aircraft.yaw);
      const cosPitch = Math.cos(aircraft.pitch);
      const sinPitch = Math.sin(aircraft.pitch);

      const fwdX = sinYaw * cosPitch;
      const fwdY = cosYaw * cosPitch;
      const fwdZ = sinPitch;

      // Engine exhaust behind aircraft (subtle heat puff on afterburner; 3D flames handle core glow)
      const exhaustPos: Vector3 = {
        x: aircraft.position.x - fwdX * 16,
        y: aircraft.position.y - fwdY * 16,
        z: aircraft.position.z - fwdZ * 16 + 2,
      };
      if (aircraft.isBoosting && Math.random() > 0.35) {
        this.spawn(
          exhaustPos,
          {
            x: -fwdX * 14 + (Math.random() - 0.5) * 6,
            y: -fwdY * 14 + (Math.random() - 0.5) * 6,
            z: -fwdZ * 14 + (Math.random() - 0.5) * 4,
          },
          0.2,
          2.0,
          '#e2e8f0'
        );
      }

      // Visible airframe damage starting at <= 50% hull, heavy fire & black smoke at <= 20% hull
      if (hullRatio <= 0.2) {
        this.emitFireSmoke(exhaustPos);
        if (Math.random() < 0.5 + 0.5 * lowHpIntensity) this.emitFireSmoke(aircraft.position);
        if (this.lowHpSparkTimer >= 0.4) {
          this.lowHpSparkTimer = 0;
          this.emitSpark(aircraft.position, 4);
        }
      } else if (hullRatio <= 0.5 && Math.random() > 0.35) {
        this.spawn(
          exhaustPos,
          {
            x: -fwdX * 8 + (Math.random() - 0.5) * 10,
            y: -fwdY * 8 + (Math.random() - 0.5) * 10,
            z: 8 + Math.random() * 12,
          },
          0.75,
          5.0,
          Math.random() > 0.5 ? '#334155' : '#475569'
        );
      }

      // Water spray wake when flying low over ocean
      if (groundHeight === 0 && aircraft.position.z < 26) {
        this.spawn(
          {
            x: aircraft.position.x + (Math.random() - 0.5) * 14,
            y: aircraft.position.y + (Math.random() - 0.5) * 14,
            z: 1,
          },
          {
            x: (Math.random() - 0.5) * 18,
            y: (Math.random() - 0.5) * 18,
            z: 10 + Math.random() * 12,
          },
          0.45,
          3.5,
          '#e0f2fe'
        );
      }
    }

    for (let i = 0; i < this.pool.length; i++) {
      const p = this.pool[i];
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        continue;
      }
      p.position.x += p.velocity.x * dt;
      p.position.y += p.velocity.y * dt;
      p.position.z += p.velocity.z * dt;
    }

    for (const t of this.tracers) {
      if (!t.active) continue;
      t.age += dt;
      if (t.age >= t.life) t.active = false;
    }
    for (const d of this.delayedSparks) {
      if (!d.active) continue;
      d.timer -= dt;
      if (d.timer <= 0) {
        d.active = false;
        this.emitSpark(d.position, d.count);
      }
    }
  }

  collectRenderables(
    camera: CameraState,
    out: RenderableItem[],
    width = 384,
    height = 216,
    depthBuffer?: Float32Array
  ): void {
    for (let i = 0; i < this.pool.length; i++) {
      const p = this.pool[i];
      if (!p.active) continue;

      const proj = projectPoint(p.position, camera, { width, height });
      if (!proj.visible) continue;

      if (depthBuffer) {
        const px = Math.min(width - 1, Math.max(0, Math.round(proj.screenX)));
        const py = Math.min(height - 1, Math.max(0, Math.round(proj.screenY)));
        if (proj.depth > depthBuffer[py * width + px] + 10) continue;
      }

      const pxSize = Math.max(1, Math.round(p.size * proj.scale));
      const lifeRatio = p.life / p.maxLife;
      const color = p.color;

      out.push({
        depth: proj.depth,
        draw: (ctx) => {
          if (lifeRatio < 0.35 && (i & 1) === 1) return;
          ctx.fillStyle = color;
          ctx.fillRect(
            Math.round(proj.screenX - pxSize * 0.5),
            Math.round(proj.screenY - pxSize * 0.5),
            pxSize,
            pxSize
          );
        },
      });
    }

    // Wingman tracers: short bright streak from the muzzle to the impact point.
    for (const t of this.tracers) {
      if (!t.active) continue;
      const headT = Math.min(1, t.age / t.life);
      const tailT = Math.max(0, (t.age - 0.07) / t.life);
      const headPos = {
        x: t.from.x + (t.to.x - t.from.x) * headT,
        y: t.from.y + (t.to.y - t.from.y) * headT,
        z: t.from.z + (t.to.z - t.from.z) * headT,
      };
      const tailPos = {
        x: t.from.x + (t.to.x - t.from.x) * tailT,
        y: t.from.y + (t.to.y - t.from.y) * tailT,
        z: t.from.z + (t.to.z - t.from.z) * tailT,
      };
      const head = projectPoint(headPos, camera, { width, height });
      const tail = projectPoint(tailPos, camera, { width, height });
      if (!head.visible) continue;
      if (depthBuffer) {
        const px = Math.min(width - 1, Math.max(0, Math.round(head.screenX)));
        const py = Math.min(height - 1, Math.max(0, Math.round(head.screenY)));
        if (head.depth > depthBuffer[py * width + px] + 10) continue;
      }
      const hx = head.screenX;
      const hy = head.screenY;
      const tx = tail.visible ? tail.screenX : hx;
      const ty = tail.visible ? tail.screenY : hy;
      out.push({
        depth: head.depth,
        draw: (ctx) => {
          ctx.strokeStyle = '#fde68a';
          ctx.lineWidth = 1.5;
          ctx.lineCap = 'square';
          ctx.beginPath();
          ctx.moveTo(Math.round(tx), Math.round(ty));
          ctx.lineTo(Math.round(hx), Math.round(hy));
          ctx.stroke();
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(Math.round(hx - 1), Math.round(hy - 1), 2, 2);
        },
      });
    }
  }
}
