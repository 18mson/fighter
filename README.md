# FIGHTER // Pseudo-3D Sprite-Stacking Flight

Browser-based arcade flight prototype built with **TypeScript**, **Vite**, and **HTML5 Canvas 2D** using 3D voxel-splat sprite stacking and pseudo-3D projection.

## Features

- **Voxel-Splat 3D Aircraft**: Volumetric 48×48×24 fighter jet with per-voxel surface normals, directional shading, and full yaw/pitch/roll rotation.
- **Three Camera Modes (`C`)**: Smooth transitions between **Chase**, **Overhead**, and **Cockpit** views with a tilted horizon and artificial horizon reticle.
- **Procedural Archipelago**: Deterministic seeded islands with 11 elevation bands, hill shading, shoreline foam, 3-tier pine trees, and 3×3 sector streaming with 3-tier LOD.
- **Volumetric Clouds & Weather (`T`)**: Multi-puff depth-sorted clouds and **Daylight / Sunset / Storm** sky presets.
- **Arcade Combat & Ejection Sequence**: Enemy patrol fighters, twin wing-mounted cannons (`Space`), explosion particles, Web Audio API engine/wind/SFX (`N` to mute), and a full pilot ejection, parachute, and rescue-jet boarding sequence on crash.
- **Fixed-Step Simulation**: 60 Hz simulation loop (`1/60s`) rendered to a crisp `640 × 360` internal buffer scaled with nearest-neighbor sampling.

## Controls

| Input | Action |
| --- | --- |
| `W` / `S` or `↑` / `↓` | Pitch up / dive |
| `A` / `D` or `←` / `→` | Turn & bank left / right |
| `Q` / `E` or `-` / `=` | Decrease / increase throttle |
| `Shift` | Afterburner boost |
| `B` | Airbrake |
| `Space` | Fire cannons |
| `C` | Cycle camera (`CHASE` / `OVERHEAD` / `COCKPIT`) |
| `T` | Cycle sky/weather (`DAYLIGHT` / `SUNSET` / `STORM`) |
| `N` | Mute / unmute audio |
| `M` | Toggle mouse steering (or click-and-drag on canvas) |
| `R` | Generate new island seed |
| `F1` or `` ` `` | Toggle debug panel (`G` grid, `V` slice debug) |

## Getting Started

```bash
npm install
npm run dev
```

## Scripts

```bash
npm run dev      # Start Vite dev server
npm run build    # Type-check (tsc --noEmit) and build production bundle
npm test         # Run Vitest unit tests
```
