export interface Vector3 {
  x: number;
  y: number;
  z: number;
}

export type CameraMode = 'chase' | 'overhead' | 'cockpit';

export interface AircraftState {
  position: Vector3;
  velocity: Vector3;
  yaw: number;
  pitch: number;
  roll: number;
  speed: number;
  throttle: number;
  boost: number;
  isBoosting: boolean;
  /** Latched when boost empties; clears once the meter recovers to the unlock threshold. */
  boostLockedOut?: boolean;
  health: number;
  altitudeAboveGround: number;
  barrelRollTimer: number;
  barrelRollDuration: number;
  barrelRollDir: 1 | -1;
}

export interface CameraState {
  position: Vector3;
  yaw: number;
  pitch: number;
  roll: number;
  focalLength: number;
}

export interface ProjectedPoint {
  screenX: number;
  screenY: number;
  depth: number;
  scale: number;
  visible: boolean;
}

export interface SpriteFrame {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SpriteSlice {
  depth: number;
  offsetX: number;
  offsetY: number;
  views: [SpriteFrame, SpriteFrame, SpriteFrame, SpriteFrame];
}

export interface SpriteStackData {
  name: string;
  sliceWidth: number;
  sliceHeight: number;
  pivotX: number;
  pivotY: number;
  pivotZ?: number;
  sliceSpacing: number;
  slices: SpriteSlice[];
}

export interface IslandChunk {
  id: string;
  worldX: number;
  worldY: number;
  seed: number;
  size: number;
  cellSize: number;
  heightmap: number[][];
}

export interface RenderableItem {
  depth: number;
  draw: (ctx: CanvasRenderingContext2D) => void;
}
