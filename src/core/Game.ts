import { SoundEngine } from '../audio/SoundEngine';
import { CameraController } from '../camera/CameraController';
import { ParticleSystem } from '../effects/ParticleSystem';
import { CanvasRenderer } from '../engine/CanvasRenderer';
import { DepthSorter } from '../engine/DepthSorter';
import { projectPoint } from '../engine/Projection';
import { SpriteStackRenderer } from '../engine/SpriteStack';
import { Aircraft } from '../entities/Aircraft';
import { triggerBarrelRoll } from '../entities/AircraftPhysics';
import { EjectionSequence } from '../entities/EjectionSequence';
import { EnemyManager } from '../entities/EnemyManager';
import {
  EMPTY_INCOMING_STATUS,
  MissileSystem,
  type IncomingMissileStatus,
} from '../entities/MissileSystem';
import { ProjectileSystem } from '../entities/ProjectileSystem';
import { WreckSystem } from '../entities/WreckSystem';
import { createAircraftSpriteAtlas } from '../sprites/AircraftSprite';
import type { RenderableItem } from '../types';
import { DebugPanel } from '../ui/DebugPanel';
import { HUD, type EvadeFeedback } from '../ui/HUD';
import { loadSettings, saveSettings, type GameSettings } from '../ui/SettingsPanel';
import { expLerp } from '../utils/MathUtils';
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
  private readonly missiles = new MissileSystem();
  private readonly particles = new ParticleSystem();
  private readonly wrecks = new WreckSystem();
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
  private lockTargetIdx = -1;
  private lockTimer = 0;
  private missileCooldown = 0;
  private evadeFeedback: EvadeFeedback = 'none';
  private evadeFeedbackTimer = 0;
  private evadeCooldown = 0;
  private ringSmooth = 0;
  private warningBeepTimer = 0;
  private lastIncomingStatus: IncomingMissileStatus = EMPTY_INCOMING_STATUS;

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

    const triggerCrash = (): void => {
      this.aircraft.state.health = 0;
      this.particles.emitExplosion(this.aircraft.state.position, 34);
      this.sound.playExplosion();
      const groundZ = getGroundHeight(
        this.aircraft.state.position.x,
        this.aircraft.state.position.y
      );
      if (this.aircraft.state.position.z > groundZ + 4) {
        this.wrecks.spawn(
          this.aircraft.state.position,
          this.aircraft.state.velocity,
          this.aircraft.state.yaw,
          this.aircraft.state.pitch,
          this.aircraft.state.roll,
          false
        );
      }
      this.ejection.start(this.aircraft.state.position, this.aircraft.state.yaw);
      this.lockTimer = 0;
      this.lockTargetIdx = -1;
      if (this.camera.getMode() === 'cockpit') {
        this.preCrashCameraMode = 'cockpit';
        this.camera.setMode('chase');
      }
    };

    if (this.missileCooldown > 0) {
      this.missileCooldown = Math.max(0, this.missileCooldown - dt);
    }
    if (this.evadeFeedbackTimer > 0) {
      this.evadeFeedbackTimer = Math.max(0, this.evadeFeedbackTimer - dt);
      if (this.evadeFeedbackTimer === 0) this.evadeFeedback = 'none';
    }
    if (this.evadeCooldown > 0) {
      this.evadeCooldown = Math.max(0, this.evadeCooldown - dt);
    }

    if (this.ejection.isActive()) {
      const ejRes = this.ejection.update(dt);
      if (ejRes.completed) {
        this.aircraft.state.position = { ...ejRes.finalPos };
        this.aircraft.state.yaw = ejRes.finalYaw;
        this.aircraft.state.pitch = 0;
        this.aircraft.state.roll = 0;
        this.aircraft.state.speed = 135;
        this.aircraft.state.health = 100;
        this.aircraft.state.barrelRollTimer = 0;
        if (this.preCrashCameraMode) {
          this.camera.setMode(this.preCrashCameraMode);
          this.preCrashCameraMode = null;
        }
      }
    } else {
      const crashed = this.aircraft.update(this.input, dt, getGroundHeight);
      if (crashed) {
        triggerCrash();
      } else {
        if (this.input.isDown('Space')) {
          if (this.projectiles.tryFire(this.aircraft.state)) {
            this.sound.playShoot();
          }
        }

        // Sideways 360 barrel roll evasion (X or F)
        if (this.input.wasJustPressed('KeyX') || this.input.wasJustPressed('KeyF')) {
          if (this.evadeCooldown <= 0 && triggerBarrelRoll(this.aircraft.state)) {
            this.evadeCooldown = 1.6;
            this.sound.playEvadeWhoosh();
            // Only missiles inside the evade window (time-to-impact) are dodged;
            // pressing earlier wastes the roll.
            const evaded = this.missiles.triggerEvasion(
              this.aircraft.state.position,
              this.aircraft.state.velocity
            );
            if (evaded > 0) {
              this.evadeFeedback = 'evaded';
              this.evadeFeedbackTimer = 1.25;
            } else if (this.lastIncomingStatus.count > 0) {
              this.evadeFeedback = 'early';
              this.evadeFeedbackTimer = 0.9;
            }
          }
        }

        // 1-second automatic homing missile lock-on
        if (this.missileCooldown <= 0) {
          const candidate = this.enemies.findLockCandidate(
            this.aircraft.state.position,
            this.aircraft.state.yaw,
            this.aircraft.state.pitch
          );
          if (candidate && candidate.index === this.lockTargetIdx) {
            this.lockTimer += dt;
            if (this.lockTimer >= 1.0) {
              this.missiles.launchPlayerMissile(
                this.aircraft.state.position,
                this.aircraft.state.yaw,
                this.aircraft.state.pitch,
                candidate.index,
                this.aircraft.state.speed
              );
              this.sound.playMissileLaunch();
              this.lockTimer = 0;
              this.lockTargetIdx = -1;
              this.missileCooldown = 2.4;
            }
          } else if (candidate) {
            this.lockTargetIdx = candidate.index;
            this.lockTimer = dt;
          } else {
            this.lockTargetIdx = -1;
            this.lockTimer = 0;
          }
        } else {
          this.lockTargetIdx = -1;
          this.lockTimer = 0;
        }
      }
    }

    const onEnemyKilled = (pos: { x: number; y: number; z: number }, enemyIdx?: number): void => {
      if (enemyIdx !== undefined) {
        const e = this.enemies.getEnemies()[enemyIdx];
        if (e) {
          this.wrecks.spawn(
            e.position,
            {
              x: Math.sin(e.yaw) * e.speed,
              y: Math.cos(e.yaw) * e.speed,
              z: 0,
            },
            e.yaw,
            e.pitch,
            e.roll,
            true
          );
        }
      }
      this.particles.emitExplosion(pos, 28);
      this.sound.playExplosion();
      this.score += 1;
      if (this.score > this.settings.bestScore) {
        this.settings.bestScore = this.score;
        saveSettings(this.settings);
      }
    };

    this.projectiles.update(dt);
    this.enemies.update(
      dt,
      this.aircraft.state.position,
      !this.ejection.isActive(),
      this.projectiles,
      this.missiles,
      (pos) => onEnemyKilled(pos),
      () => this.sound.playMissileLaunch()
    );
    this.missiles.update(
      dt,
      this.aircraft.state.position,
      this.enemies.getEnemies(),
      (enemyIdx, pos) => {
        onEnemyKilled(pos, enemyIdx);
        this.enemies.destroyEnemy(enemyIdx);
      },
      () => {
        if (this.ejection.isActive()) return;
        if (this.aircraft.state.health > 50) {
          this.aircraft.state.health = Math.max(0, this.aircraft.state.health - 50);
          this.particles.emitExplosion(this.aircraft.state.position, 18);
          this.sound.playExplosion();
        } else {
          triggerCrash();
        }
      },
      getGroundHeight
    );

    this.wrecks.update(dt, this.particles, getGroundHeight, (impactPos) => {
      this.particles.emitExplosion(impactPos, 24);
      this.sound.playExplosion();
    });

    for (const ev of this.missiles.drainEvents()) {
      if (ev.type === 'dodge') {
        this.particles.emitSpark(ev.position, 12);
      } else {
        this.particles.emitExplosion(ev.position, 10);
      }
    }

    this.lastIncomingStatus = this.missiles.getIncomingStatus(
      this.aircraft.state.position,
      this.aircraft.state.velocity
    );
    // Smooth the ring so it never jitters, but snap to exactly 1 the moment the real
    // evade window opens so the ring and the gameplay rule can never disagree.
    if (!this.lastIncomingStatus.ringVisible) {
      this.ringSmooth = 0;
    } else if (this.lastIncomingStatus.inEvadeWindow) {
      this.ringSmooth = 1;
    } else if (this.ringSmooth === 0) {
      this.ringSmooth = this.lastIncomingStatus.ringProgress;
    } else {
      this.ringSmooth = Math.min(
        0.999,
        expLerp(this.ringSmooth, this.lastIncomingStatus.ringProgress, 18, dt)
      );
    }
    if (!this.ejection.isActive() && this.lastIncomingStatus.count > 0) {
      this.warningBeepTimer -= dt;
      if (this.warningBeepTimer <= 0) {
        this.sound.playWarningBeep(this.lastIncomingStatus.inEvadeWindow);
        this.warningBeepTimer = this.lastIncomingStatus.inEvadeWindow ? 0.16 : 0.42;
      }
    } else {
      this.warningBeepTimer = 0;
    }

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
      lockProgress: this.lockTimer,
      incoming: this.lastIncomingStatus,
      evadeFeedback: this.evadeFeedback,
      evadeReady: this.evadeCooldown <= 0,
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
    this.missiles.collectRenderables(cam, this.renderables);
    this.wrecks.collectRenderables(
      cam,
      this.spriteRenderer,
      this.enemies.getSpriteRenderer(),
      this.renderables
    );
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

    if (!this.ejection.isActive() && this.lockTargetIdx >= 0 && this.lockTimer > 0) {
      const targetEnemy = this.enemies.getEnemies()[this.lockTargetIdx];
      if (targetEnemy && targetEnemy.alive) {
        this.hud.renderLockReticle(ctx, cam, targetEnemy.position, this.lockTimer);
      }
    }

    if (!this.ejection.isActive() && this.lastIncomingStatus.ringVisible) {
      this.hud.renderEvasionRings(
        ctx,
        cam,
        camMode,
        this.aircraft.state.position,
        this.lastIncomingStatus,
        this.ringSmooth,
        performance.now() * 0.001,
        this.evadeCooldown <= 0
      );
    }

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
