import type { ParticleSystem } from '../effects/ParticleSystem';
import type { CanvasRenderer } from '../engine/CanvasRenderer';
import { DepthSorter } from '../engine/DepthSorter';
import { getProjectionViewport, projectPoint, setProjectionViewport } from '../engine/Projection';
import type { SpriteStackRenderer } from '../engine/SpriteStack';
import type { Aircraft } from '../entities/Aircraft';
import type { EjectionSequence } from '../entities/EjectionSequence';
import type { EnemyManager } from '../entities/EnemyManager';
import type { IncomingMissileStatus, MissileSystem } from '../entities/MissileSystem';
import type { ProjectileSystem } from '../entities/ProjectileSystem';
import type { WreckSystem } from '../entities/WreckSystem';
import { MechPlayerRenderer } from '../entities/MechPlayerRenderer';
import { WingmanRenderer } from '../entities/WingmanRenderer';
import type { CharacterId, PlayerSim } from '../sim/PlayerSim';
import type { WingmanDroneState } from '../sim/WingmanDrone';
import type { LaserSystem } from '../sim/enemies/LaserSystem';
import type { CameraMode, CameraState, RenderableItem, Vector3 } from '../types';
import type { HUD } from '../ui/HUD';
import type { CockpitMechHand, CockpitRadarBlip } from '../ui/cockpit/CockpitRenderer';
import type { World } from '../world/World';
import { renderCloudFogOverlay } from './AtmosphereRenderer';
import type { EnemyView } from '../view/EnemyView';
import { RenderProfiler, type ProfilerSnapshot } from './RenderProfiler';
import { TerrainRaycaster } from './TerrainRaycaster';

export interface RenderSceneInput {
  camera: CameraState;
  cameraMode: CameraMode;
  /** True once the cockpit entry swoop has settled; gates cockpit HUD + plane hiding. */
  cockpitHudVisible: boolean;
  world: World;
  aircraft: Aircraft;
  enemies: EnemyManager;
  enemyView: EnemyView;
  projectiles: ProjectileSystem;
  missiles: MissileSystem;
  wrecks: WreckSystem;
  particles: ParticleSystem;
  lasers?: LaserSystem;
  ejection: EjectionSequence;
  spriteRenderer: SpriteStackRenderer;
  hud: HUD;
  /** World position of the current lock target (enemy or player), or null. */
  lockTargetPosition: Vector3 | null;
  /** Every other pilot in the match, drawn like the local aircraft. */
  remotePlayers: readonly PlayerSim[];
  /** Local player's mech arm state (aim joints/cooldowns), when flying the mech. */
  localMechArms?: PlayerSim['weapons']['mechArms'];
  /** World position of the second lock slot's target, or null. */
  lock2TargetPosition?: Vector3 | null;
  /** Second slot marking progress 0..1 (mech dual lock). */
  lock2Progress?: number;
  /** World position of the third lock slot's target (Salvo Lock), or null. */
  lock3TargetPosition?: Vector3 | null;
  /** Third slot marking progress 0..1. */
  lock3Progress?: number;
  /** Active Flare Mine zones to draw as persistent rings. */
  flareZones?: readonly { position: Vector3; radius: number; ttl: number; durationSec: number }[];
  localWingmen: readonly WingmanDroneState[];
  localCharacter: CharacterId;
  simulationTime: number;
  localTeam: number;
  lockProgress: number;
  incoming: IncomingMissileStatus;
  ringSmooth: number;
  evadeReady: boolean;
  evadeKeyLabel?: string;
  showGrid: boolean;
  showSliceDebug: boolean;
  shakeIntensity: number;
  bossCloaked?: boolean;
  priorityKind?: string | null;
  cockpitOptions?: {
    maxHealth: number;
    level: number;
    killsInLevel: number;
    killsRequired: number;
    empUnlocked: boolean;
    empCooldown: number;
    repairUnlocked: boolean;
    repairCooldown: number;
    cannonEnergy: number;
    cannonOverheated: boolean;
    missileCooldown: number;
    regenActive?: boolean;
    regenCooldown?: number;
    laserWarning?: boolean;
    /** Per-hand aim/cooldown for the mech visor pods; absent for the jet. */
    mechHands?: { left: CockpitMechHand; right: CockpitMechHand };
  };
}

export class RenderPipeline {
  private readonly depthSorter = new DepthSorter();
  private readonly wingmanRenderer = new WingmanRenderer();
  private readonly mechRenderer = new MechPlayerRenderer();
  private readonly profiler = new RenderProfiler();
  readonly terrainRaycaster = new TerrainRaycaster();
  private readonly renderables: RenderableItem[] = [];
  private visibleObjectsCount = 0;

  getVisibleObjectsCount(): number {
    return this.visibleObjectsCount;
  }

  getProfilerSnapshot(): ProfilerSnapshot {
    return this.profiler.getSnapshot();
  }

  render(renderer: CanvasRenderer, scene: RenderSceneInput): void {
    const startMs = performance.now();
    const ctx = renderer.context;
    const width = renderer.internalWidth;
    const height = renderer.internalHeight;
    setProjectionViewport(width, height);

    const camera: CameraState =
      renderer.focalScale === 1
        ? scene.camera
        : { ...scene.camera, focalLength: scene.camera.focalLength * renderer.focalScale };
    const { cameraMode, world } = scene;

    // Pass 1: Per-pixel Sky, Ocean, Shoreline Foam & Continuous Terrain Raycaster
    const terrainStartMs = performance.now();
    const shakeX =
      scene.shakeIntensity > 0.05
        ? Math.round((Math.random() - 0.5) * scene.shakeIntensity * 2)
        : 0;
    const shakeY =
      scene.shakeIntensity > 0.05
        ? Math.round((Math.random() - 0.5) * scene.shakeIntensity * 2)
        : 0;

    world.renderPixelWorld(renderer.pixelBuffer, camera, renderer.quality, this.terrainRaycaster);
    renderer.flushPixelBuffer(shakeX, shakeY);

    ctx.save();
    if (shakeX !== 0 || shakeY !== 0) {
      ctx.translate(shakeX, shakeY);
    }

    if (scene.showGrid) {
      this.renderDebugGrid(ctx, camera);
    }
    const terrainMs = performance.now() - terrainStartMs;

    // Pass 2: Depth-sorted 2.5D scene (Clouds, Entities, Particles)
    const spritesStartMs = performance.now();
    this.renderables.length = 0;
    const depthBuf = this.terrainRaycaster.depthBuffer;
    world.collectRenderables(camera, this.renderables, width, height, depthBuf);
    scene.enemyView.collectRenderables(
      scene.enemies.getEnemies(),
      camera,
      this.renderables,
      width,
      height,
      world.time,
      depthBuf
    );
    scene.projectiles.collectRenderables(camera, this.renderables, width, height, depthBuf);
    scene.missiles.collectRenderables(camera, this.renderables, width, height, depthBuf);
    scene.wrecks.collectRenderables(
      camera,
      scene.spriteRenderer,
      scene.enemyView.getSpriteRenderer(),
      this.renderables,
      width,
      height,
      depthBuf
    );
    if (scene.ejection.isActive()) {
      scene.ejection.collectRenderables(
        camera,
        camera.yaw,
        scene.spriteRenderer,
        this.renderables,
        world.time,
        depthBuf,
        (x, y) => world.getGroundHeightAt(x, y),
        width,
        height
      );
    } else if (scene.localCharacter === 'mech-trooper') {
      // The mech replaces the jet hull; like the jet it hides once the cockpit camera settles.
      if (!(cameraMode === 'cockpit' && scene.cockpitHudVisible)) {
        this.mechRenderer.collectRenderables(
          scene.aircraft.state,
          camera,
          cameraMode === 'overhead' ? 'overhead' : 'chase',
          world.time,
          this.renderables,
          width,
          height,
          depthBuf,
          undefined,
          scene.localMechArms
        );
      }
    } else {
      scene.aircraft.collectRenderables(
        camera,
        // During the cockpit swoop-in the plane is still visible (camera is
        // outside it); it hides only once the camera has settled inside.
        cameraMode === 'cockpit' && !scene.cockpitHudVisible ? 'chase' : cameraMode,
        scene.spriteRenderer,
        (x, y) => world.getGroundHeightAt(x, y),
        this.renderables,
        scene.showSliceDebug,
        world.time,
        depthBuf
      );
    }
    // Escort drones follow the pilot regardless of hull (jet or mech); they
    // stay hidden while the local ejection sequence is playing.
    if (!scene.ejection.isActive()) {
      this.wingmanRenderer.collectRenderables(
        scene.localWingmen,
        scene.simulationTime,
        camera,
        this.renderables,
        width,
        height,
        depthBuf
      );
    }
    for (const other of scene.remotePlayers) {
      if (other.phase === 'respawning') continue;
      if (other.ejection.isActive()) {
        other.ejection.collectRenderables(
          camera,
          camera.yaw,
          scene.spriteRenderer,
          this.renderables,
          world.time,
          depthBuf,
          (x, y) => world.getGroundHeightAt(x, y),
          width,
          height
        );
      } else if (other.character === 'mech-trooper') {
        this.mechRenderer.collectRenderables(
          other.state,
          camera,
          'chase',
          world.time,
          this.renderables,
          width,
          height,
          depthBuf,
          other.team === scene.localTeam
            ? 'sepia(0.55) saturate(1.35) hue-rotate(125deg)'
            : 'sepia(0.6) saturate(1.7) hue-rotate(345deg)',
          other.weapons.mechArms
        );
      } else {
        other.airframe.collectRenderables(
          camera,
          'chase',
          scene.spriteRenderer,
          (x, y) => world.getGroundHeightAt(x, y),
          this.renderables,
          false,
          world.time,
          depthBuf,
          other.team === scene.localTeam
            ? 'sepia(0.55) saturate(1.35) hue-rotate(125deg)'
            : 'sepia(0.6) saturate(1.7) hue-rotate(345deg)'
        );
      }
      if (!other.ejection.isActive()) {
        this.wingmanRenderer.collectRenderables(
          other.wingmen,
          scene.simulationTime,
          camera,
          this.renderables,
          width,
          height,
          depthBuf
        );
      }
    }
    scene.particles.collectRenderables(camera, this.renderables, width, height, depthBuf);

    const sortStart = performance.now();
    this.depthSorter.clear();
    for (let i = 0; i < this.renderables.length; i++) {
      this.depthSorter.add(this.renderables[i]);
    }
    this.visibleObjectsCount = this.depthSorter.flush(ctx);
    const sortMs = performance.now() - sortStart;
    const spritesMs = performance.now() - spritesStartMs;

    // Render enemy laser charge telegraph & active beams in 3D world space
    if (scene.lasers) {
      const beams = scene.lasers.getBeams();
      if (beams.length > 0) {
        ctx.save();
        for (const beam of beams) {
          const pts: { x: number; y: number }[] = [];
          for (let s = 0; s <= 4; s++) {
            const t = s / 4;
            const p = {
              x: beam.origin.x + (beam.endPos.x - beam.origin.x) * t,
              y: beam.origin.y + (beam.endPos.y - beam.origin.y) * t,
              z: beam.origin.z + (beam.endPos.z - beam.origin.z) * t,
            };
            const pr = projectPoint(p, camera);
            if (pr.visible) pts.push({ x: pr.screenX, y: pr.screenY });
          }
          if (pts.length < 2) continue;
          ctx.beginPath();
          ctx.moveTo(pts[0].x, pts[0].y);
          for (let k = 1; k < pts.length; k++) ctx.lineTo(pts[k].x, pts[k].y);
          if (beam.phase === 'charge') {
            ctx.strokeStyle = 'rgba(239, 68, 68, 0.72)';
            ctx.lineWidth = 1.25;
            ctx.setLineDash([4, 4]);
            ctx.stroke();
            ctx.setLineDash([]);
          } else {
            ctx.strokeStyle = 'rgba(239, 68, 68, 0.85)';
            ctx.lineWidth = 5;
            ctx.stroke();
            ctx.strokeStyle = '#fef2f2';
            ctx.lineWidth = 2;
            ctx.stroke();
          }
        }
        ctx.restore();
      }
    }

    // Pass 3 & 4: Reticles, Edge indicators, Evasion rings, Cloud immersion fog
    const postStartMs = performance.now();
    if (!scene.ejection.isActive()) {
      scene.hud.renderEnemyEdgeMarkers(ctx, camera, scene.enemies.getEnemies());
      scene.hud.renderPlayerEdgeMarkers(ctx, camera, scene.remotePlayers, scene.localTeam);
      scene.hud.renderPlayerTags(ctx, camera, scene.remotePlayers, scene.localTeam);
    }
    if (!scene.ejection.isActive() && scene.lockTargetPosition && scene.lockProgress > 0) {
      scene.hud.renderLockReticle(ctx, camera, scene.lockTargetPosition, scene.lockProgress);
    }
    if (!scene.ejection.isActive() && scene.lock2TargetPosition && (scene.lock2Progress ?? 0) > 0) {
      scene.hud.renderLockReticle(ctx, camera, scene.lock2TargetPosition, scene.lock2Progress ?? 0);
    }
    if (!scene.ejection.isActive() && scene.lock3TargetPosition && (scene.lock3Progress ?? 0) > 0) {
      scene.hud.renderLockReticle(ctx, camera, scene.lock3TargetPosition, scene.lock3Progress ?? 0);
    }

    // Flare Mine zones: persistent ground rings that fade as the zone burns out.
    if (!scene.ejection.isActive() && scene.flareZones) {
      for (const zone of scene.flareZones) {
        const proj = projectPoint(zone.position, camera, getProjectionViewport());
        if (!proj.visible) continue;
        const rPx = Math.max(4, Math.min(220, proj.scale * zone.radius));
        const fade = Math.max(0, Math.min(1, zone.ttl / Math.max(0.01, zone.durationSec)));
        ctx.save();
        ctx.globalAlpha = 0.25 + 0.55 * fade;
        ctx.strokeStyle = '#2dd4bf';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(proj.screenX, proj.screenY, rPx, 0, Math.PI * 2);
        ctx.stroke();
        ctx.globalAlpha = 0.08 + 0.12 * fade;
        ctx.fillStyle = '#2dd4bf';
        ctx.beginPath();
        ctx.arc(proj.screenX, proj.screenY, rPx, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    if (!scene.ejection.isActive() && scene.incoming.ringVisible) {
      scene.hud.renderEvasionRings(
        ctx,
        camera,
        cameraMode,
        scene.aircraft.state.position,
        scene.incoming,
        scene.ringSmooth,
        performance.now() * 0.001,
        scene.evadeReady,
        scene.evadeKeyLabel ?? 'X'
      );
    }

    const immersion = world.getCloudImmersion(camera.position);
    renderCloudFogOverlay(ctx, immersion, world.getAtmosphere(), width, height);
    const postMs = performance.now() - postStartMs;

    ctx.restore();

    // Pass 5: Present 3D world buffer to display canvas
    renderer.present();

    // Pass 6: High-res Cockpit overlay directly on displayCanvas
    const hudStartMs = performance.now();
    if (cameraMode === 'cockpit' && scene.cockpitHudVisible && !scene.ejection.isActive()) {
      const blips: CockpitRadarBlip[] = [];
      const thermalTargets: NonNullable<import('../ui/cockpit/CockpitRenderer').CockpitData['thermalTargets']> = [];
      const pPos = scene.aircraft.state.position;
      for (const e of scene.enemies.getEnemies()) {
        if (!e.alive) continue;
        if (!(e.isBoss && scene.bossCloaked)) {
          const kind = e.isBoss
            ? 'boss'
            : scene.priorityKind && e.kind === scene.priorityKind
              ? 'priority'
              : 'enemy';
          blips.push({ dx: e.position.x - pPos.x, dy: e.position.y - pPos.y, kind });
        }
        thermalTargets.push({
          position: e.position,
          pitch: e.pitch,
          yaw: e.yaw,
          roll: e.roll,
          kind: 'enemy',
        });
      }
      for (const mp of scene.missiles.getEnemyMissilePositions()) {
        blips.push({ dx: mp.x - pPos.x, dy: mp.y - pPos.y, kind: 'missile' });
      }
      for (const rp of scene.remotePlayers) {
        if (rp.phase !== 'alive') continue;
        blips.push({
          dx: rp.state.position.x - pPos.x,
          dy: rp.state.position.y - pPos.y,
          kind: rp.team === scene.localTeam ? 'ally' : 'rival',
        });
        thermalTargets.push({
          position: rp.state.position,
          pitch: rp.state.pitch,
          yaw: rp.state.yaw,
          roll: rp.state.roll,
          kind: 'player',
        });
      }
      const co = scene.cockpitOptions;
      const displayCtx = renderer.displayContext;
      displayCtx.save();
      displayCtx.imageSmoothingEnabled = false;
      scene.hud.renderCockpitOverlay(displayCtx, {
        character: scene.localCharacter,
        mechHands: co?.mechHands,
        aircraft: scene.aircraft.state,
        camera,
        timeSec: performance.now() * 0.001,
        maxHealth: co?.maxHealth ?? 100,
        level: co?.level ?? 1,
        killsInLevel: co?.killsInLevel ?? 0,
        killsRequired: co?.killsRequired ?? 5,
        empUnlocked: co?.empUnlocked ?? false,
        empCooldown: co?.empCooldown ?? 0,
        repairUnlocked: co?.repairUnlocked ?? false,
        repairCooldown: co?.repairCooldown ?? 0,
        cannonEnergy: co?.cannonEnergy ?? 1,
        cannonOverheated: co?.cannonOverheated ?? false,
        missileCooldown: co?.missileCooldown ?? 0,
        regenActive: co?.regenActive ?? false,
        regenCooldown: co?.regenCooldown ?? 0,
        laserWarning: co?.laserWarning ?? false,
        lockProgress: scene.lockProgress,
        lockTargetPosition: scene.lockTargetPosition,
        lock2Progress: scene.lock2Progress ?? 0,
        lock2TargetPosition: scene.lock2TargetPosition ?? null,
        incoming: scene.incoming,
        evadeReady: scene.evadeReady,
        blips,
        thermalTargets,
      });
      displayCtx.restore();
    }
    const hudMs = performance.now() - hudStartMs;

    const totalMs = performance.now() - startMs;
    this.profiler.recordFrame(
      totalMs,
      sortMs,
      this.visibleObjectsCount,
      terrainMs,
      spritesMs,
      postMs,
      hudMs
    );
  }

  private renderDebugGrid(ctx: CanvasRenderingContext2D, cam: CameraState): void {
    ctx.save();
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.35)';
    ctx.lineWidth = 1;

    const step = 120;
    const extent = 600;
    for (let i = -extent; i <= extent; i += step) {
      const p1 = projectPoint({ x: i, y: -extent, z: 0 }, cam);
      const p2 = projectPoint({ x: i, y: extent, z: 0 }, cam);
      if (p1.visible && p2.visible) {
        ctx.beginPath();
        ctx.moveTo(p1.screenX, p1.screenY);
        ctx.lineTo(p2.screenX, p2.screenY);
        ctx.stroke();
      }
      const p3 = projectPoint({ x: -extent, y: i, z: 0 }, cam);
      const p4 = projectPoint({ x: extent, y: i, z: 0 }, cam);
      if (p3.visible && p4.visible) {
        ctx.beginPath();
        ctx.moveTo(p3.screenX, p3.screenY);
        ctx.lineTo(p4.screenX, p4.screenY);
        ctx.stroke();
      }
    }
    ctx.restore();
  }
}
