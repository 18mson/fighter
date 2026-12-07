import React, { useEffect, useRef, useState } from 'react';
import { useAppStore } from '../store/appStore';
import { Badge, Toast } from './ui';

export const TestPage: React.FC = () => {
  const setScreen = useAppStore((s) => s.setScreen);
  const [count, setCount] = useState(0);
  const [toastOpen, setToastOpen] = useState(false);
  const [callsign, setCallsign] = useState('VIPER-01');
  const [range, setRange] = useState(60);
  const [autoLock, setAutoLock] = useState(true);
  const toastTimerRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== undefined) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  const showToast = (): void => {
    setToastOpen(true);
    if (toastTimerRef.current !== undefined) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastOpen(false), 2200);
  };

  const goBack = (): void => {
    if (window.location.pathname !== '/') {
      window.history.pushState({}, '', '/');
    }
    setScreen('menu');
  };

  return (
    <div className="fixed inset-0 z-100 overflow-y-auto bg-[radial-gradient(circle_at_20%_10%,#13253e_0%,#0b1320_65%)] text-slate-100 font-mono select-text touch-auto px-5 py-8 pb-16">
      <div className="max-w-4xl mx-auto flex flex-col gap-6">
        <header className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-teal-300/25">
          <div>
            <h1 className="text-2xl font-bold text-teal-300 tracking-wide">/test — Sample Components</h1>
            <p className="mt-1 text-xs text-slate-400">
              React + Tailwind CSS + Zustand sandbox untuk project Fighter
            </p>
          </div>
          <button
            type="button"
            onClick={goBack}
            className="px-3.5 py-2 rounded-md text-xs font-semibold bg-teal-700 hover:bg-teal-600 border border-teal-300 text-cyan-50 cursor-pointer transition"
          >
            ← Kembali ke Menu
          </button>
        </header>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <section className="bg-slate-900/75 border border-slate-400/35 rounded-xl p-4 flex flex-col gap-3.5 shadow-lg">
            <h2 className="text-xs font-bold uppercase tracking-widest text-slate-300">Buttons &amp; Counter</h2>
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => setCount((c) => c + 1)}
                className="px-3.5 py-2 rounded-md text-xs font-semibold bg-teal-700 hover:bg-teal-600 border border-teal-300 text-cyan-50 cursor-pointer transition"
              >
                Primary ({count})
              </button>
              <button
                type="button"
                onClick={showToast}
                className="px-3.5 py-2 rounded-md text-xs font-semibold bg-slate-800 hover:bg-slate-700 border border-slate-400/40 text-slate-100 cursor-pointer transition"
              >
                Show Toast
              </button>
              <button
                type="button"
                className="px-3.5 py-2 rounded-md text-xs font-semibold bg-red-900 hover:bg-red-800 border border-red-400 text-red-50 cursor-pointer transition"
              >
                Danger
              </button>
              <button
                type="button"
                disabled
                className="px-3.5 py-2 rounded-md text-xs font-semibold bg-slate-800 border border-slate-400/40 text-slate-400 opacity-45 cursor-not-allowed"
              >
                Disabled
              </button>
            </div>
            <div className="px-3 py-2.5 rounded-lg text-xs leading-relaxed border border-teal-300/35 bg-teal-800/20 text-teal-100">
              {count === 0
                ? 'Klik tombol Primary atau Show Toast untuk mencoba interaksi.'
                : `Tombol Primary diklik ${count} kali.`}
            </div>
          </section>

          <section className="bg-slate-900/75 border border-slate-400/35 rounded-xl p-4 flex flex-col gap-3.5 shadow-lg">
            <h2 className="text-xs font-bold uppercase tracking-widest text-slate-300">Status Badges</h2>
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="ok">● Online</Badge>
              <Badge variant="info">Co-op Mode</Badge>
              <Badge variant="warn">High Ping</Badge>
              <Badge variant="danger">Disconnected</Badge>
            </div>
            <div className="px-3 py-2.5 rounded-lg text-xs leading-relaxed border border-teal-300/35 bg-teal-800/20 text-teal-100">
              Komponen badge ini bisa dipakai ulang untuk status room, koneksi PeerJS, atau indikator HUD.
            </div>
          </section>

          <section className="bg-slate-900/75 border border-slate-400/35 rounded-xl p-4 flex flex-col gap-3.5 shadow-lg">
            <h2 className="text-xs font-bold uppercase tracking-widest text-slate-300">Form Controls</h2>
            <label className="flex flex-col gap-1.5 text-xs text-slate-300">
              <span>Callsign / Nama Pilot</span>
              <input
                type="text"
                value={callsign}
                maxLength={20}
                onChange={(e) => setCallsign(e.target.value)}
                className="w-full bg-slate-950/85 border border-slate-400/35 rounded-md px-2.5 py-2 text-slate-100 text-xs outline-none focus:border-teal-300 focus:ring-2 focus:ring-teal-300/20"
              />
            </label>
            <label className="flex flex-col gap-1.5 text-xs text-slate-300">
              <span>
                Radar Range: <strong className="text-teal-300">{range}%</strong>
              </span>
              <input
                type="range"
                min={0}
                max={100}
                value={range}
                onChange={(e) => setRange(Number(e.target.value))}
                className="w-full accent-teal-400 cursor-pointer"
              />
            </label>
            <label className="flex items-center justify-between gap-3 text-xs text-slate-200 cursor-pointer">
              <span>Auto-Lock Target</span>
              <input
                type="checkbox"
                checked={autoLock}
                onChange={(e) => setAutoLock(e.target.checked)}
                className="w-4 h-4 accent-teal-400 cursor-pointer"
              />
            </label>
            <div className="px-3 py-2.5 rounded-lg text-xs leading-relaxed border border-teal-300/35 bg-teal-800/20 text-teal-100">
              Pilot: {callsign.trim() || 'UNNAMED'} | Range: {range}% | Auto-Lock: {autoLock ? 'ON' : 'OFF'}
            </div>
          </section>
        </div>
      </div>

      <Toast open={toastOpen} message="Notifikasi sample toast muncul!" />
    </div>
  );
};
