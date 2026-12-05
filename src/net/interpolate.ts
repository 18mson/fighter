import type { SimSnapshot } from '../sim/Snapshot';
import { wrapAngle } from '../utils/MathUtils';

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const lerpAngle = (a: number, b: number, t: number): number => wrapAngle(a + wrapAngle(b - a) * t);

/**
 * Smooth state between two authoritative snapshots (t = 0 -> a, t = 1 -> b).
 * Aircraft and enemies are interpolated; discrete things (bolts, missiles, wrecks) come from b.
 * Returns a new object; neither input is modified.
 */
export function blendSnapshots(a: SimSnapshot, b: SimSnapshot, t: number): SimSnapshot {
  const players = b.players.map((pb) => {
    const pa = a.players.find((p) => p.id === pb.id);
    if (!pa) return pb;
    const sa = pa.state;
    const sb = pb.state;
    return {
      ...pb,
      state: {
        ...sb,
        position: {
          x: lerp(sa.position.x, sb.position.x, t),
          y: lerp(sa.position.y, sb.position.y, t),
          z: lerp(sa.position.z, sb.position.z, t),
        },
        velocity: {
          x: lerp(sa.velocity.x, sb.velocity.x, t),
          y: lerp(sa.velocity.y, sb.velocity.y, t),
          z: lerp(sa.velocity.z, sb.velocity.z, t),
        },
        yaw: lerpAngle(sa.yaw, sb.yaw, t),
        pitch: lerpAngle(sa.pitch, sb.pitch, t),
        roll: lerpAngle(sa.roll, sb.roll, t),
        speed: lerp(sa.speed, sb.speed, t),
      },
      ejection:
        pa.ejection.active && pb.ejection.active
          ? { ...pb.ejection, elapsed: lerp(pa.ejection.elapsed, pb.ejection.elapsed, t) }
          : pb.ejection,
    };
  });

  const enemies = b.enemies.enemies.map((eb) => {
    const ea = a.enemies.enemies.find((e) => e.id === eb.id);
    // A respawned enemy has a new id, so it appears at its new spot instead of sliding there.
    if (!ea || !ea.alive || !eb.alive) return eb;
    return {
      ...eb,
      position: {
        x: lerp(ea.position.x, eb.position.x, t),
        y: lerp(ea.position.y, eb.position.y, t),
        z: lerp(ea.position.z, eb.position.z, t),
      },
      yaw: lerpAngle(ea.yaw, eb.yaw, t),
      pitch: lerpAngle(ea.pitch, eb.pitch, t),
      roll: lerpAngle(ea.roll, eb.roll, t),
    };
  });

  return { ...b, players, enemies: { ...b.enemies, enemies } };
}
