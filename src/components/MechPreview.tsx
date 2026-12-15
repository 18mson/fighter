import React, { useEffect, useRef, useState } from 'react';
import { HeadTracker } from '../camera/HeadTracker';
import { useAppStore } from '../store/appStore';
import { MECH_POSES, MechTrooperModel, type MechPose } from '../sprites/MechTrooperModel';

const W = 320;
const H = 320;
const POSES = Object.keys(MECH_POSES) as MechPose[];
/** Max layer shift in px at 100% depth for a layer at |z| = 1. */
const MAX_SHIFT = 44;

const CLOUDS_FAR = [[40, 70, 34], [150, 50, 28], [250, 90, 38], [320, 60, 26]];
const CLOUDS_NEAR = [[20, 250, 46], [290, 270, 58], [150, 310, 40]];
const MOTES = Array.from({ length: 18 }, (_, i) => ({
  x: (i * 97) % W,
  y: (i * 53 + 20) % H,
  r: 1.5 + (i % 3),
}));

function drawPuff(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, alpha: number): void {
  ctx.fillStyle = `rgba(255,255,255,${alpha})`;
  for (const [dx, dy, k] of [[0, 0, 1], [-0.7, 0.15, 0.7], [0.75, 0.2, 0.75], [0.2, -0.45, 0.65]]) {
    ctx.beginPath();
    ctx.arc(x + dx * r, y + dy * r, r * k, 0, Math.PI * 2);
    ctx.fill();
  }
}

/**
 * Diorama window-box: layers shift relative to the mech (focus plane, z = 0) by
 * z * pose. Far layers (z > 0) follow the head, near layers (z < 0) go against it.
 */
function drawDiorama(ctx: CanvasRenderingContext2D, px: number, py: number, depth01: number): void {
  const s = (z: number): [number, number] => [px * z * MAX_SHIFT * depth01, -py * z * MAX_SHIFT * depth01 * 0.7];

  // Sky (z = 1.0)
  let [ox, oy] = s(1);
  const g = ctx.createLinearGradient(0, -60, 0, H + 60);
  g.addColorStop(0, '#3f86d6');
  g.addColorStop(1, '#cfe7ff');
  ctx.fillStyle = g;
  ctx.fillRect(-80 + ox, -80 + oy, W + 160, H + 160);
  ctx.fillStyle = 'rgba(255,244,200,0.9)';
  ctx.beginPath();
  ctx.arc(250 + ox, 60 + oy, 22, 0, Math.PI * 2);
  ctx.fill();

  // Mountains (z = 0.7)
  [ox, oy] = s(0.7);
  ctx.fillStyle = '#6f8fb8';
  ctx.beginPath();
  ctx.moveTo(-80 + ox, H + 80 + oy);
  for (const [x, y] of [[-80, 200], [30, 140], [100, 190], [190, 120], [280, 185], [400, 150], [400, 400]]) {
    ctx.lineTo(x + ox, y + oy);
  }
  ctx.closePath();
  ctx.fill();

  // Far clouds (z = 0.45)
  [ox, oy] = s(0.45);
  for (const [x, y, r] of CLOUDS_FAR) drawPuff(ctx, x + ox, y + oy, r, 0.85);

  // Atmospheric haze: far layers wash out, near ones stay crisp (depth cue).
  ctx.fillStyle = `rgba(207,231,255,${0.2 + depth01 * 0.15})`;
  ctx.fillRect(-80, -80, W + 160, H + 160);

  // Floor grid receding to a vanishing point (z = 0.2 .. 0)
  [ox, oy] = s(0.35);
  const vpx = W / 2 + ox;
  const vpy = 205 + oy;
  ctx.fillStyle = 'rgba(30,60,90,0.35)';
  ctx.fillRect(-80, vpy, W + 160, H + 80 - vpy);
  ctx.strokeStyle = 'rgba(190,230,255,0.45)';
  ctx.lineWidth = 1;
  for (let i = -8; i <= 8; i++) {
    ctx.beginPath();
    ctx.moveTo(vpx, vpy);
    ctx.lineTo(W / 2 + i * 70 + ox * 0.4, H + 40);
    ctx.stroke();
  }
  for (let k = 1; k <= 6; k++) {
    const y = vpy + (H + 40 - vpy) * (k / 6) ** 1.8;
    ctx.beginPath();
    ctx.moveTo(-80, y);
    ctx.lineTo(W + 80, y);
    ctx.stroke();
  }
}

function drawFrame(ctx: CanvasRenderingContext2D, px: number, py: number, depth01: number): void {
  const s = (z: number): [number, number] => [px * z * MAX_SHIFT * depth01, -py * z * MAX_SHIFT * depth01 * 0.7];
  // Window frame (z = -1.5): its inner edge slides over the scene, selling the box.
  const [ox, oy] = s(-1.5);
  const inset = Math.min(40, 10 + depth01 * 14);
  ctx.fillStyle = '#0b1320';
  ctx.beginPath();
  ctx.rect(-60, -60, W + 120, H + 120);
  ctx.rect(inset + ox, inset + oy, W - inset * 2, H - inset * 2);
  ctx.fill('evenodd');
  ctx.strokeStyle = 'rgba(94,234,212,0.6)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(inset + ox, inset + oy, W - inset * 2, H - inset * 2);
}

/** Drawn after the mech so these break out of the frame and sit in front of it. */
function drawNear(ctx: CanvasRenderingContext2D, px: number, py: number, depth01: number): void {
  const s = (z: number): [number, number] => [px * z * MAX_SHIFT * depth01, -py * z * MAX_SHIFT * depth01 * 0.7];
  let [ox, oy] = s(-0.7);
  for (const [x, y, r] of CLOUDS_NEAR) drawPuff(ctx, x + ox, y + oy, r, 0.8);
  [ox, oy] = s(-1.2);
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  for (const m of MOTES) {
    ctx.beginPath();
    ctx.arc(m.x + ox, m.y + oy, m.r * (1 + depth01 * 0.6), 0, Math.PI * 2);
    ctx.fill();
  }
}

/** /mech — dev-only viewer for the Mech Trooper voxel model (drag to rotate). */
export const MechPreview: React.FC = () => {
  const setScreen = useAppStore((s) => s.setScreen);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [pose, setPose] = useState<MechPose>('stand');
  const [yawDeg, setYawDeg] = useState(180);
  const [pitchDeg, setPitchDeg] = useState(0);
  const [spin, setSpin] = useState(false);
  const [depthPct, setDepthPct] = useState(70);
  const [headOn, setHeadOn] = useState(false);
  const [headStatus, setHeadStatus] = useState('off');
  const trackerRef = useRef<HeadTracker | null>(null);
  const stateRef = useRef({ pose, yawDeg, pitchDeg, spin, depthPct, headOn });
  stateRef.current = { pose, yawDeg, pitchDeg, spin, depthPct, headOn };

  useEffect(() => {
    const tracker = new HeadTracker();
    trackerRef.current = tracker;
    return () => tracker.stop();
  }, []);

  useEffect(() => {
    const tracker = trackerRef.current;
    if (!tracker) return;
    if (headOn) void tracker.start();
    else tracker.stop();
  }, [headOn]);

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
    // Pointer fallback so the depth effect works without a webcam.
    const view = { x: 0, y: 0 };
    const pointer = { x: 0, y: 0 };
    const onMove = (e: PointerEvent): void => {
      pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
      pointer.y = -((e.clientY / window.innerHeight) * 2 - 1);
    };
    window.addEventListener('pointermove', onMove);
    let lastStatus = '';
    const frame = (now: number): void => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      t += dt;
      const s = stateRef.current;
      if (s.spin) autoYaw += dt * 0.8;

      const tracker = trackerRef.current;
      let tx = pointer.x;
      let ty = pointer.y;
      if (tracker && s.headOn) {
        const hp = tracker.update(now);
        if (hp.confidence > 0.05) {
          tx = hp.x;
          ty = hp.y;
        }
        const st = tracker.getStatus();
        if (st !== lastStatus) {
          lastStatus = st;
          setHeadStatus(tracker.getErrorMessage() || st);
        }
      }
      const k = 1 - Math.exp(-10 * dt);
      view.x += (tx - view.x) * k;
      view.y += (ty - view.y) * k;
      const depth01 = s.depthPct / 100;

      drawDiorama(ctx, view.x, view.y, depth01);
      drawFrame(ctx, view.x, view.y, depth01);

      // The mech floats above its floor shadow; both separate as depth grows,
      // and the mech sits slightly toward the viewer (z = -0.35) and scales up.
      const baseY = H / 2 + (s.pose === 'fly' ? 0 : 40);
      const lift = depth01 * 16;
      const mx = view.x * -0.35 * MAX_SHIFT * depth01;
      const my = -view.y * -0.35 * MAX_SHIFT * depth01 * 0.7;
      if (s.pose !== 'fly') {
        ctx.fillStyle = `rgba(0,0,0,${0.32 - depth01 * 0.1})`;
        ctx.beginPath();
        ctx.ellipse(W / 2, baseY + 62, 52 - depth01 * 8, 10 - depth01 * 2, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      model.render(ctx, {
        screenX: W / 2 + mx,
        screenY: baseY - lift + my - (s.pose === 'fly' ? Math.sin(t * 2) * 3 * depth01 : 0),
        scale: 3.4 * (1 + depth01 * 0.18),
        relativeYaw: (s.yawDeg * Math.PI) / 180 + autoYaw + view.x * depth01 * 0.9,
        cameraPitch: (-s.pitchDeg * Math.PI) / 180 - view.y * depth01 * 0.55,
        pose: s.pose,
        timeSec: t,
      });
      drawNear(ctx, view.x, view.y, depth01);
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('pointermove', onMove);
    };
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
        <label className="w-full text-xs text-teal-200 flex flex-col gap-1">
          Depth 3D: {depthPct}% {depthPct === 0 ? '(flat)' : ''}
          <input type="range" min={0} max={200} value={depthPct} onChange={(e) => setDepthPct(Number(e.target.value))} />
        </label>
        <div className="w-full flex items-center gap-2 text-xs text-slate-300">
          <button type="button" onClick={() => setHeadOn((v) => !v)} className={`${btn} ${headOn ? 'bg-teal-700 border-teal-300' : 'bg-slate-800 border-slate-400/40'}`}>
            webcam head tracking: {headOn ? 'ON' : 'OFF'}
          </button>
          {headOn && (
            <button type="button" onClick={() => trackerRef.current?.recenter()} className={`${btn} bg-slate-800 border-slate-400/40`}>
              center
            </button>
          )}
          <span>{headOn ? headStatus : 'mouse position drives the depth effect'}</span>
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
