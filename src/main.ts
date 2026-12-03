import { Game } from './core/Game';
import './style.css';

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
const hud = document.getElementById('hud-overlay');
const debug = document.getElementById('debug-overlay');
const buff = document.getElementById('buff-overlay');

if (!canvas || !hud || !debug || !buff) {
  throw new Error('Required DOM elements for Fighter game were not found.');
}

const game = new Game(canvas, hud, debug, buff);
game.start();
