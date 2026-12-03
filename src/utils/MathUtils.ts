import type { Vector3 } from '../types';

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Frame-rate independent exponential smoothing. */
export function expLerp(a: number, b: number, speed: number, dt: number): number {
  const factor = 1 - Math.exp(-speed * dt);
  return lerp(a, b, factor);
}

/** Wraps an angle in radians to [-PI, PI]. */
export function wrapAngle(angle: number): number {
  let a = (angle + Math.PI) % (Math.PI * 2);
  if (a < 0) {
    a += Math.PI * 2;
  }
  return a - Math.PI;
}

/** Returns the shortest signed angular difference from `from` to `to` in [-PI, PI]. */
export function shortestAngleDelta(from: number, to: number): number {
  return wrapAngle(to - from);
}

/** Interpolates between two angles along the shortest arc. */
export function lerpAngle(from: number, to: number, t: number): number {
  return wrapAngle(from + shortestAngleDelta(from, to) * t);
}

/** Frame-rate independent exponential angle smoothing along the shortest arc. */
export function expLerpAngle(from: number, to: number, speed: number, dt: number): number {
  const factor = 1 - Math.exp(-speed * dt);
  return lerpAngle(from, to, factor);
}

export function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function radToDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

export function vec3(x = 0, y = 0, z = 0): Vector3 {
  return { x, y, z };
}

export function subVec3(a: Vector3, b: Vector3): Vector3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

export function addVec3(a: Vector3, b: Vector3): Vector3 {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z };
}

export function scaleVec3(v: Vector3, s: number): Vector3 {
  return { x: v.x * s, y: v.y * s, z: v.z * s };
}

export function expLerpVec3(from: Vector3, to: Vector3, speed: number, dt: number): Vector3 {
  return {
    x: expLerp(from.x, to.x, speed, dt),
    y: expLerp(from.y, to.y, speed, dt),
    z: expLerp(from.z, to.z, speed, dt),
  };
}
