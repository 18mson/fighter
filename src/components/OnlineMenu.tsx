import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { LobbyService, RoomInfo } from '../net/lobby/LobbyService';
import type { PvpRules } from '../sim/GameMode';
import { drawPilot, SUITS } from '../ui/menu/avatar';
import { drawGlobe, pingForCode, type Ping } from '../ui/menu/globe';
import { rectToQuad, toMatrix3d } from '../ui/menu/homography';
import { loadPanels, STAGE_H, STAGE_W, type PanelDef, type PanelId } from '../ui/menu/layout';
import { MENU_CSS } from '../ui/menu/menuStyle';
import { buildLayers, renderScene, type SceneLayers } from '../ui/menu/scene';
import { HoloPanel, JetIcon, MenuLabel, SlabButton } from './ui';

export interface OnlineMenuHandlers {
  offline(): void;
  host(kind: 'coop' | 'pvp', name: string, pvpRules?: PvpRules): void;
  join(code: string, name: string): void;
}

interface OnlineMenuProps {
  handlers: OnlineMenuHandlers;
  error?: string;
  lobby?: LobbyService;
  lobbyNote?: string;
}

const KILLS = [5, 10, 15, 20, 25];
const TIMES_MIN = [3, 5, 8, 10];
const MAX_CODE = 8;
const NAME_KEY = 'fighter.pilotName';
const SUIT_KEY = 'fighter.pilotSuit';
const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0', 'CLR'];
const DIAL_ANGLE = { kills: -40, time: 0 } as const;

const storage = {
  get(k: string): string | null {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set(k: string, v: string): void {
    try {
      localStorage.setItem(k, v);
    } catch {
      /* storage disabled */
    }
  },
};

let audio: AudioContext | null = null;
function blip(freq = 660, dur = 0.05): void {
  try {
    audio ??= new AudioContext();
    const o = audio.createOscillator();
    const g = audio.createGain();
    o.type = 'square';
    o.frequency.value = freq;
    g.gain.setValueAtTime(0.04, audio.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + dur);
    o.connect(g).connect(audio.destination);
    o.start();
    o.stop(audio.currentTime + dur);
  } catch {
    /* audio unavailable */
  }
}

export const OnlineMenu: React.FC<OnlineMenuProps> = ({ handlers, error = '', lobby, lobbyNote = '' }) => {
  const reduced = useMemo(
    () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    []
  );

  const [name, setName] = useState<string>(() =>
    (storage.get(NAME_KEY) ?? `Pilot${Math.floor(Math.random() * 90 + 10)}`).slice(0, 16)
  );
  const [suit, setSuit] = useState<number>(() =>
    Math.min(SUITS.length - 1, Math.max(0, Number(storage.get(SUIT_KEY) ?? 0) || 0))
  );
  const [teams, setTeams] = useState(false);
  const [limit, setLimit] = useState<'kills' | 'time'>('kills');
  const [killIdx, setKillIdx] = useState(1);
  const [timeIdx, setTimeIdx] = useState(1);
  const [code, setCode] = useState('');
  const [codeBad, setCodeBad] = useState(false);
  const [downKey, setDownKey] = useState<string | null>(null);

  const [rooms, setRooms] = useState<RoomInfo[]>([]);
  const [roomNote, setRoomNote] = useState<string>(lobby ? 'Scanning…' : 'Room list offline. Use a code.');
  const [roomNoteErr, setRoomNoteErr] = useState(false);
  const [hasRoomNote, setHasRoomNote] = useState(true);

  const [statusText, setStatusText] = useState<string>(() => {
    if (error || lobbyNote) return error || lobbyNote;
    if (typeof window !== 'undefined' && window.innerHeight > window.innerWidth) {
      return 'Rotate to landscape for the full ops deck.';
    }
    return '';
  });
  const [statusErr, setStatusErr] = useState<boolean>(() => !!error);
  const [leaving, setLeaving] = useState(false);

  const overlayRef = useRef<HTMLDivElement>(null);
  const sceneCanvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const avatarCanvasRef = useRef<HTMLCanvasElement>(null);
  const globeCanvasRef = useRef<HTMLCanvasElement>(null);

  const panels = useMemo<PanelDef[]>(() => loadPanels(), []);
  const panelMap = useMemo(() => new Map<PanelId, PanelDef>(panels.map((p) => [p.id, p])), [panels]);
  const [panelTransforms, setPanelTransforms] = useState<Record<string, string>>(() => {
    const map: Record<string, string> = {};
    for (const p of panels) map[p.id] = toMatrix3d(rectToQuad(p.w, p.h, p.quad));
    return map;
  });

  const pingsRef = useRef<Ping[]>([]);
  const stoppedRef = useRef(false);
  const cleanupCalRef = useRef<(() => void) | null>(null);
  const leaveTimerRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (document.getElementById('fm-style')) return;
    const s = document.createElement('style');
    s.id = 'fm-style';
    s.textContent = MENU_CSS;
    document.head.appendChild(s);
  }, []);

  useEffect(() => {
    if (error || lobbyNote) {
      setStatusText(error || lobbyNote);
      setStatusErr(!!error);
    }
  }, [error, lobbyNote]);

  useEffect(() => {
    if (avatarCanvasRef.current && SUITS[suit]) {
      drawPilot(avatarCanvasRef.current, SUITS[suit]!);
    }
  }, [suit]);

  const pilotName = useCallback((): string => name.trim() || 'Pilot', [name]);

  const rules = useCallback(
    (): PvpRules => ({
      teams,
      limit,
      killLimit: KILLS[killIdx]!,
      timeLimitSeconds: TIMES_MIN[timeIdx]! * 60,
    }),
    [teams, limit, killIdx, timeIdx]
  );

  const leave = useCallback(
    (cb: () => void): void => {
      if (stoppedRef.current) return;
      stoppedRef.current = true;
      cleanupCalRef.current?.();
      cleanupCalRef.current = null;
      blip(880, 0.12);
      if (reduced) {
        cb();
        return;
      }
      setLeaving(true);
      leaveTimerRef.current = window.setTimeout(cb, 380);
    },
    [reduced]
  );

  useEffect(() => {
    stoppedRef.current = false;
    return () => {
      stoppedRef.current = true;
      cleanupCalRef.current?.();
      if (leaveTimerRef.current !== undefined) window.clearTimeout(leaveTimerRef.current);
    };
  }, []);

  const pressKey = useCallback((k: string): void => {
    setCodeBad(false);
    setCode((prev) => {
      if (k === '⌫') return prev.slice(0, -1);
      if (k === 'CLR') return '';
      if (prev.length < MAX_CODE) return prev + k;
      return prev;
    });
    blip(k === '⌫' || k === 'CLR' ? 400 : 700 + (Number(k) || 0) * 25, 0.04);
  }, []);

  const submitJoin = useCallback((): void => {
    if (code.length < 4) {
      setStatusText('Enter the room code from the host.');
      setStatusErr(true);
      setCodeBad(true);
      blip(180, 0.12);
      return;
    }
    blip();
    leave(() => handlers.join(code, pilotName()));
  }, [code, handlers, leave, pilotName]);

  const applyPanels = useCallback(() => {
    const next: Record<string, string> = {};
    for (const p of panels) next[p.id] = toMatrix3d(rectToQuad(p.w, p.h, p.quad));
    setPanelTransforms(next);
  }, [panels]);

  const toggleCalibration = useCallback(async (): Promise<void> => {
    if (cleanupCalRef.current) {
      cleanupCalRef.current();
      cleanupCalRef.current = null;
      return;
    }
    if (!stageRef.current) return;
    const { startCalibration } = await import('../ui/menu/calibrate');
    cleanupCalRef.current = startCalibration(
      stageRef.current,
      panels,
      applyPanels,
      `${import.meta.env.BASE_URL}menu/reference.jpg`
    );
  }, [applyPanels, panels]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.has('calibrate')) void toggleCalibration();
  }, [toggleCalibration]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'F2') {
        void toggleCalibration();
        e.preventDefault();
        return;
      }
      const t = e.target as HTMLElement | null;
      if (t && t.tagName === 'INPUT' && (t as HTMLInputElement).type !== 'range' && (t as HTMLInputElement).type !== 'checkbox') {
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      let k: string | null = null;
      if (/^[a-z0-9]$/i.test(e.key)) k = e.key.toUpperCase();
      else if (e.key === 'Backspace') k = '⌫';
      else if (e.key === 'Delete') k = 'CLR';
      else if (e.key === 'Enter' && !(t && t.tagName === 'BUTTON')) {
        submitJoin();
        e.preventDefault();
        return;
      }
      if (!k) return;
      pressKey(k);
      setDownKey(k);
      window.setTimeout(() => setDownKey((cur) => (cur === k ? null : cur)), 90);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pressKey, submitJoin, toggleCalibration]);

  const refreshRooms = useCallback(async (): Promise<void> => {
    if (!lobby) return;
    try {
      const list = await lobby.listRooms();
      pingsRef.current = list.map((r) => pingForCode(r.code));
      setRooms(list);
      if (list.length === 0) {
        setHasRoomNote(true);
        setRoomNoteErr(false);
        setRoomNote('No open rooms. Host one!');
      } else {
        setHasRoomNote(false);
      }
    } catch (e) {
      pingsRef.current = [];
      setRooms([]);
      setHasRoomNote(true);
      setRoomNoteErr(true);
      setRoomNote(`Lobby unavailable: ${e instanceof Error ? e.message : String(e)}`);
    }
  }, [lobby]);

  useEffect(() => {
    if (!lobby) {
      pingsRef.current = [];
      setRooms([]);
      setHasRoomNote(true);
      setRoomNoteErr(false);
      setRoomNote('Room list offline. Use a code.');
      return;
    }
    setHasRoomNote(true);
    setRoomNoteErr(false);
    setRoomNote('Scanning…');
    void refreshRooms();
    const timer = window.setInterval(() => void refreshRooms(), 5000);
    return () => window.clearInterval(timer);
  }, [lobby, refreshRooms]);

  useEffect(() => {
    const sceneCanvas = sceneCanvasRef.current;
    const stage = stageRef.current;
    const overlay = overlayRef.current;
    const globeCanvas = globeCanvasRef.current;
    if (!sceneCanvas || !stage || !overlay || !globeCanvas) return;
    const ctx = sceneCanvas.getContext('2d');
    if (!ctx) return;

    let layers: SceneLayers | null = null;
    let ox = 0;
    let oy = 0;
    let scale = 1;
    let canvasOx = 0;
    let canvasOy = 0;
    let resizeTimer = 0;

    const layout = (): void => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      scale = Math.min(vw / STAGE_W, vh / STAGE_H);
      ox = (vw - STAGE_W * scale) / 2;
      oy = (vh - STAGE_H * scale) / 2;
      stage.style.left = `${ox}px`;
      stage.style.top = `${oy}px`;
      stage.style.transform = `scale(${scale})`;
      const s2 = scale * 1.22;
      overlay.style.setProperty(
        '--fm-leave',
        `translate(${(STAGE_W / 2) * (scale - s2)}px,${(STAGE_H / 2) * (scale - s2)}px) scale(${s2})`
      );
      const px = 2 * scale;
      const cw = Math.ceil(vw / px) + 1;
      const ch = Math.ceil(vh / px) + 1;
      sceneCanvas.width = cw;
      sceneCanvas.height = ch;
      sceneCanvas.style.width = `${cw * px}px`;
      sceneCanvas.style.height = `${ch * px}px`;
      canvasOx = ox / px;
      canvasOy = oy / px;
      layers = buildLayers(cw, ch, canvasOx, canvasOy);
    };

    const onResize = (): void => {
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(layout, 120);
    };

    window.addEventListener('resize', onResize);
    layout();

    let tx = 0;
    let ty = 0;
    let cx = 0;
    let cy = 0;
    const onPointer = (e: PointerEvent): void => {
      tx = (e.clientX / window.innerWidth - 0.5) * 2;
      ty = (e.clientY / window.innerHeight - 0.5) * 2;
    };
    if (!reduced) window.addEventListener('pointermove', onPointer);

    let raf = 0;
    let last = 0;
    let alive = true;
    const frame = (now: number): void => {
      if (!alive || stoppedRef.current) return;
      raf = requestAnimationFrame(frame);
      if (now - last < 32) return;
      last = now;
      cx += (tx - cx) * 0.12;
      cy += (ty - cy) * 0.12;
      const t = now / 1000;
      if (layers) renderScene(ctx, layers, canvasOx, canvasOy, reduced ? 0 : t, cx * 4, cy * 3);
      drawGlobe(globeCanvas, reduced ? 1 : t, pingsRef.current);
    };
    raf = requestAnimationFrame(frame);

    return () => {
      alive = false;
      if (raf) cancelAnimationFrame(raf);
      window.clearTimeout(resizeTimer);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('pointermove', onPointer);
    };
  }, [reduced]);

  const panelStyle = (id: PanelId, extra?: React.CSSProperties): React.CSSProperties => {
    const def = panelMap.get(id)!;
    return {
      width: `${def.w}px`,
      height: `${def.h}px`,
      transform: panelTransforms[id],
      ...extra,
    };
  };

  const rangeMax = (limit === 'kills' ? KILLS.length : TIMES_MIN.length) - 1;
  const rangeVal = limit === 'kills' ? killIdx : timeIdx;

  return (
    <div
      ref={overlayRef}
      className={`fm-overlay fixed inset-0 z-50 overflow-hidden text-[#d9fff8] font-bold bg-[#1d1a1b] select-none transition-opacity duration-360${leaving ? ' fm-leaving' : ''}`}
    >
      <canvas ref={sceneCanvasRef} className="fm-scene absolute left-0 top-0" aria-hidden="true" />
      <div
        ref={stageRef}
        className="fm-stage absolute left-0 top-0 w-343 h-196 origin-top-left transition-transform duration-360 ease-[cubic-bezier(.5,0,.8,.4)]"
      >
        <div className="absolute inset-0 pointer-events-none z-4 bg-[radial-gradient(ellipse_36%_30%_at_56%_52%,rgba(120,255,230,0.09),transparent_70%)]" />

        <div className="absolute left-0 top-0 origin-top-left will-change-transform overflow-visible" data-panel="title" style={panelStyle('title')}>
          <HoloPanel>
            <div className="flex items-center justify-center text-[54px] tracking-[0.01em] text-[#b4fff0] [text-shadow:0_0_14px_rgba(100,255,230,0.75),0_4px_0_rgba(0,60,60,0.6)] whitespace-nowrap pt-1.5">
              JET FIGHTER
            </div>
          </HoloPanel>
        </div>

        <div className="absolute left-0 top-0 origin-top-left will-change-transform overflow-visible" data-panel="profileLabel" style={panelStyle('profileLabel')}>
          <MenuLabel>Pilot Profile</MenuLabel>
        </div>

        <div className="absolute left-0 top-0 origin-top-left will-change-transform overflow-visible" data-panel="profile" style={panelStyle('profile')}>
          <div className="fm-screen">
            <button
              type="button"
              className="fm-avatar absolute left-1/2 top-2 w-21 h-21 -ml-10.5 cursor-pointer border-0 bg-transparent p-0"
              id="fm-avatar"
              aria-label="Change flight suit"
              title="Click to change flight suit"
              onClick={() => {
                const next = (suit + 1) % SUITS.length;
                setSuit(next);
                storage.set(SUIT_KEY, String(next));
                blip(520);
              }}
            >
              <canvas ref={avatarCanvasRef} width={64} height={64} className="w-full h-full block" />
            </button>
            <label className="absolute left-2 right-2 bottom-2 flex items-center gap-1 h-7 px-1.5 bg-[#02181c]/90 border-2 border-[#2e8f89] text-[#d9fff8] text-[15px] focus-within:border-[#c8fff6] focus-within:shadow-[0_0_8px_rgba(120,255,235,0.6)]">
              <span className="text-[#7fe6d6]">Pilot:</span>
              <input
                id="fm-name"
                maxLength={16}
                autoComplete="nickname"
                aria-label="Pilot callsign"
                className="flex-1 min-w-0 bg-transparent border-0 outline-none text-[#e9fffb] font-[inherit] text-[15px] p-0 caret-[#9bfff0]"
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  storage.set(NAME_KEY, e.target.value);
                }}
              />
            </label>
          </div>
        </div>

        <div className="absolute left-0 top-0 origin-top-left will-change-transform overflow-visible" data-panel="hostLabel" style={panelStyle('hostLabel')}>
          <MenuLabel>Host Match</MenuLabel>
        </div>

        <div className="absolute left-0 top-0 origin-top-left will-change-transform overflow-visible" data-panel="host" style={panelStyle('host')}>
          <div className="holo grid grid-cols-2 gap-6.5 pt-8.5 pr-7.5 pb-6.5 pl-7.5">
            <div className="relative">
              <SlabButton
                id="fm-host-coop"
                aria-label="Host cooperative sortie"
                onClick={() => {
                  blip();
                  leave(() => handlers.host('coop', pilotName()));
                }}
              >
                <JetIcon side="l" />
                <JetIcon side="r" />
                <span>COOP</span>
                <span>SORTIE</span>
              </SlabButton>
            </div>
            <div className="relative">
              <SlabButton
                id="fm-host-pvp"
                aria-label="Host PvP arena"
                onClick={() => {
                  blip();
                  const r = rules();
                  leave(() => handlers.host('pvp', pilotName(), r));
                }}
              >
                <JetIcon side="l" />
                <JetIcon side="r" />
                <span>PVP</span>
                <span>ARENA</span>
              </SlabButton>
            </div>
          </div>
        </div>

        <div className="absolute left-0 top-0 origin-top-left will-change-transform overflow-visible" data-panel="settingsLabel" style={panelStyle('settingsLabel')}>
          <MenuLabel>Match Settings</MenuLabel>
        </div>

        <div className="absolute left-0 top-0 origin-top-left will-change-transform overflow-visible" data-panel="settings" style={panelStyle('settings')}>
          <div className="holo pt-2.5 pr-5 pb-2 pl-3 text-sm flex flex-col gap-1.5" role="group" aria-label="PvP match settings">
            <div className="flex items-center justify-between">
              <h3 className="m-0 text-sm leading-[1.1] tracking-[0.06em] text-[#bafff4] font-bold">TEAM MODE</h3>
              <input
                className="fm-switch"
                id="fm-teams"
                type="checkbox"
                aria-label="Team mode"
                checked={teams}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setTeams(checked);
                  blip(checked ? 700 : 450);
                }}
              />
            </div>
            <h3 className="m-0 text-sm leading-[1.1] tracking-[0.06em] text-[#bafff4] font-bold">END CONDITION</h3>
            <div className="flex items-center gap-2 pl-1.5">
              <button
                type="button"
                className="fm-dial focus-visible:outline-[3px] focus-visible:outline-[#fff7b0] focus-visible:outline-offset-2"
                id="fm-dial"
                aria-label="End condition dial"
                onClick={() => {
                  const next = limit === 'kills' ? 'time' : 'kills';
                  setLimit(next);
                  blip(next === 'kills' ? 480 : 600);
                }}
              >
                <i style={{ transform: `rotate(${DIAL_ANGLE[limit]}deg)` }} />
              </button>
              <div className="flex flex-col gap-0 flex-1">
                <button
                  type="button"
                  className={`appearance-none bg-transparent border-0 pl-0.5 p-0 m-0 font-[inherit] text-sm text-left cursor-pointer leading-[1.2] whitespace-nowrap focus-visible:outline-[3px] focus-visible:outline-[#fff7b0] focus-visible:outline-offset-2 ${limit === 'kills' ? 'text-white [text-shadow:0_0_8px_#5fffe6]' : 'text-[#7fcfc4]'
                    }`}
                  onClick={() => {
                    setLimit('kills');
                    blip(480);
                  }}
                >
                  Kill Limit
                </button>
                <button
                  type="button"
                  className={`appearance-none bg-transparent border-0 pl-0.5 p-0 m-0 font-[inherit] text-sm text-left cursor-pointer leading-[1.2] whitespace-nowrap focus-visible:outline-[3px] focus-visible:outline-[#fff7b0] focus-visible:outline-offset-2 ${limit === 'time' ? 'text-white [text-shadow:0_0_8px_#5fffe6]' : 'text-[#7fcfc4]'
                    }`}
                  onClick={() => {
                    setLimit('time');
                    blip(600);
                  }}
                >
                  Time Limit
                </button>
                <button
                  type="button"
                  className="appearance-none bg-transparent border-0 pl-0.5 p-0 m-0 font-[inherit] text-sm text-left text-[#7fcfc4] leading-[1.2] whitespace-nowrap opacity-40 cursor-not-allowed"
                  disabled
                  title="Score limit is not available yet"
                >
                  Score Limit
                </button>
              </div>
            </div>
            <h3 className="m-0 text-sm leading-[1.1] tracking-[0.06em] text-[#bafff4] font-bold">LIMIT VALUE</h3>
            <div className="grid grid-cols-[24px_1fr_46px] items-center gap-1.5 text-[15px] whitespace-nowrap">
              <span className={limit === 'kills' ? 'text-white [text-shadow:0_0_8px_#5fffe6]' : 'text-[#7fcfc4]'}>
                {KILLS[killIdx]}
              </span>
              <input
                className="fm-range"
                id="fm-range"
                type="range"
                min={0}
                max={rangeMax}
                step={1}
                aria-label="Limit value"
                value={rangeVal}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (limit === 'kills') setKillIdx(v);
                  else setTimeIdx(v);
                }}
              />
              <span className={limit === 'time' ? 'text-white [text-shadow:0_0_8px_#5fffe6]' : 'text-[#7fcfc4]'}>
                {TIMES_MIN[timeIdx]} Min
              </span>
            </div>
            <div className="text-[13px] leading-[1.1] text-[#a4efe3] mt-0.5">
              {limit === 'kills'
                ? `First pilot to ${KILLS[killIdx]} kills ends the match.`
                : `The match ends after ${TIMES_MIN[timeIdx]} minutes.`}
            </div>
            <div className="fm-scroll absolute right-1.5 top-3 bottom-3 w-1.5 border border-[#6fe] bg-black/20" />
          </div>
        </div>

        <div className="absolute left-0 top-0 origin-top-left will-change-transform overflow-visible" data-panel="globe" style={panelStyle('globe')}>
          <canvas ref={globeCanvasRef} className="w-full h-full block" width={140} height={140} aria-hidden="true" />
        </div>

        <div className="absolute left-0 top-0 origin-top-left will-change-transform overflow-visible" data-panel="roomsLabel" style={panelStyle('roomsLabel')}>
          <MenuLabel>Find Rooms (Global)</MenuLabel>
        </div>

        <div className="absolute left-0 top-0 origin-top-left will-change-transform overflow-visible" data-panel="rooms" style={panelStyle('rooms')}>
          <div className="holo px-2 py-1.5 text-[13px] flex flex-col gap-0.75">
            <h4 className="m-0 text-[13px] leading-none text-[#c8fff6] font-bold">Open Rooms (Global)</h4>
            <div className="fm-roomlist flex-1 overflow-auto flex flex-col gap-0.75">
              {hasRoomNote ? (
                <div className={`text-xs leading-[1.1] ${roomNoteErr ? 'text-[#ffb1a5]' : 'text-[#8fe0d4]'}`}>{roomNote}</div>
              ) : (
                rooms.map((r) => {
                  const full = r.playerCount >= r.maxPlayers;
                  return (
                    <div
                      key={r.code}
                      className="overflow-hidden flex items-center justify-between gap-1 px-1 py-0.5 bg-[#021a1e]/70 border border-[#8cfff0]/30 text-[11px] whitespace-nowrap"
                    >
                      <span className="min-w-0 overflow-hidden text-ellipsis">
                        <b className="text-[#ffe58a]">{r.code}</b> {r.hostName.slice(0, 6)} {r.mode === 'pvp' ? 'PVP' : 'COOP'}{' '}
                        {r.playerCount}/{r.maxPlayers}
                      </span>
                      <button
                        type="button"
                        disabled={full}
                        className="flex-none font-[inherit] text-xs px-1.5 h-4 border-2 border-[#9bfff0] bg-[#0d5a58] text-[#eafffb] cursor-pointer disabled:opacity-40 disabled:cursor-default"
                        onClick={() => {
                          blip();
                          leave(() => handlers.join(r.code, pilotName()));
                        }}
                      >
                        {full ? 'Full' : 'Join'}
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>

        <div className="absolute left-0 top-0 origin-top-left will-change-transform overflow-visible" data-panel="refresh" style={panelStyle('refresh')}>
          <button
            type="button"
            className="appearance-none w-full h-full font-[inherit] text-[15px] tracking-normal whitespace-nowrap text-[#e8fffb] cursor-pointer border-[3px] border-[#9bfff0] bg-[linear-gradient(160deg,rgba(20,100,98,0.8),rgba(10,60,62,0.85))] shadow-[0_0_12px_rgba(80,255,226,0.45),inset_0_0_14px_rgba(120,255,235,0.25)] hover:brightness-125 active:translate-y-0.5 disabled:opacity-50 disabled:cursor-default focus-visible:outline-[3px] focus-visible:outline-[#fff7b0] focus-visible:outline-offset-2"
            disabled={!lobby}
            onClick={() => {
              blip(560);
              setHasRoomNote(true);
              setRoomNoteErr(false);
              setRoomNote('Scanning…');
              void refreshRooms();
            }}
          >
            REFRESH LIST
          </button>
        </div>

        <div className="absolute left-0 top-0 origin-top-left will-change-transform overflow-visible" data-panel="joinLabel" style={panelStyle('joinLabel')}>
          <MenuLabel>Join with Code</MenuLabel>
        </div>

        <div className="absolute left-0 top-0 origin-top-left will-change-transform overflow-visible" data-panel="joinDisplay" style={panelStyle('joinDisplay')}>
          <div
            className={`fm-lcd relative w-full h-full flex items-center px-5.5 border-4 border-[#1c3837] bg-[linear-gradient(180deg,#0c2b30,#06171b)] shadow-[inset_0_0_22px_rgba(60,255,225,0.22)] [text-shadow:0_0_8px_rgba(100,255,230,0.6)] text-[22px] tracking-wider whitespace-nowrap overflow-hidden ${code ? 'text-[#a8fff0]' : 'text-[#6ac9bd]'
              }${codeBad ? ' bad' : ''}`}
            role="status"
            aria-live="polite"
          >
            {!code ? (
              'Enter 6-digit Code'
            ) : (
              <>
                {code.padEnd(Math.max(6, code.length), '_').split('').join(' ')}
                <span className="cur" />
              </>
            )}
          </div>
        </div>

        <div className="absolute left-0 top-0 origin-top-left will-change-transform overflow-visible" data-panel="keypad" style={panelStyle('keypad')}>
          <div className="grid grid-cols-3 auto-rows-fr gap-1.5 w-full h-full p-0.75">
            {KEYS.map((k) => (
              <button
                key={k}
                type="button"
                className={`appearance-none font-[inherit] text-[20px] text-[#e8efd8] cursor-pointer border-[3px] border-t-[#a3ac90] border-r-[#3a4034] border-b-[#3a4034] border-l-[#a3ac90] bg-[linear-gradient(180deg,#68725c,#515a47)] [text-shadow:0_2px_0_#1f241c] p-0 hover:brightness-120 active:translate-y-0.75 active:shadow-none focus-visible:outline-[3px] focus-visible:outline-[#fff7b0] focus-visible:outline-offset-2 ${downKey === k ? 'translate-y-0.75 shadow-none' : 'shadow-[0_3px_0_#1c201a]'
                  }`}
                aria-label={k === '⌫' ? 'Backspace' : k === 'CLR' ? 'Clear' : k}
                onClick={() => pressKey(k)}
              >
                {k}
              </button>
            ))}
          </div>
        </div>

        <div className="absolute left-0 top-0 origin-top-left will-change-transform overflow-visible" data-panel="enter" style={panelStyle('enter')}>
          <SlabButton className="text-[28px] drop-shadow-[0_2px_2px_rgba(0,0,0,0.8)]" onClick={submitJoin}>
            ENTER
          </SlabButton>
        </div>

        <div className="absolute left-0 top-0 origin-top-left will-change-transform overflow-visible" data-panel="offlineLabel" style={panelStyle('offlineLabel')}>
          <MenuLabel>Play Offline</MenuLabel>
        </div>

        <div className="absolute left-0 top-0 origin-top-left will-change-transform overflow-visible" data-panel="offline" style={panelStyle('offline')}>
          <SlabButton
            className="text-[27px]"
            onClick={() => {
              blip();
              leave(() => handlers.offline());
            }}
          >
            <span>TRAINING</span>
            <span>DECK</span>
            <small className="text-xs tracking-[0.14em] text-[#c3cdb0] text-shadow-none">(Offline)</small>
          </SlabButton>
        </div>

        <div
          className="absolute left-0 top-0 origin-top-left will-change-transform overflow-visible"
          data-panel="status"
          style={panelStyle('status', { visibility: statusText ? 'visible' : 'hidden' })}
        >
          <div
            className={`flex items-center w-full h-full px-2.5 text-[15px] tracking-[0.04em] bg-[#05181a]/72 border-2 whitespace-nowrap overflow-hidden text-ellipsis ${statusErr ? 'text-[#ffb1a5] border-[#a55]' : 'text-[#9fe9dc] border-[#2a6a66]'
              }`}
            role="status"
            aria-live="polite"
          >
            {statusText}
          </div>
        </div>
      </div>
      <div className="fm-fx absolute inset-0 pointer-events-none z-5" />
    </div>
  );
};
