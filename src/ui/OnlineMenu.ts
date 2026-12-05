import type { LobbyService, RoomInfo } from '../net/lobby/LobbyService';

export interface OnlineMenuHandlers {
  offline(): void;
  host(kind: 'coop' | 'pvp', name: string): void;
  join(code: string, name: string): void;
}

const STYLE = `
.fm-overlay{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;background:rgba(5,10,20,.82);z-index:50;font-family:ui-monospace,Menlo,Consolas,monospace;color:#f1f5f9}
.fm-card{width:min(92vw,380px);background:rgba(20,34,56,.95);border:1px solid rgba(148,163,184,.35);border-radius:10px;padding:20px;display:flex;flex-direction:column;gap:10px}
.fm-card h1{font-size:18px;color:#5eead4;margin-bottom:4px}
.fm-card input{background:#0b1320;border:1px solid rgba(148,163,184,.4);color:inherit;border-radius:6px;padding:8px;font:inherit;text-transform:none}
.fm-card button{background:#134e4a;border:1px solid #5eead4;color:#f1f5f9;border-radius:6px;padding:9px;font:inherit;cursor:pointer}
.fm-card button:hover{background:#0f766e}
.fm-row{display:flex;gap:8px}.fm-row>*{flex:1}
.fm-err{color:#f87171;font-size:12px;min-height:16px}
.fm-rooms{display:flex;flex-direction:column;gap:6px;max-height:180px;overflow:auto}
.fm-room{display:flex;justify-content:space-between;align-items:center;gap:8px;background:#0b1320;border:1px solid rgba(148,163,184,.3);border-radius:6px;padding:6px 8px;font-size:12px}
.fm-room button{flex:0 0 auto;padding:4px 10px}
.fm-room button:disabled{opacity:.4;cursor:default}
.fm-sub{font-size:11px;color:#94a3b8}
.fm-banner{position:fixed;top:8px;left:50%;transform:translateX(-50%);background:rgba(20,34,56,.9);border:1px solid rgba(148,163,184,.35);border-radius:8px;padding:6px 12px;z-index:40;font:12px ui-monospace,Menlo,Consolas,monospace;color:#f1f5f9;pointer-events:none}
.fm-banner.err{border-color:#f87171;color:#f87171}
`;

function ensureStyle(): void {
  if (document.getElementById('fm-style')) return;
  const s = document.createElement('style');
  s.id = 'fm-style';
  s.textContent = STYLE;
  document.head.appendChild(s);
}

export function showOnlineMenu(
  handlers: OnlineMenuHandlers,
  error = '',
  lobby?: LobbyService,
  lobbyNote = ''
): void {
  ensureStyle();
  const overlay = document.createElement('div');
  overlay.className = 'fm-overlay';
  overlay.innerHTML = `
    <div class="fm-card">
      <h1>Fighter: multiplayer</h1>
      <input id="fm-name" maxlength="16" placeholder="Your callsign" value="Pilot${Math.floor(Math.random() * 90 + 10)}" />
      <div class="fm-row"><button id="fm-host-coop">Host coop</button><button id="fm-host-pvp">Host PvP</button></div>
      ${lobby ? '<div class="fm-sub">Open rooms <button id="fm-refresh" style="padding:2px 8px">refresh</button></div><div class="fm-rooms" id="fm-rooms"></div>' : ''}
      <div class="fm-row"><input id="fm-code" maxlength="8" placeholder="Room code" /><button id="fm-join">Join</button></div>
      <button id="fm-offline">Play offline</button>
      <div class="fm-sub" id="fm-note"></div>
      <div class="fm-err" id="fm-err"></div>
    </div>`;
  document.body.appendChild(overlay);
  const $ = <T extends HTMLElement>(id: string): T => overlay.querySelector<T>('#' + id)!;
  $('fm-err').textContent = error;
  $('fm-note').textContent = lobbyNote;
  const name = (): string => $<HTMLInputElement>('fm-name').value.trim() || 'Pilot';
  let refreshTimer: ReturnType<typeof setInterval> | null = null;
  const close = (): void => {
    if (refreshTimer) clearInterval(refreshTimer);
    overlay.remove();
  };
  $('fm-host-coop').onclick = () => (close(), handlers.host('coop', name()));
  $('fm-host-pvp').onclick = () => (close(), handlers.host('pvp', name()));
  $('fm-offline').onclick = () => (close(), handlers.offline());
  $('fm-join').onclick = () => {
    const code = $<HTMLInputElement>('fm-code').value.trim();
    if (code.length < 4) {
      $('fm-err').textContent = 'Enter the room code from the host.';
      return;
    }
    close();
    handlers.join(code, name());
  };

  if (lobby) {
    const list = $('fm-rooms');
    const render = (rooms: RoomInfo[]): void => {
      list.replaceChildren();
      if (rooms.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'fm-sub';
        empty.textContent = 'No open rooms. Host one!';
        list.appendChild(empty);
        return;
      }
      for (const r of rooms) {
        const row = document.createElement('div');
        row.className = 'fm-room';
        const label = document.createElement('span');
        // textContent, never innerHTML: host names come from other players.
        label.textContent = `${r.code}  ${r.hostName}  ${r.mode.toUpperCase()}  ${r.playerCount}/${r.maxPlayers}`;
        const btn = document.createElement('button');
        btn.textContent = r.playerCount >= r.maxPlayers ? 'Full' : 'Join';
        btn.disabled = r.playerCount >= r.maxPlayers;
        btn.onclick = () => (close(), handlers.join(r.code, name()));
        row.append(label, btn);
        list.appendChild(row);
      }
    };
    const refresh = async (): Promise<void> => {
      try {
        render(await lobby.listRooms());
      } catch (e) {
        list.replaceChildren();
        const msg = document.createElement('div');
        msg.className = 'fm-err';
        msg.textContent = `Lobby unavailable: ${e instanceof Error ? e.message : String(e)} You can still join with a code.`;
        list.appendChild(msg);
      }
    };
    $('fm-refresh').onclick = () => void refresh();
    void refresh();
    refreshTimer = setInterval(() => void refresh(), 5000);
  }
}

export interface Banner {
  info(text: string): void;
  error(text: string): void;
  hide(): void;
}

export function createBanner(): Banner {
  ensureStyle();
  const el = document.createElement('div');
  el.className = 'fm-banner';
  el.style.display = 'none';
  document.body.appendChild(el);
  return {
    info(text) {
      el.className = 'fm-banner';
      el.textContent = text;
      el.style.display = 'block';
    },
    error(text) {
      el.className = 'fm-banner err';
      el.textContent = text;
      el.style.display = 'block';
    },
    hide() {
      el.style.display = 'none';
    },
  };
}
