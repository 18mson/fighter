import type { QualityPreset } from '../core/GameConfig';
import type { LoopStats } from '../core/GameLoop';
import { primaryKeyLabel, type KeyBindingsMap } from '../core/KeyBindings';
import type { NetworkQuality } from '../core/MatchDriver';
import type { HeadTrackerStatus } from '../camera/HeadTracker';
import type { IncomingMissileStatus } from '../entities/MissileSystem';
import type { RenderPipeline } from '../rendering/RenderPipeline';
import type { PlayerId } from '../sim/ids';
import type { PlayerSim } from '../sim/PlayerSim';
import type { Simulation } from '../sim/Simulation';
import { useGameStore } from '../store/gameStore';
import type { EvadeFeedback } from '../ui/HUD';
import type { World } from '../world/World';

export interface HudSyncTracker {
  lastKey: string;
  lastPushMs: number;
}

export interface HudSyncInput {
  sim: Simulation;
  local: PlayerSim;
  localId: PlayerId;
  world: World;
  pipeline: RenderPipeline;
  cameraMode: ReturnType<import('../camera/CameraController').CameraController['getMode']>;
  cockpitHudVisible: boolean;
  quality: QualityPreset;
  internalWidth: number;
  internalHeight: number;
  muted: boolean;
  bestScore: number;
  mouseSteer: boolean;
  headTrackingEnabled: boolean;
  headTrackingSensitivity: number;
  trackerStatus: HeadTrackerStatus;
  trackerError: string | undefined;
  lockProgress: number;
  lock2Progress: number;
  mechHands: { left: { aim: number; cooldown: number }; right: { aim: number; cooldown: number } };
  incoming: IncomingMissileStatus;
  evadeReady: boolean;
  evadeFeedback: EvadeFeedback;
  perfectHealAmount: number;
  perfectChain: number;
  comboCount: number;
  comboTimer: number;
  grazeTimer: number;
  hitMarker: boolean;
  damageDirectionDegrees: number | null;
  objectiveHint: string | null;
  objectiveHintTimer: number;
  transientBanner: string | null;
  paused: boolean;
  allowPause: boolean;
  bossCinematicActive: boolean;
  keyBindings: KeyBindingsMap;
  debugEnabled: boolean;
  showGrid: boolean;
  showSliceDebug: boolean;
  getLoopStats: () => LoopStats;
  getNetStatus?: () => ReturnType<NonNullable<import('./Presenter').PresenterDeps['getNetStatus']>>;
  getNetworkQuality?: () => NetworkQuality | null;
}

/** Pushes HUD, mobile controls, and optional debug snapshots to `useGameStore` when state changes or every 50ms. */
export function syncHudToStore(tracker: HudSyncTracker, input: HudSyncInput): void {
  const { sim, local, world, incoming } = input;
  const mods = local.progression.modifiers;
  const gameStore = useGameStore.getState();
  const nowMs = performance.now();
  const ejectionPhase = local.ejection.getPhase();
  const lockedReady = input.lockProgress >= 1;
  const dir = sim.levelDirector;
  const missionProg = dir ? dir.getMissionProgress() : null;
  const mission =
    dir && missionProg
      ? {
          phase: dir.phase,
          levelName: dir.levelDef.name,
          label: missionProg.label,
          current: missionProg.current,
          target: missionProg.target,
          modifiers: dir.getCurrentModifiers().map((m) => ({ name: m.name, description: m.description })),
        }
      : null;
  const laserWarning = sim.lasers.hasWarningFor(input.localId);
  const bossState = sim.boss.getState();
  const boss =
    bossState && bossState.alive
      ? {
          displayName: bossState.displayName,
          health: bossState.health,
          maxHealth: bossState.maxHealth,
          phase: bossState.phase,
          maxPhases: bossState.maxPhases,
          invulnerable: sim.isBossShielded(),
        }
      : null;

  const hudKey = `${input.trackerStatus}|${input.cameraMode}|${input.cockpitHudVisible ? 1 : 0}|${input.quality}|${world.weather}|${input.muted}|${ejectionPhase}|${local.ejection.getCharacter()}|${input.hitMarker}|${input.damageDirectionDegrees !== null}|${input.evadeFeedback}|${input.evadeReady}|${incoming.inEvadeWindow}|${incoming.count}|${local.score}|${local.deaths}|${local.progression.level}|${missionProg?.current ?? local.progression.killsInLevel}|${mission?.phase ?? ''}|${boss?.phase ?? 0}|${local.regen.active ? 1 : 0}|${laserWarning ? 1 : 0}|${sim.matchResult ? 1 : 0}|${lockedReady}|${local.weapons.cannonOverheated}|${input.objectiveHintTimer > 0 ? input.objectiveHint : ''}|${input.comboCount}|${input.grazeTimer > 0 ? 1 : 0}|${input.transientBanner ?? ''}|${input.evadeFeedback === 'perfect' ? input.perfectChain : 0}|${input.paused ? 1 : 0}|${input.bossCinematicActive ? 1 : 0}`;

  if (hudKey === tracker.lastKey && nowMs - tracker.lastPushMs < 50) return;
  tracker.lastKey = hudKey;
  tracker.lastPushMs = nowMs;

  gameStore.setHud({
    aircraft: local.state,
    maxHealth: local.maxHealth,
    level: dir ? dir.level : local.progression.level,
    killsInLevel: missionProg ? missionProg.current : local.progression.killsInLevel,
    killsRequired: missionProg ? missionProg.target : local.progression.killsRequired,
    empUnlocked: mods.empUnlocked,
    empCooldown: local.cooldowns.emp,
    repairUnlocked: mods.repairUnlocked,
    repairCooldown: local.cooldowns.repair,
    activeBuffs: local.progression.activeBuffs,
    cameraMode: input.cameraMode,
    cockpitHudVisible: input.cockpitHudVisible,
    headTrackingEnabled: input.headTrackingEnabled,
    headTrackingStatus: input.trackerStatus,
    headTrackingError: input.trackerError,
    headTrackingSensitivity: input.headTrackingSensitivity,
    quality: input.quality,
    seed: sim.levelDirector ? sim.seed : world.seed,
    mouseSteer: input.mouseSteer,
    weather: world.weather,
    muted: input.muted,
    score: local.score,
    bestScore: input.bestScore,
    deaths: local.deaths,
    trainingMode: Boolean(sim.mode.noGameOver),
    directorMode: sim.levelDirector !== null,
    runSeed: sim.levelDirector ? sim.seed : undefined,
    ejectionPhase,
    ejectionRemainingSec: local.ejection.getRemainingSeconds(),
    ejectionCharacter: local.ejection.getCharacter(),
    lockProgress: input.lockProgress,
    lock2Progress: input.lock2Progress,
    mechHands: local.character === 'mech-trooper' ? input.mechHands : undefined,
    missileCooldown: local.weapons.missileCooldown,
    cannonEnergy: local.weapons.cannonEnergy,
    cannonOverheated: local.weapons.cannonOverheated,
    incoming,
    evadeFeedback: input.evadeFeedback,
    perfectHealAmount: input.perfectHealAmount,
    perfectChain: input.evadeFeedback === 'perfect' ? input.perfectChain : 0,
    comboCount: input.comboTimer > 0 ? input.comboCount : 0,
    grazeActive: input.grazeTimer > 0,
    transientBanner: input.transientBanner,
    paused: input.paused,
    allowPause: input.allowPause,
    cinematicActive: input.bossCinematicActive,
    evadeKeyLabel: primaryKeyLabel(input.keyBindings, 'evade'),
    fireCannonKeyLabel: primaryKeyLabel(input.keyBindings, 'fireCannon'),
    fireMissileKeyLabel: primaryKeyLabel(input.keyBindings, 'fireMissile'),
    rearMissileKeyLabel: primaryKeyLabel(input.keyBindings, 'rearMissile'),
    evadeReady: input.evadeReady,
    pvp:
      sim.mode.kind === 'pvp'
        ? {
            localPlayerId: input.localId,
            elapsed: sim.matchElapsed,
            limit: sim.mode.pvpRules?.limit ?? 'kills',
            timeLimitSeconds: sim.mode.pvpRules?.timeLimitSeconds ?? 300,
            killLimit: sim.mode.pvpRules?.killLimit ?? 10,
            result: sim.matchResult,
            players: [...sim.players.values()].map((p) => ({
              id: p.id,
              name: p.name,
              team: p.team,
              kills: p.score,
              deaths: p.deaths,
              phase: p.phase,
              respawnTimer: p.respawnTimer,
              invulnerabilityTimer: p.invulnerabilityTimer,
            })),
          }
        : null,
    hitMarker: input.hitMarker,
    damageDirectionDegrees: input.damageDirectionDegrees,
    networkQuality: input.getNetworkQuality?.() ?? null,
    debugEnabled: input.debugEnabled,
    regenActive: local.regen.active,
    regenCooldown: local.regen.delayTimer,
    regenCapRatio: mods.regenCapRatio,
    laserWarning,
    mission,
    objectiveHint: input.objectiveHintTimer > 0 ? input.objectiveHint : null,
    boss,
  });

  gameStore.setMobileState({
    empUnlocked: mods.empUnlocked,
    empCooldown: local.cooldowns.emp,
    repairUnlocked: mods.repairUnlocked,
    repairCooldown: local.cooldowns.repair,
    evadeReady: input.evadeReady,
    inEvadeWindow: incoming.inEvadeWindow,
    ejectionPhase,
  });

  if (gameStore.debugVisible) {
    gameStore.setDebugSnapshot({
      loop: input.getLoopStats(),
      profiler: input.pipeline.getProfilerSnapshot(),
      cameraMode: input.cameraMode,
      quality: input.quality,
      internalWidth: input.internalWidth,
      internalHeight: input.internalHeight,
      aircraft: local.state,
      visibleObjects: input.pipeline.getVisibleObjectsCount(),
      activeChunks: world.getActiveChunkCount(),
      enemiesAlive: sim.enemies.getAliveCount(),
      seed: sim.levelDirector ? sim.seed : world.seed,
      showGrid: input.showGrid,
      showSliceDebug: input.showSliceDebug,
      net: input.getNetStatus?.() ?? undefined,
    });
  }
}
