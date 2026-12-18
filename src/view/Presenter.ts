import { rescueGainScale, SoundEngine, type SpatialAudio } from '../audio/SoundEngine';
import { handleSimAudioEvent } from './AudioDirector';
import { RESCUE_TIMELINE } from '../entities/EjectionSequence';
import { CameraController } from '../camera/CameraController';
import { RescueCamera } from '../camera/RescueCamera';
import { HeadTracker, applyHeadTracking } from '../camera/HeadTracker';
import { BossCinematicCamera } from '../camera/BossCinematicCamera';
import type { InputManager } from '../core/InputManager';
import type { BuffOfferCard } from '../core/RoguelikeManager';
import { recordRun } from '../core/runStats';
import { type QualityPreset } from '../core/GameConfig';
import type { LoopStats } from '../core/GameLoop';
import type { NetworkQuality } from '../core/MatchDriver';
import { ParticleSystem } from '../effects/ParticleSystem';
import { CanvasRenderer } from '../engine/CanvasRenderer';
import { SpriteStackRenderer } from '../engine/SpriteStack';
import { EMPTY_INCOMING_STATUS } from '../entities/MissileSystem';
import { RenderPipeline } from '../rendering/RenderPipeline';
import type { PlayerId } from '../sim/ids';
import type { PlayerSim } from '../sim/PlayerSim';
import type { SimEvent } from '../sim/SimEvents';
import type { Simulation } from '../sim/Simulation';
import { createAircraftSpriteAtlas } from '../sprites/AircraftSprite';
import { useGameStore } from '../store/gameStore';
import type { HudAction } from '../components/HudOverlay';
import { HUD, type EvadeFeedback } from '../ui/HUD';
import { saveSettings, type GameSettings } from '../ui/SettingsPanel';
import { clamp, expLerp, radToDeg, wrapAngle } from '../utils/MathUtils';
import { MECH_AIM_TIME } from '../sim/MechArms';
import type { Vector3 } from '../types';
import { CARRIER_CARVE_PROFILE, JET_CARVE_PROFILE, MECH_CARVE_PROFILE } from '../world/CloudCarve';
import type { World } from '../world/World';
import type { WeatherMode } from '../world/Ocean';
import { EnemyView } from './EnemyView';
import { syncHudToStore, type HudSyncTracker } from './HudSync';
import { LowHpFeedback } from './LowHpFeedback';
import { PerfectEvadeFx } from './PerfectEvadeFx';
import { TimeDilation, type DilationPulse } from './TimeDilation';
import {
  primaryKeyLabel,
  sanitizeKeyBindings,
  type KeyBindingsMap,
} from '../core/KeyBindings';

/** Micro freeze-frame on kills: near-stop for a blink, then release. */
const HITSTOP_PULSE: DilationPulse = { minScale: 0.12, attackSec: 0.016, holdEndSec: 0.05, totalSec: 0.18 };
/** Longer beat for boss kills and clutch finishes. */
const BIG_MOMENT_PULSE: DilationPulse = { minScale: 0.3, attackSec: 0.05, holdEndSec: 0.7, totalSec: 1.4 };
const COMBO_WINDOW_SEC = 4;
const PERFECT_CHAIN_WINDOW_MS = 25000;

export interface PresenterDeps {
  canvas: HTMLCanvasElement;
  hudContainer?: HTMLElement;
  debugContainer?: HTMLElement;
  buffContainer?: HTMLElement;
  sim: Simulation;
  world: World;
  localPlayerId: PlayerId;
  input: InputManager;
  settings: GameSettings;
  initialQuality: QualityPreset;
  getLoopStats: () => LoopStats;
  /** Relays the player's offer-card pick to whoever owns the simulation (local sim or the host). */
  onChooseOfferCard: (card: BuffOfferCard) => void;
  /** Offline director single: rerolling the seed starts a fresh run (handled by Game/App). */
  onRerollSeed?: () => void;
  /** Master switch for the perfect-evade slow-mo pulse (setting). Default true. */
  slowMoEnabled?: boolean;
  /** ESC pause is offline-only: online the host owns the tick rate. */
  allowPause?: boolean;
  /** Rebindable keyboard slots; updated live via setKeyBindings. */
  keyBindings?: KeyBindingsMap;
  /** Optional one-line network status for the debug panel. */
  getNetStatus?: () => string | null;
  getNetworkQuality?: () => NetworkQuality | null;
  debugEnabled?: boolean;
}

/**
 * Everything the player sees and hears: camera, HUD, sound, particles, screen shake and the
 * rescue cutscene. It only reads the Simulation and reacts to SimEvents; it never changes
 * gameplay state (the one exception is relaying a buff choice, which goes through the sim API).
 */
export class Presenter {
  readonly renderer: CanvasRenderer;
  readonly camera = new CameraController();

  private readonly dilation = new TimeDilation();
  private wingVaporTimer = 0;
  private lastRescueDistance: number | null = null;
  private smoothRescueDistance: number | null = null;
  private rescueClosingSpeed = 0;
  private prevEjectionPhase: string | null = null;
  private readonly rescueCamera = new RescueCamera();
  private readonly bossCam = new BossCinematicCamera();
  private bossCinematicActive = false;
  private bossCamActive = false;
  private bossStingPlayed = false;
  private lastBossDistance: number | null = null;
  private bossClosingSpeed = 0;
  private knownEnemyIds = new Set<number>();
  private readonly particles = new ParticleSystem();
  private readonly sound = new SoundEngine();
  private readonly pipeline = new RenderPipeline();
  private readonly headTracker = new HeadTracker();
  private readonly enemyView = new EnemyView();
  private readonly spriteRenderer: SpriteStackRenderer;
  private readonly hud: HUD;

  private readonly sim: Simulation;
  private readonly world: World;
  private readonly localId: PlayerId;
  private readonly settings: GameSettings;
  private readonly getLoopStats: () => LoopStats;

  private showGrid = false;
  private showSliceDebug = false;
  private shakeIntensity = 0;
  private departureVaporTimer = 0;
  private evadeFeedback: EvadeFeedback = 'none';
  private evadeFeedbackTimer = 0;
  private perfectHealAmount = 0;
  private comboCount = 0;
  private comboTimer = 0;
  private perfectChain = 0;
  private lastPerfectAtMs = 0;
  private grazeTimer = 0;
  private transientBanner: string | null = null;
  private transientBannerTimer = 0;
  private prevBoosting = false;
  private prevLockReady = false;
  private paused = false;
  /** Active Flare Mine zones by position, counting down with sim steps (visual only). */
  private flareZones: { position: { x: number; y: number; z: number }; radius: number; ttl: number; durationSec: number }[] = [];
  private lastLevel = 0;
  private readonly lowHp = new LowHpFeedback();
  private lowHpPublished = { intensity: -1, pulse: -1 };
  private keyBindings: KeyBindingsMap = sanitizeKeyBindings(undefined);
  private controlsPanelOpen = false;
  private hitMarkerTimer = 0;
  private damageDirectionTimer = 0;
  private damageDirectionDegrees = 0;
  private lastLocalPos: Vector3 | null = null;
  private ringSmooth = 0;
  private warningBeepTimer = 0;
  private readonly hudSync: HudSyncTracker = { lastKey: '', lastPushMs: 0 };
  private readonly perfectEvadeFx = new PerfectEvadeFx();
  private lastFxAtMs = 0;
  private lastEvadeFlashCss = -1;
  private lastEvadeLinesCss = -1;
  private prevDilationScale = 1;
  private releasePending = false;
  private objectiveHint = '';
  private objectiveHintTimer = 0;
  /** Weather to restore after a Storm-modifier level (null = no storm override active). */
  private preStormWeather: WeatherMode | null = null;
  private lastObjectivePhaseKey = '';

  private readonly onWindowResize = (): void => {
    this.renderer.resize();
  };

  private readonly onFirstInteraction = (): void => {
    this.sound.unlock();
  };

  isBossCinematic(): boolean {
    return this.bossCamActive;
  }

  /** Ends the boss cinematic camera (letterbox stays off too). Safe to call anytime. */
  endBossCinematic(): void {
    if (this.bossCamActive) {
      this.camera.endCinematic();
      this.bossCamActive = false;
    }
    this.bossCinematicActive = false;
  }

  handleHudAction(action: HudAction): void {
    if (action === 'cam') this.camera.cycleMode();
    else if (action === 'weather') {
      if (this.preStormWeather === null) {
        this.settings.weather = this.world.cycleWeather();
        saveSettings(this.settings);
      }
    } else if (action === 'quality') this.cycleQuality();
    else if (action === 'mute') {
      this.settings.muted = this.sound.toggleMute();
      saveSettings(this.settings);
    } else if (action === 'debug') {
      useGameStore.getState().toggleDebug();
    } else if (action === 'pause') {
      this.togglePause();
    } else if (action === 'skipCinematic') {
      this.endBossCinematic();
    } else if (action === 'headtrack') {
      this.toggleHeadTracking();
    } else if (action === 'headtrackRecenter') {
      this.headTracker.recenter();
    }
  }

  private toggleHeadTracking(): void {
    const enable = !this.settings.headTrackingEnabled;
    this.settings.headTrackingEnabled = enable;
    saveSettings(this.settings);
    if (enable) void this.headTracker.start();
    else this.headTracker.stop();
  }

  constructor(private readonly deps: PresenterDeps) {
    this.sim = deps.sim;
    this.world = deps.world;
    this.localId = deps.localPlayerId;
    this.settings = deps.settings;
    this.getLoopStats = deps.getLoopStats;
    if (deps.keyBindings) this.keyBindings = deps.keyBindings;

    this.renderer = new CanvasRenderer(deps.canvas, deps.initialQuality);
    this.hud = new HUD(deps.hudContainer);
    this.sound.setMuted(this.settings.muted);

    const atlas = createAircraftSpriteAtlas();
    this.spriteRenderer = new SpriteStackRenderer(atlas.canvas, atlas.stack);

    window.addEventListener('resize', this.onWindowResize);
    window.addEventListener('keydown', this.onFirstInteraction, { once: true });
    window.addEventListener('pointerdown', this.onFirstInteraction, { once: true });
  }

  private get local(): PlayerSim {
    const p = this.sim.getPlayer(this.localId);
    if (!p) throw new Error('Local player is not in the simulation');
    return p;
  }

  destroy(): void {
    window.removeEventListener('resize', this.onWindowResize);
    this.headTracker.stop();
    this.sound.dispose();
    this.lowHp.reset();
    this.publishLowHp(0, 0);
    this.resetPerfectEvadeFx();
    useGameStore.getState().reset();
  }

  /** Silences looping engine/wind audio while the simulation is frozen (pause, buff pick, menus). */
  silenceAudio(): void {
    this.sound.setPaused(true);
  }

  // ───────────────────────────── queries used by Game ─────────────────────────────

  isBuffModalOpen(): boolean {
    return useGameStore.getState().buffModal.open;
  }

  isPaused(): boolean {
    return this.paused;
  }

  togglePause(): void {
    if (this.deps.allowPause !== true) return;
    this.paused = !this.paused;
    if (this.paused) {
      this.dilation.cancel();
      this.resetPerfectEvadeFx();
      this.sound.setPaused(true);
    }
  }

  setKeyBindings(bindings: KeyBindingsMap): void {
    this.keyBindings = bindings;
  }

  /** While the remap panel is open, UI keys (incl. Escape pause) are suppressed. */
  setControlsPanelOpen(open: boolean): void {
    this.controlsPanelOpen = open;
  }

  pickBuffIndex(index: number): void {
    useGameStore.getState().pickBuffIndex(index);
  }

  snapCamera(): void {
    const pos = this.local.state.position;
    this.lastLocalPos = { x: pos.x, y: pos.y, z: pos.z };
    this.camera.snapToTarget(this.local.state);
  }

  getQuality(): QualityPreset {
    return this.renderer.quality;
  }

  /** Current slow-mo scale (1 = normal). Cosmetic everywhere; Game gates sim use to offline. */
  getDilationScale(): number {
    return this.dilation.getScale();
  }

  /** Starts a slow-mo pulse if enabled and none is running. Returns whether it started. */
  private triggerDilation(pulse?: DilationPulse): boolean {
    if (this.deps.slowMoEnabled === false) return false;
    return this.dilation.trigger(performance.now(), pulse);
  }

  private showTransientBanner(text: string, durationSec: number): void {
    this.transientBanner = text;
    this.transientBannerTimer = durationSec;
  }

  // ───────────────────────────── UI keys (never touch the simulation) ─────────────────────────────

  handleUiKeys(input: InputManager): void {
    if (this.controlsPanelOpen) return;
    // Pause is fixed: Escape always toggles it (offline only via togglePause).
    if (input.wasJustPressed('Escape')) this.togglePause();
    const pressed = (action: keyof KeyBindingsMap): boolean =>
      (this.keyBindings[action] ?? []).some((code) => code !== '' && input.wasJustPressed(code));
    if (pressed('cameraCycle')) this.camera.cycleMode();
    const debugEnabled = this.deps.debugEnabled ?? import.meta.env.DEV;
    if (debugEnabled && (input.wasJustPressed('F1') || input.wasJustPressed('Backquote'))) {
      useGameStore.getState().toggleDebug();
    }
    if (debugEnabled && input.wasJustPressed('KeyG')) this.showGrid = !this.showGrid;
    if (debugEnabled && input.wasJustPressed('KeyC')) this.showSliceDebug = !this.showSliceDebug;
    if (pressed('mouseSteer')) input.toggleMouseSteer();
    if (pressed('mute')) {
      this.settings.muted = this.sound.toggleMute();
      saveSettings(this.settings);
    }
    if (pressed('weather') && this.preStormWeather === null) {
      this.settings.weather = this.world.cycleWeather();
      saveSettings(this.settings);
    }
    if (pressed('qualityToggle')) this.cycleQuality();
    // Single-player reroll starts a fresh run with a new seed (offline director).
    // Without an app-level handler (e.g. loopback demo), keep the legacy island-only reroll.
    if (pressed('rerollSeed') && this.sim.mode.kind === 'single' && !this.sim.mode.noGameOver) {
      if (this.deps.onRerollSeed) {
        // Mid-run rerolls destroy the current run: confirm in-game first.
        // At level 1 before the first buff pick there is nothing to lose.
        const director = this.sim.levelDirector;
        const progressed =
          (director ? director.level > 1 : false) || this.local.progression.pickCount > 0;
        if (progressed) {
          useGameStore.getState().openRerollConfirm(() => this.deps.onRerollSeed!());
        } else {
          this.deps.onRerollSeed();
        }
      } else {
        const nextSeed = Math.floor(Math.random() * 900000) + 100000;
        this.world.regenerate(nextSeed, this.local.state.position);
      }
    }
  }

  private cycleQuality(): void {
    const order: QualityPreset[] = ['low', 'medium', 'high'];
    const next = order[(order.indexOf(this.renderer.quality) + 1) % order.length];
    this.renderer.setQuality(next);
    this.settings.quality = next;
    saveSettings(this.settings);
  }

  // ───────────────────────────── per simulation tick ─────────────────────────────

  /** Reacts to one simulation step: sounds, particles, camera, world animation. */
  onSimStep(dt: number, events: readonly SimEvent[]): void {
    if (this.isBuffModalOpen()) this.dilation.cancel();
    for (const ev of events) this.handleEvent(ev);
    for (const zone of this.flareZones) zone.ttl -= dt;
    this.flareZones = this.flareZones.filter((z) => z.ttl > 0);
    this.updateObjectiveHint(dt);

    const local = this.local;
    const ejecting = local.ejection.isActive();

    if (!ejecting && this.lastLocalPos) {
      const pos = local.state.position;
      const jump = Math.hypot(
        pos.x - this.lastLocalPos.x,
        pos.y - this.lastLocalPos.y,
        pos.z - this.lastLocalPos.z
      );
      if (jump > 80) {
        this.camera.snapToTarget(local.state);
      }
    }
    // Track the rescue jet while ejecting: the airframe state stays parked at
    // the crash point during the cutscene, and comparing the finish position
    // against that stale point would read as a teleport and snap the camera.
    this.lastLocalPos = ejecting
      ? { ...local.ejection.getJetPosition() }
      : {
          x: local.state.position.x,
          y: local.state.position.y,
          z: local.state.position.z,
        };

    if (this.shakeIntensity > 0) this.shakeIntensity = Math.max(0, this.shakeIntensity - 18 * dt);
    if (this.evadeFeedbackTimer > 0) {
      this.evadeFeedbackTimer = Math.max(0, this.evadeFeedbackTimer - dt);
      if (this.evadeFeedbackTimer === 0) {
        this.evadeFeedback = 'none';
        this.perfectHealAmount = 0;
      }
    }
    this.hitMarkerTimer = Math.max(0, this.hitMarkerTimer - dt);
    this.damageDirectionTimer = Math.max(0, this.damageDirectionTimer - dt);
    if (this.comboTimer > 0) {
      this.comboTimer = Math.max(0, this.comboTimer - dt);
      if (this.comboTimer === 0) this.comboCount = 0;
    }
    this.grazeTimer = Math.max(0, this.grazeTimer - dt);
    if (this.transientBannerTimer > 0) {
      this.transientBannerTimer = Math.max(0, this.transientBannerTimer - dt);
      if (this.transientBannerTimer === 0) this.transientBanner = null;
    }

    if (!ejecting) {
      // Afterburner ignition edge: burst + whoosh + a touch of shake.
      const boosting = local.state.isBoosting;
      if (boosting && !this.prevBoosting) {
        this.particles.emitBoostBurst(local.state);
        this.sound.playBoostIgnite();
        this.shakeIntensity = Math.max(this.shakeIntensity, 1.2);
      }
      this.prevBoosting = boosting;

      // Level-up edge: rising chord + spark burst at the aircraft.
      const level = local.progression.level;
      if (this.lastLevel === 0) {
        this.lastLevel = level;
      } else if (level > this.lastLevel) {
        this.sound.playBuffChord();
        this.particles.emitSpark(local.state.position, 18);
        this.shakeIntensity = Math.max(this.shakeIntensity, 1.5);
      }
      this.lastLevel = level;
    }

    this.updateLowHpFeedback(local, ejecting, dt);

    if (ejecting) {
      this.rescueCamera.updateTimeline(
        dt,
        local.ejection.getElapsed(),
        local.ejection.getPilotPosition(),
        local.ejection.getJetPosition()
      );
      // Rescue jet audio: boost-like loop that swells as it swoops in close
      // and recedes as it departs, panned to whichever side it passes on.
      const jetSpatial = this.spatialAudio(local.ejection.getJetPosition());
      if (this.lastRescueDistance !== null && dt > 0) {
        const closing = (this.lastRescueDistance - jetSpatial.distance) / dt;
        this.rescueClosingSpeed += (closing - this.rescueClosingSpeed) * 0.18;
      }
      this.lastRescueDistance = jetSpatial.distance;
      // Low-pass the distance so camera phase transitions cannot make the
      // volume jump; the departure phase then fades the gain as the jet leaves.
      this.smoothRescueDistance =
        this.smoothRescueDistance === null
          ? jetSpatial.distance
          : this.smoothRescueDistance +
            (jetSpatial.distance - this.smoothRescueDistance) * Math.min(1, dt * 3);
      const gainScale = rescueGainScale(
        local.ejection.getElapsed(),
        RESCUE_TIMELINE.CLOSING_END,
        RESCUE_TIMELINE.TOTAL
      );
      // Mech replacement units stay silent while descending from the sky; the
      // loop only drives their launch burn from the boarding phase on.
      const mechEject = local.ejection.getCharacter() === 'mech-trooper';
      if (mechEject && local.ejection.getElapsed() < RESCUE_TIMELINE.BOARDING_END) {
        this.sound.setRescueJet(null);
      } else {
        this.sound.setRescueJet(
          { distance: this.smoothRescueDistance, pan: jetSpatial.pan },
          local.ejection.getJetSpeed(),
          this.rescueClosingSpeed,
          gainScale
        );
      }
      const phase = local.ejection.getPhase();
      if (this.prevEjectionPhase !== null && phase !== this.prevEjectionPhase) {
        if (phase === 'rendezvous' && !mechEject) this.sound.playRescueFlyby(jetSpatial, false);
        else if (phase === 'departure') this.sound.playRescueFlyby(jetSpatial, true);
      }
      this.prevEjectionPhase = phase;
      if (local.ejection.getPhase() === 'departure') {
        this.departureVaporTimer -= dt;
        if (this.departureVaporTimer <= 0) {
          this.departureVaporTimer = 0.06;
          this.particles.emitDepartureVapor(local.ejection.getJetPosition(), local.ejection.getJetYaw());
        }
      }
    }

    // Boss engine audio + cinematic rig, driven by entrance progress.
    {
      const bossState = this.sim.boss.getState();
      const bossEnemy = bossState?.alive
        ? this.sim.enemies.getEnemyById(bossState.enemyId)
        : undefined;
      if (bossEnemy) {
        const bossSpatial = this.spatialAudio(bossEnemy.position);
        if (this.lastBossDistance !== null && dt > 0) {
          const closing = (this.lastBossDistance - bossSpatial.distance) / dt;
          this.bossClosingSpeed += (closing - this.bossClosingSpeed) * 0.18;
        }
        this.lastBossDistance = bossSpatial.distance;
        this.sound.setBossEngine(bossSpatial, bossEnemy.speed, this.bossClosingSpeed);

        // Warp-in FX for escorts appearing mid-entrance.
        for (const e of this.sim.enemies.getEnemies()) {
          if (e.alive && !this.knownEnemyIds.has(e.id)) {
            if (e.id !== bossEnemy.id) {
              this.particles.emitSpark(e.position, 10);
              this.particles.emitShockwaveRing(e.position, 10);
            }
            this.knownEnemyIds.add(e.id);
          }
        }

        const entering = bossEnemy.entranceT !== undefined && bossEnemy.entranceT < 1;
        if (this.bossCamActive) {
          const progress = bossEnemy.entranceT ?? 1;
          this.bossCam.updateTimeline(
            progress,
            bossEnemy.position,
            local.state.position,
            local.state.yaw
          );
          if (progress >= 0.55 && !this.bossStingPlayed) {
            this.bossStingPlayed = true;
            this.sound.playBossSting(bossState!.id);
            this.sound.playRescueFlyby(bossSpatial, false);
            this.particles.emitShockwaveRing(bossEnemy.position, 22);
            this.showTransientBanner(`${bossState!.displayName}!`, 2.2);
          }
          if (!entering) this.endBossCinematic();
        }
      } else {
        this.sound.setBossEngine(null);
        this.lastBossDistance = null;
        this.bossClosingSpeed = 0;
        this.knownEnemyIds.clear();
        if (this.bossCinematicActive && this.sim.levelDirector?.phase !== 'boss_intro') {
          this.endBossCinematic();
        }
      }
    }

    this.updateEvadeRing(local, dt);

    // Every aircraft cuts the clouds it flies through (holes heal on their own).
    // Run before world.update so this frame's contacts erode clouds on the same frame.
    if (!ejecting) {
      this.world.carveClouds('local', local.state, local.character === 'mech-trooper' ? MECH_CARVE_PROFILE : JET_CARVE_PROFILE);
    }
    for (const pilot of this.sim.players.values()) {
      if (pilot.id !== this.localId && pilot.phase === 'alive') {
        this.world.carveClouds(`p:${pilot.id}`, pilot.state, pilot.character === 'mech-trooper' ? MECH_CARVE_PROFILE : JET_CARVE_PROFILE);
      }
    }
    for (const e of this.sim.enemies.getEnemies()) {
      if (!e.alive) continue;
      const boss = e.isBoss && e.bossId === 'carrier';
      this.world.carveClouds(e.id, e, boss ? CARRIER_CARVE_PROFILE : JET_CARVE_PROFILE);
    }

    const cameraTargetPos: Vector3 = ejecting ? local.ejection.getFocusPosition() : local.state.position;
    this.world.update(dt, cameraTargetPos);

    if (!ejecting) {
      this.particles.update(
        local.state,
        dt,
        this.world.getGroundHeightAt(local.state.position.x, local.state.position.y),
        local.state.health / Math.max(1, local.maxHealth),
        this.lowHp.intensity
      );
    } else {
      // Keep existing explosion particles alive without emitting player engine exhaust
      this.particles.update({ ...local.state, position: { x: 999999, y: 999999, z: 999 } }, dt, 0);
    }
    for (const pilot of this.sim.players.values()) {
      if (pilot.id !== this.localId && pilot.phase === 'alive') {
        this.particles.updateRemoteExhaust(pilot.id, pilot.state, dt);
      }
    }
    // Wingtip vapor while the airframe hangs near a knife-edge attitude.
    if (!ejecting && local.state.barrelRollTimer > 0 && Math.abs(Math.sin(local.state.roll)) > 0.82) {
      this.wingVaporTimer -= dt;
      if (this.wingVaporTimer <= 0) {
        this.wingVaporTimer = 0.035;
        this.particles.emitWingtipVapor(local.state);
      }
    }

    if (!ejecting) {
      this.sound.setRescueJet(null);
      this.lastRescueDistance = null;
      this.smoothRescueDistance = null;
      this.rescueClosingSpeed = 0;
      this.prevEjectionPhase = null;
    }

    this.camera.update(local.state, dt);
    this.sound.update(local.state, ejecting, this.dilation.getScale());
  }

  /** Low-hull feedback: heartbeat + relief audio and the CSS vars that drive the red vignette. */
  private updateLowHpFeedback(local: PlayerSim, ejecting: boolean, dt: number): void {
    const fb = this.lowHp;
    fb.update(dt, local.state.health, local.maxHealth, local.phase === 'alive' && !ejecting);
    if (fb.beatTrigger) this.sound.playHeartbeat(fb.intensity);
    if (fb.relieved) this.sound.playRelief();
    this.publishLowHp(fb.intensity, fb.pulse);
  }

  private publishLowHp(intensity: number, pulse: number): void {
    if (typeof document === 'undefined') return;
    const last = this.lowHpPublished;
    if (Math.abs(intensity - last.intensity) < 0.01 && Math.abs(pulse - last.pulse) < 0.01) return;
    last.intensity = intensity;
    last.pulse = pulse;
    const style = document.documentElement.style;
    style.setProperty('--lowhp-i', intensity.toFixed(3));
    style.setProperty('--lowhp-p', pulse.toFixed(3));
  }

  /** Restores the pre-storm weather unconditionally (no-op when no override is active). */
  private restoreStormWeather(): void {
    if (this.preStormWeather === null) return;
    this.world.weather = this.preStormWeather;
    this.preStormWeather = null;
  }

  private updateObjectiveHint(dt: number): void {
    const director = this.sim.levelDirector;
    if (!director) return;
    const key = `${director.level}:${director.levelDef.id}:${director.phase}`;
    if (key !== this.lastObjectivePhaseKey) {
      this.lastObjectivePhaseKey = key;
      if (director.phase === 'briefing') {
        if (director.levelDef.objectiveHint) {
          this.objectiveHint = director.levelDef.objectiveHint;
          this.objectiveHintTimer = 6;
        }
        // Storm modifier is presentation-only: apply for this level, restore after.
        if (director.getCurrentModifiers().some((m) => m.id === 'storm')) {
          if (this.preStormWeather === null) {
            this.preStormWeather = this.world.weather;
            if (this.world.weather !== 'storm') this.world.weather = 'storm';
          }
        } else {
          // A non-storm briefing (retry/new run) always clears a stale override.
          this.restoreStormWeather();
        }
      } else if (
        director.phase === 'cleared' ||
        director.phase === 'game_over' ||
        director.phase === 'run_complete'
      ) {
        this.restoreStormWeather();
      }
    } else {
      this.objectiveHintTimer = Math.max(0, this.objectiveHintTimer - dt);
    }
  }

  private updateEvadeRing(local: PlayerSim, dt: number): void {
    const incoming = local.incoming;
    // Smooth the ring so it never jitters, but snap to exactly 1 the moment the real
    // evade window opens so the ring and the gameplay rule can never disagree.
    if (!incoming.ringVisible) {
      this.ringSmooth = 0;
    } else if (incoming.inEvadeWindow) {
      this.ringSmooth = 1;
    } else if (this.ringSmooth === 0) {
      this.ringSmooth = incoming.ringProgress;
    } else {
      this.ringSmooth = Math.min(0.999, expLerp(this.ringSmooth, incoming.ringProgress, 18, dt));
    }

    const warningActive = !local.ejection.isActive() && incoming.count > 0;
    const handledByClip = this.sound.syncMissileWarning(warningActive, incoming.minTti);
    if (warningActive && !handledByClip) {
      this.warningBeepTimer -= dt;
      if (this.warningBeepTimer <= 0) {
        this.sound.playWarningBeep(incoming.inEvadeWindow);
        this.warningBeepTimer = incoming.inPerfectWindow ? 0.11 : incoming.inEvadeWindow ? 0.16 : 0.42;
      }
    } else {
      this.warningBeepTimer = 0;
    }
  }

  private spatialAudio(position: Vector3): SpatialAudio {
    const listener = this.camera.getState();
    const dx = position.x - listener.position.x;
    const dy = position.y - listener.position.y;
    const dz = position.z - listener.position.z;
    const bearing = Math.atan2(dx, dy);
    return { distance: Math.hypot(dx, dy, dz), pan: Math.sin(wrapAngle(bearing - listener.yaw)) };
  }

  private handleEvent(ev: SimEvent): void {
    const mine = (id: PlayerId): boolean => id === this.localId;
    handleSimAudioEvent(this.sound, ev, {
      sim: this.sim,
      localId: this.localId,
      comboCount: this.comboCount,
      perfectChain: this.perfectChain,
      slowMoEnabled: this.deps.slowMoEnabled !== false,
      spatialAudio: (pos) => this.spatialAudio(pos),
    });
    switch (ev.type) {
      case 'cannonFired':
        {
          const shooter = this.sim.getPlayer(ev.ownerId);
          if (shooter) {
            this.particles.emitMuzzleFlash(shooter.state.position, shooter.state.yaw, shooter.state.pitch);
          }
        }
        break;
      case 'wingmanShot': {
        this.particles.fireTracer(ev.from, ev.to, 8);
        const dx = ev.to.x - ev.from.x;
        const dy = ev.to.y - ev.from.y;
        const dz = ev.to.z - ev.from.z;
        const yawTo = Math.atan2(dx, dy);
        const pitchTo = Math.atan2(dz, Math.hypot(dx, dy));
        this.particles.emitMuzzleFlash(ev.from, yawTo, pitchTo);
        break;
      }
      case 'levelPhase': {
        if (ev.phase === 'boss_intro') {
          // Telegraph beat: letterbox on, distant approach rumble.
          this.bossCinematicActive = true;
          this.bossStingPlayed = false;
        } else if (ev.phase === 'boss') {
          this.bossCinematicActive = true;
          const bossState = this.sim.boss.getState();
          const bossEnemy = bossState?.alive
            ? this.sim.enemies.getEnemyById(bossState.enemyId)
            : undefined;
          if (bossEnemy) {
            this.particles.emitShockwaveRing(bossEnemy.position, 26);
            this.particles.emitSpark(bossEnemy.position, 18);
          }
          if (!this.camera.isCinematic()) {
            this.camera.beginCinematic(this.bossCam);
            this.bossCamActive = true;
          }
        } else if (this.bossCinematicActive) {
          this.endBossCinematic();
        }
        break;
      }
      case 'explosion':
        this.particles.emitExplosion(ev.position, ev.size);
        break;
      case 'spark':
        this.particles.emitSpark(ev.position, ev.count);
        break;
      case 'emp':
        this.particles.emitSpark(ev.position, 22);
        this.particles.emitShockwaveRing(ev.position, 22);
        break;
      case 'flareZone':
        if (!mine(ev.playerId)) break;
        this.flareZones.push({
          position: { ...ev.position },
          radius: ev.radius,
          ttl: ev.durationSec,
          durationSec: ev.durationSec,
        });
        break;
      case 'perfectHeal':
        if (!mine(ev.playerId)) break;
        this.perfectHealAmount = ev.amount;
        this.particles.emitSpark(ev.position, 14);
        break;
      case 'killHeal':
        if (!mine(ev.playerId)) break;
        this.particles.emitSpark(ev.position, 8);
        break;
      case 'secondWind':
        if (!mine(ev.playerId)) break;
        this.showTransientBanner('SECOND WIND!', 1.8);
        this.particles.emitShockwaveRing(ev.position, 26);
        break;
      case 'reactiveArmor':
        this.particles.emitArmorFlash(ev.position);
        this.particles.emitShockwaveRing(ev.position, 14);
        break;
      case 'evade':
        if (!mine(ev.playerId)) break;
        if (ev.result === 'perfect') {
          this.evadeFeedback = 'perfect';
          this.evadeFeedbackTimer = 0.9;
          if (this.deps.slowMoEnabled !== false) this.releasePending = true;
          const nowMs = performance.now();
          this.perfectChain =
            nowMs - this.lastPerfectAtMs < PERFECT_CHAIN_WINDOW_MS ? this.perfectChain + 1 : 1;
          this.lastPerfectAtMs = nowMs;
          const rollSign = this.local.state.roll < 0 ? -1 : 1;
          this.perfectEvadeFx.trigger(this.perfectChain, rollSign);
          this.particles.emitShockwaveRing(this.local.state.position, 20);
          this.particles.emitSpark(this.local.state.position, 16);
          if (this.deps.slowMoEnabled !== false) {
            const pulse =
              this.perfectChain >= 2
                ? { minScale: 0.22, attackSec: 0.05, holdEndSec: 0.9, totalSec: 1.5 }
                : undefined;
            this.dilation.trigger(nowMs, pulse);
          }
        } else if (ev.result === 'evaded') {
          this.evadeFeedback = 'evaded';
          this.evadeFeedbackTimer = 1.25;
        } else if (ev.result === 'early') {
          this.evadeFeedback = 'early';
          this.evadeFeedbackTimer = 0.9;
        }
        break;
      case 'missilePass':
        if (!mine(ev.playerId)) break;
        this.particles.emitSpark(ev.position, 8);
        this.particles.emitWingtipVapor(this.local.state);
        this.shakeIntensity = Math.max(this.shakeIntensity, 2.5);
        break;
      case 'missileDodge':
        this.particles.emitSpark(ev.position, 12);
        break;
      case 'missileGraze':
        if (!mine(ev.playerId)) break;
        this.grazeTimer = 0.9;
        this.particles.emitSpark(ev.position, 10);
        break;
      case 'missileDetonate':
        this.particles.emitExplosion(ev.position, ev.intercept ? 16 : 10);
        if (ev.intercept) {
          this.triggerDilation(HITSTOP_PULSE);
          this.shakeIntensity = Math.max(this.shakeIntensity, 2);
          this.showTransientBanner('INTERCEPT!', 0.9);
        }
        break;
      case 'wreckSmoke':
        this.particles.emitFireSmoke(ev.position);
        break;
      case 'wreckImpact':
        this.particles.emitExplosion(ev.position, 24);
        break;
      case 'playerHit':
        if (mine(ev.attackerId) && ev.playerId !== this.localId) this.hitMarkerTimer = 0.32;
        if (mine(ev.playerId)) {
          if (!ev.fatal) this.shakeIntensity = 4.5;
          const attacker = this.sim.getPlayer(ev.attackerId);
          if (attacker) {
            const dx = attacker.state.position.x - this.local.state.position.x;
            const dy = attacker.state.position.y - this.local.state.position.y;
            const bearing = Math.atan2(dx, dy);
            this.damageDirectionDegrees = radToDeg(wrapAngle(bearing - this.camera.getState().yaw));
            this.damageDirectionTimer = 0.7;
          }
        }
        break;
      case 'playerCrashed':
        if (ev.playerId === this.localId) {
          this.shakeIntensity = 6.5;
          this.comboCount = 0;
          this.comboTimer = 0;
        }
        break;
      case 'counterWindow':
        if (mine(ev.playerId)) {
          this.perfectEvadeFx.counterRemaining = ev.duration;
          useGameStore.getState().triggerCounterWindow(ev.duration);
        }
        break;
      case 'ejectionStarted':
        if (mine(ev.playerId)) {
          this.resetPerfectEvadeFx();
          this.beginLocalCinematic(ev.position, ev.yaw);
        }
        break;
      case 'ejectionFinished':
        if (mine(ev.playerId)) this.camera.endCinematic();
        break;
      case 'enemyDestroyed':
        if (mine(ev.killerId)) {
          const score = this.local.score;
          if (score > this.settings.bestScore) {
            this.settings.bestScore = score;
            saveSettings(this.settings);
          }
          this.comboCount += 1;
          this.comboTimer = COMBO_WINDOW_SEC;
          this.particles.emitShockwaveRing(ev.position, 18);
          const destroyed = this.sim.enemies.getEnemyById(ev.enemyId);
          const isBossKill = destroyed?.isBoss === true;
          const localPilot = this.local;
          const clutch =
            localPilot.state.health / Math.max(1, localPilot.maxHealth) <= 0.2;
          if (isBossKill || clutch) {
            this.triggerDilation(BIG_MOMENT_PULSE);
            this.shakeIntensity = Math.max(this.shakeIntensity, 4);
            this.showTransientBanner(isBossKill ? 'BOSS DOWN!' : 'CLUTCH KILL!', 1.6);
          } else {
            this.triggerDilation(HITSTOP_PULSE);
            this.shakeIntensity = Math.max(this.shakeIntensity, 1.6);
          }
        }
        break;
      case 'buffOffer':
        if (mine(ev.playerId)) {
          useGameStore.getState().openBuffModal(ev.level, ev.cards, (chosenCard) => {
            this.deps.onChooseOfferCard(chosenCard);
          });
        }
        break;
      case 'gameOver':
        this.resetPerfectEvadeFx();
        if (ev.summary) recordRun(ev.summary);
        useGameStore.getState().openGameOver(ev.level, ev.kills, ev.elapsedSec, false, ev.deaths, ev.summary);
        break;
      case 'runComplete':
        this.resetPerfectEvadeFx();
        if (ev.summary) recordRun(ev.summary);
        useGameStore.getState().openGameOver(ev.level, ev.kills, ev.elapsedSec, true, ev.deaths, ev.summary);
        break;
    }
  }

  private beginLocalCinematic(crashPos: Vector3, yaw: number): void {
    this.dilation.cancel();
    // Rescue cinematic wins over any boss cinematic rig.
    this.bossCamActive = false;
    this.bossCinematicActive = false;
    const local = this.local;
    this.rescueCamera.reset(
      crashPos,
      yaw,
      local.ejection.getCharacter() === 'mech-trooper' ? 1.6 : 1,
      local.ejection.getCharacter() === 'mech-trooper' ? local.ejection.getMechAnchorPosition() : undefined
    );
    this.rescueCamera.updateTimeline(
      0,
      0,
      local.ejection.getPilotPosition(),
      local.ejection.getJetPosition()
    );
    this.camera.beginCinematic(this.rescueCamera);
    this.departureVaporTimer = 0;
  }

  /** Debug harness: attach the cutscene to an ejection the simulation already started. */
  attachLocalCinematic(): void {
    const local = this.local;
    this.beginLocalCinematic(local.ejection.getFocusPosition(), local.ejection.getJetYaw());
  }

  // ───────────────────────────── per frame ─────────────────────────────

  private resetPerfectEvadeFx(): void {
    this.perfectEvadeFx.reset();
    this.lastFxAtMs = 0;
    this.camera.setGlobalEffects({ focalOffset: 0, rollOffset: 0 });
    this.syncEvadeCssVars(0, 0);
  }

  private syncEvadeCssVars(flash: number, lines: number): void {
    if (typeof document === 'undefined') return;
    const style = document.documentElement.style;
    if (Math.abs(flash - this.lastEvadeFlashCss) > 0.01) {
      this.lastEvadeFlashCss = flash;
      style.setProperty('--evade-flash', flash.toFixed(3));
    }
    if (Math.abs(lines - this.lastEvadeLinesCss) > 0.01) {
      this.lastEvadeLinesCss = lines;
      style.setProperty('--evade-lines', lines.toFixed(3));
    }
  }

  render(): void {
    const nowMs = performance.now();
    const realDt = this.lastFxAtMs > 0 ? Math.min(0.1, Math.max(0, (nowMs - this.lastFxAtMs) / 1000)) : 0;
    this.lastFxAtMs = nowMs;
    const local = this.local;
    if (this.paused || local.ejection.getPhase() !== 'idle') {
      this.resetPerfectEvadeFx();
    } else {
      this.perfectEvadeFx.update(realDt);
      this.camera.setGlobalEffects({
        focalOffset: -this.perfectEvadeFx.punch * 28,
        rollOffset: this.perfectEvadeFx.tilt,
      });
      this.syncEvadeCssVars(this.perfectEvadeFx.flash, this.perfectEvadeFx.speedLines);
    }

    // Slow-mo framing: stronger roll follow and a slight telephoto zoom-in
    // (longer focal, only a touch further back) for a compressed cinematic feel.
    const dilationScale = this.dilation.getScale();
    const dilationAmount = 1 - dilationScale;
    if (this.releasePending && this.prevDilationScale < 0.99 && dilationScale >= 0.99) {
      this.releasePending = false;
      this.sound.playPerfectRelease();
    }
    this.prevDilationScale = dilationScale;
    this.sound.setMuffle(dilationAmount > 0 ? dilationAmount : this.perfectEvadeFx.punch);
    this.camera.setChaseEffects({
      rollFollow: dilationAmount * 0.38,
      distanceBoost: dilationAmount * 6,
      focalOffset: dilationAmount * 36,
    });
    // Cockpit rig follows the flown character (jet seat vs mech head); idempotent per frame.
    this.camera.setCharacter(local.character);
    const mods = local.progression.modifiers;
    const lockProgress = local.weapons.lockTimer / Math.max(0.1, mods.lockTimeMul);
    const lock2Progress = local.weapons.lock2Timer / Math.max(0.1, mods.lockTimeMul);
    const lock3Progress = (local.weapons.lock3Timer ?? 0) / Math.max(0.1, mods.lockTimeMul);
    const mechHands = {
      left: {
        aim: clamp(local.weapons.mechArms.left.aimTimer / MECH_AIM_TIME, 0, 1),
        cooldown: local.weapons.mechArms.left.cooldown,
      },
      right: {
        aim: clamp(local.weapons.mechArms.right.aimTimer / MECH_AIM_TIME, 0, 1),
        cooldown: local.weapons.mechArms.right.cooldown,
      },
    };
    const evadeReady = local.cooldowns.evade <= 0;
    const cameraMode = this.camera.getMode();
    const cockpitHudVisible = this.camera.isCockpitSettled();

    const incoming = local.incoming ?? EMPTY_INCOMING_STATUS;
    const lockedReady = lockProgress >= 1;
    const trackerStatus = this.headTracker.getStatus();
    const dir = this.sim.levelDirector;
    const missionProg = dir ? dir.getMissionProgress() : null;
    const laserWarning = this.sim.lasers.hasWarningFor(this.localId);
    syncHudToStore(this.hudSync, {
      sim: this.sim,
      local,
      localId: this.localId,
      world: this.world,
      pipeline: this.pipeline,
      cameraMode,
      cockpitHudVisible,
      quality: this.renderer.quality,
      internalWidth: this.renderer.internalWidth,
      internalHeight: this.renderer.internalHeight,
      muted: this.sound.isMuted(),
      bestScore: this.settings.bestScore,
      mouseSteer: this.deps.input.isMouseSteerEnabled(),
      headTrackingEnabled: this.settings.headTrackingEnabled ?? false,
      headTrackingSensitivity: this.settings.headTrackingSensitivity,
      trackerStatus,
      trackerError: this.headTracker.getErrorMessage(),
      lockProgress,
      lock2Progress,
      mechHands,
      incoming,
      evadeReady,
      evadeFeedback: this.evadeFeedback,
      perfectHealAmount: this.perfectHealAmount,
      perfectChain: this.perfectChain,
      comboCount: this.comboCount,
      comboTimer: this.comboTimer,
      grazeTimer: this.grazeTimer,
      hitMarker: this.hitMarkerTimer > 0,
      damageDirectionDegrees: this.damageDirectionTimer > 0 ? this.damageDirectionDegrees : null,
      objectiveHint: this.objectiveHint,
      objectiveHintTimer: this.objectiveHintTimer,
      transientBanner: this.transientBanner,
      paused: this.paused,
      allowPause: this.deps.allowPause === true,
      bossCinematicActive: this.bossCinematicActive,
      keyBindings: this.keyBindings,
      debugEnabled: this.deps.debugEnabled ?? import.meta.env.DEV,
      showGrid: this.showGrid,
      showSliceDebug: this.showSliceDebug,
      getLoopStats: () => this.getLoopStats(),
      getNetStatus: this.deps.getNetStatus,
      getNetworkQuality: this.deps.getNetworkQuality,
    });

    let lockTargetPosition: Vector3 | null = null;
    const w = local.weapons;
    if (w.lockTargetId >= 0) {
      if (w.lockTargetKind === 'enemy') {
        const e = this.sim.enemies.getEnemyById(w.lockTargetId);
        if (e && e.alive) lockTargetPosition = e.position;
      } else {
        const t = this.sim.getPlayer(w.lockTargetId);
        if (t && t.phase === 'alive') lockTargetPosition = t.state.position;
      }
    }

    let lock2TargetPosition: Vector3 | null = null;
    if (w.lock2TargetId >= 0) {
      if (w.lock2TargetKind === 'enemy') {
        const e = this.sim.enemies.getEnemyById(w.lock2TargetId);
        if (e && e.alive) lock2TargetPosition = e.position;
      } else {
        const t = this.sim.getPlayer(w.lock2TargetId);
        if (t && t.phase === 'alive') lock2TargetPosition = t.state.position;
      }
    }

    let lock3TargetPosition: Vector3 | null = null;
    if ((w.lock3TargetId ?? -1) >= 0) {
      if (w.lock3TargetKind === 'enemy') {
        const e = this.sim.enemies.getEnemyById(w.lock3TargetId);
        if (e && e.alive) lock3TargetPosition = e.position;
      } else {
        const t = this.sim.getPlayer(w.lock3TargetId);
        if (t && t.phase === 'alive') lock3TargetPosition = t.state.position;
      }
    }

    // Lock-on completion edge: snap sound + spark at the target, once per lock.
    if (lockedReady && !this.prevLockReady && lockTargetPosition) {
      this.sound.playLockSnap();
      this.particles.emitSpark(lockTargetPosition, 6);
      this.shakeIntensity = Math.max(this.shakeIntensity, 1);
    }
    this.prevLockReady = lockedReady;

    if (this.settings.headTrackingEnabled && !this.headTracker.isActive() && trackerStatus === 'off') {
      void this.headTracker.start();
    }
    const headPose = this.headTracker.update();
    const viewCamera = this.headTracker.isActive()
      ? applyHeadTracking(
          this.camera.getState(),
          headPose,
          this.settings.headTrackingSensitivity ?? 1.2,
          cameraMode
        )
      : this.camera.getState();

    this.pipeline.render(this.renderer, {
      camera: viewCamera,
      cameraMode,
      cockpitHudVisible,
      world: this.world,
      aircraft: local.airframe,
      enemies: this.sim.enemies,
      enemyView: this.enemyView,
      projectiles: this.sim.projectiles,
      missiles: this.sim.missiles,
      wrecks: this.sim.wrecks,
      particles: this.particles,
      lasers: this.sim.lasers,
      ejection: local.ejection,
      remotePlayers: [...this.sim.players.values()].filter((p) => p.id !== this.localId),
      localWingmen: local.wingmen,
      localCharacter: local.character,
      simulationTime: this.sim.time,
      localTeam: local.team,
      spriteRenderer: this.spriteRenderer,
      hud: this.hud,
      lockTargetPosition,
      lockProgress,
      lock2TargetPosition,
      lock2Progress,
      lock3TargetPosition,
      lock3Progress,
      flareZones: this.flareZones,
      localMechArms: local.character === 'mech-trooper' ? local.weapons.mechArms : undefined,
      incoming: local.incoming ?? EMPTY_INCOMING_STATUS,
      ringSmooth: this.ringSmooth,
      evadeReady,
      evadeKeyLabel: primaryKeyLabel(this.keyBindings, 'evade'),
      showGrid: this.showGrid,
      showSliceDebug: this.showSliceDebug,
      shakeIntensity: this.shakeIntensity,
      bossCloaked: this.sim.boss.isCloaked(),
      priorityKind:
        this.sim.levelDirector?.levelDef.mission.type === 'priority'
          ? this.sim.levelDirector.levelDef.mission.kind
          : null,
      cockpitOptions: {
        maxHealth: local.maxHealth,
        level: dir ? dir.level : local.progression.level,
        killsInLevel: missionProg ? missionProg.current : local.progression.killsInLevel,
        killsRequired: missionProg ? missionProg.target : local.progression.killsRequired,
        empUnlocked: mods.empUnlocked,
        empCooldown: local.cooldowns.emp,
        repairUnlocked: mods.repairUnlocked,
        repairCooldown: local.cooldowns.repair,
        cannonEnergy: local.weapons.cannonEnergy,
        cannonOverheated: local.weapons.cannonOverheated,
        missileCooldown: local.weapons.missileCooldown,
        regenActive: local.regen.active,
        regenCooldown: local.regen.delayTimer,
        laserWarning,
        mechHands: local.character === 'mech-trooper' ? mechHands : undefined,
      },
    });
  }
}
