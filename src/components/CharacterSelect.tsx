import React, { useEffect, useMemo, useRef } from 'react';
import { SpriteStackRenderer } from '../engine/SpriteStack';
import { createAircraftSpriteAtlas } from '../sprites/AircraftSprite';
import { MechTrooperModel } from '../sprites/MechTrooperModel';
import type { CharacterId } from '../sim/PlayerSim';
import { MECH_UNLOCK_REQUIREMENT, useCharacterStore } from '../store/characterStore';

interface CharacterSelectProps {
  onBack(): void;
}

const W = 320;
const H = 240;
/** Shared preview scale so the pilot jet and Mech Trooper render at the same visual size. */
const PREVIEW_SCALE = 6;

const card = (selected: boolean, locked = false): string =>
  `rounded-md border-2 p-3 flex flex-col items-center gap-2 text-center transition ${
    locked
      ? 'border-slate-500/60 bg-slate-900/70 text-slate-400'
      : selected
        ? 'border-emerald-300 bg-emerald-400/15 text-emerald-100 shadow-[0_0_18px_rgba(110,255,190,0.35)]'
        : 'border-[#b8f7ff]/60 bg-[#0b3844]/70 text-[#e8ffff] hover:border-white/80'
  }`;

const action = (primary: boolean, disabled = false): string =>
  `w-full min-h-11 px-3 rounded-sm border text-sm font-bold tracking-wider transition active:translate-y-0.5 focus-visible:outline-3 focus-visible:outline-[#fff7b0] disabled:cursor-not-allowed disabled:opacity-45 ${disabled ? 'cursor-not-allowed' : 'cursor-pointer'} ${
    primary
      ? 'border-emerald-300 bg-emerald-500/30 text-emerald-100 hover:bg-emerald-400/40'
      : 'border-[#b8f7ff]/70 bg-[#7be8ff]/12 text-[#f2ffff] hover:bg-[#7be8ff]/25'
  }`;

/** Main-menu character pick: the jet pilot (default) or the unlockable Mech Trooper. */
export const CharacterSelect: React.FC<CharacterSelectProps> = ({ onBack }) => {
  const character = useCharacterStore((s) => s.character);
  const mechUnlocked = useCharacterStore((s) => s.mechUnlocked);
  const selectCharacter = useCharacterStore((s) => s.selectCharacter);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pilotCanvasRef = useRef<HTMLCanvasElement>(null);
  const reduced = useMemo(
    () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    []
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    ctx.imageSmoothingEnabled = false;
    const model = new MechTrooperModel();
    let raf = 0;
    let last = performance.now();
    let t = 0;
    let yaw = Math.PI;
    const frame = (now: number): void => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      t += dt;
      if (!reduced) yaw += dt * 0.5;
      ctx.fillStyle = '#0b2a3a';
      ctx.fillRect(0, 0, W, H);
      ctx.save();
      if (!mechUnlocked) ctx.filter = 'grayscale(0.85) brightness(0.55)';
      model.render(ctx, {
        screenX: W / 2,
        screenY: H / 2 - 9,
        scale: PREVIEW_SCALE,
        relativeYaw: yaw,
        cameraPitch: -0.12,
        pose: 'stand',
        timeSec: t,
      });
      ctx.restore();
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [mechUnlocked, reduced]);

  useEffect(() => {
    const canvas = pilotCanvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    ctx.imageSmoothingEnabled = false;
    const atlas = createAircraftSpriteAtlas();
    const jet = new SpriteStackRenderer(atlas.canvas, atlas.stack);
    let raf = 0;
    let last = performance.now();
    let t = 0;
    let yaw = Math.PI * 0.75;
    const frame = (now: number): void => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      t += dt;
      if (!reduced) yaw += dt * 0.5;
      ctx.fillStyle = '#0b2a3a';
      ctx.fillRect(0, 0, W, H);
      jet.render(ctx, {
        screenX: W / 2,
        screenY: H / 2 + 8,
        scale: PREVIEW_SCALE,
        relativeYaw: yaw,
        cameraPitch: -0.55,
        aircraftPitch: 0,
        aircraftRoll: 0,
        cameraRoll: 0,
        flameLevel: 1,
        flameTime: t,
      });
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [reduced]);

  const pick = (id: CharacterId): void => {
    selectCharacter(id);
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-[#140e0c] text-[#d9fff8] font-bold select-none">
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-cover bg-center opacity-60"
        style={{ backgroundImage: `url(${import.meta.env.BASE_URL}menu/carrier-bg.jpg)` }}
      />
      <div className="relative z-10 mx-auto flex min-h-full w-full max-w-3xl flex-col gap-4 px-4 py-6">
        <header className="flex items-center justify-between gap-3 border-b border-teal-300/30 pb-3">
          <h1 className="text-lg tracking-[0.2em] text-[#f0ffff] [text-shadow:0_0_8px_rgba(140,245,255,0.8)]">
            SELECT CHARACTER
          </h1>
          <button
            type="button"
            onClick={onBack}
            className="min-h-11 cursor-pointer rounded-sm border border-[#b8f7ff]/70 bg-[#7be8ff]/12 px-4 text-sm tracking-wider text-[#f2ffff] transition hover:bg-[#7be8ff]/25 focus-visible:outline-3 focus-visible:outline-[#fff7b0]"
          >
            ← MENU
          </button>
        </header>

        <div className="grid items-start gap-4 sm:grid-cols-2">
          <section className={card(character === 'pilot')} aria-label="Pilot">
            <canvas
              ref={pilotCanvasRef}
              width={W}
              height={H}
              className="aspect-[4/3] w-full max-w-[320px] rounded-sm border border-[#b8f7ff]/40"
              style={{ imageRendering: 'pixelated' }}
              aria-label={reduced ? 'Strike jet preview' : 'Strike jet preview, rotating'}
            />
            <h2 className="text-base tracking-wider">PILOT</h2>
            <p className="text-xs font-normal leading-relaxed text-[#bfe9f5]">
              Strike jet pilot. The default hull: same frame, weapons and buffs as every other character.
            </p>
            <button
              type="button"
              className={action(character !== 'pilot')}
              onClick={() => pick('pilot')}
              aria-pressed={character === 'pilot'}
            >
              {character === 'pilot' ? 'SELECTED' : 'SELECT PILOT'}
            </button>
          </section>

          <section className={card(character === 'mech-trooper', !mechUnlocked)} aria-label="Mech Trooper">
            <canvas
              ref={canvasRef}
              width={W}
              height={H}
              className="aspect-[4/3] w-full max-w-[320px] rounded-sm border border-[#b8f7ff]/40"
              style={{ imageRendering: 'pixelated' }}
              aria-label={mechUnlocked ? 'Mech Trooper preview, rotating' : 'Mech Trooper preview, locked'}
            />
            <h2 className="text-base tracking-wider">MECH TROOPER</h2>
            {mechUnlocked ? (
              <p className="text-xs font-normal leading-relaxed text-[#d8ffe9]">
                Heavy armored mech on jet thrusters. Same flight, weapons and buffs. Only the hull changes.
              </p>
            ) : (
              <p className="text-xs font-normal leading-relaxed text-slate-300">
                LOCKED
                <br />
                {MECH_UNLOCK_REQUIREMENT}
              </p>
            )}
            <button
              type="button"
              className={action(character !== 'mech-trooper' && mechUnlocked, !mechUnlocked)}
              disabled={!mechUnlocked}
              onClick={() => pick('mech-trooper')}
              aria-pressed={character === 'mech-trooper'}
            >
              {mechUnlocked ? (character === 'mech-trooper' ? 'SELECTED' : 'SELECT MECH') : 'LOCKED'}
            </button>
          </section>
        </div>

        <p className="text-center text-[11px] font-normal tracking-widest text-[#9fd8e8]">
          YOUR PICK APPLIES TO EVERY SORTIE, INCLUDING ONLINE HOST/JOIN
        </p>
      </div>
      <div className="fm-fx pointer-events-none absolute inset-0 z-5" />
    </div>
  );
};
