import type { MatchDriver } from '../core/MatchDriver';
import type { BuffId } from '../core/RoguelikeManager';
import { GAME_MODES, type GameMode } from '../sim/GameMode';
import type { InputIntent } from '../sim/InputIntent';
import { Simulation, type TerrainQuery } from '../sim/Simulation';
import type { SimEvent } from '../sim/SimEvents';
import { botIntent } from './BotPilot';
import { ClientSession } from './ClientSession';
import { HostSession } from './HostSession';
import { LoopbackNetwork, type LinkConditions } from './LoopbackNetwork';

export interface LoopbackDemoOptions {
  seed: number;
  mode: GameMode;
  terrain: TerrainQuery;
  conditions: LinkConditions;
}

/**
 * Everything in one tab: a hidden host (with a bot pilot) and you as a client behind a
 * simulated bad network. This exercises the exact code the PeerJS version will use.
 */
export class LoopbackDemoDriver implements MatchDriver {
  readonly kind = 'loopback' as const;
  readonly localPlayerId = 2;

  private readonly network = new LoopbackNetwork(1234);
  private readonly host: HostSession;
  private readonly client: ClientSession;
  private readonly link: { a: { stats: { bytesSent: number } } };
  private readonly botId = 1;
  private tick = 0;
  private elapsed = 0;

  constructor(private readonly opts: LoopbackDemoOptions) {
    const hostSim = new Simulation({ seed: opts.seed, mode: opts.mode, terrain: opts.terrain });
    hostSim.addPlayer('Bot', undefined, this.botId);
    this.host = new HostSession(hostSim);

    const link = this.network.createLink(opts.conditions);
    this.link = link;
    this.host.acceptPeer(this.localPlayerId, 'You', link.a);
    this.client = new ClientSession({
      playerId: this.localPlayerId,
      name: 'You',
      seed: opts.seed,
      mode: opts.mode,
      terrain: opts.terrain,
      endpoint: link.b,
      now: () => this.network.now / 1000,
    });
  }

  get sim(): Simulation {
    return this.client.sim;
  }

  step(dt: number, localIntent: InputIntent): SimEvent[] {
    this.network.advance(dt * 1000);
    const bot = this.host.sim.getPlayer(this.botId);
    if (bot && bot.phase === 'alive') {
      this.host.setLocalIntent(this.botId, botIntent(this.host.sim, bot, this.tick));
    }
    const events = this.client.step(dt, localIntent);
    this.host.tick(dt);
    this.tick += 1;
    this.elapsed += dt;
    return events;
  }

  chooseBuff(id: BuffId): void {
    this.client.chooseBuff(id);
  }

  netStatus(): string {
    const s = this.client.stats;
    const c = this.opts.conditions;
    const kbps = this.elapsed > 0 ? this.link.a.stats.bytesSent / this.elapsed / 1024 : 0;
    return (
      `loopback ${c.latencyMs}ms±${c.jitterMs} loss ${(c.loss * 100).toFixed(0)}% | ` +
      `rtt ${s.rttMs.toFixed(0)}ms | corr ${s.lastCorrection.toFixed(1)} (max ${s.maxCorrection.toFixed(1)}) | ` +
      `pending ${s.pendingInputs} | down ${kbps.toFixed(0)} KB/s`
    );
  }
}

/** ?net=loopback&lat=120&jit=30&loss=0.03&mode=coop|pvp */
export function parseNetHarness(
  search = typeof window !== 'undefined' ? window.location.search : ''
): { conditions: LinkConditions; mode: GameMode } | null {
  const q = new URLSearchParams(search);
  if (q.get('net') !== 'loopback') return null;
  const num = (k: string, d: number): number => {
    const v = Number(q.get(k));
    return q.get(k) !== null && Number.isFinite(v) ? v : d;
  };
  const mode = q.get('mode') === 'pvp' ? GAME_MODES.pvp : GAME_MODES.coop;
  return {
    mode,
    conditions: {
      latencyMs: Math.max(0, num('lat', 80)),
      jitterMs: Math.max(0, num('jit', 20)),
      loss: Math.min(0.5, Math.max(0, num('loss', 0.02))),
      reliable: q.get('reliable') !== '0',
    },
  };
}
