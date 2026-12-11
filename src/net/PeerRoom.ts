import { Peer, type PeerJSOption } from 'peerjs';
import type { HostMessage } from './protocol';
import { PeerEndpoint, type DataConnectionLike } from './PeerEndpoint';
import { isCharacterId, type CharacterId } from '../sim/PlayerSim';

/** The part of a PeerJS `Peer` we use. Lets tests inject a fake signaling hub. */
export interface PeerLike {
  readonly id: string;
  on(event: string, cb: (arg?: unknown) => void): unknown;
  connect(id: string, options?: { reliable?: boolean; serialization?: string; metadata?: unknown }): IncomingConnection;
  destroy(): void;
}
export type IncomingConnection = DataConnectionLike & { metadata?: unknown };
export type PeerFactory = (id: string | undefined, options: PeerJSOption) => PeerLike;

export const defaultPeerFactory: PeerFactory = (id, options) =>
  (id ? new Peer(id, options) : new Peer(options)) as unknown as PeerLike;

const ROOM_PREFIX = 'fighter-';
const CODE_ALPHABET = '0123456789'; // numeric so the ops-deck keypad can enter any code

export function randomRoomCode(length = 6): string {
  let out = '';
  for (let i = 0; i < length; i++) out += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  return out;
}

export const roomCodeToPeerId = (code: string): string => ROOM_PREFIX + code.trim().toUpperCase();

export interface RoomOptions {
  iceServers: RTCIceServer[];
  peerFactory?: PeerFactory;
}

// ───────────────────────────── host ─────────────────────────────

export interface HostRoom {
  code: string;
  peerId: string;
  destroy(): void;
}

export interface HostRoomHandlers {
  /** A client finished connecting. Call `HostSession.acceptPeer` (or reject by closing). */
  onClient(endpoint: PeerEndpoint, info: { name: string; resumeToken?: string; character: CharacterId }): void;
  onError(err: Error): void;
}

/** Opens a room others can join with a short code. Retries with a new code if one is taken. */
export async function createHostRoom(opts: RoomOptions, handlers: HostRoomHandlers): Promise<HostRoom> {
  const factory = opts.peerFactory ?? defaultPeerFactory;
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = randomRoomCode();
    const peerId = roomCodeToPeerId(code);
    const peer = factory(peerId, { config: { iceServers: opts.iceServers } });
    const result = await new Promise<'open' | 'taken' | Error>((resolve) => {
      peer.on('open', () => resolve('open'));
      peer.on('error', (e) => {
        const err = e as Error & { type?: string };
        resolve(err.type === 'unavailable-id' ? 'taken' : err);
      });
    });
    if (result === 'taken') {
      peer.destroy();
      continue;
    }
    if (result instanceof Error) {
      peer.destroy();
      throw result;
    }
    peer.on('connection', (c) => {
      const conn = c as IncomingConnection;
      const meta = (conn.metadata ?? {}) as { name?: string; resumeToken?: unknown; character?: unknown };
      const endpoint = new PeerEndpoint(conn);
      handlers.onClient(endpoint, {
        name: String(meta.name ?? 'Pilot').slice(0, 16),
        character: isCharacterId(meta.character) ? meta.character : 'pilot',
        resumeToken: typeof meta.resumeToken === 'string' && /^[a-zA-Z0-9_-]{16,80}$/.test(meta.resumeToken)
          ? meta.resumeToken
          : undefined,
      });
    });
    peer.on('error', (e) => handlers.onError(e as Error));
    return { code, peerId, destroy: () => peer.destroy() };
  }
  throw new Error('Could not reserve a room code, please try again');
}

// ───────────────────────────── client ─────────────────────────────

export type WelcomeMessage = Extract<HostMessage, { t: 'welcome' }>;

export interface JoinedRoom {
  endpoint: PeerEndpoint;
  welcome: WelcomeMessage;
  destroy(): void;
}

export interface JoinOptions extends RoomOptions {
  code: string;
  name: string;
  timeoutMs?: number;
  resumeToken?: string;
  character?: CharacterId;
}

function getResumeToken(code: string, supplied?: string): string {
  if (supplied && /^[a-zA-Z0-9_-]{16,80}$/.test(supplied)) return supplied;
  const key = `fighter.resume.${code.trim().toUpperCase()}`;
  try {
    const existing = sessionStorage.getItem(key);
    if (existing && /^[a-zA-Z0-9_-]{16,80}$/.test(existing)) return existing;
    const bytes = new Uint8Array(24);
    crypto.getRandomValues(bytes);
    const token = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    sessionStorage.setItem(key, token);
    return token;
  } catch {
    return Array.from({ length: 48 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
  }
}

export async function joinRoom(opts: JoinOptions): Promise<JoinedRoom> {
  const factory = opts.peerFactory ?? defaultPeerFactory;
  const timeoutMs = opts.timeoutMs ?? 12000;
  const peer = factory(undefined, { config: { iceServers: opts.iceServers } });

  const fail = (err: Error): never => {
    peer.destroy();
    throw err;
  };

  const opened = await new Promise<Error | null>((resolve) => {
    peer.on('open', () => resolve(null));
    peer.on('error', (e) => resolve(e as Error));
  });
  if (opened) return fail(new Error(`Could not reach the matchmaking server: ${opened.message}`));

  const resumeToken = getResumeToken(opts.code, opts.resumeToken);
  const conn = peer.connect(roomCodeToPeerId(opts.code), {
    reliable: true,
    serialization: 'json',
    metadata: { name: opts.name, resumeToken, character: opts.character ?? 'pilot' },
  });
  const endpoint = new PeerEndpoint(conn);

  const outcome = await new Promise<WelcomeMessage | Error>((resolve) => {
    const timer = setTimeout(
      () => resolve(new Error('Could not connect to the host (timed out). They may be behind a strict firewall.')),
      timeoutMs
    );
    const done = (v: WelcomeMessage | Error): void => {
      clearTimeout(timer);
      resolve(v);
    };
    peer.on('error', (e) => {
      const err = e as Error & { type?: string };
      done(new Error(err.type === 'peer-unavailable' ? 'Room not found. Check the code.' : err.message));
    });
    endpoint.onError((e) => done(e));
    endpoint.onClose(() => done(new Error('The host closed the connection.')));
    void endpoint.waitForMessage().then((msg) => {
      const m = msg as HostMessage;
      if (m.t === 'welcome') done(m);
      else if (m.t === 'rejected') done(new Error(m.reason));
      else done(new Error('Unexpected reply from host'));
    });
  });

  if (outcome instanceof Error) {
    endpoint.close();
    return fail(outcome);
  }
  if (outcome.resumeToken && outcome.resumeToken !== resumeToken) {
    try { sessionStorage.setItem(`fighter.resume.${opts.code.trim().toUpperCase()}`, outcome.resumeToken); } catch { /* Storage may be disabled. */ }
  }
  return { endpoint, welcome: outcome, destroy: () => peer.destroy() };
}
