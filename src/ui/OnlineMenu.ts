import type { LobbyService, RoomInfo } from '../net/lobby/LobbyService';
import type { PvpRules } from '../sim/GameMode';
import { drawPilot, SUITS } from './menu/avatar';
import { drawGlobe, pingForCode, type Ping } from './menu/globe';
import { rectToQuad, toMatrix3d } from './menu/homography';
import { loadPanels, STAGE_H, STAGE_W, type PanelDef, type PanelId } from './menu/layout';
import { MENU_CSS } from './menu/menuStyle';
import { buildLayers, renderScene, type SceneLayers } from './menu/scene';

export interface OnlineMenuHandlers {
  offline(): void;
  host(kind: 'coop' | 'pvp', name: string, pvpRules?: PvpRules): void;
  join(code: string, name: string): void;
}

const KILLS = [5, 10, 15, 20, 25];
const TIMES_MIN = [3, 5, 8, 10];
const MAX_CODE = 8;
const NAME_KEY = 'fighter.pilotName';
const SUIT_KEY = 'fighter.pilotSuit';

function ensureStyle(): void {
  if (document.getElementById('fm-style')) return;
  const s = document.createElement('style');
  s.id = 'fm-style';
  s.textContent = MENU_CSS;
  document.head.appendChild(s);
}

const store = {
  get(k: string): string | null { try { return localStorage.getItem(k); } catch { return null; } },
  set(k: string, v: string): void { try { localStorage.setItem(k, v); } catch { /* storage disabled */ } },
};

let audio: AudioContext | null = null;
function blip(freq = 660, dur = 0.05): void {
  try {
    audio ??= new AudioContext();
    const o = audio.createOscillator(), g = audio.createGain();
    o.type = 'square'; o.frequency.value = freq;
    g.gain.setValueAtTime(0.04, audio.currentTime); g.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + dur);
    o.connect(g).connect(audio.destination); o.start(); o.stop(audio.currentTime + dur);
  } catch { /* audio unavailable */ }
}

const JET_SVG = (cls: string): string =>
  `<svg class="${cls}" viewBox="0 0 34 20" fill="currentColor" shape-rendering="crispEdges"><path d="M1 10h8l5-8h3l-2 8h4l6-3h3l-3 5 3 5h-3l-6-3h-4l2 8h-3l-5-8H1z" transform="scale(1 .86) translate(0 .8)"/></svg>`;

export function showOnlineMenu(handlers: OnlineMenuHandlers, error = '', lobby?: LobbyService, lobbyNote = ''): void {
  ensureStyle();
  const params = new URLSearchParams(window.location.search);
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const overlay = document.createElement('div');
  overlay.className = 'fm-overlay';
  const sceneCanvas = document.createElement('canvas');
  sceneCanvas.className = 'fm-scene';
  sceneCanvas.setAttribute('aria-hidden', 'true');
  const stage = document.createElement('div');
  stage.className = 'fm-stage';
  stage.innerHTML = '<div class="fm-bloom"></div>';
  overlay.append(sceneCanvas, stage);
  document.body.appendChild(overlay);

  // ------------------------------------------------------------ state
  const state = {
    name: (store.get(NAME_KEY) ?? `Pilot${Math.floor(Math.random() * 90 + 10)}`).slice(0, 16),
    suit: Math.min(SUITS.length - 1, Math.max(0, Number(store.get(SUIT_KEY) ?? 0) || 0)),
    teams: false,
    limit: 'kills' as 'kills' | 'time',
    killIdx: 1,
    timeIdx: 1,
    code: '',
  };
  const pilotName = (): string => state.name.trim() || 'Pilot';
  const rules = (): PvpRules => ({ teams: state.teams, limit: state.limit, killLimit: KILLS[state.killIdx]!, timeLimitSeconds: TIMES_MIN[state.timeIdx]! * 60 });

  // ------------------------------------------------------------ panels
  const panels: PanelDef[] = loadPanels();
  const els = new Map<PanelId, HTMLElement>();
  const mount = (id: PanelId, html: string): HTMLElement => {
    const def = panels.find((p) => p.id === id)!;
    const el = document.createElement('div');
    el.className = 'fm-p';
    el.dataset.panel = id;
    el.style.width = `${def.w}px`;
    el.style.height = `${def.h}px`;
    el.innerHTML = html;
    stage.appendChild(el);
    els.set(id, el);
    return el;
  };
  const applyPanels = (): void => {
    for (const p of panels) els.get(p.id)!.style.transform = toMatrix3d(rectToQuad(p.w, p.h, p.quad));
  };

  mount('title', '<div class="holo"><div class="fm-title">FIGHTER: MP OPS DECK</div></div>');
  mount('profileLabel', '<div class="fm-label">Pilot Profile</div>');
  mount('profile', `<div class="fm-screen"><button class="fm-avatar" id="fm-avatar" aria-label="Change flight suit" title="Click to change flight suit"><canvas width="64" height="64"></canvas></button>
    <label class="fm-namebar"><span>Pilot:</span><input id="fm-name" maxlength="16" autocomplete="nickname" aria-label="Pilot callsign" /></label></div>`);
  mount('hostLabel', '<div class="fm-label">Host Match</div>');
  mount('host', `<div class="holo fm-host">
      <div class="cell"><button class="fm-slab" id="fm-host-coop" aria-label="Host cooperative sortie">${JET_SVG('l')}${JET_SVG('r')}<span>COOP</span><span>SORTIE</span></button></div>
      <div class="cell"><button class="fm-slab" id="fm-host-pvp" aria-label="Host PvP arena">${JET_SVG('l')}${JET_SVG('r')}<span>PVP</span><span>ARENA</span></button></div></div>`);
  mount('settingsLabel', '<div class="fm-label">Match Settings</div>');
  mount('settings', `<div class="holo fm-set" role="group" aria-label="PvP match settings">
      <div class="fm-row"><h3>TEAM MODE</h3><input class="fm-switch" id="fm-teams" type="checkbox" aria-label="Team mode" /></div>
      <h3>END CONDITION</h3>
      <div class="fm-end"><button class="fm-dial" id="fm-dial" aria-label="End condition dial"><i></i></button>
        <div class="fm-opts"><button class="fm-opt on" data-lim="kills">Kill Limit</button><button class="fm-opt" data-lim="time">Time Limit</button><button class="fm-opt" data-lim="score" disabled title="Score limit is not available yet">Score Limit</button></div></div>
      <h3>LIMIT VALUE</h3>
      <div class="fm-limit"><span class="v" id="fm-kv">10</span><input class="fm-range" id="fm-range" type="range" min="0" max="4" step="1" aria-label="Limit value" /><span class="v" id="fm-tv">5 Min</span></div>
      <div class="fm-desc" id="fm-desc"></div><div class="fm-scroll"></div></div>`);
  mount('globe', '<canvas class="fm-globe" width="140" height="140" aria-hidden="true"></canvas>');
  mount('roomsLabel', '<div class="fm-label">Find Rooms (Global)</div>');
  mount('rooms', `<div class="holo fm-rooms"><h4>Open Rooms (Global)</h4><div class="fm-roomlist" id="fm-roomlist"></div></div>`);
  mount('refresh', `<button class="fm-pbtn" id="fm-refresh" ${lobby ? '' : 'disabled'}>REFRESH LIST</button>`);
  mount('joinLabel', '<div class="fm-label">Join with Code</div>');
  mount('joinDisplay', '<div class="fm-lcd ph" id="fm-lcd" role="status" aria-live="polite"></div>');
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0', 'CLR'];
  mount('keypad', `<div class="fm-pad">${keys.map((k) => `<button class="fm-key" data-k="${k}" aria-label="${k === '⌫' ? 'Backspace' : k === 'CLR' ? 'Clear' : k}">${k}</button>`).join('')}</div>`);
  mount('enter', '<button class="fm-slab" id="fm-join" style="font-size:28px">ENTER / JOIN</button>');
  mount('offlineLabel', '<div class="fm-label">Play Offline</div>');
  mount('offline', '<button class="fm-slab" id="fm-offline" style="font-size:27px"><span>TRAINING</span><span>DECK</span><small>(Offline)</small></button>');
  mount('status', '<div class="fm-status" id="fm-status" role="status" aria-live="polite"></div>');
  const fx = document.createElement('div');
  fx.className = 'fm-fx';
  overlay.appendChild(fx);
  applyPanels();

  const $ = <T extends HTMLElement>(id: string): T => overlay.querySelector<T>('#' + id)!;

  // ------------------------------------------------------------ status line
  const setStatus = (text: string, isErr = false): void => {
    const s = $('fm-status');
    s.textContent = text;
    s.classList.toggle('err', isErr);
    els.get('status')!.style.visibility = text ? 'visible' : 'hidden';
  };
  setStatus(error || lobbyNote, !!error);

  // ------------------------------------------------------------ profile
  const avatarCanvas = overlay.querySelector<HTMLCanvasElement>('#fm-avatar canvas')!;
  drawPilot(avatarCanvas, SUITS[state.suit]!);
  $('fm-avatar').onclick = () => { state.suit = (state.suit + 1) % SUITS.length; store.set(SUIT_KEY, String(state.suit)); drawPilot(avatarCanvas, SUITS[state.suit]!); blip(520); };
  const nameInput = $<HTMLInputElement>('fm-name');
  nameInput.value = state.name;
  nameInput.oninput = () => { state.name = nameInput.value; store.set(NAME_KEY, state.name); };

  // ------------------------------------------------------------ match settings
  const dialAngle = { kills: -40, time: 0 } as const;
  const syncSettings = (): void => {
    const range = $<HTMLInputElement>('fm-range');
    const list = state.limit === 'kills' ? KILLS : TIMES_MIN;
    range.max = String(list.length - 1);
    range.value = String(state.limit === 'kills' ? state.killIdx : state.timeIdx);
    $('fm-kv').textContent = String(KILLS[state.killIdx]);
    $('fm-tv').textContent = `${TIMES_MIN[state.timeIdx]} Min`;
    $('fm-kv').classList.toggle('on', state.limit === 'kills');
    $('fm-tv').classList.toggle('on', state.limit === 'time');
    overlay.querySelectorAll<HTMLElement>('.fm-opt').forEach((b) => b.classList.toggle('on', b.dataset.lim === state.limit));
    overlay.querySelector<HTMLElement>('#fm-dial i')!.style.transform = `rotate(${dialAngle[state.limit]}deg)`;
    $('fm-desc').textContent = state.limit === 'kills'
      ? `First pilot to ${KILLS[state.killIdx]} kills ends the match.`
      : `The match ends after ${TIMES_MIN[state.timeIdx]} minutes.`;
  };
  const setLimit = (l: 'kills' | 'time'): void => { state.limit = l; syncSettings(); blip(l === 'kills' ? 480 : 600); };
  $<HTMLInputElement>('fm-teams').onchange = (e) => { state.teams = (e.target as HTMLInputElement).checked; blip(state.teams ? 700 : 450); };
  $('fm-dial').onclick = () => setLimit(state.limit === 'kills' ? 'time' : 'kills');
  overlay.querySelectorAll<HTMLButtonElement>('.fm-opt').forEach((b) => { b.onclick = () => { if (b.dataset.lim === 'kills' || b.dataset.lim === 'time') setLimit(b.dataset.lim); }; });
  $<HTMLInputElement>('fm-range').oninput = (e) => {
    const v = Number((e.target as HTMLInputElement).value);
    if (state.limit === 'kills') state.killIdx = v; else state.timeIdx = v;
    syncSettings();
  };
  syncSettings();

  // ------------------------------------------------------------ leaving
  let stopped = false;
  let raf = 0;
  let refreshTimer: ReturnType<typeof setInterval> | null = null;
  let cleanupCal: (() => void) | null = null;
  const teardown = (): void => {
    stopped = true;
    if (raf) cancelAnimationFrame(raf);
    if (refreshTimer) clearInterval(refreshTimer);
    cleanupCal?.();
    window.removeEventListener('resize', onResize);
    window.removeEventListener('keydown', onKey);
    window.removeEventListener('pointermove', onPointer);
  };
  const leave = (cb: () => void): void => {
    if (stopped) return;
    teardown();
    blip(880, 0.12);
    if (reduced) { overlay.remove(); cb(); return; }
    overlay.classList.add('fm-leaving');
    window.setTimeout(() => { overlay.remove(); cb(); }, 380);
  };

  $('fm-host-coop').onclick = () => { blip(); leave(() => handlers.host('coop', pilotName())); };
  $('fm-host-pvp').onclick = () => { blip(); const r = rules(); leave(() => handlers.host('pvp', pilotName(), r)); };
  $('fm-offline').onclick = () => { blip(); leave(() => handlers.offline()); };

  // ------------------------------------------------------------ join with code
  const lcd = $('fm-lcd');
  const renderCode = (bad = false): void => {
    lcd.className = 'fm-lcd' + (state.code ? '' : ' ph') + (bad ? ' bad' : '');
    if (!state.code) { lcd.textContent = 'Enter 6-digit Code'; return; }
    const slots = Math.max(6, state.code.length);
    const chars = state.code.padEnd(slots, '_').split('');
    lcd.innerHTML = chars.join(' ') + '<span class="cur"></span>';
  };
  const press = (k: string): void => {
    if (k === '⌫') state.code = state.code.slice(0, -1);
    else if (k === 'CLR') state.code = '';
    else if (state.code.length < MAX_CODE) state.code += k;
    blip(k === '⌫' || k === 'CLR' ? 400 : 700 + (Number(k) || 0) * 25, 0.04);
    renderCode();
  };
  overlay.querySelectorAll<HTMLButtonElement>('.fm-key').forEach((b) => { b.onclick = () => press(b.dataset.k!); });
  const submitJoin = (): void => {
    if (state.code.length < 4) {
      setStatus('Enter the room code from the host.', true);
      renderCode(true);
      blip(180, 0.12);
      return;
    }
    const code = state.code;
    blip();
    leave(() => handlers.join(code, pilotName()));
  };
  $('fm-join').onclick = submitJoin;
  renderCode();

  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'F2') { void toggleCalibration(); e.preventDefault(); return; }
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' && (t as HTMLInputElement).type !== 'range' && (t as HTMLInputElement).type !== 'checkbox')) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    let k: string | null = null;
    if (/^[a-z0-9]$/i.test(e.key)) k = e.key.toUpperCase();
    else if (e.key === 'Backspace') k = '⌫';
    else if (e.key === 'Delete') k = 'CLR';
    else if (e.key === 'Enter' && !(t && t.tagName === 'BUTTON')) { submitJoin(); e.preventDefault(); return; }
    if (!k) return;
    press(k);
    const keyEl = overlay.querySelector<HTMLElement>(`.fm-key[data-k="${k}"]`);
    if (keyEl) { keyEl.classList.add('fm-down'); window.setTimeout(() => keyEl.classList.remove('fm-down'), 90); }
  };
  window.addEventListener('keydown', onKey);

  // ------------------------------------------------------------ rooms + globe pings
  let pings: Ping[] = [];
  const list = $('fm-roomlist');
  const note = (text: string, err = false): void => {
    list.replaceChildren();
    const d = document.createElement('div');
    d.className = 'fm-note' + (err ? ' err' : '');
    d.textContent = text;
    list.appendChild(d);
  };
  if (!lobby) note('Room list offline. Use a code.');
  else {
    note('Scanning…');
    const render = (rooms: RoomInfo[]): void => {
      pings = rooms.map((r) => pingForCode(r.code));
      if (rooms.length === 0) { note('No open rooms. Host one!'); return; }
      list.replaceChildren();
      for (const r of rooms) {
        const row = document.createElement('div');
        row.className = 'fm-room';
        const label = document.createElement('span');
        label.innerHTML = '';
        const code = document.createElement('b');
        code.textContent = r.code;
        label.append(code, ` ${r.hostName.slice(0, 6)} ${r.mode === 'pvp' ? 'PVP' : 'COOP'} ${r.playerCount}/${r.maxPlayers}`);
        const btn = document.createElement('button');
        const full = r.playerCount >= r.maxPlayers;
        btn.textContent = full ? 'Full' : 'Join';
        btn.disabled = full;
        btn.onclick = () => { blip(); leave(() => handlers.join(r.code, pilotName())); };
        row.append(label, btn);
        list.appendChild(row);
      }
    };
    const refresh = async (): Promise<void> => {
      try { render(await lobby.listRooms()); } catch (e) { pings = []; note(`Lobby unavailable: ${e instanceof Error ? e.message : String(e)}`, true); }
    };
    $('fm-refresh').onclick = () => { blip(560); note('Scanning…'); void refresh(); };
    void refresh();
    refreshTimer = setInterval(() => void refresh(), 5000);
  }

  // ------------------------------------------------------------ layout + scene loop
  const ctx = sceneCanvas.getContext('2d')!;
  const globeCanvas = els.get('globe')!.querySelector<HTMLCanvasElement>('canvas')!;
  let layers: SceneLayers | null = null;
  let ox = 0, oy = 0, scale = 1;
  let canvasOx = 0, canvasOy = 0;
  let resizeTimer = 0;

  const layout = (): void => {
    const vw = window.innerWidth, vh = window.innerHeight;
    scale = Math.min(vw / STAGE_W, vh / STAGE_H);
    ox = (vw - STAGE_W * scale) / 2;
    oy = (vh - STAGE_H * scale) / 2;
    stage.style.left = `${ox}px`; stage.style.top = `${oy}px`;
    stage.style.transform = `scale(${scale})`;
    const s2 = scale * 1.22;
    overlay.style.setProperty('--fm-leave', `translate(${(STAGE_W / 2) * (scale - s2)}px,${(STAGE_H / 2) * (scale - s2)}px) scale(${s2})`);
    const px = 2 * scale; // css px per canvas px
    const cw = Math.ceil(vw / px) + 1, ch = Math.ceil(vh / px) + 1;
    sceneCanvas.width = cw; sceneCanvas.height = ch;
    sceneCanvas.style.width = `${cw * px}px`; sceneCanvas.style.height = `${ch * px}px`;
    canvasOx = ox / px; canvasOy = oy / px;
    layers = buildLayers(cw, ch, canvasOx, canvasOy);
  };
  const onResize = (): void => { window.clearTimeout(resizeTimer); resizeTimer = window.setTimeout(layout, 120); };
  window.addEventListener('resize', onResize);
  layout();

  let tx = 0, ty = 0, cx = 0, cy = 0;
  const onPointer = (e: PointerEvent): void => { tx = (e.clientX / window.innerWidth - 0.5) * 2; ty = (e.clientY / window.innerHeight - 0.5) * 2; };
  if (!reduced) window.addEventListener('pointermove', onPointer);

  let last = 0;
  const frame = (now: number): void => {
    if (stopped) return;
    raf = requestAnimationFrame(frame);
    if (now - last < 32) return;
    last = now;
    cx += (tx - cx) * 0.12; cy += (ty - cy) * 0.12;
    const t = now / 1000;
    if (layers) renderScene(ctx, layers, canvasOx, canvasOy, reduced ? 0 : t, cx * 4, cy * 3);
    drawGlobe(globeCanvas, reduced ? 1 : t, pings);
  };
  raf = requestAnimationFrame(frame);

  if (window.innerHeight > window.innerWidth) setStatus('Rotate to landscape for the full ops deck.');

  // ------------------------------------------------------------ calibration (F2 / ?calibrate=1)
  const toggleCalibration = async (): Promise<void> => {
    if (cleanupCal) { cleanupCal(); cleanupCal = null; return; }
    const { startCalibration } = await import('./menu/calibrate');
    cleanupCal = startCalibration(stage, panels, applyPanels, `${import.meta.env.BASE_URL}menu/reference.jpg`);
  };
  if (params.has('calibrate')) void toggleCalibration();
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
    info(text) { el.className = 'fm-banner'; el.textContent = text; el.style.display = 'block'; },
    error(text) { el.className = 'fm-banner err'; el.textContent = text; el.style.display = 'block'; },
    hide() { el.style.display = 'none'; },
  };
}
