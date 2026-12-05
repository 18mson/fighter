import { createNeutralIntent, type InputIntent } from '../sim/InputIntent';
import type { PlayerId } from '../sim/ids';
import type { SimEvent } from '../sim/SimEvents';
import type { Simulation } from '../sim/Simulation';
import { encodeSnapshot, PROTOCOL_VERSION } from './codec';
import type { NetEndpoint } from './NetTransport';
import { SNAPSHOT_EVERY_TICKS, type ClientMessage, type HostMessage } from './protocol';

interface Peer {
  playerId: PlayerId;
  endpoint: NetEndpoint;
  /** Inputs that arrived but are not consumed yet, by sequence number. */
  inbox: Map<number, InputIntent>;
  /** False until the jitter buffer has filled; the pilot flies hands-off until then. */
  started: boolean;
  /** The next input sequence number the host will simulate for this peer. */
  expectedSeq: number;
  lastIntent: InputIntent;
  /** One-shot actions (evade, EMP...) from inputs that arrived too late to be simulated. */
  carryEdges: Pick<InputIntent, 'evade' | 'rearMissile' | 'emp' | 'repair'>;
  ack: number;
}

export interface HostOptions {
  snapshotEveryTicks?: number;
  /** Inputs buffered before a new client starts being simulated; absorbs network jitter (ticks). */
  jitterBufferTicks?: number;
}

/**
 * Authoritative side of a match. Owns the Simulation, consumes each client's inputs in order,
 * and streams snapshots + events back. The host's own pilot (and bots) are fed through
 * `setLocalIntent`.
 */
export class HostSession {
  private readonly peers = new Map<PlayerId, Peer>();
  private readonly localIntents = new Map<PlayerId, InputIntent>();
  private pendingEvents: SimEvent[] = [];
  private readonly snapshotEvery: number;
  private readonly jitterBuffer: number;

  constructor(readonly sim: Simulation, opts: HostOptions = {}) {
    this.snapshotEvery = opts.snapshotEveryTicks ?? SNAPSHOT_EVERY_TICKS;
    this.jitterBuffer = opts.jitterBufferTicks ?? 2;
  }

  /**
   * Registers a remote pilot. In production the lobby (Supabase) decides `playerId`, seed and mode
   * before the WebRTC link even exists; the welcome message just confirms it.
   */
  acceptPeer(playerId: PlayerId, name: string, endpoint: NetEndpoint): void {
    if (!this.sim.players.has(playerId)) this.sim.addPlayer(name, undefined, playerId);
    const peer: Peer = {
      playerId,
      endpoint,
      inbox: new Map(),
      started: false,
      expectedSeq: 0,
      lastIntent: createNeutralIntent(),
      carryEdges: { evade: false, rearMissile: false, emp: false, repair: false },
      ack: 0,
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
    } satisfies HostMessage);
  }

  private dropPeer(playerId: PlayerId): void {
    this.peers.delete(playerId);
    this.sim.removePlayer(playerId);
  }

  setLocalIntent(playerId: PlayerId, intent: InputIntent): void {
    this.localIntents.set(playerId, intent);
  }

  private onClientMessage(peer: Peer, msg: ClientMessage): void {
    switch (msg.t) {
      case 'input':
        this.onInput(peer, msg.seq, msg.intent);
        break;
      case 'chooseBuff':
        this.sim.chooseBuff(peer.playerId, msg.buffId);
        break;
      case 'ping': {
        // One-way latency (capped) widens this pilot's evade window, because the dodge key press
        // reaches the host that much later than the pilot saw the warning.
        const pilot = this.sim.getPlayer(peer.playerId);
        if (pilot) pilot.lagCompensation = Math.min(0.15, Math.max(0, msg.rttMs / 2000));
        peer.endpoint.send({ t: 'pong', sentAt: msg.sentAt } satisfies HostMessage);
        break;
      }
    }
  }

  private onInput(peer: Peer, seq: number, intent: InputIntent): void {
    if (peer.started && seq < peer.expectedSeq) {
      // Too late: that tick was already simulated with a held input. Keep its one-shot actions.
      peer.carryEdges.evade ||= intent.evade;
      peer.carryEdges.rearMissile ||= intent.rearMissile;
      peer.carryEdges.emp ||= intent.emp;
      peer.carryEdges.repair ||= intent.repair;
      return;
    }
    peer.inbox.set(seq, intent);
    // Client got far ahead of us (e.g. the host tab was throttled): skip forward instead of lagging.
    if (peer.started && seq > peer.expectedSeq + 30) {
      peer.expectedSeq = seq - this.jitterBuffer;
      for (const k of [...peer.inbox.keys()]) if (k < peer.expectedSeq) peer.inbox.delete(k);
    }
  }

  private nextIntent(peer: Peer): InputIntent {
    if (!peer.started) {
      if (peer.inbox.size <= this.jitterBuffer) return peer.lastIntent;
      peer.started = true;
      peer.expectedSeq = Math.min(...peer.inbox.keys());
    }
    const seq = peer.expectedSeq;
    const real = peer.inbox.get(seq);
    peer.inbox.delete(seq);
    peer.expectedSeq = seq + 1;
    peer.ack = seq;

    // Late/missing input: keep steering and firing, but never repeat one-shot actions.
    const base = real ?? { ...peer.lastIntent, evade: false, rearMissile: false, emp: false, repair: false };
    const intent = {
      ...base,
      evade: base.evade || peer.carryEdges.evade,
      rearMissile: base.rearMissile || peer.carryEdges.rearMissile,
      emp: base.emp || peer.carryEdges.emp,
      repair: base.repair || peer.carryEdges.repair,
    };
    peer.carryEdges = { evade: false, rearMissile: false, emp: false, repair: false };
    peer.lastIntent = intent;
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
        peer.endpoint.send({
          t: 'snapshot',
          ack: peer.ack,
          snap,
          events: this.pendingEvents,
        } satisfies HostMessage);
      }
      this.pendingEvents = [];
    }
    return events;
  }
}
