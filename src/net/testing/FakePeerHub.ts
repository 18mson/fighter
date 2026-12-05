import type { IncomingConnection, PeerFactory, PeerLike } from '../PeerRoom';

/** In-memory stand-in for PeerJS cloud signaling + WebRTC, for tests. */
type Listener = (arg?: unknown) => void;
class Emitter {
  private listeners = new Map<string, Listener[]>();
  on(event: string, cb: Listener): this {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), cb]);
    return this;
  }
  emit(event: string, arg?: unknown): void {
    for (const cb of this.listeners.get(event) ?? []) cb(arg);
  }
}

export class FakeConn extends Emitter implements IncomingConnection {
  open = false;
  other!: FakeConn;
  metadata?: unknown;
  send(data: unknown): void {
    setTimeout(() => this.other.open && this.other.emit('data', data), 0);
  }
  close(): void {
    if (!this.open) return;
    this.open = false;
    this.other.open = false;
    setTimeout(() => {
      this.emit('close');
      this.other.emit('close');
    }, 0);
  }
}

export class FakeHub {
  peers = new Map<string, FakePeer>();
  factory: PeerFactory = (id) => new FakePeer(this, id) as unknown as PeerLike;
}

export class FakePeer extends Emitter {
  id: string;
  constructor(private readonly hub: FakeHub, id?: string) {
    super();
    this.id = id ?? 'anon-' + Math.random().toString(36).slice(2);
    setTimeout(() => {
      if (hub.peers.has(this.id)) this.emit('error', Object.assign(new Error('taken'), { type: 'unavailable-id' }));
      else {
        hub.peers.set(this.id, this);
        this.emit('open');
      }
    }, 0);
  }
  connect(target: string, opts?: { metadata?: unknown }): FakeConn {
    const mine = new FakeConn();
    const theirs = new FakeConn();
    mine.other = theirs;
    theirs.other = mine;
    mine.metadata = opts?.metadata;
    theirs.metadata = opts?.metadata;
    setTimeout(() => {
      const t = this.hub.peers.get(target);
      if (!t) {
        this.emit('error', Object.assign(new Error('no such peer'), { type: 'peer-unavailable' }));
        return;
      }
      mine.open = theirs.open = true;
      t.emit('connection', theirs);
      mine.emit('open');
      theirs.emit('open');
    }, 0);
    return mine;
  }
  destroy(): void {
    this.hub.peers.delete(this.id);
  }
}

