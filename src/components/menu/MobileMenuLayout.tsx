import React from 'react';
import type { LobbyService, RoomInfo } from '../../net/lobby/LobbyService';
import type { PvpRules } from '../../sim/GameMode';
import { dailySeedForDate } from '../../core/runSeed';
import { SUITS } from '../../ui/menu/avatar';
import type { OnlineMenuHandlers } from '../OnlineMenu';
import {
  blip,
  CharacterButton,
  KILLS,
  MAX_CODE,
  NAME_KEY,
  storage,
  SUIT_KEY,
  TIMES_MIN,
  TinyJet,
} from './MenuPrimitives';

export interface MobileMenuLayoutProps {
  handlers: OnlineMenuHandlers;
  lobby?: LobbyService;
  mobileAvatarCanvasRef: React.RefObject<HTMLCanvasElement | null>;
  suit: number;
  setSuit: (next: number) => void;
  name: string;
  setName: (next: string) => void;
  pilotName: () => string;
  character: string;
  mechUnlocked: boolean;
  characterButtonLabel: string;
  openCharacter: () => void;
  seedText: string;
  setSeedText: (next: string) => void;
  seedBad: boolean;
  setSeedBad: (bad: boolean) => void;
  submitSeedRun: () => void;
  submitDailyRun: () => void;
  setControlsOpen: (open: boolean) => void;
  code: string;
  setCode: (next: string) => void;
  codeBad: boolean;
  setCodeBad: (bad: boolean) => void;
  submitJoin: () => void;
  statusText: string;
  statusErr: boolean;
  teams: boolean;
  setTeams: (next: boolean) => void;
  limit: 'kills' | 'time';
  killIdx: number;
  timeIdx: number;
  cycleKillLimit: () => void;
  cycleTimeLimit: () => void;
  rules: () => PvpRules;
  rooms: RoomInfo[];
  hasRoomNote: boolean;
  setHasRoomNote: (has: boolean) => void;
  roomNote: string;
  setRoomNote: (note: string) => void;
  roomNoteErr: boolean;
  setRoomNoteErr: (err: boolean) => void;
  refreshRooms: () => Promise<void>;
  leave: (fn: () => void) => void;
}

/** Mobile (<768px) vertically stacked layout for the OnlineMenu. */
export const MobileMenuLayout: React.FC<MobileMenuLayoutProps> = ({
  handlers,
  lobby,
  mobileAvatarCanvasRef,
  suit,
  setSuit,
  name,
  setName,
  pilotName,
  character,
  mechUnlocked,
  characterButtonLabel,
  openCharacter,
  seedText,
  setSeedText,
  seedBad,
  setSeedBad,
  submitSeedRun,
  submitDailyRun,
  setControlsOpen,
  code,
  setCode,
  codeBad,
  setCodeBad,
  submitJoin,
  statusText,
  statusErr,
  teams,
  setTeams,
  limit,
  killIdx,
  timeIdx,
  cycleKillLimit,
  cycleTimeLimit,
  rules,
  rooms,
  hasRoomNote,
  setHasRoomNote,
  roomNote,
  setRoomNote,
  roomNoteErr,
  setRoomNoteErr,
  refreshRooms,
  leave,
}) => (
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
          <span>[ HARDCORE (DAILY RUN) ] · TODAY {dailySeedForDate()}</span>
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
        <div className={`text-xs ${statusErr ? 'text-[#ffb1a5]' : 'text-[#8fe0d4]'}`}>{statusText}</div>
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
);
