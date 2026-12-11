import React, { useEffect, useRef, useState } from 'react';
import { useAppStore } from '../store/appStore';
import { MECH_POSES, MechTrooperModel, type MechPose } from '../sprites/MechTrooperModel';

const W = 320;
const H = 320;
const POSES = Object.keys(MECH_POSES) as MechPose[];

/** /mech — dev-only viewer for the Mech Trooper voxel model (drag to rotate). */
export const MechPreview: React.FC = () => {
  const setScreen = useAppStore((s) => s.setScreen);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [pose, setPose] = useState<MechPose>('stand');
  const [yawDeg, setYawDeg] = useState(180);
  const [pitchDeg, setPitchDeg] = useState(0);
  const [spin, setSpin] = useState(false);
  const stateRef = useRef({ pose, yawDeg, pitchDeg, spin });
  stateRef.current = { pose, yawDeg, pitchDeg, spin };

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    ctx.imageSmoothingEnabled = false;
    const model = new MechTrooperModel();
    let raf = 0;
    let last = performance.now();
    let t = 0;
    let autoYaw = 0;
    const frame = (now: number): void => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      t += dt;
      const s = stateRef.current;
      if (s.spin) autoYaw += dt * 0.8;
      const g = ctx.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, '#5aa2e6');
      g.addColorStop(1, '#cfe7ff');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
      model.render(ctx, {
        screenX: W / 2,
        screenY: H / 2 + (s.pose === 'fly' ? 0 : 40),
        scale: 3.4,
        relativeYaw: (s.yawDeg * Math.PI) / 180 + autoYaw,
        cameraPitch: (-s.pitchDeg * Math.PI) / 180,
        pose: s.pose,
        timeSec: t,
      });
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, []);

  const goBack = (): void => {
    if (window.location.pathname !== '/') window.history.pushState({}, '', '/');
    setScreen('menu');
  };

  const btn = 'px-3 py-1.5 rounded-md text-xs font-semibold border cursor-pointer transition';
  return (
    <div className="fixed inset-0 z-100 overflow-y-auto bg-[radial-gradient(circle_at_20%_10%,#13253e_0%,#0b1320_65%)] text-slate-100 font-mono select-none touch-auto px-5 py-8">
      <div className="max-w-xl mx-auto flex flex-col gap-4 items-center">
        <header className="w-full flex items-center justify-between border-b border-teal-300/25 pb-3">
          <h1 className="text-lg font-bold text-teal-300">/mech — Mech Trooper</h1>
          <button type="button" onClick={goBack} className={`${btn} bg-teal-700 border-teal-300`}>← Menu</button>
        </header>
        <canvas
          ref={canvasRef}
          width={W}
          height={H}
          className="w-full max-w-[640px] aspect-square rounded-xl border border-slate-400/35"
          style={{ imageRendering: 'pixelated' }}
        />
        <div className="flex flex-wrap gap-2 justify-center">
          {POSES.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setPose(p)}
              className={`${btn} ${p === pose ? 'bg-teal-700 border-teal-300' : 'bg-slate-800 border-slate-400/40'}`}
            >
              {p}
            </button>
          ))}
          <button type="button" onClick={() => setSpin((v) => !v)} className={`${btn} ${spin ? 'bg-teal-700 border-teal-300' : 'bg-slate-800 border-slate-400/40'}`}>
            auto-spin
          </button>
        </div>
        <label className="w-full text-xs text-slate-300 flex flex-col gap-1">
          Yaw: {yawDeg}°
          <input type="range" min={0} max={360} value={yawDeg} onChange={(e) => setYawDeg(Number(e.target.value))} />
        </label>
        <label className="w-full text-xs text-slate-300 flex flex-col gap-1">
          Camera pitch: {pitchDeg}°
          <input type="range" min={-60} max={80} value={pitchDeg} onChange={(e) => setPitchDeg(Number(e.target.value))} />
        </label>
      </div>
    </div>
  );
};
