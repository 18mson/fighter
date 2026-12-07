import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { LobbyService, RoomInfo } from '../net/lobby/LobbyService';
import type { PvpRules } from '../sim/GameMode';
import { drawPilot, SUITS } from '../ui/menu/avatar';
import { STAGE_H, STAGE_W } from '../ui/menu/layout';
import { MENU_CSS } from '../ui/menu/menuStyle';
import { HoloPanel, JetIcon } from './ui';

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

  const [statusText, setStatusText] = useState<string>(() => error || lobbyNote || '');
  const [statusErr, setStatusErr] = useState<boolean>(() => !!error);
  const [leaving, setLeaving] = useState(false);

  const overlayRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const bgRef = useRef<HTMLDivElement>(null);
  const avatarCanvasRef = useRef<HTMLCanvasElement>(null);

  const stoppedRef = useRef(false);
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

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const t = e.target as HTMLElement | null;
      if (
        t &&
        t.tagName === 'INPUT' &&
        (t as HTMLInputElement).type !== 'range' &&
        (t as HTMLInputElement).type !== 'checkbox'
      ) {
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
  }, [pressKey, submitJoin]);

  const refreshRooms = useCallback(async (): Promise<void> => {
    if (!lobby) return;
    try {
      const list = await lobby.listRooms();
      setRooms(list);
      if (list.length === 0) {
        setHasRoomNote(true);
        setRoomNoteErr(false);
        setRoomNote('No open rooms. Host one!');
      } else {
        setHasRoomNote(false);
      }
    } catch (e) {
      setRooms([]);
      setHasRoomNote(true);
      setRoomNoteErr(true);
      setRoomNote(`Lobby unavailable: ${e instanceof Error ? e.message : String(e)}`);
    }
  }, [lobby]);

  useEffect(() => {
    if (!lobby) {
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
    const stage = stageRef.current;
    const overlay = overlayRef.current;
    if (!stage || !overlay) return;

    const layout = (): void => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const scale = Math.min(vw / STAGE_W, vh / STAGE_H);
      const ox = (vw - STAGE_W * scale) / 2;
      const oy = (vh - STAGE_H * scale) / 2;
      stage.style.left = `${ox}px`;
      stage.style.top = `${oy}px`;
      stage.style.transform = `scale(${scale})`;
      const s2 = scale * 1.18;
      overlay.style.setProperty(
        '--fm-leave',
        `translate(${(STAGE_W / 2) * (scale - s2)}px,${(STAGE_H / 2) * (scale - s2)}px) scale(${s2})`
      );
    };

    const onPointer = (e: PointerEvent): void => {
      if (reduced || !bgRef.current) return;
      const nx = (e.clientX / window.innerWidth - 0.5) * 2;
      const ny = (e.clientY / window.innerHeight - 0.5) * 2;
      bgRef.current.style.transform = `scale(1.03) translate(${(-nx * 8).toFixed(1)}px, ${(-ny * 5).toFixed(1)}px)`;
    };

    window.addEventListener('resize', layout);
    if (!reduced) window.addEventListener('pointermove', onPointer);
    layout();
    return () => {
      window.removeEventListener('resize', layout);
      window.removeEventListener('pointermove', onPointer);
    };
  }, [reduced]);

  const rangeMax = (limit === 'kills' ? KILLS.length : TIMES_MIN.length) - 1;
  const rangeVal = limit === 'kills' ? killIdx : timeIdx;

  return (
    <div
      ref={overlayRef}
      className={`fm-overlay fixed inset-0 z-50 overflow-hidden text-[#d9fff8] font-bold bg-[#140e0c] select-none transition-opacity duration-360${
        leaving ? ' fm-leaving' : ''
      }`}
    >
      {/* Carrier sunset backdrop */}
      <div
        ref={bgRef}
        aria-hidden="true"
        className="absolute inset-0 bg-cover bg-center transition-transform duration-150 ease-out"
        style={{
          backgroundImage: `url(${import.meta.env.BASE_URL}menu/carrier-bg.jpg)`,
          transform: 'scale(1.03)',
        }}
      />
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-[radial-gradient(ellipse_at_50%_42%,transparent_38%,rgba(10,8,12,0.55)_100%)] pointer-events-none"
      />

      {/* Scaled 16:9 Stage matching the carrier deck layout */}
      <div
        ref={stageRef}
        className="fm-stage absolute left-0 top-0 w-[1372px] h-[784px] origin-top-left transition-transform duration-360 ease-[cubic-bezier(.5,0,.8,.4)]"
      >
        {/* Left Floating Hologram: Host Mode */}
        <div
          className="absolute left-[135px] top-[56px] w-[360px] h-[184px]"
          style={{ transform: 'perspective(900px) rotateY(15deg) rotateX(-4deg) rotateZ(1.5deg)' }}
        >
          <HoloPanel className="rounded-[6px] px-5 py-3 flex flex-col justify-between">
            <div className="text-center text-[19px] tracking-[0.06em] text-[#b4fff0] [text-shadow:0_0_8px_rgba(100,255,230,0.75)]">
              Host Match
            </div>
            <div className="flex flex-col gap-2.5 my-auto">
              <button
                type="button"
                id="fm-host-coop"
                onClick={() => {
                  blip();
                  leave(() => handlers.host('coop', pilotName()));
                }}
                className="relative flex items-center justify-center w-full h-[46px] px-8 rounded-[4px] border border-[#9bfff0]/70 bg-[#0d4f52]/55 hover:bg-[#147478]/75 hover:border-[#d4fff8] text-[22px] tracking-[0.08em] text-[#e6fffb] [text-shadow:0_0_10px_rgba(100,255,230,0.85)] cursor-pointer transition active:translate-y-0.5"
              >
                <JetIcon side="l" />
                <span>[ COOP SORTIE ]</span>
                <JetIcon side="r" />
              </button>
              <button
                type="button"
                id="fm-host-pvp"
                onClick={() => {
                  blip();
                  const r = rules();
                  leave(() => handlers.host('pvp', pilotName(), r));
                }}
                className="relative flex items-center justify-center w-full h-[46px] px-8 rounded-[4px] border border-[#9bfff0]/70 bg-[#0d4f52]/55 hover:bg-[#147478]/75 hover:border-[#d4fff8] text-[22px] tracking-[0.08em] text-[#e6fffb] [text-shadow:0_0_10px_rgba(100,255,230,0.85)] cursor-pointer transition active:translate-y-0.5"
              >
                <span>[ PVP ARENA ]</span>
              </button>
            </div>
          </HoloPanel>
        </div>

        {/* Right Floating Hologram: Match Settings Panel */}
        <div
          className="absolute right-[135px] top-[64px] w-[355px] h-[184px]"
          style={{ transform: 'perspective(900px) rotateY(-15deg) rotateX(-4deg) rotateZ(-1.5deg)' }}
        >
          <HoloPanel
            className="rounded-[6px] px-4 py-2.5 flex flex-col justify-between text-[14px]"
            role="group"
            aria-label="PvP match settings"
          >
            <div className="text-center text-[17px] tracking-[0.05em] text-[#b4fff0] [text-shadow:0_0_8px_rgba(100,255,230,0.75)]">
              Match Settings Panel
            </div>

            <div className="flex items-center justify-between">
              <span className="tracking-[0.06em] text-[#bafff4]">TEAM MODE</span>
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

            <div className="flex items-center justify-between gap-2">
              <span className="tracking-[0.06em] text-[#bafff4] whitespace-nowrap">END CONDITION</span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setLimit('kills');
                    blip(480);
                  }}
                  className={`px-2 py-0.5 rounded border text-[13px] cursor-pointer transition ${
                    limit === 'kills'
                      ? 'border-[#9bfff0] bg-[#147478]/70 text-white [text-shadow:0_0_8px_#5fffe6]'
                      : 'border-[#5fb8ad]/40 bg-[#082c30]/60 text-[#7fcfc4]'
                  }`}
                >
                  Kill Limit
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setLimit('time');
                    blip(600);
                  }}
                  className={`px-2 py-0.5 rounded border text-[13px] cursor-pointer transition ${
                    limit === 'time'
                      ? 'border-[#9bfff0] bg-[#147478]/70 text-white [text-shadow:0_0_8px_#5fffe6]'
                      : 'border-[#5fb8ad]/40 bg-[#082c30]/60 text-[#7fcfc4]'
                  }`}
                >
                  Time Limit
                </button>
              </div>
            </div>

            <div className="grid grid-cols-[auto_1fr_auto] items-center gap-2">
              <span className="tracking-[0.06em] text-[#bafff4]">LIMIT VALUE</span>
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
              <span className="text-[14px] text-white [text-shadow:0_0_8px_#5fffe6] whitespace-nowrap">
                {limit === 'kills' ? `${KILLS[killIdx]} Kills` : `${TIMES_MIN[timeIdx]} Min`}
              </span>
            </div>

            <div className="text-[12px] leading-tight text-[#a4efe3]">
              {limit === 'kills'
                ? `First pilot to ${KILLS[killIdx]} kills ends the match.`
                : `The match ends after ${TIMES_MIN[timeIdx]} minutes.`}
            </div>
          </HoloPanel>
        </div>

        {/* Center Horizon Hologram: Open Rooms */}
        <div className="absolute left-1/2 top-[248px] -translate-x-1/2 w-[310px] h-[118px]">
          <HoloPanel className="rounded-[5px] px-2.5 py-2 flex flex-col gap-1.5 text-[12px]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[13px] tracking-[0.05em] text-[#c8fff6]">Open Rooms (Global)</span>
              <button
                type="button"
                disabled={!lobby}
                onClick={() => {
                  blip(560);
                  setHasRoomNote(true);
                  setRoomNoteErr(false);
                  setRoomNote('Scanning…');
                  void refreshRooms();
                }}
                className="px-2 py-0.5 rounded border border-[#9bfff0]/80 bg-[#0d5a58]/80 hover:brightness-125 text-[11px] text-[#eafffb] cursor-pointer disabled:opacity-45 disabled:cursor-default"
              >
                REFRESH
              </button>
            </div>
            <div className="fm-roomlist flex-1 overflow-auto flex flex-col gap-1">
              {hasRoomNote ? (
                <div className={`text-[12px] ${roomNoteErr ? 'text-[#ffb1a5]' : 'text-[#8fe0d4]'}`}>{roomNote}</div>
              ) : (
                rooms.map((r) => {
                  const full = r.playerCount >= r.maxPlayers;
                  return (
                    <div
                      key={r.code}
                      className="flex items-center justify-between gap-1 px-1.5 py-0.5 bg-[#021a1e]/75 border border-[#8cfff0]/35 text-[11px] whitespace-nowrap"
                    >
                      <span className="min-w-0 overflow-hidden text-ellipsis">
                        <b className="text-[#ffe58a]">{r.code}</b> {r.hostName.slice(0, 6)}{' '}
                        {r.mode === 'pvp' ? 'PVP' : 'COOP'} {r.playerCount}/{r.maxPlayers}
                      </span>
                      <button
                        type="button"
                        disabled={full}
                        onClick={() => {
                          blip();
                          leave(() => handlers.join(r.code, pilotName()));
                        }}
                        className="flex-none px-1.5 h-4 border border-[#9bfff0] bg-[#0d5a58] text-[#eafffb] text-[11px] cursor-pointer disabled:opacity-40"
                      >
                        {full ? 'Full' : 'Join'}
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </HoloPanel>
        </div>

        {/* Right Deck Console: Offline Training */}
        <div
          className="absolute right-[26px] top-[312px] w-[262px] h-[64px]"
          style={{ transform: 'perspective(800px) rotateY(-18deg) rotateX(6deg) rotateZ(2deg)' }}
        >
          <button
            type="button"
            id="fm-offline"
            onClick={() => {
              blip();
              leave(() => handlers.offline());
            }}
            className="w-full h-full rounded-[5px] border-2 border-[#7ef7e4] bg-[linear-gradient(170deg,rgba(12,68,72,0.88),rgba(6,34,38,0.92))] shadow-[0_0_16px_rgba(80,255,226,0.45),0_8px_14px_rgba(0,0,0,0.65)] hover:brightness-120 active:translate-y-0.5 text-[18px] tracking-[0.06em] text-[#c8fff6] [text-shadow:0_0_8px_rgba(100,255,230,0.8)] cursor-pointer transition"
          >
            [ TRAINING DECK (OFFLINE) ]
          </button>
        </div>

        {/* Foreground Bottom-Center Flight Deck Console */}
        <div className="absolute left-1/2 bottom-[22px] -translate-x-1/2 w-[740px] h-[252px] rounded-t-[14px] rounded-b-[6px] border-4 border-t-[#696864] border-x-[#42423f] border-b-[#222220] bg-[linear-gradient(180deg,#3b3c39_0%,#252624_100%)] shadow-[0_-4px_24px_rgba(0,0,0,0.75),inset_0_2px_0_rgba(255,255,255,0.16)] p-3 flex flex-col gap-2.5">
          {/* Top CRT Banner */}
          <div className="h-[46px] rounded-[4px] border-2 border-[#163638] bg-[linear-gradient(180deg,#0b2b2f,#06191d)] shadow-[inset_0_0_18px_rgba(80,255,226,0.22)] flex items-center justify-center">
            <span className="text-[28px] tracking-[0.08em] text-[#8efdf0] [text-shadow:0_0_12px_rgba(100,255,230,0.8)]">
              FIGHTER: MULTIPLAYER OPERATIONS
            </span>
          </div>

          {/* Lower Console Split: Pilot Profile (Left) + Join with Code (Right) */}
          <div className="flex-1 grid grid-cols-[1.08fr_1fr] gap-3 min-h-0">
            {/* Left: Pilot Avatar + Callsign */}
            <div className="fm-screen rounded-[8px] p-2.5 flex items-center gap-3">
              <button
                type="button"
                className="fm-avatar w-[112px] h-[112px] shrink-0 rounded border-2 border-[#2a7d78] bg-[#041b20]/85 p-1 cursor-pointer hover:border-[#9bfff0]"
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
              <div className="flex-1 flex flex-col gap-2 min-w-0 z-10">
                <span className="text-[13px] tracking-[0.06em] text-[#8fe8dc]">PILOT CALLSIGN</span>
                <label className="flex items-center h-9 px-2.5 bg-[#02181c]/95 border-2 border-[#2e8f89] text-[#e9fffb] focus-within:border-[#c8fff6] focus-within:shadow-[0_0_8px_rgba(120,255,235,0.6)]">
                  <input
                    id="fm-name"
                    maxLength={16}
                    autoComplete="nickname"
                    aria-label="Pilot callsign"
                    className="w-full bg-transparent border-0 outline-none text-[#e9fffb] font-[inherit] text-[18px] caret-[#9bfff0]"
                    value={name}
                    onChange={(e) => {
                      setName(e.target.value);
                      storage.set(NAME_KEY, e.target.value);
                    }}
                  />
                </label>
                {statusText && (
                  <div
                    className={`text-[12px] leading-tight truncate ${
                      statusErr ? 'text-[#ffb1a5]' : 'text-[#8fe0d4]'
                    }`}
                    role="status"
                    aria-live="polite"
                  >
                    {statusText}
                  </div>
                )}
              </div>
            </div>

            {/* Right: Join with Code + Keypad + 3D ENTER */}
            <div className="rounded-[8px] border-2 border-[#1b2c2c] bg-[#121c1d]/90 p-2 flex flex-col gap-1.5 min-h-0">
              <div className="text-center text-[15px] tracking-[0.06em] text-[#a6fff0] leading-none">
                Join with Code
              </div>
              <div className="flex-1 grid grid-cols-[126px_1fr] gap-2 min-h-0">
                {/* Keypad */}
                <div className="grid grid-cols-3 auto-rows-fr gap-1">
                  {KEYS.map((k) => (
                    <button
                      key={k}
                      type="button"
                      className={`appearance-none font-[inherit] text-[16px] text-[#e8efd8] cursor-pointer border-2 border-t-[#a3ac90] border-r-[#3a4034] border-b-[#3a4034] border-l-[#a3ac90] bg-[linear-gradient(180deg,#68725c,#515a47)] [text-shadow:0_1px_0_#1f241c] p-0 hover:brightness-120 active:translate-y-0.5 active:shadow-none focus-visible:outline-2 focus-visible:outline-[#fff7b0] ${
                        downKey === k ? 'translate-y-0.5 shadow-none' : 'shadow-[0_2px_0_#1c201a]'
                      }`}
                      aria-label={k === '⌫' ? 'Backspace' : k === 'CLR' ? 'Clear' : k}
                      onClick={() => pressKey(k)}
                    >
                      {k}
                    </button>
                  ))}
                </div>

                {/* LCD Code Display + 3D Volumetric ENTER / JOIN */}
                <div className="flex flex-col gap-2 min-h-0">
                  <div
                    className={`fm-lcd h-[36px] flex items-center px-2.5 border-2 border-[#1c3837] bg-[linear-gradient(180deg,#0c2b30,#06171b)] shadow-[inset_0_0_16px_rgba(60,255,225,0.22)] [text-shadow:0_0_8px_rgba(100,255,230,0.6)] text-[16px] tracking-wider whitespace-nowrap overflow-hidden ${
                      code ? 'text-[#a8fff0]' : 'text-[#6ac9bd]'
                    }${codeBad ? ' bad' : ''}`}
                    role="status"
                    aria-live="polite"
                  >
                    {!code ? (
                      'Enter Code'
                    ) : (
                      <>
                        {code.padEnd(Math.max(6, code.length), '_').split('').join(' ')}
                        <span className="cur" />
                      </>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={submitJoin}
                    className="group appearance-none relative flex-1 w-full p-0 bg-transparent border-0 cursor-pointer focus-visible:outline-[3px] focus-visible:outline-[#fff7b0] focus-visible:outline-offset-2"
                  >
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-0 bottom-[-2px] top-[8px] rounded-[6px] bg-[#2a2421] border-2 border-t-[#6f7468] border-r-[#3a3632] border-b-[#191513] border-l-[#5a5e54] shadow-[0_6px_12px_rgba(0,0,0,0.75)]"
                    />
                    <span className="relative flex flex-col items-center justify-center w-full h-full -translate-y-[8px] rounded-[5px] font-[inherit] text-[20px] leading-[1.05] tracking-[0.06em] text-[#f3f7ea] [text-shadow:0_2px_0_#191d16] border-2 border-t-[#96a084] border-r-[#3a4033] border-b-[#232820] border-l-[#6f7861] bg-[linear-gradient(180deg,#59624e_0%,#424a3a_100%)] shadow-[0_10px_0_#191d16,0_12px_8px_rgba(0,0,0,0.65),inset_0_2px_0_rgba(255,255,255,0.2)] transition-[transform,filter,box-shadow] duration-75 group-hover:brightness-[1.14] group-active:-translate-y-[2px] group-active:shadow-[0_4px_0_#191d16,0_6px_5px_rgba(0,0,0,0.6),inset_0_2px_0_rgba(255,255,255,0.14)]">
                      <span>ENTER /</span>
                      <span>JOIN</span>
                    </span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* CRT scanline overlay */}
      <div className="fm-fx absolute inset-0 pointer-events-none z-[5]" />
    </div>
  );
};
