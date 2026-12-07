import type { PlayerId } from '../sim/ids';
import type { InputIntent } from '../sim/InputIntent';
import type { SimEvent } from '../sim/SimEvents';
import type { Simulation } from '../sim/Simulation';
import { PRACTICE_STEPS, usePracticeStore } from '../store/practiceStore';
import type { CameraMode } from '../types';

export class PracticeDirector {
  private syncedStepIndex = -1;
  private yawTime = 0;
  private pitchTime = 0;
  private boostTime = 0;
  private brakeTime = 0;
  private initialCam: CameraMode | null = null;
  private laserShots = 0;
  private evadeStepElapsed = 0;
  private missileTriggered = false;

  constructor(
    private readonly sim: Simulation,
    private readonly localPlayerId: PlayerId
  ) {
    this.syncForCurrentStep('chase');
  }

  syncForCurrentStep(currentCam: CameraMode): void {
    const { active, stepIndex } = usePracticeStore.getState();
    if (!active || stepIndex === this.syncedStepIndex) return;
    this.syncedStepIndex = stepIndex;

    this.yawTime = 0;
    this.pitchTime = 0;
    this.boostTime = 0;
    this.brakeTime = 0;
    this.initialCam = currentCam;
    this.laserShots = 0;
    this.evadeStepElapsed = 0;
    this.missileTriggered = false;

    const step = PRACTICE_STEPS[stepIndex];
    const player = this.sim.getPlayer(this.localPlayerId);
    if (step && player) {
      this.sim.configurePracticeEnemies(
        step.enemyCount,
        step.enemiesCanFire,
        player.state.position,
        this.localPlayerId
      );
      if (step.id === 'laser' || step.id === 'missile') {
        player.weapons.cannonEnergy = 1;
        player.weapons.cannonOverheated = false;
        player.weapons.missileCooldown = 0;
      }
      if (step.id === 'rear') {
        player.weapons.rearMissileCooldown = 0;
      }
      if (step.id === 'evade') {
        player.cooldowns.evade = 0;
      }
    }
  }

  onTick(
    dt: number,
    intent: InputIntent,
    events: readonly SimEvent[],
    cameraMode: CameraMode
  ): void {
    const store = usePracticeStore.getState();
    if (!store.active) return;

    this.syncForCurrentStep(cameraMode);

    if (store.phase !== 'active' || store.stepCompleted) return;
    const step = PRACTICE_STEPS[store.stepIndex];
    if (!step) return;

    const player = this.sim.getPlayer(this.localPlayerId);
    if (!player) return;

    switch (step.id) {
      case 'movement': {
        if (Math.abs(intent.yaw) > 0.2) this.yawTime = Math.min(0.6, this.yawTime + dt);
        if (Math.abs(intent.pitch) > 0.2) this.pitchTime = Math.min(0.6, this.pitchTime + dt);
        const p = 0.5 * (this.yawTime / 0.6) + 0.5 * (this.pitchTime / 0.6);
        const yawDone = this.yawTime >= 0.6;
        const pitchDone = this.pitchTime >= 0.6;
        if (yawDone && pitchDone) {
          store.markStepCompleted('Belok & pitch berhasil!');
        } else {
          store.setProgress(
            p,
            `Belok: ${yawDone ? 'OK' : `${Math.round((this.yawTime / 0.6) * 100)}%`} · Pitch: ${
              pitchDone ? 'OK' : `${Math.round((this.pitchTime / 0.6) * 100)}%`
            }`
          );
        }
        break;
      }

      case 'speed': {
        if (intent.boost) this.boostTime = Math.min(0.4, this.boostTime + dt);
        if (intent.brake) this.brakeTime = Math.min(0.4, this.brakeTime + dt);
        const p = 0.5 * (this.boostTime / 0.4) + 0.5 * (this.brakeTime / 0.4);
        const boostDone = this.boostTime >= 0.4;
        const brakeDone = this.brakeTime >= 0.4;
        if (boostDone && brakeDone) {
          store.markStepCompleted('Boost & Airbrake berhasil!');
        } else {
          store.setProgress(
            p,
            `Boost [Shift]: ${boostDone ? 'OK' : 'tahan'} · Brake [B]: ${brakeDone ? 'OK' : 'tahan'}`
          );
        }
        break;
      }

      case 'camera': {
        if (this.initialCam !== null && cameraMode !== this.initialCam) {
          store.markStepCompleted(`Kamera diganti ke ${cameraMode.toUpperCase()}!`);
        } else {
          store.setProgress(0, 'Tekan C untuk mengganti sudut kamera');
        }
        break;
      }

      case 'laser': {
        for (const ev of events) {
          if (ev.type === 'cannonFired' && ev.ownerId === this.localPlayerId) {
            this.laserShots += 1;
          }
        }
        const targetShots = 5;
        if (this.laserShots >= targetShots) {
          store.markStepCompleted('Laser firing & bar energi dikuasai!');
        } else {
          store.setProgress(
            this.laserShots / targetShots,
            `Tembakan laser: ${this.laserShots}/${targetShots}${
              player.weapons.cannonOverheated ? ' (OVERHEAT!)' : ''
            }`
          );
        }
        break;
      }

      case 'missile': {
        const launchedHoming = events.some(
          (ev) =>
            ev.type === 'missileLaunched' &&
            ev.ownerId === this.localPlayerId &&
            !ev.enemy &&
            player.weapons.missileCooldown > 0
        );
        if (launchedHoming) {
          store.markStepCompleted('Rudal homing berhasil diluncurkan!');
        } else {
          const mods = player.progression.modifiers;
          const lockProg = Math.min(
            1,
            player.weapons.lockTimer / Math.max(0.1, mods.lockTimeMul)
          );
          const label =
            lockProg >= 1
              ? 'TARGET LOCKED! Tekan [F] atau [R] sekarang'
              : lockProg > 0.05
                ? `Mengunci target: ${Math.round(lockProg * 100)}%`
                : 'Arahkan moncong pesawat ke musuh untuk lock-on';
          store.setProgress(lockProg * 0.9, label);
        }
        break;
      }

      case 'rear': {
        const firedRear =
          intent.rearMissile ||
          events.some(
            (ev) =>
              ev.type === 'missileLaunched' &&
              ev.ownerId === this.localPlayerId &&
              !ev.enemy &&
              player.weapons.rearMissileCooldown > 0
          );
        if (firedRear) {
          store.markStepCompleted('Rudal belakang berhasil diluncurkan!');
        } else {
          store.setProgress(0, 'Tekan Z untuk menembakkan rudal belakang');
        }
        break;
      }

      case 'evade': {
        this.evadeStepElapsed += dt;
        if (!this.missileTriggered && this.evadeStepElapsed >= 0.8) {
          this.missileTriggered = true;
          this.sim.triggerPracticeIncomingMissile(this.localPlayerId);
        }
        const evaded =
          events.some((ev) => ev.type === 'evade' && ev.playerId === this.localPlayerId) ||
          player.state.barrelRollTimer > 0;
        if (evaded) {
          store.markStepCompleted('Barrel roll evade berhasil!');
        } else {
          store.setProgress(
            player.incoming.inEvadeWindow ? 0.6 : 0.2,
            player.incoming.inEvadeWindow
              ? 'EVADE NOW! Tekan X untuk barrel roll'
              : player.incoming.count > 0
                ? 'Rudal datang — bersiap tekan X'
                : 'Menunggu rudal musuh… (atau tekan X untuk mencoba)'
          );
        }
        break;
      }
    }
  }
}
