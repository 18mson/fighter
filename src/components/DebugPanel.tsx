import React from 'react';
import { useGameStore } from '../store/gameStore';

export const DebugPanel: React.FC = () => {
  const visible = useGameStore((s) => s.debugVisible);
  const snap = useGameStore((s) => s.debugSnapshot);

  if (!visible || !snap) {
    return <div id="debug-overlay" className="hidden" />;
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

  return <div id="debug-overlay">{text}</div>;
};
