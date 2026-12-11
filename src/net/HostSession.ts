import { createNeutralIntent, type InputIntent } from '../sim/InputIntent';
import { BUFF_BY_ID } from '../core/RoguelikeManager';
import type { PlayerId } from '../sim/ids';
import { isCharacterId, type CharacterId } from '../sim/PlayerSim';
import type { SimEvent } from '../sim/SimEvents';
import type { Simulation } from '../sim/Simulation';
import { encodeSnapshot, encodeSnapshotDelta, PROTOCOL_VERSION, type CompactSnapshot } from './codec';
import type { NetEndpoint } from './NetTransport';
import { SNAPSHOT_EVERY_TICKS, type ClientMessage, type HostMessage } from './protocol';

interface Peer {
  playerId: PlayerId;
  endpoint: NetEndpoint;
  /** Inputs that arrived but are not consumed yet, by sequence number. */
  inbox: Map<number, InputIntent>;
  /** False until the jitter buffer has filled; the pilot flies hands-off until then. */
  started: boolean;
  /** Highest client input sequence consumed by the host. */
  ack: number;
  lastReceivedSeq: number;
  inputTick: number;
  inputCountThisTick: number;
  inputWindowStartTick: number;
  inputsInWindow: number;
  lastSnapshot: CompactSnapshot | null;
  forceFullSnapshot: boolean;
  lastResyncTick: number;
  lastPingTick: number;
  lastIntent: InputIntent;
  /** One-shot actions (evade, EMP...) from inputs that arrived too late to be simulated. */
  carryEdges: Pick<InputIntent, 'fireMissile' | 'evade' | 'rearMissile' | 'emp' | 'repair'>;
}

const INPUTS_PER_TICK_LIMIT = 8;
const INPUTS_PER_SECOND_LIMIT = 120;

export function sanitizeInputIntent(value: unknown): InputIntent {
  const intent = value && typeof value === 'object' ? (value as Partial<InputIntent>) : {};
  const axis = (n: unknown): number => typeof n === 'number' && Number.isFinite(n) ? Math.max(-1, Math.min(1, n)) : 0;
  return {
    yaw: axis(intent.yaw),
    pitch: axis(intent.pitch),
    boost: intent.boost === true,
    brake: intent.brake === true,
    fireCannon: intent.fireCannon === true,
    fireMissile: intent.fireMissile === true,
    evade: intent.evade === true,
    rearMissile: intent.rearMissile === true,
    emp: intent.emp === true,
    repair: intent.repair === true,
  };
}

export interface HostOptions {
  snapshotEveryTicks?: number;
  /** Inputs buffered before a new client starts being simulated; absorbs network jitter (ticks). */
  jitterBufferTicks?: number;
  reconnectGraceMs?: number;
}

/**
 * Authoritative side of a match. Owns the Simulation and consumes each client's latest input,
 * and streams snapshots + events back. Each tick uses the newest available client input, so
 * independent host and client clocks cannot make a pilot's input permanently fall behind.
 */
export class HostSession {
  private readonly peers = new Map<PlayerId, Peer>();
  private readonly localIntents = new Map<PlayerId, InputIntent>();
  private pendingEvents: SimEvent[] = [];
  private readonly snapshotEvery: number;
  private readonly jitterBuffer: number;
  private readonly reconnectGraceMs: number;
  private readonly reconnectTimers = new Map<PlayerId, ReturnType<typeof setTimeout>>();

  constructor(readonly sim: Simulation, opts: HostOptions = {}) {
    this.snapshotEvery = opts.snapshotEveryTicks ?? SNAPSHOT_EVERY_TICKS;
    this.jitterBuffer = opts.jitterBufferTicks ?? 4;
    this.reconnectGraceMs = Math.max(0, opts.reconnectGraceMs ?? 0);
  }

  /**
   * Registers a remote pilot. In production the lobby (Supabase) decides `playerId`, seed and mode
   * before the WebRTC link even exists; the welcome message just confirms it.
   */
  acceptPeer(
    playerId: PlayerId,
    name: string,
    endpoint: NetEndpoint,
    resumeToken?: string,
    character: CharacterId = 'pilot'
  ): void {
    const reconnectTimer = this.reconnectTimers.get(playerId);
    if (reconnectTimer) clearTimeout(reconnectTimer);
    this.reconnectTimers.delete(playerId);
    if (!this.sim.players.has(playerId)) {
      this.sim.addPlayer(name, undefined, playerId, isCharacterId(character) ? character : 'pilot');
    }
    const peer: Peer = {
      playerId,
      endpoint,
      inbox: new Map(),
      started: false,
      ack: 0,
      lastReceivedSeq: 0,
      inputTick: -1,
      inputCountThisTick: 0,
      inputWindowStartTick: this.sim.tick,
      inputsInWindow: 0,
      lastSnapshot: null,
      forceFullSnapshot: true,
      lastResyncTick: this.sim.tick - 30,
      lastPingTick: this.sim.tick - 10,
      lastIntent: createNeutralIntent(),
      carryEdges: { fireMissile: false, evade: false, rearMissile: false, emp: false, repair: false },
    };
    this.peers.set(playerId, peer);
    endpoint.onMessage((raw) => this.onClientMessage(peer, raw as ClientMessage));
    endpoint.onClose(() => this.dropPeer(playerId));
    endpoint.send({
      t: 'welcome',
      playerId,
      seed: this.sim.seed,
      mode: this.sim.mode.kind,
      protocol: PROTOCOL_VERSION,
      pvpRules: this.sim.mode.pvpRules,
      resumeToken,
    } satisfies HostMessage);
  }

  private dropPeer(playerId: PlayerId): void {
    this.peers.delete(playerId);
    if (this.reconnectGraceMs === 0) {
      this.sim.removePlayer(playerId);
      return;
    }
    const timer = setTimeout(() => {
      this.reconnectTimers.delete(playerId);
      if (!this.peers.has(playerId)) this.sim.removePlayer(playerId);
    }, this.reconnectGraceMs);
    this.reconnectTimers.set(playerId, timer);
    (timer as ReturnType<typeof setTimeout> & { unref?: () => void }).unref?.();
  }

  dispose(): void {
    for (const timer of this.reconnectTimers.values()) clearTimeout(timer);
    this.reconnectTimers.clear();
  }

  setLocalIntent(playerId: PlayerId, intent: InputIntent): void {
    this.localIntents.set(playerId, intent);
  }

  private onClientMessage(peer: Peer, raw: unknown): void {
    if (!raw || typeof raw !== 'object') return;
    const msg = raw as Partial<ClientMessage> & { t?: unknown; sentAt?: unknown; rttMs?: unknown; seq?: unknown; intent?: unknown; buffId?: unknown };
    switch (msg.t) {
      case 'input':
        this.onInput(peer, msg.seq as number, msg.intent as InputIntent);
        break;
      case 'chooseBuff':
        if (typeof msg.buffId === 'string' && Object.hasOwn(BUFF_BY_ID, msg.buffId)) {
          this.sim.chooseBuff(peer.playerId, msg.buffId as keyof typeof BUFF_BY_ID);
        }
        break;
      case 'ping': {
        if (typeof msg.sentAt !== 'number' || !Number.isFinite(msg.sentAt) || this.sim.tick - peer.lastPingTick < 10) break;
        peer.lastPingTick = this.sim.tick;
        // One-way latency (capped) widens this pilot's evade window, because the dodge key press
        // reaches the host that much later than the pilot saw the warning.
        const pilot = this.sim.getPlayer(peer.playerId);
        const rttMs = typeof msg.rttMs === 'number' && Number.isFinite(msg.rttMs) ? Math.max(0, Math.min(1000, msg.rttMs)) : 0;
        if (pilot) pilot.lagCompensation = Math.min(0.15, rttMs / 2000);
        peer.endpoint.send({ t: 'pong', sentAt: msg.sentAt, hostTime: this.sim.time } satisfies HostMessage);
        break;
      }
      case 'resync':
        if (this.sim.tick - peer.lastResyncTick >= 30) {
          peer.lastResyncTick = this.sim.tick;
          peer.forceFullSnapshot = true;
        }
        break;
    }
  }

  private onInput(peer: Peer, seq: number, intent: InputIntent): void {
    if (!Number.isSafeInteger(seq) || seq <= peer.lastReceivedSeq) return;
    if (peer.inputTick !== this.sim.tick) {
      peer.inputTick = this.sim.tick;
      peer.inputCountThisTick = 0;
    }
    if (this.sim.tick - peer.inputWindowStartTick >= 60) {
      peer.inputWindowStartTick = this.sim.tick;
      peer.inputsInWindow = 0;
    }
    if (peer.inputCountThisTick >= INPUTS_PER_TICK_LIMIT || peer.inputsInWindow >= INPUTS_PER_SECOND_LIMIT) return;
    peer.inputCountThisTick += 1;
    peer.inputsInWindow += 1;
    peer.lastReceivedSeq = seq;
    const clean = sanitizeInputIntent(intent);
    if (peer.started && seq <= peer.ack) {
      // Too late: that tick was already simulated with a held input. Keep its one-shot actions.
      peer.carryEdges.fireMissile ||= clean.fireMissile;
      peer.carryEdges.evade ||= clean.evade;
      peer.carryEdges.rearMissile ||= clean.rearMissile;
      peer.carryEdges.emp ||= clean.emp;
      peer.carryEdges.repair ||= clean.repair;
      return;
    }
    peer.inbox.set(seq, clean);
  }

  private nextIntent(peer: Peer): InputIntent {
    if (!peer.started) {
      if (peer.inbox.size <= this.jitterBuffer) return peer.lastIntent;
      peer.started = true;
    }
    const newestSeq = peer.inbox.size > 0 ? Math.max(...peer.inbox.keys()) : peer.ack;
    const base = newestSeq > peer.ack ? peer.inbox.get(newestSeq)! : peer.lastIntent;
    for (const [seq, intent] of peer.inbox) {
      if (seq > peer.ack && seq < newestSeq) {
        peer.carryEdges.fireMissile ||= intent.fireMissile;
        peer.carryEdges.evade ||= intent.evade;
        peer.carryEdges.rearMissile ||= intent.rearMissile;
        peer.carryEdges.emp ||= intent.emp;
        peer.carryEdges.repair ||= intent.repair;
      }
      if (seq <= newestSeq) peer.inbox.delete(seq);
    }
    if (newestSeq > peer.ack) peer.ack = newestSeq;

    const intent = {
      ...base,
      fireMissile: base.fireMissile || peer.carryEdges.fireMissile,
      evade: base.evade || peer.carryEdges.evade,
      rearMissile: base.rearMissile || peer.carryEdges.rearMissile,
      emp: base.emp || peer.carryEdges.emp,
      repair: base.repair || peer.carryEdges.repair,
    };
    peer.carryEdges = { fireMissile: false, evade: false, rearMissile: false, emp: false, repair: false };
    peer.lastIntent = { ...intent, fireMissile: false, evade: false, rearMissile: false, emp: false, repair: false };
    return intent;
  }

  /** Runs one authoritative tick and, every Nth tick, broadcasts the new state. */
  tick(dt: number): SimEvent[] {
    const intents = new Map<PlayerId, InputIntent>(this.localIntents);

    for (const peer of this.peers.values()) {
      intents.set(peer.playerId, this.nextIntent(peer));
    }

    const events = this.sim.step(dt, intents);
    this.pendingEvents.push(...events);

    if (this.sim.tick % this.snapshotEvery === 0 && this.peers.size > 0) {
      const snap = encodeSnapshot(this.sim.getSnapshot());
      for (const peer of this.peers.values()) {
        const previousSnapshot = peer.lastSnapshot;
        const sendFull = peer.forceFullSnapshot || !previousSnapshot || this.sim.tick % 60 === 0;
        if (sendFull) {
          peer.endpoint.send({ t: 'snapshot', ack: peer.ack, snap, events: this.pendingEvents } satisfies HostMessage);
        } else {
          peer.endpoint.send({
            t: 'delta',
            ack: peer.ack,
            snap: encodeSnapshotDelta(previousSnapshot!, snap),
            events: this.pendingEvents,
          } satisfies HostMessage);
        }
        peer.lastSnapshot = snap;
        peer.forceFullSnapshot = false;
      }
      this.pendingEvents = [];
    }
    return events;
  }
}
