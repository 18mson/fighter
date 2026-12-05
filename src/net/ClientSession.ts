import { RESCUE_TIMELINE } from '../entities/EjectionSequence';
import { stepAircraftPhysics, triggerBarrelRoll } from '../entities/AircraftPhysics';
import type { BuffId } from '../core/RoguelikeManager';
import type { GameMode } from '../sim/GameMode';
import { intentToFlightInput, type InputIntent } from '../sim/InputIntent';
import type { PlayerId } from '../sim/ids';
import type { PlayerSim } from '../sim/PlayerSim';
import type { SimEvent } from '../sim/SimEvents';
import { Simulation, type TerrainQuery } from '../sim/Simulation';
import { applyPlayerSnapshot, applySnapshot, type SimSnapshot } from '../sim/Snapshot';
import { decodeSnapshot, type CompactSnapshot } from './codec';
import { blendSnapshots } from './interpolate';
import { wrapAngle } from '../utils/MathUtils';
import type { NetEndpoint } from './NetTransport';
import type { ClientMessage, HostMessage } from './protocol';

export interface ClientConfig {
  playerId: PlayerId;
  name: string;
  seed: number;
  mode: GameMode;
  terrain: TerrainQuery;
  endpoint: NetEndpoint;
  /** Remote objects are shown this far in the past so there is always a snapshot to blend toward. */
  interpolationDelayMs?: number;
  enemyCount?: number;
}

export interface ClientStats {
  rttMs: number;
  snapshotsReceived: number;
  /** How far the last host snapshot moved our predicted aircraft (world units). */
  lastCorrection: number;
  maxCorrection: number;
  pendingInputs: number;
}

interface BufferedSnapshot {
  hostTime: number;
  receivedAt: number;
  snap: SimSnapshot;
}

interface TimedHostMessage {
  message: HostMessage;
  receivedAt: number;
}

interface RenderCorrection {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  roll: number;
}

const MAX_BUFFERED_SNAPSHOTS = 12;

/**
 * Remote side of a match. Keeps a replica Simulation that never runs gameplay logic:
 *  - the local aircraft is predicted from our own inputs, then reconciled with each snapshot;
 *  - everything else is interpolated between buffered host snapshots.
 */
export class ClientSession {
  readonly sim: Simulation;
  readonly stats: ClientStats = {
    rttMs: 0,
    snapshotsReceived: 0,
    lastCorrection: 0,
    maxCorrection: 0,
    pendingInputs: 0,
  };

  private readonly localId: PlayerId;
  private readonly endpoint: NetEndpoint;
  private readonly terrain: TerrainQuery;
  private readonly interpDelay: number;
  private readonly inbox: TimedHostMessage[] = [];
  private buffer: BufferedSnapshot[] = [];
  private pending: { seq: number; intent: InputIntent; dt: number }[] = [];
  private seq = 0;
  private clock = 0;
  private pingTimer = 0;
  private readonly renderCorrection: RenderCorrection = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0 };

  constructor(cfg: ClientConfig) {
    this.localId = cfg.playerId;
    this.endpoint = cfg.endpoint;
    this.terrain = cfg.terrain;
    this.interpDelay = (cfg.interpolationDelayMs ?? 150) / 1000;
    this.clock = performance.now() / 1000;
    this.sim = new Simulation({
      seed: cfg.seed,
      mode: cfg.mode,
      terrain: cfg.terrain,
      enemyCount: cfg.enemyCount ?? 0, // the host decides; the replica resizes to match each snapshot
    });
    this.sim.addPlayer(cfg.name, undefined, cfg.playerId);
    this.endpoint.onMessage((raw) =>
      this.inbox.push({ message: raw as HostMessage, receivedAt: performance.now() / 1000 })
    );
  }

  get local(): PlayerSim {
    const p = this.sim.getPlayer(this.localId);
    if (!p) throw new Error('local player missing from replica');
    return p;
  }

  chooseBuff(buffId: BuffId): void {
    this.send({ t: 'chooseBuff', buffId });
    this.local.pendingBuffs = null;
  }

  /** One client tick: returns the host events to present (sounds, particles, buff offers...). */
  step(dt: number, intent: InputIntent): SimEvent[] {
    this.clock = performance.now() / 1000;
    const local = this.local;
    this.removeRenderCorrection(local);
    const events: SimEvent[] = [];
    const snapshotMessages: TimedHostMessage[] = [];
    let latestSnapshot: { snap: SimSnapshot; ack: number } | null = null;

    for (const entry of this.inbox) {
      const msg = entry.message;
      if (msg.t === 'snapshot') {
        this.stats.snapshotsReceived += 1;
        events.push(...msg.events);
        snapshotMessages.push(entry);
      } else if (msg.t === 'pong') this.stats.rttMs = (this.clock - msg.sentAt) * 1000;
    }
    this.inbox.length = 0;

    // Older snapshots in a burst add decode cost but are no longer useful for interpolation.
    for (const { message, receivedAt } of snapshotMessages.slice(-2)) {
      if (message.t !== 'snapshot') continue;
      const snap = decodeSnapshot(message.snap as CompactSnapshot);
      this.buffer.push({ hostTime: snap.time, receivedAt, snap });
      if (this.buffer.length > MAX_BUFFERED_SNAPSHOTS) this.buffer.shift();
      latestSnapshot = { snap, ack: message.ack };
    }
    if (latestSnapshot) this.reconcileLocal(latestSnapshot.snap, latestSnapshot.ack);

    this.seq += 1;
    this.send({ t: 'input', seq: this.seq, intent });
    this.pending.push({ seq: this.seq, intent, dt });
    this.predict(this.local, intent, dt, true);
    this.stats.pendingInputs = this.pending.length;

    this.pingTimer -= dt;
    if (this.pingTimer <= 0) {
      this.pingTimer = 1;
      this.send({ t: 'ping', sentAt: this.clock, rttMs: this.stats.rttMs });
    }

    this.interpolateRemote();
    for (const p of this.sim.players.values()) {
      if (p.id !== this.localId && !p.ejection.isActive()) p.airframe.updateContrail(dt);
    }
    this.applyRenderCorrection(local, dt);
    return events;
  }

  private send(msg: ClientMessage): void {
    this.endpoint.send(msg);
  }

  private reconcileLocal(snap: SimSnapshot, ack: number): void {
    const ps = snap.players.find((p) => p.id === this.localId);
    if (!ps) return;
    const local = this.local;
    const before = { ...local.state.position };
    const beforeAngles = { yaw: local.state.yaw, pitch: local.state.pitch, roll: local.state.roll };

    this.pending = this.pending.filter((p) => p.seq > ack);
    applyPlayerSnapshot(this.sim, ps);
    for (const p of this.pending) this.predict(local, p.intent, p.dt, false);

    const s = local.state.position;
    const err = Math.hypot(s.x - before.x, s.y - before.y, s.z - before.z);
    this.stats.lastCorrection = err;
    this.stats.maxCorrection = Math.max(this.stats.maxCorrection, err);

    if (err > 100) {
      Object.assign(this.renderCorrection, { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0 });
    } else {
      this.renderCorrection.x += before.x - s.x;
      this.renderCorrection.y += before.y - s.y;
      this.renderCorrection.z += before.z - s.z;
      this.renderCorrection.yaw += wrapAngle(beforeAngles.yaw - local.state.yaw);
      this.renderCorrection.pitch += wrapAngle(beforeAngles.pitch - local.state.pitch);
      this.renderCorrection.roll += wrapAngle(beforeAngles.roll - local.state.roll);
    }
  }

  private removeRenderCorrection(local: PlayerSim): void {
    local.state.position.x -= this.renderCorrection.x;
    local.state.position.y -= this.renderCorrection.y;
    local.state.position.z -= this.renderCorrection.z;
    local.state.yaw = wrapAngle(local.state.yaw - this.renderCorrection.yaw);
    local.state.pitch -= this.renderCorrection.pitch;
    local.state.roll = wrapAngle(local.state.roll - this.renderCorrection.roll);
  }

  private applyRenderCorrection(local: PlayerSim, dt: number): void {
    const decay = Math.exp(-8 * dt);
    this.renderCorrection.x *= decay;
    this.renderCorrection.y *= decay;
    this.renderCorrection.z *= decay;
    this.renderCorrection.yaw *= decay;
    this.renderCorrection.pitch *= decay;
    this.renderCorrection.roll *= decay;

    local.state.position.x += this.renderCorrection.x;
    local.state.position.y += this.renderCorrection.y;
    local.state.position.z += this.renderCorrection.z;
    local.state.yaw = wrapAngle(local.state.yaw + this.renderCorrection.yaw);
    local.state.pitch += this.renderCorrection.pitch;
    local.state.roll = wrapAngle(local.state.roll + this.renderCorrection.roll);
  }

  /** Same flight code the host runs, so prediction and authority agree unless something external happens. */
  private predict(local: PlayerSim, intent: InputIntent, dt: number, cosmetic: boolean): void {
    const w = local.weapons;
    const c = local.cooldowns;
    w.cannonCooldown = Math.max(0, w.cannonCooldown - dt);
    w.missileCooldown = Math.max(0, w.missileCooldown - dt);
    w.rearMissileCooldown = Math.max(0, w.rearMissileCooldown - dt);
    c.emp = Math.max(0, c.emp - dt);
    c.repair = Math.max(0, c.repair - dt);
    c.evade = Math.max(0, c.evade - dt);

    if (local.ejection.isActive()) {
      // Keep the cutscene smooth between snapshots, but wait for the host to hand the jet back.
      if (local.ejection.getElapsed() + dt < RESCUE_TIMELINE.TOTAL) local.ejection.update(dt);
      return;
    }

    const mods = local.progression.modifiers;
    stepAircraftPhysics(
      local.state,
      intentToFlightInput(intent),
      dt,
      (x, y) => this.terrain.getGroundHeightAt(x, y),
      mods.speedMul,
      mods.boostRegenMul
    );
    // Replays after a correction must not add contrail samples a second time.
    if (cosmetic) local.airframe.updateContrail(dt);
    if (intent.evade && c.evade <= 0 && triggerBarrelRoll(local.state, intent.yaw)) {
      c.evade = 1.6 * mods.evadeCooldownMul;
    }
  }

  private interpolateRemote(): void {
    const buf = this.buffer;
    if (buf.length === 0) return;
    const newest = buf[buf.length - 1];
    const rateBase = buf[Math.max(0, buf.length - 6)];
    const receiveSpan = newest.receivedAt - rateBase.receivedAt;
    const hostSpan = newest.hostTime - rateBase.hostTime;
    const hostRate = receiveSpan > 0.005 ? Math.min(1.2, Math.max(0.8, hostSpan / receiveSpan)) : 1;
    const hostNow = newest.hostTime + (this.clock - newest.receivedAt) * hostRate;
    const renderTime = hostNow - this.interpDelay;

    let a = buf[0];
    let b = buf[0];
    if (renderTime >= newest.hostTime) {
      const ahead = Math.min(0.1, renderTime - newest.hostTime);
      a = b = newest;
      if (ahead > 0) {
        const extrapolated = structuredClone(newest.snap);
        for (const player of extrapolated.players) {
          player.state.position.x += player.state.velocity.x * ahead;
          player.state.position.y += player.state.velocity.y * ahead;
          player.state.position.z += player.state.velocity.z * ahead;
        }
        for (const enemy of extrapolated.enemies.enemies) {
          if (!enemy.alive) continue;
          enemy.position.x += Math.sin(enemy.yaw) * enemy.speed * ahead;
          enemy.position.y += Math.cos(enemy.yaw) * enemy.speed * ahead;
        }
        applySnapshot(this.sim, extrapolated, { skipPlayerIds: new Set([this.localId]), clone: false });
        while (buf.length > 2 && buf[1].hostTime < renderTime) buf.shift();
        return;
      }
    } else {
      for (let i = 0; i < buf.length - 1; i++) {
        if (buf[i].hostTime <= renderTime && renderTime <= buf[i + 1].hostTime) {
          a = buf[i];
          b = buf[i + 1];
          break;
        }
        if (renderTime < buf[0].hostTime) a = b = buf[0];
      }
    }

    const span = b.hostTime - a.hostTime;
    const t = span > 1e-6 ? Math.min(1, Math.max(0, (renderTime - a.hostTime) / span)) : 1;
    const blended = a === b ? b.snap : blendSnapshots(a.snap, b.snap, t);
    applySnapshot(this.sim, blended, { skipPlayerIds: new Set([this.localId]), clone: false });

    // Keep one snapshot older than the render time and drop the rest.
    while (buf.length > 2 && buf[1].hostTime < renderTime) buf.shift();
  }
}
