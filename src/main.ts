import { Game } from './core/Game';
import { buildIceServers, type IceEnv } from './net/iceConfig';
import type { LobbyService } from './net/lobby/LobbyService';
import { createSupabaseLobby } from './net/lobby/SupabaseLobby';
import { readSupabaseEnv, SUPABASE_ENV_HELP } from './net/lobby/supabaseEnv';
import { OnlineClientDriver, modeFromWelcome } from './net/OnlineClientDriver';
import { OnlineHostDriver } from './net/OnlineHostDriver';
import { joinRoom } from './net/PeerRoom';
import { GAME_MODES, type PvpRules } from './sim/GameMode';
import { createBanner, showOnlineMenu } from './ui/OnlineMenu';
import { showTestPage } from './ui/TestPage';
import './style.css';

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
const hud = document.getElementById('hud-overlay');
const debug = document.getElementById('debug-overlay');
const buff = document.getElementById('buff-overlay');

if (!canvas || !hud || !debug || !buff) {
  throw new Error('Required DOM elements for Fighter game were not found.');
}

const params = new URLSearchParams(window.location.search);
const iceServers = buildIceServers(import.meta.env as IceEnv);
const banner = createBanner();
let game: Game | null = null;
let lobby: LobbyService | undefined;
let lobbyNote = '';

/** Matchmaking list is optional: without Supabase env vars everything still works with room codes. */
async function initLobby(): Promise<string> {
  const env = readSupabaseEnv(import.meta.env as Record<string, unknown>);
  if (!env) return SUPABASE_ENV_HELP;
  try {
    lobby = await createSupabaseLobby(env.url, env.key);
    return '';
  } catch (e) {
    console.warn('Lobby disabled:', e);
    return `Room list is off: ${e instanceof Error ? e.message : String(e)}`;
  }
}

function startOffline(): void {
  game = new Game(canvas!, hud!, debug!, buff!);
  game.start();
}

function startHost(kind: 'coop' | 'pvp', name: string, pvpRules?: PvpRules): void {
  const seed = Math.floor(Math.random() * 900000) + 100000;
  const mode = kind === 'pvp' ? { ...GAME_MODES.pvp, pvpRules: pvpRules ?? GAME_MODES.pvp.pvpRules! } : GAME_MODES.coop;
  banner.info('Opening room…');
  game = new Game(canvas!, hud!, debug!, buff!, {
    seed,
    mode,
    localPlayerName: name,
    driverFactory: (terrain) =>
      new OnlineHostDriver({
        seed,
        mode,
        terrain,
        name,
        iceServers,
        onRoomReady: (code) => banner.info(`Room code: ${code}  (share it, then fly)`),
        lobby,
        onError: (msg) => banner.error(`Network error: ${msg}`),
      }),
  });
  game.start();
}

async function startJoin(code: string, name: string): Promise<void> {
  banner.info(`Connecting to ${code.toUpperCase()}…`);
  try {
    const joined = await joinRoom({ code, name, iceServers });
    const mode = modeFromWelcome(joined.welcome.mode);
    banner.hide();
    game = new Game(canvas!, hud!, debug!, buff!, {
      seed: joined.welcome.seed,
      mode,
      localPlayerName: name,
      driverFactory: (terrain) =>
        new OnlineClientDriver(joined, {
          name,
          terrain,
          onDisconnect: (reason) => banner.error(`${reason} Reload the page to play again.`),
        }),
    });
    game.start();
  } catch (e) {
    banner.hide();
    showOnlineMenu(menuHandlers, e instanceof Error ? e.message : String(e), lobby, lobbyNote);
  }
}

const menuHandlers = {
  offline: startOffline,
  host: startHost,
  join: (code: string, name: string) => void startJoin(code, name),
};

// The multiplayer menu is the landing screen. Query shortcuts remain available:
//   ?host=coop|pvp       open a room immediately
//   ?join=ABCDE          join a room immediately
const hostParam = params.get('host');
const joinParam = params.get('join');

// Best effort: take the room out of the lobby list when the tab closes (otherwise it expires in ~1 minute).
window.addEventListener('pagehide', () => game?.destroy());

void (async () => {
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  if (path === '/test') {
    showTestPage();
    return;
  }
  if (hostParam === 'coop' || hostParam === 'pvp') {
    lobbyNote = await initLobby();
    startHost(hostParam, 'Host');
  }
  else if (joinParam) void startJoin(joinParam, 'Pilot');
  else {
    lobbyNote = await initLobby();
    showOnlineMenu(menuHandlers, '', lobby, lobbyNote);
  }
})();
