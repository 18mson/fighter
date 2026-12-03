import { GAME_CONFIG } from '../core/GameConfig';
import type { CameraState, ProjectedPoint, Vector3 } from '../types';

export interface ProjectionOptions {
  width?: number;
  height?: number;
  nearPlane?: number;
  farPlane?: number;
}

export function worldToCameraSpace(
  point: Vector3,
  camera: CameraState
): { x: number; depth: number; z: number } {
  const dx = point.x - camera.position.x;
  const dy = point.y - camera.position.y;
  const dz = point.z - camera.position.z;

  const cosYaw = Math.cos(camera.yaw);
  const sinYaw = Math.sin(camera.yaw);
  const x1 = dx * cosYaw - dy * sinYaw;
  const y1 = dx * sinYaw + dy * cosYaw;
  const z1 = dz;

  const cosPitch = Math.cos(camera.pitch);
  const sinPitch = Math.sin(camera.pitch);
  const x2 = x1;
  const y2 = y1 * cosPitch + z1 * sinPitch;
  const z2 = -y1 * sinPitch + z1 * cosPitch;

  const cosRoll = Math.cos(camera.roll);
  const sinRoll = Math.sin(camera.roll);
  const x3 = x2 * cosRoll - z2 * sinRoll;
  const z3 = x2 * sinRoll + z2 * cosRoll;

  return { x: x3, depth: y2, z: z3 };
}

export function projectPoint(
  point: Vector3,
  camera: CameraState,
  options: ProjectionOptions = {}
): ProjectedPoint {
  const width = options.width ?? GAME_CONFIG.INTERNAL_WIDTH;
  const height = options.height ?? GAME_CONFIG.INTERNAL_HEIGHT;
  const nearPlane = options.nearPlane ?? GAME_CONFIG.NEAR_PLANE;
  const farPlane = options.farPlane ?? GAME_CONFIG.FAR_PLANE;

  const cam = worldToCameraSpace(point, camera);
  if (cam.depth <= nearPlane || cam.depth > farPlane) {
    return {
      screenX: 0,
      screenY: 0,
      depth: cam.depth,
      scale: 0,
      visible: false,
    };
  }

  const scale = camera.focalLength / cam.depth;
  const screenX = width * 0.5 + cam.x * scale;
  const screenY = height * 0.5 - cam.z * scale;

  return {
    screenX,
    screenY,
    depth: cam.depth,
    scale,
    visible: true,
  };
}
