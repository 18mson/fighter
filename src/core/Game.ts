import { SoundEngine } from '../audio/SoundEngine';
import { CameraController } from '../camera/CameraController';
import { ParticleSystem } from '../effects/ParticleSystem';
import { CanvasRenderer } from '../engine/CanvasRenderer';
import { DepthSorter } from '../engine/DepthSorter';
import { projectPoint } from '../engine/Projection';
import { SpriteStackRenderer } from '../engine/SpriteStack';
import { Aircraft } from '../entities/Aircraft';
import { EjectionSequence } from '../entities/EjectionSequence';
import { EnemyManager } from '../entities/EnemyManager';
import { ProjectileSystem } from '../entities/ProjectileSystem';
import { createAircraftSpriteAtlas } from '../sprites/AircraftSprite';
import type { RenderableItem } from '../types';
import { DebugPanel } from '../ui/DebugPanel';
import { HUD } from '../ui/HUD';
import { loadSettings, saveSettings, type GameSettings } from '../ui/SettingsPanel';
import { World } from '../world/World';
import { GAME_CONFIG } from './GameConfig';
import { GameLoop } from './GameLoop';
import { InputManager } from './InputManager';

export class Game {
  private readonly renderer: CanvasRenderer;
  private readonly input = new InputManager();
  private readonly loop: GameLoop;
  private readonly camera = new CameraController();
  private readonly world = new World(GAME_CONFIG.DEFAULT_ISLAND_SEED);
  private readonly aircraft = new Aircraft();
  private readonly ejection = new EjectionSequence();
  private readonly enemies = new EnemyManager(5);
  private readonly projectiles = new ProjectileSystem();
  private readonly particles = new ParticleSystem();
  private readonly sound = new SoundEngine();
  private readonly depthSorter = new DepthSorter();
  private readonly spriteRenderer: SpriteStackRenderer;
  private readonly hud: HUD;
  private readonly debugPanel: DebugPanel;
  private readonly settings: GameSettings;

  private readonly renderables: RenderableItem[] = [];
  private visibleObjectsCount = 0;
  private showGrid = false;
  private showSliceDebug = false;
  private score = 0;
  private preCrashCameraMode: 'chase' | 'overhead' | 'cockpit' | null = null;

  private readonly onWindowResize = (): void => {
    this.renderer.resize();
  };

  private readonly onFirstInteraction = (): void => {
    this.sound.unlock();
  };

  constructor(
    canvas: HTMLCanvasElement,
    hudContainer: HTMLElement,
    debugContainer: HTMLElement
  ) {
    this.renderer = new CanvasRenderer(canvas);
    this.hud = new HUD(hudContainer);
    this.debugPanel = new DebugPanel(debugContainer);
    this.settings = loadSettings();

    this.sound.setMuted(this.settings.muted);
    this.world.weather = this.settings.weather;
    this.world.setCloudCount(this.settings.cloudCount);

    const atlas = createAircraftSpriteAtlas();
    this.spriteRenderer = new SpriteStackRenderer(atlas.canvas, atlas.stack);

    this.camera.snapToTarget(this.aircraft.state);

    this.loop = new GameLoop(
      (dt) => this.update(dt),
      () => this.render()
    );

    this.input.attach(canvas);
    window.addEventListener('resize', this.onWindowResize);
    window.addEventListener('keydown', this.onFirstInteraction, { once: true });
    window.addEventListener('pointerdown', this.onFirstInteraction, { once: true });
  }

  start(): void {
    this.loop.start();
  }

  destroy(): void {
    this.loop.stop();
    window.removeEventListener('resize', this.onWindowResize);
  }

  private update(dt: number): void {
    if (this.input.wasJustPressed('KeyC')) {
      this.camera.cycleMode();
    }
    if (this.input.wasJustPressed('F1') || this.input.wasJustPressed('Backquote')) {
      this.debugPanel.toggle();
    }
    if (this.input.wasJustPressed('KeyG')) {
      this.showGrid = !this.showGrid;
    }
    if (this.input.wasJustPressed('KeyV')) {
      this.showSliceDebug = !this.showSliceDebug;
    }
    if (this.input.wasJustPressed('KeyM')) {
      this.input.toggleMouseSteer();
    }
    if (this.input.wasJustPressed('KeyN')) {
      this.settings.muted = this.sound.toggleMute();
      saveSettings(this.settings);
    }
    if (this.input.wasJustPressed('KeyT')) {
      this.settings.weather = this.world.cycleWeather();
      saveSettings(this.settings);
    }
    if (this.input.wasJustPressed('KeyR')) {
      const nextSeed = Math.floor(Math.random() * 900000) + 100000;
      this.world.regenerate(nextSeed, this.aircraft.state.position);
    }

    const getGroundHeight = (x: number, y: number): number =>
      this.world.getGroundHeightAt(x, y);

    if (this.ejection.isActive()) {
      const ejRes = this.ejection.update(dt);
      if (ejRes.completed) {
        this.aircraft.state.position = { ...ejRes.finalPos };
        this.aircraft.state.yaw = ejRes.finalYaw;
        this.aircraft.state.pitch = 0;
        this.aircraft.state.roll = 0;
        this.aircraft.state.speed = 135;
        if (this.preCrashCameraMode) {
          this.camera.setMode(this.preCrashCameraMode);
          this.preCrashCameraMode = null;
        }
      }
    } else {
      const crashed = this.aircraft.update(this.input, dt, getGroundHeight);
      if (crashed) {
        this.particles.emitExplosion(this.aircraft.state.position, 34);
        this.sound.playExplosion();
        this.ejection.start(this.aircraft.state.position, this.aircraft.state.yaw);
        if (this.camera.getMode() === 'cockpit') {
          this.preCrashCameraMode = 'cockpit';
          this.camera.setMode('chase');
        }
      } else if (this.input.isDown('Space')) {
        if (this.projectiles.tryFire(this.aircraft.state)) {
          this.sound.playShoot();
        }
      }
    }

    this.projectiles.update(dt);
    this.enemies.update(
      dt,
      this.aircraft.state.position,
      this.projectiles,
      (pos) => {
        this.particles.emitExplosion(pos, 28);
        this.sound.playExplosion();
        this.score += 1;
        if (this.score > this.settings.bestScore) {
          this.settings.bestScore = this.score;
          saveSettings(this.settings);
        }
      }
    );

    const isEjecting = this.ejection.isActive();
    const cameraTargetPos = isEjecting
      ? this.ejection.getFocusPosition()
      : this.aircraft.state.position;

    this.world.update(dt, cameraTargetPos);
    if (!isEjecting) {
      this.particles.update(
        this.aircraft.state,
        dt,
        getGroundHeight(this.aircraft.state.position.x, this.aircraft.state.position.y)
      );
      this.camera.update(this.aircraft.state, dt);
    } else {
      // Update existing explosion particles without emitting player engine exhaust
      this.particles.update(
        { ...this.aircraft.state, position: { x: 999999, y: 999999, z: 999 } },
        dt,
        0
      );
      this.camera.update(
        {
          ...this.aircraft.state,
          position: cameraTargetPos,
          yaw: this.ejection.getJetYaw(),
          pitch: 0,
          roll: 0,
        },
        dt
      );
    }

    this.sound.update(this.aircraft.state, isEjecting);

    this.hud.update({
      aircraft: this.aircraft.state,
      cameraMode: this.camera.getMode(),
      seed: this.world.seed,
      mouseSteer: this.input.isMouseSteerEnabled(),
      weather: this.world.weather,
      muted: this.sound.isMuted(),
      score: this.score,
      bestScore: this.settings.bestScore,
      ejectionPhase: this.ejection.getPhase(),
    });

    this.debugPanel.update({
      loop: this.loop.getStats(),
      cameraMode: this.camera.getMode(),
      aircraft: this.aircraft.state,
      visibleObjects: this.visibleObjectsCount,
      activeChunks: this.world.getActiveChunkCount(),
      enemiesAlive: this.enemies.getAliveCount(),
      seed: this.world.seed,
      showGrid: this.showGrid,
      showSliceDebug: this.showSliceDebug,
    });

    this.input.endFrame();
  }

  private render(): void {
    const ctx = this.renderer.context;
    const cam = this.camera.getState();
    const camMode = this.camera.getMode();

    this.renderer.clear();
    this.world.renderBackground(ctx, cam);

    if (this.showGrid) {
      this.renderDebugGrid(ctx);
    }

    this.renderables.length = 0;
    this.world.collectRenderables(cam, this.renderables);
    this.enemies.collectRenderables(cam, this.renderables);
    this.projectiles.collectRenderables(cam, this.renderables);
    if (this.ejection.isActive()) {
      this.ejection.collectRenderables(cam, cam.yaw, this.spriteRenderer, this.renderables);
    } else {
      this.aircraft.collectRenderables(
        cam,
        camMode,
        this.spriteRenderer,
        (x, y) => this.world.getGroundHeightAt(x, y),
        this.renderables,
        this.showSliceDebug
      );
    }
    this.particles.collectRenderables(cam, this.renderables);

    this.depthSorter.clear();
    for (let i = 0; i < this.renderables.length; i++) {
      this.depthSorter.add(this.renderables[i]);
    }
    this.visibleObjectsCount = this.depthSorter.flush(ctx);

    if (camMode === 'cockpit') {
      this.hud.renderCockpitOverlay(ctx, cam, this.aircraft.state);
    }

    this.renderer.present();
  }

  private renderDebugGrid(ctx: CanvasRenderingContext2D): void {
    const cam = this.camera.getState();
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
