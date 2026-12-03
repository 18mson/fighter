import { SoundEngine } from '../audio/SoundEngine';
import { CameraController } from '../camera/CameraController';
import { RescueCamera } from '../camera/RescueCamera';
import { ParticleSystem } from '../effects/ParticleSystem';
import { CanvasRenderer } from '../engine/CanvasRenderer';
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
import { RenderPipeline } from '../rendering/RenderPipeline';
import { createAircraftSpriteAtlas } from '../sprites/AircraftSprite';
import { BuffModal } from '../ui/BuffModal';
import { DebugPanel } from '../ui/DebugPanel';
import { HUD, type EvadeFeedback } from '../ui/HUD';
import { loadSettings, saveSettings, type GameSettings } from '../ui/SettingsPanel';
import { expLerp } from '../utils/MathUtils';
import { World } from '../world/World';
import { type QualityPreset } from './GameConfig';
import { GameLoop } from './GameLoop';
import { InputManager } from './InputManager';
import { parseQueryHarness } from './QueryHarness';
import { RoguelikeManager } from './RoguelikeManager';

export class Game {
  private readonly renderer: CanvasRenderer;
  private readonly input = new InputManager();
  private readonly loop: GameLoop;
  private readonly camera = new CameraController();
  private readonly rescueCamera = new RescueCamera();
  private readonly world: World;
  private readonly aircraft = new Aircraft();
  private readonly ejection = new EjectionSequence();
  private readonly enemies = new EnemyManager(5);
  private readonly projectiles = new ProjectileSystem();
  private readonly missiles = new MissileSystem();
  private readonly particles = new ParticleSystem();
  private readonly wrecks = new WreckSystem();
  private readonly sound = new SoundEngine();
  private readonly pipeline = new RenderPipeline();
  private readonly roguelike = new RoguelikeManager();
  private readonly spriteRenderer: SpriteStackRenderer;
  private readonly hud: HUD;
  private readonly debugPanel: DebugPanel;
  private readonly buffModal: BuffModal;
  private readonly settings: GameSettings;

  private frozen = false;
  private showGrid = false;
  private showSliceDebug = false;
  private score = 0;
  private shakeIntensity = 0;
  private lockTargetIdx = -1;
  private lockTimer = 0;
  private departureVaporTimer = 0;
  private missileCooldown = 0;
  private rearMissileCooldown = 0;
  private empCooldownTimer = 0;
  private repairCooldownTimer = 0;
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
    debugContainer: HTMLElement,
    buffContainer: HTMLElement
  ) {
    const harness = parseQueryHarness();
    this.settings = loadSettings();
    const initialQuality = harness.quality ?? this.settings.quality;
    this.renderer = new CanvasRenderer(canvas, initialQuality);
    this.hud = new HUD(hudContainer);
    this.debugPanel = new DebugPanel(debugContainer);
    this.buffModal = new BuffModal(buffContainer);

    const initialSeed =
      harness.seed ?? Math.floor(Math.random() * 900000) + 100000;
    this.world = new World(initialSeed);
    this.sound.setMuted(this.settings.muted);
    this.world.weather = harness.weather ?? this.settings.weather;
    if (harness.time !== undefined) {
      this.world.time = harness.time;
    }
    this.world.setCloudCount(this.settings.cloudCount);
    this.frozen = harness.freeze;

    const atlas = createAircraftSpriteAtlas();
    this.spriteRenderer = new SpriteStackRenderer(atlas.canvas, atlas.stack);

    this.aircraft.setProceduralStart(this.world.seed);
    if (harness.pose === 'low') {
      this.aircraft.state.position.z = 54;
      this.aircraft.state.pitch = 0.02;
    } else if (harness.pose === 'dive') {
      this.aircraft.state.position.z = 165;
      this.aircraft.state.pitch = -0.38;
    } else if (harness.pose === 'bank') {
      this.aircraft.state.roll = 0.72;
      this.aircraft.state.pitch = 0.08;
    }

    this.world.update(harness.time ?? 0, this.aircraft.state.position);
    if (harness.time !== undefined) {
      this.world.time = harness.time;
    }
    this.enemies.spawnProcedural(this.aircraft.state.position, this.aircraft.state.yaw);
    if (harness.cam) {
      this.camera.setMode(harness.cam);
    }
    this.camera.snapToTarget(this.aircraft.state);

    if (harness.eject) {
      this.startEjectionSequence(this.aircraft.state.position, this.aircraft.state.yaw);
      const steps = Math.round((harness.et ?? 0) * 60);
      for (let i = 0; i < steps; i++) {
        const dtStep = 1 / 60;
        this.particles.update(
          { ...this.aircraft.state, position: { x: 999999, y: 999999, z: 999 } },
          dtStep,
          0
        );
        if (this.ejection.isActive()) {
          const ejRes = this.ejection.update(dtStep);
          this.rescueCamera.updateTimeline(
            dtStep,
            this.ejection.getElapsed(),
            this.ejection.getPilotPosition(),
            this.ejection.getJetPosition()
          );
          if (this.ejection.getPhase() === 'departure') {
            this.departureVaporTimer -= dtStep;
            if (this.departureVaporTimer <= 0) {
              this.departureVaporTimer = 0.06;
              this.particles.emitDepartureVapor(this.ejection.getJetPosition(), this.ejection.getJetYaw());
            }
          }
          if (ejRes.completed) {
            this.completeEjectionHandoff(ejRes, this.roguelike.modifiers.maxHealth);
          }
          this.world.update(dtStep, this.ejection.getFocusPosition());
          this.camera.update(this.aircraft.state, dtStep);
        } else {
          this.aircraft.update(
            this.input,
            dtStep,
            (x, y) => this.world.getGroundHeightAt(x, y),
            this.roguelike.modifiers.speedMul,
            this.roguelike.modifiers.boostRegenMul
          );
          this.world.update(dtStep, this.aircraft.state.position);
          this.camera.update(this.aircraft.state, dtStep);
        }
      }
    }

    this.loop = new GameLoop(
      (dt) => this.update(dt),
      () => this.render()
    );

    this.input.attach(canvas);
    hudContainer.addEventListener('click', this.onHudClick);
    window.addEventListener('resize', this.onWindowResize);
    window.addEventListener('keydown', this.onFirstInteraction, { once: true });
    window.addEventListener('pointerdown', this.onFirstInteraction, { once: true });
  }

  private readonly onHudClick = (e: MouseEvent): void => {
    const target = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-hud-action]');
    if (!target) return;
    const action = target.dataset.hudAction;
    if (action === 'cam') this.camera.cycleMode();
    else if (action === 'weather') {
      this.settings.weather = this.world.cycleWeather();
      saveSettings(this.settings);
    } else if (action === 'quality') {
      this.cycleQuality();
    } else if (action === 'mute') {
      this.settings.muted = this.sound.toggleMute();
      saveSettings(this.settings);
    } else if (action === 'debug') {
      this.debugPanel.toggle();
    }
  };

  private cycleQuality(): void {
    const order: QualityPreset[] = ['low', 'medium', 'high'];
    const next = order[(order.indexOf(this.renderer.quality) + 1) % order.length];
    this.renderer.setQuality(next);
    this.settings.quality = next;
    saveSettings(this.settings);
  }

  private startEjectionSequence(crashPos: { x: number; y: number; z: number }, yaw: number): void {
    this.ejection.start(crashPos, yaw);
    this.rescueCamera.reset(crashPos, yaw);
    this.rescueCamera.updateTimeline(
      0,
      0,
      this.ejection.getPilotPosition(),
      this.ejection.getJetPosition()
    );
    this.camera.beginCinematic(this.rescueCamera);
    this.particles.emitSpark({ x: crashPos.x, y: crashPos.y, z: crashPos.z + 6 }, 16);
    this.departureVaporTimer = 0;
  }

  private completeEjectionHandoff(
    ejRes: { finalPos: { x: number; y: number; z: number }; finalYaw: number; finalSpeed: number; finalPitch: number },
    maxHealth: number
  ): void {
    this.aircraft.state.position = { ...ejRes.finalPos };
    this.aircraft.state.yaw = ejRes.finalYaw;
    this.aircraft.state.pitch = ejRes.finalPitch;
    this.aircraft.state.roll = 0;
    this.aircraft.state.speed = ejRes.finalSpeed;
    const cp = Math.cos(ejRes.finalPitch);
    this.aircraft.state.velocity = {
      x: Math.sin(ejRes.finalYaw) * cp * ejRes.finalSpeed,
      y: Math.cos(ejRes.finalYaw) * cp * ejRes.finalSpeed,
      z: Math.sin(ejRes.finalPitch) * ejRes.finalSpeed,
    };
    this.aircraft.state.health = maxHealth;
    this.aircraft.state.barrelRollTimer = 0;
    this.aircraft.state.altitudeAboveGround = Math.max(
      0,
      ejRes.finalPos.z - this.world.getGroundHeightAt(ejRes.finalPos.x, ejRes.finalPos.y)
    );
    this.camera.endCinematic();
  }

  start(): void {
    this.loop.start();
  }

  destroy(): void {
    this.loop.stop();
    window.removeEventListener('resize', this.onWindowResize);
  }

  private update(dt: number): void {
    if (this.buffModal.isOpen()) {
      if (this.input.wasJustPressed('Digit1')) this.buffModal.pickIndex(0);
      else if (this.input.wasJustPressed('Digit2')) this.buffModal.pickIndex(1);
      else if (this.input.wasJustPressed('Digit3')) this.buffModal.pickIndex(2);
      this.input.endFrame();
      return;
    }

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
    if (this.input.wasJustPressed('KeyP')) {
      this.cycleQuality();
    }

    if (this.frozen) {
      const mods = this.roguelike.modifiers;
      this.hud.update({
        aircraft: this.aircraft.state,
        maxHealth: mods.maxHealth,
        level: this.roguelike.level,
        killsInLevel: this.roguelike.killsInLevel,
        killsRequired: this.roguelike.killsRequired,
        empUnlocked: mods.empUnlocked,
        empCooldown: this.empCooldownTimer,
        repairUnlocked: mods.repairUnlocked,
        repairCooldown: this.repairCooldownTimer,
        activeBuffs: this.roguelike.activeBuffs,
        cameraMode: this.camera.getMode(),
        quality: this.renderer.quality,
        seed: this.world.seed,
        mouseSteer: this.input.isMouseSteerEnabled(),
        weather: this.world.weather,
        muted: this.sound.isMuted(),
        score: this.score,
        bestScore: this.settings.bestScore,
        ejectionPhase: this.ejection.getPhase(),
        lockProgress: 0,
        incoming: this.lastIncomingStatus,
        evadeFeedback: this.evadeFeedback,
        evadeReady: true,
      });
      this.debugPanel.update({
        loop: this.loop.getStats(),
        profiler: this.pipeline.getProfilerSnapshot(),
        cameraMode: this.camera.getMode(),
        quality: this.renderer.quality,
        internalWidth: this.renderer.internalWidth,
        internalHeight: this.renderer.internalHeight,
        aircraft: this.aircraft.state,
        visibleObjects: this.pipeline.getVisibleObjectsCount(),
        activeChunks: this.world.getActiveChunkCount(),
        enemiesAlive: this.enemies.getAliveCount(),
        seed: this.world.seed,
        showGrid: this.showGrid,
        showSliceDebug: this.showSliceDebug,
      });
      this.input.endFrame();
      return;
    }

    const getGroundHeight = (x: number, y: number): number =>
      this.world.getGroundHeightAt(x, y);

    const triggerCrash = (): void => {
      this.aircraft.state.health = 0;
      this.score = 0;
      this.roguelike.resetRun();
      this.enemies.setLevelScale(1);
      this.empCooldownTimer = 0;
      this.repairCooldownTimer = 0;
      this.shakeIntensity = 6.5;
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
      this.startEjectionSequence(this.aircraft.state.position, this.aircraft.state.yaw);
      this.lockTimer = 0;
      this.lockTargetIdx = -1;
    };

    if (this.missileCooldown > 0) {
      this.missileCooldown = Math.max(0, this.missileCooldown - dt);
    }
    if (this.rearMissileCooldown > 0) {
      this.rearMissileCooldown = Math.max(0, this.rearMissileCooldown - dt);
    }
    if (this.empCooldownTimer > 0) {
      this.empCooldownTimer = Math.max(0, this.empCooldownTimer - dt);
    }
    if (this.repairCooldownTimer > 0) {
      this.repairCooldownTimer = Math.max(0, this.repairCooldownTimer - dt);
    }
    if (this.shakeIntensity > 0) {
      this.shakeIntensity = Math.max(0, this.shakeIntensity - 18 * dt);
    }
    if (this.evadeFeedbackTimer > 0) {
      this.evadeFeedbackTimer = Math.max(0, this.evadeFeedbackTimer - dt);
      if (this.evadeFeedbackTimer === 0) this.evadeFeedback = 'none';
    }
    if (this.evadeCooldown > 0) {
      this.evadeCooldown = Math.max(0, this.evadeCooldown - dt);
    }

    const mods = this.roguelike.modifiers;
    if (this.ejection.isActive()) {
      const ejRes = this.ejection.update(dt);
      this.rescueCamera.updateTimeline(
        dt,
        this.ejection.getElapsed(),
        this.ejection.getPilotPosition(),
        this.ejection.getJetPosition()
      );
      if (this.ejection.getPhase() === 'departure') {
        this.departureVaporTimer -= dt;
        if (this.departureVaporTimer <= 0) {
          this.departureVaporTimer = 0.06;
          this.particles.emitDepartureVapor(this.ejection.getJetPosition(), this.ejection.getJetYaw());
        }
      }
      if (ejRes.completed) {
        this.completeEjectionHandoff(ejRes, mods.maxHealth);
      }
    } else {
      const crashed = this.aircraft.update(
        this.input,
        dt,
        getGroundHeight,
        mods.speedMul,
        mods.boostRegenMul
      );
      if (crashed) {
        triggerCrash();
      } else {
        if (this.input.isDown('Space')) {
          if (
            this.projectiles.tryFire(
              this.aircraft.state,
              mods.cannonCooldownMul,
              mods.spreadShot
            )
          ) {
            this.sound.playShoot();
          }
        }

        // Active tactical skill [Q]: EMP Flare (detonates all incoming enemy missiles)
        if (
          mods.empUnlocked &&
          this.input.wasJustPressed('KeyQ') &&
          this.empCooldownTimer <= 0
        ) {
          this.empCooldownTimer = mods.empCooldown;
          this.missiles.clearAllIncomingEnemyMissiles();
          this.particles.emitSpark(this.aircraft.state.position, 22);
          this.sound.playEvadeWhoosh();
        }

        // Active tactical skill [E]: Repair Drone (restores HP)
        if (
          mods.repairUnlocked &&
          this.input.wasJustPressed('KeyE') &&
          this.repairCooldownTimer <= 0 &&
          this.aircraft.state.health < mods.maxHealth
        ) {
          this.repairCooldownTimer = mods.repairCooldown;
          this.aircraft.state.health = Math.min(
            mods.maxHealth,
            this.aircraft.state.health + mods.repairAmount
          );
          this.sound.playWarningBeep(false);
        }

        // Unguided rear counter-missile (Z): straight backward, intercepts incoming missiles
        if (this.input.wasJustPressed('KeyZ') && this.rearMissileCooldown <= 0) {
          this.rearMissileCooldown = 1.2 * mods.missileCooldownMul;
          this.missiles.launchPlayerRearMissile(
            this.aircraft.state.position,
            this.aircraft.state.yaw,
            this.aircraft.state.pitch
          );
          this.sound.playMissileLaunch();
        }

        // Sideways 360 barrel roll evasion (X or F): left when turning left, right otherwise
        if (this.input.wasJustPressed('KeyX') || this.input.wasJustPressed('KeyF')) {
          const yawInput = this.aircraft.readInput(this.input).yawInput;
          if (this.evadeCooldown <= 0 && triggerBarrelRoll(this.aircraft.state, yawInput)) {
            this.evadeCooldown = 1.6 * mods.evadeCooldownMul;
            this.sound.playEvadeWhoosh();
            const evaded = this.missiles.triggerEvasion(
              this.aircraft.state.position,
              this.aircraft.state.velocity,
              mods.evadeWindowBonus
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

        // Automatic homing missile lock-on
        if (this.missileCooldown <= 0) {
          const candidate = this.enemies.findLockCandidate(
            this.aircraft.state.position,
            this.aircraft.state.yaw,
            this.aircraft.state.pitch
          );
          const lockDuration = 1.0 * mods.lockTimeMul;
          if (candidate && candidate.index === this.lockTargetIdx) {
            this.lockTimer += dt;
            if (this.lockTimer >= lockDuration) {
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
              this.missileCooldown = 2.4 * mods.missileCooldownMul;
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
      if (!this.ejection.isActive() && this.roguelike.recordKill()) {
        const cleared = this.roguelike.level;
        const cards = this.roguelike.drawThreeBuffs(this.world.seed + this.score);
        this.buffModal.show(cleared, cards, (chosenId) => {
          const heal = this.roguelike.applyBuff(chosenId);
          if (heal > 0) {
            this.aircraft.state.health = Math.min(
              this.roguelike.modifiers.maxHealth,
              this.aircraft.state.health + heal
            );
          }
          this.roguelike.advanceLevel();
          this.enemies.setLevelScale(this.roguelike.level);
        });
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
          this.shakeIntensity = 4.5;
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
      this.aircraft.state.velocity,
      mods.evadeWindowBonus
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
      this.camera.update(this.aircraft.state, dt);
    }

    this.sound.update(this.aircraft.state, isEjecting);

    this.hud.update({
      aircraft: this.aircraft.state,
      maxHealth: mods.maxHealth,
      level: this.roguelike.level,
      killsInLevel: this.roguelike.killsInLevel,
      killsRequired: this.roguelike.killsRequired,
      empUnlocked: mods.empUnlocked,
      empCooldown: this.empCooldownTimer,
      repairUnlocked: mods.repairUnlocked,
      repairCooldown: this.repairCooldownTimer,
      activeBuffs: this.roguelike.activeBuffs,
      cameraMode: this.camera.getMode(),
      quality: this.renderer.quality,
      seed: this.world.seed,
      mouseSteer: this.input.isMouseSteerEnabled(),
      weather: this.world.weather,
      muted: this.sound.isMuted(),
      score: this.score,
      bestScore: this.settings.bestScore,
      ejectionPhase: this.ejection.getPhase(),
      lockProgress: this.lockTimer / Math.max(0.1, mods.lockTimeMul),
      incoming: this.lastIncomingStatus,
      evadeFeedback: this.evadeFeedback,
      evadeReady: this.evadeCooldown <= 0,
    });

    this.debugPanel.update({
      loop: this.loop.getStats(),
      profiler: this.pipeline.getProfilerSnapshot(),
      cameraMode: this.camera.getMode(),
      quality: this.renderer.quality,
      internalWidth: this.renderer.internalWidth,
      internalHeight: this.renderer.internalHeight,
      aircraft: this.aircraft.state,
      visibleObjects: this.pipeline.getVisibleObjectsCount(),
      activeChunks: this.world.getActiveChunkCount(),
      enemiesAlive: this.enemies.getAliveCount(),
      seed: this.world.seed,
      showGrid: this.showGrid,
      showSliceDebug: this.showSliceDebug,
    });

    this.input.endFrame();
  }

  private render(): void {
    this.pipeline.render(this.renderer, {
      camera: this.camera.getState(),
      cameraMode: this.camera.getMode(),
      world: this.world,
      aircraft: this.aircraft,
      enemies: this.enemies,
      projectiles: this.projectiles,
      missiles: this.missiles,
      wrecks: this.wrecks,
      particles: this.particles,
      ejection: this.ejection,
      spriteRenderer: this.spriteRenderer,
      hud: this.hud,
      lockTargetIdx: this.lockTargetIdx,
      lockProgress: this.lockTimer / Math.max(0.1, this.roguelike.modifiers.lockTimeMul),
      incoming: this.lastIncomingStatus,
      ringSmooth: this.ringSmooth,
      evadeReady: this.evadeCooldown <= 0,
      showGrid: this.showGrid,
      showSliceDebug: this.showSliceDebug,
      shakeIntensity: this.shakeIntensity,
      cockpitOptions: {
        maxHealth: this.roguelike.modifiers.maxHealth,
        level: this.roguelike.level,
        killsInLevel: this.roguelike.killsInLevel,
        killsRequired: this.roguelike.killsRequired,
        empUnlocked: this.roguelike.modifiers.empUnlocked,
        empCooldown: this.empCooldownTimer,
        repairUnlocked: this.roguelike.modifiers.repairUnlocked,
        repairCooldown: this.repairCooldownTimer,
      },
    });
  }
}
