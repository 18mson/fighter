import type { NetEndpoint } from './NetTransport';
import { decodeWire, encodeWire } from './wire';

/** The small part of a PeerJS `DataConnection` we rely on. Lets tests plug in a fake. */
export interface DataConnectionLike {
  readonly open: boolean;
  send(data: unknown): unknown;
  on(event: string, cb: (arg?: unknown) => void): unknown;
  close(): void;
}

/**
 * Adapts a PeerJS data connection to `NetEndpoint`.
 *  - Messages that arrive before anyone is listening are kept (so the `welcome` can be read
 *    first and the session attached afterwards without losing snapshots).
 *  - Messages sent before the channel is open are queued and flushed on open.
 */
export class PeerEndpoint implements NetEndpoint {
  private handler: ((msg: unknown) => void) | null = null;
  private closeHandlers: (() => void)[] = [];
  private errorHandlers: ((err: Error) => void)[] = [];
  private inbound: unknown[] = [];
  private waiter: ((msg: unknown) => void) | null = null;
  private outbound: string[] = [];
  private closed = false;

  bytesSent = 0;
  bytesReceived = 0;

  constructor(private readonly conn: DataConnectionLike) {
    conn.on('data', (raw) => this.onData(raw));
    conn.on('open', () => this.flush());
    conn.on('close', () => this.markClosed());
    conn.on('error', (err) => {
      for (const h of this.errorHandlers) h(err instanceof Error ? err : new Error(String(err)));
    });
    if (conn.open) this.flush();
  }

  send(msg: unknown): void {
    if (this.closed) return;
    const payload = encodeWire(msg);
    if (!this.conn.open) {
      this.outbound.push(payload);
      return;
    }
    this.bytesSent += payload.length;
    this.conn.send(payload);
  }

  onMessage(handler: (msg: unknown) => void): void {
    this.handler = handler;
    const backlog = this.inbound;
    this.inbound = [];
    for (const m of backlog) handler(m);
  }

  onClose(handler: () => void): void {
    this.closeHandlers.push(handler);
    if (this.closed) handler();
  }

  onError(handler: (err: Error) => void): void {
    this.errorHandlers.push(handler);
  }

  /** Resolves with the next message without attaching a permanent handler. */
  waitForMessage(): Promise<unknown> {
    if (this.inbound.length > 0) return Promise.resolve(this.inbound.shift());
    return new Promise((resolve) => {
      this.waiter = resolve;
    });
  }

  close(): void {
    if (this.closed) return;
    this.conn.close();
    this.markClosed();
  }

  isOpen(): boolean {
    return !this.closed && this.conn.open;
  }

  private onData(raw: unknown): void {
    if (typeof raw !== 'string') return;
    this.bytesReceived += raw.length;
    let msg: unknown;
    try {
      msg = decodeWire(raw);
    } catch {
      return; // malformed packet from a misbehaving peer: ignore
    }
    if (this.handler) this.handler(msg);
    else if (this.waiter) {
      const w = this.waiter;
      this.waiter = null;
      w(msg);
    } else this.inbound.push(msg);
  }

  private flush(): void {
    const queued = this.outbound;
    this.outbound = [];
    for (const payload of queued) {
      this.bytesSent += payload.length;
      this.conn.send(payload);
    }
  }

  private markClosed(): void {
    if (this.closed) return;
    this.closed = true;
    for (const h of this.closeHandlers) h();
  }
}
