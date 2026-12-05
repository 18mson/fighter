import { wrapAngle } from '../utils/MathUtils';
import { createNeutralIntent, type InputIntent } from '../sim/InputIntent';
import type { PlayerSim } from '../sim/PlayerSim';
import type { Simulation } from '../sim/Simulation';

/** Tiny autopilot so a lone developer can see a second pilot in the loopback demo. */
export function botIntent(sim: Simulation, bot: PlayerSim, tick: number): InputIntent {
  const intent = createNeutralIntent();
  const me = bot.state;

  let target: { x: number; y: number; z: number } | null = null;
  let best = Infinity;
  const consider = (p: { x: number; y: number; z: number }): void => {
    const d = Math.hypot(p.x - me.position.x, p.y - me.position.y, p.z - me.position.z);
    if (d < best) {
      best = d;
      target = p;
    }
  };
  for (const e of sim.enemies.getEnemies()) if (e.alive) consider(e.position);
  if (sim.mode.playersHostile) {
    for (const other of sim.players.values()) {
      if (other.id !== bot.id && other.team !== bot.team && other.phase === 'alive') {
        consider(other.state.position);
      }
    }
  }

  const t = target as { x: number; y: number; z: number } | null;
  if (t) {
    const yawErr = wrapAngle(Math.atan2(t.x - me.position.x, t.y - me.position.y) - me.yaw);
    intent.yaw = Math.max(-1, Math.min(1, yawErr * 2));
    const climb = (t.z - me.position.z) / Math.max(150, best);
    intent.pitch = Math.max(-1, Math.min(1, climb * 3 - me.pitch));
    intent.fireCannon = Math.abs(yawErr) < 0.12 && best < 700;
  } else {
    // Nothing to chase: lazy figure-eight.
    intent.yaw = Math.sin(tick / 150) * 0.6;
    intent.pitch = me.position.z < 120 ? 0.4 : me.position.z > 260 ? -0.4 : 0;
  }
  if (me.position.z < 70) intent.pitch = 1;
  return intent;
}
