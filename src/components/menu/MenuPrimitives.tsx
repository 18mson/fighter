import React from 'react';

export const KILLS = [5, 10, 15, 20, 25];
export const TIMES_MIN = [3, 5, 8, 10];
export const MAX_CODE = 8;
export const NAME_KEY = 'fighter.pilotName';
export const SUIT_KEY = 'fighter.pilotSuit';
export const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0', 'CLR'];

export const storage = {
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
export function blip(freq = 660, dur = 0.05): void {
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
export const MechIcon: React.FC<{ className?: string }> = ({ className = '' }) => (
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

export const TinyJet: React.FC<{ flip?: boolean; className?: string }> = ({ flip = false, className = '' }) => (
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

/**
 * Icon-only character pick button shown under the pilot name. The icon matches
 * the selected character (jet for Pilot, mech head for Mech Trooper) with a
 * lock badge while the mech is still locked; the full state stays in the
 * accessible label and tooltip.
 */
export const CharacterButton: React.FC<{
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
