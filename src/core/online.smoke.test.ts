// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { OnlineClientDriver } from '../net/OnlineClientDriver';
import { OnlineHostDriver } from '../net/OnlineHostDriver';
import { InMemoryLobby } from '../net/lobby/InMemoryLobby';
import { joinRoom } from '../net/PeerRoom';
import { FakeHub } from '../net/testing/FakePeerHub';
import { GAME_MODES } from '../sim/GameMode';
import { Game } from './Game';

interface Steppable {
  update(dt: number): void;
  render(): void;
}

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

function dom(prefix: string): [HTMLCanvasElement, HTMLElement, HTMLElement, HTMLElement] {
  const root = document.createElement('div');
  root.innerHTML = `<canvas id="${prefix}c"></canvas><div id="${prefix}h"></div><div id="${prefix}d"></div><div id="${prefix}b"></div>`;
  document.body.appendChild(root);
  const g = (id: string) => document.getElementById(prefix + id) as HTMLElement;
  return [g('c') as HTMLCanvasElement, g('h'), g('d'), g('b')];
}

describe('Two full Game instances over (fake) PeerJS, like two browsers', () => {
  it('the joiner sees the host pilot and the enemies, and both render without errors', async () => {
    const hub = new FakeHub();
    const lobby = new InMemoryLobby('host-user');
    const seed = 424242;
    let code = '';

    const hostGame = new Game(...dom('a'), {
      seed,
      mode: GAME_MODES.coop,
      localPlayerName: 'Host',
      driverFactory: (terrain) =>
        new OnlineHostDriver({
          seed, mode: GAME_MODES.coop, terrain, name: 'Host', iceServers: [], peerFactory: hub.factory,
          lobby, onRoomReady: (c) => (code = c), onError: (m) => { throw new Error(m); },
        }),
    });
    for (let i = 0; i < 20 && !code; i++) await tick();
    expect(code).not.toBe('');

    // The joiner picks the room from the lobby list, exactly like the menu does.
    const [listed] = await lobby.asUser('guest').listRooms();
    const joined = await joinRoom({ code: listed.code, name: 'Guest', iceServers: [], peerFactory: hub.factory });
    const guestGame = new Game(...dom('b'), {
      seed: joined.welcome.seed,
      mode: GAME_MODES.coop,
      localPlayerName: 'Guest',
      driverFactory: (terrain) =>
        new OnlineClientDriver(joined, { name: 'Guest', terrain, onDisconnect: () => { throw new Error('disconnected'); } }),
    });

    const h = hostGame as unknown as Steppable;
    const g = guestGame as unknown as Steppable;
    for (let t = 0; t < 360; t++) {
      h.update(1 / 60);
      g.update(1 / 60);
      if (t % 12 === 0) {
        h.render();
        g.render();
      }
      await tick();
    }

    const guestSim = guestGame.sim;
    const hostSim = hostGame.sim;
    expect(hostSim.players.size).toBe(2);
    expect(guestSim.players.size).toBe(2);
    expect(guestSim.getPlayer(1)).toBeDefined();
    const hostEnemies = hostSim.enemies.getEnemies().filter((e) => e.alive).length;
    const guestEnemies = guestSim.enemies.getEnemies().filter((e) => e.alive).length;
    expect(hostEnemies).toBeGreaterThan(0);
    expect(guestEnemies).toBe(hostEnemies);
    // The host pilot on the guest's screen is close to where the host really is.
    const real = hostSim.getPlayer(1)!.state.position;
    const seen = guestSim.getPlayer(1)!.state.position;
    expect(Math.hypot(real.x - seen.x, real.y - seen.y)).toBeLessThan(150);
  }, 120000);
});
