// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { GAME_MODES } from '../sim/GameMode';
import { Game } from './Game';

interface Steppable {
  update(dt: number): void;
  render(): void;
}

function mount(mode = GAME_MODES.single): Game {
  document.body.innerHTML =
    '<canvas id="c"></canvas><div id="h"></div><div id="d"></div><div id="b"></div>';
  const get = (id: string) => document.getElementById(id) as HTMLElement;
  return new Game(get('c') as HTMLCanvasElement, get('h'), get('d'), get('b'), { mode, seed: 4242 });
}

function press(code: string, down: boolean): void {
  window.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { code }));
}

describe('Game wiring (jsdom + node-canvas)', () => {
  it('single player: runs the full sim + presenter + renderer for 10 seconds', () => {
    const game = mount();
    const g = game as unknown as Steppable;
    press('Space', true);
    for (let t = 0; t < 600; t++) {
      if (t === 200) press('KeyC', true);
      if (t === 201) press('KeyC', false);
      g.update(1 / 60);
      if (t % 6 === 0) g.render();
    }
    expect(game.sim.tick).toBe(600);
    expect(game.sim.getPlayer(game.localPlayerId)).toBeDefined();
  }, 120000);

  it('coop: a second pilot is simulated and drawn without errors', () => {
    const game = mount(GAME_MODES.coop);
    const other = game.sim.addPlayer('Wingman');
    const g = game as unknown as Steppable;
    for (let t = 0; t < 300; t++) {
      g.update(1 / 60);
      if (t % 10 === 0) g.render();
    }
    expect(game.sim.players.size).toBe(2);
    expect(other.state.position.y).not.toBe(0);
  }, 120000);

  it('loopback demo: you are a client of a hidden host with a bot pilot, over a bad link', () => {
    window.history.replaceState(null, '', '/?net=loopback&lat=100&jit=30&loss=0.05');
    try {
      const game = mount();
      const g = game as unknown as Steppable;
      expect(game.driver.kind).toBe('loopback');
      for (let t = 0; t < 600; t++) {
        g.update(1 / 60);
        if (t % 6 === 0) g.render();
      }
      // The bot (id 1) is only known to us through snapshots.
      expect(game.sim.getPlayer(1)).toBeDefined();
      expect(game.driver.netStatus()).toMatch(/rtt/);
    } finally {
      window.history.replaceState(null, '', '/');
    }
  }, 120000);
});
