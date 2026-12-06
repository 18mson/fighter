import type { LobbyService, RoomInfo } from '../net/lobby/LobbyService';
import type { PvpRules } from '../sim/GameMode';

export interface OnlineMenuHandlers {
  offline(): void;
  host(kind: 'coop' | 'pvp', name: string, pvpRules?: PvpRules): void;
  join(code: string, name: string): void;
}

const STYLE = `
.fm-overlay{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;background:rgba(5,10,20,.88);z-index:50;font-family:ui-monospace,Menlo,Consolas,monospace;color:#f1f5f9;padding:14px}
.fm-card{width:min(92vw,760px);max-height:94vh;overflow:auto;background:#142238;border:1px solid rgba(148,163,184,.4);border-radius:18px;padding:clamp(20px,3.6vw,40px);display:flex;flex-direction:column;gap:18px}
.fm-card h1{font-size:clamp(25px,3.6vw,38px);color:#5eead4;margin-bottom:3px}
.fm-card input{min-width:0;background:#0b1320;border:2px solid rgba(148,163,184,.4);color:inherit;border-radius:10px;padding:14px 16px;font:inherit;font-size:clamp(17px,2.5vw,26px);text-transform:none}
.fm-card button{background:#134e4a;border:2px solid #5eead4;color:#f1f5f9;border-radius:10px;padding:13px 15px;font:inherit;font-size:clamp(18px,2.7vw,29px);cursor:pointer}
.fm-card button:hover{background:#0f766e}
.fm-row{display:flex;gap:8px}.fm-row>*{flex:1}
.fm-err{color:#f87171;font-size:15px;min-height:16px}
.fm-rooms{display:flex;flex-direction:column;gap:6px;max-height:220px;overflow:auto}
.fm-room{display:flex;justify-content:space-between;align-items:center;gap:8px;background:#0b1320;border:1px solid rgba(148,163,184,.3);border-radius:6px;padding:6px 8px;font-size:12px}
.fm-room button{flex:0 0 auto;padding:4px 10px}
.fm-room button:disabled{opacity:.4;cursor:default}
.fm-sub{font-size:clamp(13px,1.9vw,21px);color:#94a3b8;line-height:1.15}
.fm-pvp-options{display:grid;grid-template-columns:1fr 1fr;gap:12px 16px;padding:16px 18px;border:2px solid rgba(148,163,184,.3);border-radius:12px;background:#0b1320;font-size:clamp(15px,2.25vw,24px)}
.fm-pvp-options label{display:flex;align-items:center;justify-content:space-between;gap:8px}
.fm-pvp-options select{min-width:0;max-width:55%;background:#111d2e;border:2px solid rgba(148,163,184,.4);color:#f1f5f9;border-radius:8px;padding:7px 10px;font:inherit}
.fm-pvp-options input{accent-color:#5eead4}
.fm-pvp-options select,.fm-pvp-options input[type=checkbox]{cursor:pointer}
.fm-banner{position:fixed;top:8px;left:50%;transform:translateX(-50%);background:rgba(20,34,56,.9);border:1px solid rgba(148,163,184,.35);border-radius:8px;padding:6px 12px;z-index:40;font:12px ui-monospace,Menlo,Consolas,monospace;color:#f1f5f9;pointer-events:none}
.fm-banner.err{border-color:#f87171;color:#f87171}
@media(max-width:560px){.fm-card{width:100%;padding:18px;gap:12px;border-radius:14px}.fm-pvp-options{gap:10px;padding:12px;font-size:14px}.fm-pvp-options label{gap:5px}.fm-card button{padding:10px 8px}.fm-row{gap:7px}}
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
      <div class="fm-pvp-options" aria-label="PvP match rules">
        <label>Teams <input id="fm-pvp-teams" type="checkbox" /></label>
        <label>Finish by <select id="fm-pvp-limit"><option value="kills" selected>Kill limit</option><option value="time">Timer</option></select></label>
        <label>Kill limit <select id="fm-pvp-kills"><option>5</option><option selected>10</option><option>15</option></select></label>
        <label>Time limit <select id="fm-pvp-time"><option value="180">3 min</option><option value="300" selected>5 min</option><option value="480">8 min</option></select></label>
        <span class="fm-sub">The selected limit ends the match</span>
      </div>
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
  $('fm-host-pvp').onclick = () => {
    const pvpRules: PvpRules = {
      teams: $<HTMLInputElement>('fm-pvp-teams').checked,
      limit: $<HTMLSelectElement>('fm-pvp-limit').value as PvpRules['limit'],
      killLimit: Number($<HTMLSelectElement>('fm-pvp-kills').value),
      timeLimitSeconds: Number($<HTMLSelectElement>('fm-pvp-time').value),
    };
    close();
    handlers.host('pvp', name(), pvpRules);
  };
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
