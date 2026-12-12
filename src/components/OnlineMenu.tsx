import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { LobbyService, RoomInfo } from '../net/lobby/LobbyService';
import type { PvpRules } from '../sim/GameMode';
import { drawPilot, SUITS } from '../ui/menu/avatar';
import { STAGE_H, STAGE_W } from '../ui/menu/layout';
import { MENU_CSS } from '../ui/menu/menuStyle';
import { ControlsPanel } from './ControlsPanel';
import { useCharacterStore } from '../store/characterStore';
import { loadSettings, saveSettings } from '../ui/SettingsPanel';
import type { AllBindings } from '../core/KeyBindings';
import { dailySeedForDate, parseRunSeedInput } from '../core/runSeed';
import { useMenuGamepadNav } from '../ui/menu/useMenuGamepadNav';

export interface OnlineMenuHandlers {
  offline(): void;
  offlineWithSeed?(seed: number): void;
  daily?(): void;
  training(): void;
  practice(): void;
  host(kind: 'coop' | 'pvp', name: string, pvpRules?: PvpRules): void;
  join(code: string, name: string): void;
  character(): void;
}

interface OnlineMenuProps {
  handlers: OnlineMenuHandlers;
  error?: string;
  lobby?: LobbyService;
  lobbyNote?: string;
  bindings?: AllBindings;
  onBindingsChange?: (next: AllBindings) => void;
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

/** Pixel mech-head icon, shown on the character button when the Mech Trooper is selected. */
const MechIcon: React.FC<{ className?: string }> = ({ className = '' }) => (
  <svg
    className={`shrink-0 ${className}`}
    viewBox="0 0 20 20"
    fill="currentColor"
    shapeRendering="crispEdges"
    aria-hidden="true"
  >
    <path
      fillRule="evenodd"
      d="M9 0h2v3h2l3 2v8l-2 3H6l-2-3V5l3-2h2V0zM6 8h8v3H6V8zM4 17h4v2H4v-2zM12 17h4v2h-4v-2z"
    />
  </svg>
);

/**
 * Icon-only character pick button shown under the pilot name. The icon matches
 * the selected character (jet for Pilot, mech head for Mech Trooper) with a
 * lock badge while the mech is still locked; the full state stays in the
 * accessible label and tooltip.
 */
const CharacterButton: React.FC<{
  mech: boolean;
  locked: boolean;
  label: string;
  onSelect(): void;
  className?: string;
  id?: string;
}> = ({ mech, locked, label, onSelect, className = '', id }) => (
  <button
    type="button"
    id={id}
    onClick={onSelect}
    aria-label={label}
    title={label}
    className={`relative cursor-pointer transition active:translate-y-0.5 focus-visible:outline-3 focus-visible:outline-[#fff7b0] ${className}`}
  >
    {mech ? <MechIcon className="h-5 w-5" /> : <TinyJet className="h-4 w-6" />}
    {locked && (
      <svg
        className="absolute -top-1 -right-1 h-3 w-2.5 text-amber-300"
        viewBox="0 0 10 12"
        aria-hidden="true"
      >
        <path d="M3 5V3.2a2 2 0 014 0V5" fill="none" stroke="currentColor" strokeWidth="1.6" />
        <rect x="1.5" y="5" width="7" height="6" fill="currentColor" shapeRendering="crispEdges" />
      </svg>
    )}
  </button>
);

const TinyJet: React.FC<{ flip?: boolean; className?: string }> = ({ flip = false, className = '' }) => (
  <svg
    className={`w-5 h-3.5 shrink-0 ${flip ? '-scale-x-100' : ''} ${className}`}
    viewBox="0 0 34 20"
    fill="currentColor"
    shapeRendering="crispEdges"
  >
    <path
      d="M1 10h8l5-8h3l-2 8h4l6-3h3l-3 5 3 5h-3l-6-3h-4l2 8h-3l-5-8H1z"
      transform="scale(1 .86) translate(0 .8)"
    />
  </svg>
);

export const OnlineMenu: React.FC<OnlineMenuProps> = ({
  handlers,
  error = '',
  lobby,
  lobbyNote = '',
  bindings: bindingsProp,
  onBindingsChange,
}) => {
  const [controlsOpen, setControlsOpen] = useState(false);
  const [internalBindings, setInternalBindings] = useState<AllBindings>(() => {
    if (bindingsProp) return bindingsProp;
    const s = loadSettings();
    return { keyboard: s.keyBindings, gamepad: s.gamepadBindings };
  });
  useEffect(() => {
    if (bindingsProp) setInternalBindings(bindingsProp);
  }, [bindingsProp]);
  const handleBindingsChange = (next: AllBindings): void => {
    setInternalBindings(next);
    const s = loadSettings();
    s.keyBindings = next.keyboard;
    s.gamepadBindings = next.gamepad;
    saveSettings(s);
    onBindingsChange?.(next);
  };
  const reduced = useMemo(
    () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    []
  );
  const character = useCharacterStore((s) => s.character);
  const mechUnlocked = useCharacterStore((s) => s.mechUnlocked);
  const characterButtonLabel = `Change character (current: ${character === 'mech-trooper' ? 'Mech Trooper' : 'Pilot'}${mechUnlocked ? '' : ', mech locked'})`;
  const openCharacter = (): void => {
    blip(660);
    leave(() => handlers.character());
  };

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
  const [seedText, setSeedText] = useState('');
  const [seedBad, setSeedBad] = useState(false);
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
  const mobileAvatarCanvasRef = useRef<HTMLCanvasElement>(null);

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
    const suitSpec = SUITS[suit];
    if (!suitSpec) return;
    if (avatarCanvasRef.current) drawPilot(avatarCanvasRef.current, suitSpec);
    if (mobileAvatarCanvasRef.current) drawPilot(mobileAvatarCanvasRef.current, suitSpec);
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

  const submitSeedRun = useCallback((): void => {
    const seed = parseRunSeedInput(seedText);
    if (seed === null) {
      setSeedBad(true);
      return;
    }
    setSeedBad(false);
    blip();
    leave(() => (handlers.offlineWithSeed ? handlers.offlineWithSeed(seed) : handlers.offline()));
  }, [handlers, leave, seedText]);

  const submitDailyRun = useCallback((): void => {
    blip(620);
    leave(() =>
      handlers.daily
        ? handlers.daily()
        : handlers.offlineWithSeed
          ? handlers.offlineWithSeed(dailySeedForDate())
          : handlers.offline()
    );
  }, [handlers, leave]);

  // Controller navigation for the whole menu (D-Pad/stick + A/B). While the
  // controls panel is open only B (close) is honored so remap capture is safe.
  useMenuGamepadNav(overlayRef, {
    modalOpen: controlsOpen,
    onBack: () => {
      if (controlsOpen) setControlsOpen(false);
    },
  });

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
        (t.tagName === 'SELECT' ||
          (t.tagName === 'INPUT' &&
            (t as HTMLInputElement).type !== 'range' &&
            (t as HTMLInputElement).type !== 'checkbox'))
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
        setRoomNote('No open rooms.');
      } else {
        setHasRoomNote(false);
      }
    } catch (e) {
      setRooms([]);
      setHasRoomNote(true);
      setRoomNoteErr(true);
      setRoomNote(`Lobby offline`);
    }
  }, [lobby]);

  useEffect(() => {
    if (!lobby) {
      setRooms([]);
      setHasRoomNote(true);
      setRoomNoteErr(false);
      setRoomNote('Use room code');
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
      bgRef.current.style.transform = `scale(1.03) translate(${(-nx * 7).toFixed(1)}px, ${(-ny * 4).toFixed(1)}px)`;
    };

    window.addEventListener('resize', layout);
    if (!reduced) window.addEventListener('pointermove', onPointer);
    layout();
    return () => {
      window.removeEventListener('resize', layout);
      window.removeEventListener('pointermove', onPointer);
    };
  }, [reduced]);

  const cycleKillLimit = (): void => {
    setLimit('kills');
    setKillIdx((i) => (i + 1) % KILLS.length);
    blip(540);
  };

  const cycleTimeLimit = (): void => {
    setLimit('time');
    setTimeIdx((i) => (i + 1) % TIMES_MIN.length);
    blip(620);
  };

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
        className="absolute inset-0 bg-[radial-gradient(ellipse_at_50%_40%,transparent_42%,rgba(10,6,8,0.52)_100%)] pointer-events-none"
      />

      {/* Scaled 16:9 Stage (Desktop / Tablet Landscape) */}
      <div
        ref={stageRef}
        className="fm-stage hidden md:block absolute left-0 top-0 w-343 h-196 origin-top-left transition-transform duration-360 ease-[cubic-bezier(.5,0,.8,.4)]"
      >
        {/* Left Floating Glass Hologram + Projection Beam */}
        <div className="absolute left-36 top-12 w-98">
          {/* Hologram light-cone projection underneath */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute left-1/2 -bottom-14 -translate-x-1/2 w-64 h-16 bg-[radial-gradient(ellipse_at_50%_0%,rgba(120,245,255,0.28),transparent_72%)] blur-xs"
          />
          <div
            className="relative w-full h-44 rounded-md border-2 border-[#b8f7ff]/75 bg-[linear-gradient(155deg,rgba(150,225,245,0.22),rgba(70,150,180,0.16))] backdrop-blur-[2px] shadow-[0_0_22px_rgba(110,235,255,0.35),inset_0_0_20px_rgba(200,250,255,0.18)] px-3.5 py-3 flex flex-col justify-between"
            style={{ transform: 'perspective(850px) rotateY(14deg) rotateX(-3deg) rotateZ(1.5deg)' }}
          >
            <div className="text-center text-[19px] tracking-wider text-[#f0ffff] [text-shadow:0_0_8px_rgba(140,245,255,0.85)]">
              Press Start 2P
            </div>

            <div className="flex flex-col items-center gap-2 my-auto">
              <button
                type="button"
                id="fm-host-coop"
                onClick={() => {
                  blip();
                  leave(() => handlers.host('coop', pilotName()));
                }}
                className="w-full min-h-11 px-2.5 rounded-sm border border-[#c6faff]/80 bg-[#7be8ff]/12 hover:bg-[#9ef0ff]/28 hover:border-white flex items-center justify-center gap-1.5 text-[19px] tracking-wider whitespace-nowrap text-[#f2ffff] [text-shadow:0_0_10px_rgba(130,245,255,0.9)] cursor-pointer transition active:translate-y-0.5"
              >
                <span className="flex items-center gap-0.5 shrink-0 text-[#c8f9ff]">
                  <TinyJet className="w-4 h-3" />
                  <TinyJet className="w-3 h-2.5 opacity-80" />
                </span>
                <span>[ COOP SORTIE ]</span>
                <span className="flex items-center gap-0.5 shrink-0 text-[#c8f9ff]">
                  <TinyJet flip className="w-3 h-2.5 opacity-80" />
                  <TinyJet flip className="w-4 h-3" />
                </span>
              </button>

              <button
                type="button"
                id="fm-host-pvp"
                onClick={() => {
                  blip();
                  const r = rules();
                  leave(() => handlers.host('pvp', pilotName(), r));
                }}
                className="w-full min-h-11 px-3 rounded-sm border border-transparent hover:border-[#c6faff]/70 hover:bg-[#8beeff]/18 flex items-center justify-center text-[20px] tracking-wider whitespace-nowrap text-[#e8ffff] [text-shadow:0_0_10px_rgba(130,245,255,0.85)] cursor-pointer transition active:translate-y-0.5"
              >
                <span>[ PVP ARENA ]</span>
              </button>
            </div>
          </div>
        </div>

        {/* Center Distant Horizon Hologram (Open Rooms) */}
        <div className="absolute left-1/2 top-33 -translate-x-1/2 w-56">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute left-1/2 -bottom-6 -translate-x-1/2 w-36 h-8 bg-[radial-gradient(ellipse_at_50%_0%,rgba(255,220,170,0.35),transparent_72%)] blur-xs"
          />
          <div className="rounded-sm border border-[#d4f6ff]/70 bg-[linear-gradient(180deg,rgba(255,240,220,0.22),rgba(120,195,215,0.18))] backdrop-blur-[1px] shadow-[0_0_14px_rgba(255,225,180,0.35)] px-2 py-1.5 flex flex-col gap-1 text-[10px]">
            <div className="flex items-center justify-between gap-1 border-b border-white/25 pb-0.5">
              <span className="tracking-wider text-[#fff8ee] [text-shadow:0_0_6px_rgba(255,240,200,0.8)]">
                OPEN ROOMS
              </span>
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
                className="px-1.5 py-px rounded-xs border border-white/50 bg-black/25 hover:bg-white/20 text-[9px] text-white cursor-pointer disabled:opacity-45"
              >
                SYNC
              </button>
            </div>
            <div className="fm-roomlist max-h-14 overflow-auto flex flex-col gap-0.5">
              {hasRoomNote ? (
                <div className={`text-[10px] text-center ${roomNoteErr ? 'text-[#ffd0c7]' : 'text-[#f2ffff]'}`}>
                  {roomNote}
                </div>
              ) : (
                rooms.map((r) => {
                  const full = r.playerCount >= r.maxPlayers;
                  return (
                    <div
                      key={r.code}
                      className="flex items-center justify-between gap-1 px-1 py-px bg-black/35 border border-white/25 text-[10px] whitespace-nowrap"
                    >
                      <span className="min-w-0 truncate">
                        <b className="text-[#ffe58a]">{r.code}</b> {r.mode.toUpperCase()} {r.playerCount}/{r.maxPlayers}
                      </span>
                      <button
                        type="button"
                        disabled={full}
                        onClick={() => {
                          blip();
                          leave(() => handlers.join(r.code, pilotName()));
                        }}
                        className="px-1 bg-[#0d5a58] border border-[#9bfff0] text-white text-[9px] cursor-pointer disabled:opacity-40"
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

        {/* Right Floating Glass Hologram: Match Settings Panel + Projection Beam */}
        <div className="absolute right-40 top-14 w-86">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute left-1/2 -bottom-14 -translate-x-1/2 w-56 h-16 bg-[radial-gradient(ellipse_at_50%_0%,rgba(120,245,255,0.28),transparent_72%)] blur-xs"
          />
          <div
            className="relative w-full h-43 rounded-md border-2 border-[#b8f7ff]/75 bg-[linear-gradient(155deg,rgba(150,225,245,0.2),rgba(70,150,180,0.14))] backdrop-blur-[2px] shadow-[0_0_22px_rgba(110,235,255,0.35),inset_0_0_20px_rgba(200,250,255,0.18)] px-4 py-2.5 flex flex-col justify-between text-xs"
            style={{ transform: 'perspective(850px) rotateY(-14deg) rotateX(-3deg) rotateZ(-1.5deg)' }}
            role="group"
            aria-label="PvP match settings"
          >
            <div className="text-center text-[17px] tracking-wider text-[#f0ffff] [text-shadow:0_0_8px_rgba(140,245,255,0.85)]">
              Match Settings Panel
            </div>

            <div className="grid grid-cols-[108px_1fr] items-center gap-y-2 gap-x-2">
              <span className="tracking-wider text-[#e8ffff] [text-shadow:0_0_6px_rgba(140,245,255,0.7)]">
                TEAM MODE
              </span>
              <div className="flex items-center">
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

              <span className="tracking-wider text-[#e8ffff] [text-shadow:0_0_6px_rgba(140,245,255,0.7)]">
                END CONDITION
              </span>
              <select
                aria-label="End condition"
                value={limit}
                onChange={(e) => {
                  const val = e.target.value === 'time' ? 'time' : 'kills';
                  setLimit(val);
                  blip(val === 'kills' ? 480 : 600);
                }}
                className="w-full h-6 px-2 rounded-xs border border-[#c6faff]/75 bg-[#092730]/65 text-[#f2ffff] font-[inherit] text-[13px] outline-none cursor-pointer"
              >
                <option value="kills" className="bg-[#092730] text-white">
                  Kill Limit
                </option>
                <option value="time" className="bg-[#092730] text-white">
                  Time Limit
                </option>
              </select>

              <span className="tracking-wider text-[#e8ffff] [text-shadow:0_0_6px_rgba(140,245,255,0.7)]">
                LIMIT VALUE
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={cycleKillLimit}
                  title="Click to cycle kill limit"
                  className={`flex-1 h-6 px-2 rounded-xs border text-left text-[13px] cursor-pointer transition ${
                    limit === 'kills'
                      ? 'border-[#d6fbff] bg-[#145566]/75 text-white [text-shadow:0_0_8px_#7ef7ff]'
                      : 'border-[#9adce8]/45 bg-[#092730]/50 text-[#a5dbe6]'
                  }`}
                >
                  {KILLS[killIdx]}
                </button>
                <span className="text-[#c8f7ff]">-</span>
                <button
                  type="button"
                  onClick={cycleTimeLimit}
                  title="Click to cycle time limit"
                  className={`flex-1 h-6 px-2 rounded-xs border text-left text-[13px] cursor-pointer transition ${
                    limit === 'time'
                      ? 'border-[#d6fbff] bg-[#145566]/75 text-white [text-shadow:0_0_8px_#7ef7ff]'
                      : 'border-[#9adce8]/45 bg-[#092730]/50 text-[#a5dbe6]'
                  }`}
                >
                  {TIMES_MIN[timeIdx]} Min
                </button>
              </div>
            </div>

            <div className="text-center text-[11px] text-[#e0fbff]/90 [text-shadow:0_0_6px_rgba(120,240,255,0.6)]">
              {limit === 'kills'
                ? `First pilot to ${KILLS[killIdx]} kills ends the match.`
                : `The match ends after ${TIMES_MIN[timeIdx]} minutes.`}
            </div>
          </div>
        </div>

        {/* Center Floating Glass Hologram: SOLO / CAMPAIGN / PRACTICE */}
        <div className="absolute left-1/2 top-54 -translate-x-1/2 w-72">
          {/* Hologram light-cone projection underneath */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute left-1/2 -bottom-10 -translate-x-1/2 w-56 h-12 bg-[radial-gradient(ellipse_at_50%_0%,rgba(120,245,255,0.3),transparent_72%)] blur-xs"
          />
          <div className="relative w-full rounded-md border-2 border-[#b8f7ff]/75 bg-[linear-gradient(155deg,rgba(150,225,245,0.22),rgba(70,150,180,0.16))] backdrop-blur-[2px] shadow-[0_0_22px_rgba(110,235,255,0.35),inset_0_0_20px_rgba(200,250,255,0.18)] px-3 py-2.5 flex flex-col gap-1.5">
            <div className="text-center text-xs tracking-[0.18em] text-[#f0ffff]/90 [text-shadow:0_0_8px_rgba(140,245,255,0.8)] pb-0.5 border-b border-white/20">
              SOLO SORTIE
            </div>
            <button
              type="button"
              id="fm-training"
              onClick={() => {
                blip(620);
                leave(() => handlers.training());
              }}
              className="w-full min-h-9 px-2.5 rounded-sm border border-[#6ee7b7]/80 bg-[#34d399]/16 hover:bg-[#34d399]/30 hover:border-white flex items-center justify-center text-sm tracking-wider whitespace-nowrap text-[#d1fae5] [text-shadow:0_0_10px_rgba(52,211,153,0.9)] cursor-pointer transition active:translate-y-0.5 focus-visible:outline-3 focus-visible:outline-[#fff7b0]"
            >
              <span>[ CAMPAIGN ]</span>
            </button>
            <button
              type="button"
              id="fm-offline"
              onClick={() => {
                blip();
                leave(() => handlers.offline());
              }}
              className="w-full min-h-9 px-2.5 rounded-sm border border-[#c6faff]/80 bg-[#7be8ff]/12 hover:bg-[#9ef0ff]/28 hover:border-white flex items-center justify-center text-sm tracking-wider whitespace-nowrap text-[#f2ffff] [text-shadow:0_0_10px_rgba(130,245,255,0.9)] cursor-pointer transition active:translate-y-0.5 focus-visible:outline-3 focus-visible:outline-[#fff7b0]"
            >
              <span>[ HARDCORE ]</span>
            </button>
            <div className="flex flex-col gap-1">
              <div className="flex gap-1">
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={10}
                  placeholder="RUN SEED"
                  aria-label="Run seed"
                  value={seedText}
                  onChange={(e) => {
                    setSeedBad(false);
                    setSeedText(e.target.value.replace(/[^0-9]/g, ''));
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') submitSeedRun();
                  }}
                  className={`flex-1 min-w-0 min-h-9 px-2.5 rounded-sm border bg-[#04181c]/95 font-[inherit] text-sm tracking-widest text-[#c2fff6] outline-none ${
                    seedBad ? 'border-[#ff8e7e]' : 'border-cyan-300/60'
                  }`}
                />
                <button
                  type="button"
                  onClick={submitSeedRun}
                  className="min-h-9 px-3 rounded-sm border border-cyan-300/70 bg-cyan-400/14 hover:bg-cyan-300/30 text-sm tracking-wider text-[#d1fae5] cursor-pointer active:translate-y-0.5"
                >
                  GO
                </button>
              </div>
              <button
                type="button"
                onClick={submitDailyRun}
                className="w-full min-h-8 px-2.5 rounded-sm border border-amber-300/70 bg-amber-400/12 hover:bg-amber-300/25 flex items-center justify-center text-xs tracking-wider text-amber-100 cursor-pointer active:translate-y-0.5"
              >
                <span>[ DAILY RUN ] · TODAY {dailySeedForDate()}</span>
              </button>
              {seedBad && <div className="text-[11px] text-[#ffb1a5]">Enter a numeric seed (0–4294967295).</div>}
            </div>
            <button
              type="button"
              id="fm-practice"
              onClick={() => {
                blip(720);
                leave(() => handlers.practice());
              }}
              className="w-full min-h-8 px-2.5 rounded-sm border border-[#fde68a]/70 bg-[#fbbf24]/14 hover:bg-[#fbbf24]/28 hover:border-white flex items-center justify-center text-xs tracking-wider whitespace-nowrap text-[#fef3c7] [text-shadow:0_0_8px_rgba(251,191,36,0.8)] cursor-pointer transition active:translate-y-0.5 focus-visible:outline-3 focus-visible:outline-[#fff7b0]"
            >
              <span>[ PRACTICE ]</span>
            </button>
            <button
              type="button"
              id="fm-controls"
              onClick={() => {
                blip(540);
                setControlsOpen(true);
              }}
              className="w-full min-h-8 px-2.5 rounded-sm border border-cyan-300/70 bg-cyan-400/14 hover:bg-cyan-300/30 hover:border-white flex items-center justify-center text-xs tracking-wider whitespace-nowrap text-cyan-100 cursor-pointer transition active:translate-y-0.5 focus-visible:outline-3 focus-visible:outline-[#fff7b0]"
            >
              <span>[ CONTROLS ]</span>
            </button>
          </div>
        </div>

        {/* Left & Right Lower Cockpit Dashboard Side Rails */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute left-0 bottom-0 w-72 h-36 border-t-4 border-[#3c3834] bg-linear-to-b from-[#292624] to-[#151312] shadow-[inset_0_2px_0_rgba(255,255,255,0.08)]"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute right-0 bottom-0 w-72 h-36 border-t-4 border-[#3c3834] bg-linear-to-b from-[#292624] to-[#151312] shadow-[inset_0_2px_0_rgba(255,255,255,0.08)]"
        />

        {/* Foreground Bottom-Center Angled Console */}
        <div
          className="absolute left-1/2 -bottom-2 -translate-x-1/2 w-196 h-74"
          style={{ transform: 'perspective(780px) rotateX(10deg)', transformOrigin: '50% 100%' }}
        >
          <div className="w-full h-full rounded-t-xl border-4 border-t-[#63605b] border-x-[#3e3b37] border-b-[#191817] bg-linear-to-b from-[#3b3936] via-[#2a2927] to-[#1c1b1a] shadow-[0_-8px_30px_rgba(0,0,0,0.85),inset_0_2px_0_rgba(255,255,255,0.14)] px-4 pt-3 pb-2 flex flex-col gap-2">
            {/* Unified Recessed CRT Screen */}
            <div className="flex-1 rounded-md border-4 border-t-[#141717] border-x-[#1c2020] border-b-[#2c3131] bg-linear-to-b from-[#081b1e] to-[#051114] shadow-[inset_0_0_26px_rgba(40,220,210,0.16)] px-4 py-2.5 flex flex-col gap-2.5 min-h-0">
              {/* Top Console Title */}
              <div className="text-center text-[29px] leading-none tracking-[0.09em] text-[#7df9ef] [text-shadow:0_0_12px_rgba(100,255,235,0.85)]">
                FIGHTER: MULTIPLAYER OPERATIONS
              </div>

              {/* Lower Split: Pilot Box (Left) + Join with Code (Right) */}
              <div className="flex-1 grid grid-cols-[1.06fr_1fr] gap-4 min-h-0 items-center">
                {/* Left: Recessed Pilot Screen Frame */}
                <div className="fm-screen h-full rounded-sm border-3 border-[#1c3234] p-2.5 flex items-center gap-3">
                  <button
                    type="button"
                    className="fm-avatar w-29 h-29 shrink-0 rounded-xs border-2 border-[#2a6f6c] bg-[#04181c]/90 p-0.5 cursor-pointer hover:border-[#9bfff0]"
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
                  <div className="flex-1 flex flex-col gap-1.5 min-w-0 z-10">
                    <label className="flex items-center h-9 px-2.5 bg-[#031619]/95 border-2 border-[#4dc8bf] text-[#e9fffb] focus-within:border-[#c8fff6] focus-within:shadow-[0_0_10px_rgba(120,255,235,0.65)]">
                      <input
                        id="fm-name"
                        maxLength={16}
                        autoComplete="nickname"
                        aria-label="Pilot callsign"
                        className="w-full bg-transparent border-0 outline-none text-[#e9fffb] font-[inherit] text-[19px] tracking-wider caret-[#9bfff0]"
                        value={name}
                        onChange={(e) => {
                          setName(e.target.value);
                          storage.set(NAME_KEY, e.target.value);
                        }}
                      />
                    </label>
                    <CharacterButton
                      id="fm-character"
                      mech={character === 'mech-trooper'}
                      locked={!mechUnlocked}
                      label={characterButtonLabel}
                      onSelect={openCharacter}
                      className="self-start flex h-8 w-11 items-center justify-center rounded-sm border border-emerald-300/70 bg-emerald-400/14 text-emerald-100 hover:bg-emerald-300/30 hover:border-white"
                    />
                    {statusText && (
                      <div
                        className={`text-[11px] leading-tight truncate ${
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

                {/* Right: Join with Code + Keypad + LCD + 3D ENTER / JOIN */}
                <div className="h-full flex flex-col gap-1.5 min-h-0">
                  <div className="text-center text-[17px] tracking-wider text-[#b4fff6] [text-shadow:0_0_8px_rgba(100,255,235,0.7)] leading-none">
                    Join with Code
                  </div>
                  <div className="flex-1 grid grid-cols-[124px_1fr] gap-2.5 min-h-0">
                    {/* Keypad */}
                    <div className="grid grid-cols-3 auto-rows-fr gap-1">
                      {KEYS.map((k) => (
                        <button
                          key={k}
                          type="button"
                          className={`appearance-none font-[inherit] text-base text-[#f0e9d8] cursor-pointer border border-t-[#7b7160] border-x-[#3e3830] border-b-[#24201c] bg-linear-to-b from-[#4d463c] to-[#342f28] [text-shadow:0_1px_0_#1a1714] p-0 hover:brightness-125 active:translate-y-0.5 active:shadow-none focus-visible:outline-2 focus-visible:outline-[#fff7b0] ${
                            downKey === k ? 'translate-y-0.5 shadow-none' : 'shadow-[0_2px_0_#191613]'
                          }`}
                          aria-label={k === '⌫' ? 'Backspace' : k === 'CLR' ? 'Clear' : k}
                          onClick={() => pressKey(k)}
                        >
                          {k}
                        </button>
                      ))}
                    </div>

                    {/* LCD Input + 3D Volumetric ENTER / JOIN */}
                    <div className="flex flex-col gap-2 min-h-0">
                      <div
                        className={`fm-lcd h-8.5 flex items-center px-2.5 border-2 border-[#4dc8bf] bg-[#04181c]/95 shadow-[inset_0_0_14px_rgba(60,255,225,0.2)] [text-shadow:0_0_8px_rgba(100,255,230,0.65)] text-base tracking-wider whitespace-nowrap overflow-hidden ${
                          code ? 'text-[#c2fff6]' : 'text-[#5cb5aa]'
                        }${codeBad ? ' bad' : ''}`}
                        role="status"
                        aria-live="polite"
                      >
                        {!code ? (
                          '______'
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
                        className="group appearance-none relative flex-1 w-full p-0 bg-transparent border-0 cursor-pointer focus-visible:outline-3 focus-visible:outline-[#fff7b0] focus-visible:outline-offset-2"
                      >
                        <span
                          aria-hidden="true"
                          className="absolute inset-x-0 -bottom-0.5 top-2 rounded-xs bg-[#211c18] border border-[#52493f] shadow-[0_6px_12px_rgba(0,0,0,0.8)]"
                        />
                        <span className="relative flex flex-col items-center justify-center w-full h-full -translate-y-1.5 rounded-xs font-[inherit] text-[20px] leading-[1.05] tracking-[0.06em] text-[#f5efe0] [text-shadow:0_2px_0_#1e1a15] border-2 border-t-[#8c7f6c] border-r-[#443d34] border-b-[#29241f] border-l-[#6e6354] bg-linear-to-b from-[#5e5446] to-[#433b31] shadow-[0_8px_0_#201c17,0_10px_8px_rgba(0,0,0,0.7),inset_0_2px_0_rgba(255,255,255,0.18)] transition-[transform,filter,box-shadow] duration-75 group-hover:brightness-115 group-active:-translate-y-0.5 group-active:shadow-[0_3px_0_#201c17,0_5px_5px_rgba(0,0,0,0.65),inset_0_2px_0_rgba(255,255,255,0.12)]">
                          <span>ENTER /</span>
                          <span>JOIN</span>
                        </span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Bottom Hardware Control Lip (decorative tactile switches) */}
            <div
              aria-hidden="true"
              className="h-5 px-6 flex items-center justify-between border-t border-[#4b4844]/60 pt-1"
            >
              <div className="flex items-center gap-2">
                <span className="w-5 h-3 rounded-xs bg-[#7a2320] border border-[#b0433e] shadow-[0_2px_0_#191615]" />
                <span className="w-5 h-3 rounded-xs bg-[#3a3836] border border-[#575450] shadow-[0_2px_0_#191615]" />
                <span className="w-5 h-3 rounded-xs bg-[#3a3836] border border-[#575450] shadow-[0_2px_0_#191615]" />
              </div>
              <div className="w-44 h-3 rounded-xs bg-[#1d1c1b] border border-[#3d3a37]" />
              <div className="flex items-center gap-2">
                <span className="w-5 h-3 rounded-xs bg-[#3a3836] border border-[#575450] shadow-[0_2px_0_#191615]" />
                <span className="w-5 h-3 rounded-xs bg-[#852623] border border-[#b84642] shadow-[0_2px_0_#191615]" />
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Mobile Reflow Layout (<768px): vertically stacked, zero horizontal overflow, >=44px tap targets */}
      <div className="relative z-10 flex md:hidden flex-col gap-3 w-full h-full overflow-y-auto overflow-x-hidden px-3 py-4 pb-8 touch-pan-y">
        <div className="rounded-md border-2 border-[#7df9ef]/70 bg-[#081b1e]/85 backdrop-blur-xs px-3 py-2.5 text-center shadow-lg">
          <div className="text-lg tracking-wider text-[#7df9ef] [text-shadow:0_0_10px_rgba(100,255,235,0.85)]">
            FIGHTER: OPS DECK
          </div>
        </div>

        {/* Pilot Profile Card */}
        <div className="rounded-md border-2 border-[#2a6f6c] bg-[#06181c]/88 p-3 flex items-center gap-3">
          <button
            type="button"
            className="fm-avatar w-16 h-16 shrink-0 rounded-xs border-2 border-[#2a6f6c] bg-[#04181c]/90 p-0.5 cursor-pointer"
            aria-label="Change flight suit"
            onClick={() => {
              const next = (suit + 1) % SUITS.length;
              setSuit(next);
              storage.set(SUIT_KEY, String(next));
              blip(520);
            }}
          >
            <canvas ref={mobileAvatarCanvasRef} width={64} height={64} className="w-full h-full block" />
          </button>
          <div className="flex-1 min-w-0 flex flex-col gap-1">
            <span className="text-[11px] tracking-wider text-[#8fe8dc]">PILOT CALLSIGN</span>
            <input
              maxLength={16}
              autoComplete="nickname"
              aria-label="Pilot callsign"
              className="w-full min-h-11 px-2.5 bg-[#031619]/95 border-2 border-[#4dc8bf] text-[#e9fffb] font-[inherit] text-base outline-none"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                storage.set(NAME_KEY, e.target.value);
              }}
            />
            <CharacterButton
              mech={character === 'mech-trooper'}
              locked={!mechUnlocked}
              label={characterButtonLabel}
              onSelect={openCharacter}
              className="self-start flex min-h-11 w-12 items-center justify-center rounded-sm border-2 border-emerald-300/80 bg-emerald-950/90 text-emerald-100"
            />
          </div>
        </div>

        {/* Primary Play Actions */}
        <div className="rounded-md border-2 border-[#b8f7ff]/70 bg-[#0b3844]/75 backdrop-blur-xs p-3 flex flex-col gap-2">
          <button
            type="button"
            onClick={() => {
              blip();
              leave(() => handlers.host('coop', pilotName()));
            }}
            className="w-full min-h-11 px-3 rounded-sm border border-[#c6faff]/80 bg-[#7be8ff]/15 active:translate-y-0.5 flex items-center justify-center gap-2 text-base tracking-wider whitespace-nowrap text-[#f2ffff]"
          >
            <TinyJet className="w-4 h-3" />
            <span>[ COOP SORTIE ]</span>
            <TinyJet flip className="w-4 h-3" />
          </button>
          <button
            type="button"
            onClick={() => {
              blip();
              const r = rules();
              leave(() => handlers.host('pvp', pilotName(), r));
            }}
            className="w-full min-h-11 px-3 rounded-sm border border-[#c6faff]/50 bg-[#7be8ff]/10 active:translate-y-0.5 flex items-center justify-center text-base tracking-wider whitespace-nowrap text-[#e8ffff]"
          >
            <span>[ PVP ARENA ]</span>
          </button>
          <button
            type="button"
            onClick={() => {
              blip(620);
              leave(() => handlers.training());
            }}
            className="w-full min-h-11 px-3 rounded-sm border-2 border-[#34d399]/80 bg-[#0b3b2e]/90 active:translate-y-0.5 flex items-center justify-center text-sm tracking-wider whitespace-nowrap text-[#a7f3d0]"
          >
            <span>[ CAMPAIGN ]</span>
          </button>
          <button
            type="button"
            onClick={() => {
              blip();
              leave(() => handlers.offline());
            }}
            className="w-full min-h-11 px-3 rounded-sm border-2 border-[#72f5e8] bg-[#0a363c]/90 active:translate-y-0.5 flex items-center justify-center text-sm tracking-wider whitespace-nowrap text-[#b6fff8]"
          >
            <span>[ HARDCORE ]</span>
          </button>
          <div className="flex flex-col gap-1.5">
            <div className="flex gap-1.5">
              <input
                type="text"
                inputMode="numeric"
                maxLength={10}
                placeholder="RUN SEED"
                aria-label="Run seed"
                value={seedText}
                onChange={(e) => {
                  setSeedBad(false);
                  setSeedText(e.target.value.replace(/[^0-9]/g, ''));
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') submitSeedRun();
                }}
                className={`flex-1 min-w-0 min-h-11 px-3 border-2 bg-[#04181c]/95 font-[inherit] text-base tracking-widest text-[#c2fff6] outline-none ${
                  seedBad ? 'border-[#ff8e7e]' : 'border-cyan-300/60'
                }`}
              />
              <button
                type="button"
                onClick={submitSeedRun}
                className="min-h-11 px-4 border-2 border-cyan-300/70 bg-cyan-400/14 text-sm tracking-wider text-[#d1fae5]"
              >
                GO
              </button>
            </div>
            <button
              type="button"
              onClick={submitDailyRun}
              className="w-full min-h-11 px-3 border-2 border-amber-300/70 bg-amber-400/12 active:translate-y-0.5 flex items-center justify-center text-sm tracking-wider text-amber-100"
            >
              <span>[ DAILY RUN ] · TODAY {dailySeedForDate()}</span>
            </button>
            {seedBad && <div className="text-xs text-[#ffb1a5]">Enter a numeric seed (0–4294967295).</div>}
          </div>
          <button
            type="button"
            onClick={() => {
              blip(720);
              leave(() => handlers.practice());
            }}
            className="w-full min-h-11 px-3 rounded-sm border-2 border-[#fbbf24]/80 bg-[#2b220b]/90 active:translate-y-0.5 flex items-center justify-center text-sm tracking-wider whitespace-nowrap text-[#fde68a]"
          >
            <span>[ PRACTICE ]</span>
          </button>
          <button
            type="button"
            onClick={() => {
              blip(540);
              setControlsOpen(true);
            }}
            className="w-full min-h-11 px-3 rounded-sm border-2 border-cyan-300/80 bg-cyan-950/90 active:translate-y-0.5 flex items-center justify-center text-sm tracking-wider whitespace-nowrap text-cyan-100"
          >
            <span>[ CONTROLS ]</span>
          </button>
        </div>

        {/* Join with Code */}
        <div className="rounded-md border-2 border-[#2a6f6c] bg-[#06181c]/88 p-3 flex flex-col gap-2">
          <div className="text-sm tracking-wider text-[#b4fff6]">Join with Code</div>
          <div className="flex gap-2">
            <input
              type="text"
              maxLength={MAX_CODE}
              placeholder="Enter Code"
              aria-label="Room code"
              value={code}
              onChange={(e) => {
                setCodeBad(false);
                setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''));
              }}
              className={`flex-1 min-w-0 min-h-11 px-3 border-2 bg-[#04181c]/95 font-[inherit] text-base tracking-widest uppercase outline-none ${
                codeBad ? 'border-[#ff8e7e] text-[#ffb1a5]' : 'border-[#4dc8bf] text-[#c2fff6]'
              }`}
            />
            <button
              type="button"
              onClick={submitJoin}
              className="min-h-11 px-4 rounded-xs border-2 border-t-[#8c7f6c] border-r-[#443d34] border-b-[#29241f] border-l-[#6e6354] bg-linear-to-b from-[#5e5446] to-[#433b31] text-sm tracking-wider text-[#f5efe0] whitespace-nowrap"
            >
              JOIN
            </button>
          </div>
          {statusText && (
            <div className={`text-xs ${statusErr ? 'text-[#ffb1a5]' : 'text-[#8fe0d4]'}`}>
              {statusText}
            </div>
          )}
        </div>

        {/* Match Settings & Open Rooms */}
        <div className="rounded-md border-2 border-[#b8f7ff]/60 bg-[#0b3844]/70 p-3 flex flex-col gap-2.5 text-xs">
          <div className="flex items-center justify-between">
            <span className="text-[#e8ffff] tracking-wider">TEAM MODE</span>
            <input
              className="fm-switch"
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
            <span className="text-[#e8ffff] tracking-wider">END CONDITION</span>
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={cycleKillLimit}
                className={`min-h-9 px-2.5 rounded-xs border ${
                  limit === 'kills' ? 'border-[#d6fbff] bg-[#145566]/80 text-white' : 'border-[#9adce8]/45 text-[#a5dbe6]'
                }`}
              >
                {KILLS[killIdx]} Kills
              </button>
              <button
                type="button"
                onClick={cycleTimeLimit}
                className={`min-h-9 px-2.5 rounded-xs border ${
                  limit === 'time' ? 'border-[#d6fbff] bg-[#145566]/80 text-white' : 'border-[#9adce8]/45 text-[#a5dbe6]'
                }`}
              >
                {TIMES_MIN[timeIdx]} Min
              </button>
            </div>
          </div>
          <div className="border-t border-white/15 pt-2 flex items-center justify-between">
            <span className="text-[#c8fff6] tracking-wider">OPEN ROOMS</span>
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
              className="min-h-8 px-2.5 rounded-xs border border-white/40 bg-black/30 text-white disabled:opacity-45"
            >
              SYNC
            </button>
          </div>
          {hasRoomNote ? (
            <div className={roomNoteErr ? 'text-[#ffd0c7]' : 'text-[#8fe0d4]'}>{roomNote}</div>
          ) : (
            <div className="flex flex-col gap-1.5">
              {rooms.map((r) => {
                const full = r.playerCount >= r.maxPlayers;
                return (
                  <div
                    key={r.code}
                    className="flex items-center justify-between gap-2 px-2 py-1.5 bg-black/35 border border-white/20"
                  >
                    <span className="truncate">
                      <b className="text-[#ffe58a]">{r.code}</b> {r.hostName.slice(0, 8)} · {r.mode.toUpperCase()} {r.playerCount}/{r.maxPlayers}
                    </span>
                    <button
                      type="button"
                      disabled={full}
                      onClick={() => {
                        blip();
                        leave(() => handlers.join(r.code, pilotName()));
                      }}
                      className="min-h-8 px-2.5 bg-[#0d5a58] border border-[#9bfff0] text-white disabled:opacity-40"
                    >
                      {full ? 'Full' : 'Join'}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <ControlsPanel
        open={controlsOpen}
        bindings={internalBindings}
        onChange={handleBindingsChange}
        onClose={() => setControlsOpen(false)}
      />

      {/* Gamepad navigation hint */}
      <div className="absolute bottom-1 left-1/2 -translate-x-1/2 z-10 pointer-events-none bg-black/45 border border-cyan-300/30 px-2.5 py-1 text-[10px] tracking-[0.18em] text-cyan-100/90 whitespace-nowrap">
        GAMEPAD: D-PAD NAVIGATE · A SELECT · B BACK
      </div>

      {/* CRT scanline overlay */}
      <div className="fm-fx absolute inset-0 pointer-events-none z-5" />
    </div>
  );
};
