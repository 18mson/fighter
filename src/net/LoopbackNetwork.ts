import { SeededRandom } from '../core/Random';
import type { LinkStats, NetEndpoint } from './NetTransport';
import { decodeWire, encodeWire } from './wire';

export interface LinkConditions {
  /** One-way delay in milliseconds. */
  latencyMs: number;
  /** Each message gets +/- this much random extra delay. */
  jitterMs: number;
  /** Probability that a message is lost on the wire. */
  loss: number;
  /**
   * true  = behaves like a WebRTC reliable/ordered channel: loss turns into a retransmission
   *         delay (about one extra round trip) and order is preserved.
   * false = lost messages are really gone and may arrive out of order.
   */
  reliable: boolean;
}

export const PERFECT_LINK: LinkConditions = { latencyMs: 0, jitterMs: 0, loss: 0, reliable: true };

interface Pending {
  at: number;
  seq: number;
  payload: string;
  target: Side;
}

class Side implements NetEndpoint {
  handler: ((msg: unknown) => void) | null = null;
  closeHandler: (() => void) | null = null;
  open = true;
  peer!: Side;
  lastDeliveryAt = 0;
  readonly stats: LinkStats = { messagesSent: 0, bytesSent: 0, messagesDropped: 0 };

  constructor(private readonly net: LoopbackNetwork, private readonly cond: () => LinkConditions) {}

  send(msg: unknown): void {
    if (!this.open) return;
    this.net.enqueue(this, msg, this.cond());
  }

  onMessage(handler: (msg: unknown) => void): void {
    this.handler = handler;
  }

  onClose(handler: () => void): void {
    this.closeHandler = handler;
  }

  close(): void {
    if (!this.open) return;
    this.open = false;
    this.peer.open = false;
    this.closeHandler?.();
    this.peer.closeHandler?.();
  }

  isOpen(): boolean {
    return this.open;
  }
}

/**
 * In-memory network with a manual clock. Call `advance(ms)` from the game loop and messages
 * that are due get delivered. Fully deterministic for a given seed, so tests can replay it.
 */
export class LoopbackNetwork {
  now = 0;
  private seqCounter = 0;
  private pending: Pending[] = [];
  private readonly rng: SeededRandom;

  constructor(seed = 1) {
    this.rng = new SeededRandom(seed);
  }

  /** Creates a connected pair. `a` is conventionally the host side, `b` the client side. */
  createLink(conditions: LinkConditions = PERFECT_LINK): { a: NetEndpoint & { stats: LinkStats }; b: NetEndpoint & { stats: LinkStats }; setConditions(c: LinkConditions): void } {
    let cond = conditions;
    const a = new Side(this, () => cond);
    const b = new Side(this, () => cond);
    a.peer = b;
    b.peer = a;
    return { a, b, setConditions: (c) => (cond = c) };
  }

  /** @internal */
  enqueue(from: Side, msg: unknown, c: LinkConditions): void {
    const payload = encodeWire(msg);
    from.stats.messagesSent += 1;
    from.stats.bytesSent += payload.length;

    const lost = this.rng.next() < c.loss;
    if (lost && !c.reliable) {
      from.stats.messagesDropped += 1;
      return;
    }
    const jitter = (this.rng.next() * 2 - 1) * c.jitterMs;
    let delay = Math.max(0, c.latencyMs + jitter);
    if (lost && c.reliable) delay += 2 * c.latencyMs + 20; // retransmission
    let at = this.now + delay;
    if (c.reliable) {
      at = Math.max(at, from.lastDeliveryAt); // ordered
      from.lastDeliveryAt = at;
    }
    this.pending.push({ at, seq: this.seqCounter++, payload, target: from.peer });
  }

  /** Moves the clock forward and delivers everything that is due, in time order. */
  advance(dtMs: number): void {
    this.now += dtMs;
    if (this.pending.length === 0) return;
    const due = this.pending.filter((p) => p.at <= this.now).sort((x, y) => x.at - y.at || x.seq - y.seq);
    if (due.length === 0) return;
    this.pending = this.pending.filter((p) => p.at > this.now);
    for (const p of due) {
      if (p.target.open) p.target.handler?.(decodeWire(p.payload));
    }
  }

  get inFlight(): number {
    return this.pending.length;
  }
}
