import { comboPitch, type SoundEngine, type SpatialAudio } from '../audio/SoundEngine';
import type { PlayerId } from '../sim/ids';
import type { SimEvent } from '../sim/SimEvents';
import type { Simulation } from '../sim/Simulation';
import type { Vector3 } from '../types';

export interface AudioEventContext {
  sim: Simulation;
  localId: PlayerId;
  comboCount: number;
  perfectChain: number;
  slowMoEnabled: boolean;
  spatialAudio: (pos: Vector3) => SpatialAudio;
}

/** Routes simulation events to one-shot SoundEngine cues. */
export function handleSimAudioEvent(sound: SoundEngine, ev: SimEvent, ctx: AudioEventContext): void {
  const mine = (id: PlayerId): boolean => id === ctx.localId;
  switch (ev.type) {
    case 'cannonFired': {
      const shooter = ctx.sim.getPlayer(ev.ownerId);
      if (shooter) {
        sound.playShoot(mine(ev.ownerId) ? undefined : ctx.spatialAudio(shooter.state.position));
      }
      break;
    }
    case 'wingmanShot':
      sound.playShoot(ctx.spatialAudio(ev.from), 0.32, 0.92);
      break;
    case 'missileLaunched':
      sound.playMissileLaunch(!ev.enemy && !mine(ev.ownerId) ? ctx.spatialAudio(ev.position) : undefined);
      break;
    case 'levelPhase':
      if (ev.phase === 'boss_intro') sound.playRescueFlyby(undefined, false);
      break;
    case 'explosion':
      if (ev.size !== 18 && ev.size !== 34) sound.playExplosion();
      break;
    case 'emp':
      if (mine(ev.playerId)) sound.playEvadeWhoosh();
      break;
    case 'repair':
    case 'secondWind':
      if (mine(ev.playerId)) sound.playWarningBeep(false);
      break;
    case 'perfectHeal':
      if (mine(ev.playerId)) sound.playPerfectHeal();
      break;
    case 'evade':
      if (!mine(ev.playerId)) break;
      sound.playEvadeWhoosh();
      if (ev.result === 'perfect' && ctx.slowMoEnabled) sound.playPerfectEvade(ctx.perfectChain);
      break;
    case 'counterWindow':
      if (mine(ev.playerId)) sound.playCounterReady();
      break;
    case 'missilePass':
      if (mine(ev.playerId)) sound.playMissilePass(ev.side);
      break;
    case 'missileGraze':
      if (mine(ev.playerId)) sound.playMissilePass(0);
      break;
    case 'missileDetonate':
      sound.playExplosion(ctx.spatialAudio(ev.position), 0.9);
      break;
    case 'wreckImpact':
      sound.playExplosion(ctx.spatialAudio(ev.position));
      break;
    case 'playerHit':
      if (!ev.fatal && ev.weapon === 'missile') {
        const victim = ctx.sim.getPlayer(ev.playerId);
        const impactPosition = victim?.state.position ?? ev.position;
        sound.playExplosion(ev.playerId === ctx.localId ? undefined : ctx.spatialAudio(impactPosition));
      }
      break;
    case 'playerCrashed':
      if (ev.playerId === ctx.localId) sound.playPlayerCrash();
      else sound.playExplosion(ctx.spatialAudio(ev.position));
      break;
    case 'enemyDestroyed':
      if (mine(ev.killerId)) sound.playExplosion(undefined, comboPitch(ctx.comboCount + 1));
      break;
    case 'buffOffer':
      if (mine(ev.playerId) && ctx.sim.mode.pauseOnBuffPick) sound.setPaused(true);
      break;
  }
}
