import { RESCUE_TIMELINE } from '../entities/EjectionSequence';
import { stepAircraftPhysics, triggerBarrelRoll } from '../entities/AircraftPhysics';
import { CANNON_COOLDOWN } from '../entities/ProjectileSystem';
import type { BuffId } from '../core/RoguelikeManager';
import type { GameMode } from '../sim/GameMode';
import { intentToFlightInput, type InputIntent } from '../sim/InputIntent';
import type { PlayerId } from '../sim/ids';
import type { CharacterId, PlayerSim } from '../sim/PlayerSim';
import type { SimEvent } from '../sim/SimEvents';
import { Simulation, type TerrainQuery } from '../sim/Simulation';
import { applyPlayerSnapshot, applySnapshot, type SimSnapshot } from '../sim/Snapshot';
import { applySnapshotDelta, decodeSnapshot, type CompactSnapshot, type CompactSnapshotDelta } from './codec';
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
  now?: () => number;
  character?: CharacterId;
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
const MAX_INBOX_MESSAGES = 64;
const MAX_DEFERRED_EVENTS = 256;
const MAX_PENDING_INPUTS = 240;
const POSITION_CORRECTION_RATE = 5;
const ANGLE_CORRECTION_RATE = 7;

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
  private readonly now: () => number;
  private readonly inbox: TimedHostMessage[] = [];
  private deferredEvents: SimEvent[] = [];
  private buffer: BufferedSnapshot[] = [];
  private lastCompactSnapshot: CompactSnapshot | null = null;
  private pending: { seq: number; intent: InputIntent; dt: number }[] = [];
  private predictedCannonShots: number[] = [];
  private seq = 0;
  private clock = 0;
  private pingTimer = 0;
  private lastSnapshotReceivedAt = 0;
  private interpolationJitterMs = 0;
  private clockOffsetMs = 0;
  private clockOffsetKnown = false;
  private interpolationDelay: number;
  private readonly renderCorrection: RenderCorrection = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0 };

  constructor(cfg: ClientConfig) {
    this.localId = cfg.playerId;
    this.endpoint = cfg.endpoint;
    this.terrain = cfg.terrain;
    this.interpolationDelay = (cfg.interpolationDelayMs ?? 150) / 1000;
    this.now = cfg.now ?? (() => performance.now() / 1000);
    this.clock = this.now();
    this.sim = new Simulation({
      seed: cfg.seed,
      mode: cfg.mode,
      terrain: cfg.terrain,
      enemyCount: cfg.enemyCount ?? 0, // the host decides; the replica resizes to match each snapshot
    });
    this.sim.addPlayer(cfg.name, undefined, cfg.playerId, cfg.character ?? 'pilot');
    this.endpoint.onMessage((raw) => this.enqueueHostMessage(raw as HostMessage));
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
    this.clock = this.now();
    const local = this.local;
    this.removeRenderCorrection(local);
    const events: SimEvent[] = this.deferredEvents;
    this.deferredEvents = [];
    let latestSnapshot: { snap: SimSnapshot; ack: number } | null = null;

    for (const entry of this.inbox) {
      const msg = entry.message;
      if (msg.t === 'snapshot' || msg.t === 'delta') {
        this.stats.snapshotsReceived += 1;
        events.push(...this.filterConfirmedLocalShots(msg.events));
        this.updateSnapshotTiming(entry.receivedAt);
        let compact: CompactSnapshot;
        if (msg.t === 'snapshot') {
          compact = msg.snap as CompactSnapshot;
        } else {
          try {
            if (!this.lastCompactSnapshot) throw new Error('Missing snapshot baseline');
            compact = applySnapshotDelta(this.lastCompactSnapshot, msg.snap as CompactSnapshotDelta);
          } catch {
            this.send({ t: 'resync' });
            continue;
          }
        }
        this.lastCompactSnapshot = compact;
        const snap = decodeSnapshot(compact);
        this.buffer.push({ hostTime: snap.time, receivedAt: entry.receivedAt, snap });
        if (this.buffer.length > MAX_BUFFERED_SNAPSHOTS) this.buffer.shift();
        latestSnapshot = { snap, ack: msg.ack };
      } else if (msg.t === 'pong') {
        const receivedAt = entry.receivedAt;
        this.stats.rttMs = Math.max(0, (receivedAt - msg.sentAt) * 1000);
        if (Number.isFinite(msg.hostTime)) {
          this.clockOffsetMs = (msg.hostTime! - (msg.sentAt + receivedAt) * 0.5) * 1000;
          this.clockOffsetKnown = true;
        }
      }
    }
    this.inbox.length = 0;

    if (latestSnapshot) this.reconcileLocal(latestSnapshot.snap, latestSnapshot.ack);

    this.seq += 1;
    this.send({ t: 'input', seq: this.seq, intent });
    this.pending.push({ seq: this.seq, intent, dt });
    if (this.pending.length > MAX_PENDING_INPUTS) this.pending.splice(0, this.pending.length - MAX_PENDING_INPUTS);
    if (this.predict(this.local, intent, dt, true)) {
      events.push({ type: 'cannonFired', ownerId: this.localId });
      this.predictedCannonShots.push(this.clock + 0.8);
    }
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

  private enqueueHostMessage(message: HostMessage): void {
    this.inbox.push({ message, receivedAt: this.now() });
    if (this.inbox.length <= MAX_INBOX_MESSAGES) return;
    const removeCount = this.inbox.length - MAX_INBOX_MESSAGES;
    for (const entry of this.inbox.slice(0, removeCount)) {
      if (entry.message.t === 'snapshot') this.deferredEvents.push(...entry.message.events);
    }
    this.inbox.splice(0, removeCount);
    if (this.deferredEvents.length > MAX_DEFERRED_EVENTS) {
      this.deferredEvents.splice(0, this.deferredEvents.length - MAX_DEFERRED_EVENTS);
    }
  }

  private filterConfirmedLocalShots(events: SimEvent[]): SimEvent[] {
    while (this.predictedCannonShots.length && this.predictedCannonShots[0] < this.clock) {
      this.predictedCannonShots.shift();
    }
    return events.filter((event) => {
      if (event.type !== 'cannonFired' || event.ownerId !== this.localId || this.predictedCannonShots.length === 0) return true;
      this.predictedCannonShots.shift();
      return false;
    });
  }

  private updateSnapshotTiming(receivedAt: number): void {
    if (this.lastSnapshotReceivedAt > 0) {
      const deviationMs = Math.abs((receivedAt - this.lastSnapshotReceivedAt) * 1000 - 1000 / 20);
      this.interpolationJitterMs += (deviationMs - this.interpolationJitterMs) * 0.125;
      const targetMs = Math.max(100, Math.min(250, 100 + this.interpolationJitterMs * 1.5));
      this.interpolationDelay += (targetMs / 1000 - this.interpolationDelay) * 0.08;
    }
    this.lastSnapshotReceivedAt = receivedAt;
  }

  getNetworkQuality(): { rttMs: number; jitterMs: number; clockOffsetMs: number | null; quality: 'good' | 'fair' | 'poor' } {
    const quality = this.stats.rttMs === 0
      ? 'fair'
      : this.stats.rttMs < 100 && this.interpolationJitterMs < 25
      ? 'good'
      : this.stats.rttMs < 180 && this.interpolationJitterMs < 60 ? 'fair' : 'poor';
    return {
      rttMs: this.stats.rttMs,
      jitterMs: Math.round(this.interpolationJitterMs),
      clockOffsetMs: this.clockOffsetKnown ? Math.round(this.clockOffsetMs) : null,
      quality,
    };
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
    const positionDecay = Math.exp(-POSITION_CORRECTION_RATE * dt);
    const angleDecay = Math.exp(-ANGLE_CORRECTION_RATE * dt);
    this.renderCorrection.x *= positionDecay;
    this.renderCorrection.y *= positionDecay;
    this.renderCorrection.z *= positionDecay;
    this.renderCorrection.yaw *= angleDecay;
    this.renderCorrection.pitch *= angleDecay;
    this.renderCorrection.roll *= angleDecay;

    local.state.position.x += this.renderCorrection.x;
    local.state.position.y += this.renderCorrection.y;
    local.state.position.z += this.renderCorrection.z;
    local.state.yaw = wrapAngle(local.state.yaw + this.renderCorrection.yaw);
    local.state.pitch += this.renderCorrection.pitch;
    local.state.roll = wrapAngle(local.state.roll + this.renderCorrection.roll);
  }

  /** Same flight code the host runs, so prediction and authority agree unless something external happens. */
  private predict(local: PlayerSim, intent: InputIntent, dt: number, cosmetic: boolean): boolean {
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
      return false;
    }

    const mods = local.progression.modifiers;
    let firedCannon = false;
    if (intent.fireCannon && w.cannonCooldown <= 0 && local.phase === 'alive') {
      w.cannonCooldown = CANNON_COOLDOWN * mods.cannonCooldownMul;
      firedCannon = cosmetic;
    }
    stepAircraftPhysics(
      local.state,
      intentToFlightInput(intent),
      dt,
      (x, y) => this.terrain.getGroundHeightAt(x, y),
      local.speedMul,
      mods.boostRegenMul
    );
    // Replays after a correction must not add contrail samples a second time.
    if (cosmetic) local.airframe.updateContrail(dt);
    if (intent.evade && c.evade <= 0 && triggerBarrelRoll(local.state, intent.yaw)) {
      c.evade = 1.6 * mods.evadeCooldownMul;
    }
    return firedCannon;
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
    const renderTime = hostNow - this.interpolationDelay;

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
