import React from 'react';
import { useGameStore } from '../store/gameStore';

interface DebugPanelProps {
  onSkipLevel?: () => void;
}

export const DebugPanel: React.FC<DebugPanelProps> = ({ onSkipLevel }) => {
  const visible = useGameStore((s) => s.debugVisible);
  const snap = useGameStore((s) => s.debugSnapshot);

  if (!visible || !snap) {
    return null;
  }

  const {
    loop,
    profiler,
    cameraMode,
    quality,
    internalWidth,
    internalHeight,
    aircraft,
    visibleObjects,
    activeChunks,
    enemiesAlive,
    seed,
    showGrid,
    showSliceDebug,
    net,
  } = snap;

  const text =
    `FPS: ${loop.fps} (${loop.frameTimeMs.toFixed(1)}ms | upd ${loop.updateTimeMs.toFixed(2)}ms | rnd ${profiler.avgFrameMs.toFixed(2)}ms p95 ${profiler.p95FrameMs.toFixed(2)}ms)\n` +
    `STAGES: ter ${profiler.terrainMs.toFixed(2)}ms | spr ${profiler.spritesMs.toFixed(2)}ms | sort ${profiler.sortTimeMs.toFixed(2)}ms | pst ${profiler.postMs.toFixed(2)}ms | hud ${profiler.hudMs.toFixed(2)}ms\n` +
    `CAM: ${cameraMode} | QUAL: ${quality} (${internalWidth}x${internalHeight}) | POS: (${aircraft.position.x.toFixed(0)}, ${aircraft.position.y.toFixed(0)}, ${aircraft.position.z.toFixed(0)})\n` +
    `SPD: ${aircraft.speed.toFixed(1)} | AGL: ${aircraft.altitudeAboveGround.toFixed(1)} | OBJ: ${visibleObjects} | CHUNKS: ${activeChunks} | ENM: ${enemiesAlive} | SEED: ${seed}\n` +
    `[G] Grid: ${showGrid ? 'ON' : 'OFF'} | [V] Slice: ${showSliceDebug ? 'ON' : 'OFF'} | [P] Quality` +
    (net ? `\nNET: ${net}` : '');

  return (
    <div id="debug-overlay">
      <div>{text}</div>
      {onSkipLevel && (
        <div className="mt-1.5 pointer-events-auto">
          <button
            type="button"
            className="px-2 py-0.5 text-[10px] font-bold tracking-wider bg-amber-500/25 hover:bg-amber-500/45 border border-amber-400 text-amber-200 cursor-pointer"
            onClick={onSkipLevel}
          >
            SKIP LEVEL →
          </button>
        </div>
      )}
    </div>
  );
};
