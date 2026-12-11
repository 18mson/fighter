import { projectPoint } from '../engine/Projection';
import type { SpriteStackRenderer } from '../engine/SpriteStack';
import {
  CANOPY_OPEN_SECONDS,
  createRescueJetRenderers,
  renderJetWithCanopy,
  type RescueJetRenderers,
} from '../sprites/AircraftSprite';
import { MechTrooperModel, MECH_HULL_SCALE } from '../sprites/MechTrooperModel';
import type { CharacterId } from '../sim/PlayerSim';
import type { SimEvent } from '../sim/SimEvents';
import type { CameraState, RenderableItem, Vector3 } from '../types';
import { clamp, wrapAngle } from '../utils/MathUtils';

interface Wreck {
  active: boolean;
  position: Vector3;
  velocity: Vector3;
  yaw: number;
  pitch: number;
  roll: number;
  spinRoll: number;
  spinPitch: number;
  smokeTimer: number;
  isEnemy: boolean;
  /** Player wreck canopy: swings open from its hinge after the crash and stays open. */
  canopyOpen: number;
  /** Hull that was destroyed: jet wrecks render the jet, mech wrecks render the tumbling mech. */
  character: CharacterId;
  /** Mech wrecks rest on the ground this long after impact before despawning (0 = still falling). */
  restTimer?: number;
}

const MAX_WRECKS = 8;

export type WreckState = Omit<Wreck, 'active'>;

export class WreckSystem {
  private readonly pool: Wreck[] = [];
  private rescueRenderers: RescueJetRenderers | null = null;
  private readonly mechModel = new MechTrooperModel();

  private ensureRescueRenderers(): RescueJetRenderers | null {
    if (this.rescueRenderers) return this.rescueRenderers;
    if (typeof document === 'undefined') return null;
    this.rescueRenderers = createRescueJetRenderers();
    return this.rescueRenderers;
  }

  constructor() {
    for (let i = 0; i < MAX_WRECKS; i++) {
      this.pool.push({
        active: false,
        position: { x: 0, y: 0, z: 0 },
        velocity: { x: 0, y: 0, z: 0 },
        yaw: 0,
        pitch: 0,
        roll: 0,
        spinRoll: 3.2,
        spinPitch: -1.1,
        smokeTimer: 0,
        isEnemy: false,
        canopyOpen: 0,
        character: 'pilot',
      });
    }
  }

  spawn(
    position: Vector3,
    velocity: Vector3,
    yaw: number,
    pitch: number,
    roll: number,
    isEnemy: boolean,
    character: CharacterId = 'pilot'
  ): void {
    for (let i = 0; i < this.pool.length; i++) {
      const w = this.pool[i];
      if (!w.active) {
        w.active = true;
        w.position = { ...position };
        w.velocity = {
          x: velocity.x * 0.68,
          y: velocity.y * 0.68,
          z: Math.min(velocity.z * 0.5, 10),
        };
        w.yaw = yaw;
        w.pitch = pitch;
        w.roll = roll;
        // Deterministic "randomness" derived from where the wreck was born, so every peer agrees.
        const h = Math.abs(Math.sin(position.x * 12.9898 + position.y * 78.233 + position.z * 37.719) * 43758.5453) % 1;
        const h2 = Math.abs(Math.sin(position.x * 39.346 + position.y * 11.135) * 24634.6345) % 1;
        w.spinRoll = (h > 0.5 ? 1 : -1) * (3.2 + h2 * 1.8);
        w.spinPitch = -0.9 - h * 0.6;
        w.smokeTimer = 0;
        w.isEnemy = isEnemy;
        w.canopyOpen = 0;
        w.character = character;
        w.restTimer = 0;
        return;
      }
    }
  }

  exportState(): WreckState[] {
    return this.pool
      .filter((w) => w.active)
      .map(({ active: _a, ...rest }) => ({
        ...rest,
        position: { ...rest.position },
        velocity: { ...rest.velocity },
      }));
  }

  importState(list: readonly WreckState[]): void {
    for (const w of this.pool) w.active = false;
    list.slice(0, this.pool.length).forEach((st, i) => {
      const w = this.pool[i];
      Object.assign(w, st, { active: true });
      w.position = { ...st.position };
      w.velocity = { ...st.velocity };
      w.character = st.character ?? 'pilot';
      w.restTimer = st.restTimer ?? 0;
    });
  }

  update(
    dt: number,
    getGroundHeight: (x: number, y: number) => number,
    events: SimEvent[]
  ): void {
    for (let i = 0; i < this.pool.length; i++) {
      const w = this.pool[i];
      if (!w.active) continue;

      // Mech wrecks that already hit the ground stay put a while, still
      // smoking, instead of vanishing on impact.
      if (w.character === 'mech-trooper' && (w.restTimer ?? 0) > 0) {
        w.restTimer = (w.restTimer ?? 0) - dt;
        w.smokeTimer -= dt;
        if (w.smokeTimer <= 0) {
          w.smokeTimer = 0.032;
          events.push({ type: 'wreckSmoke', position: { ...w.position } });
        }
        if ((w.restTimer ?? 0) <= 0) {
          w.active = false;
          events.push({ type: 'wreckImpact', position: { ...w.position } });
        }
        continue;
      }

      w.velocity.z -= 72 * dt;
      w.velocity.x *= Math.max(0, 1 - 0.18 * dt);
      w.velocity.y *= Math.max(0, 1 - 0.18 * dt);

      w.position.x += w.velocity.x * dt;
      w.position.y += w.velocity.y * dt;
      w.position.z += w.velocity.z * dt;

      w.roll = wrapAngle(w.roll + w.spinRoll * dt);
      w.pitch = Math.max(-1.2, w.pitch + w.spinPitch * dt);
      // The player's canopy hinges open from the wreck's own body right after
      // the crash (the pilot launches through the opening) and stays open.
      if (!w.isEnemy && w.character !== 'mech-trooper' && w.canopyOpen < 1) {
        w.canopyOpen = clamp(w.canopyOpen + dt / CANOPY_OPEN_SECONDS, 0, 1);
      }

      w.smokeTimer -= dt;
      if (w.smokeTimer <= 0) {
        w.smokeTimer = 0.032;
        events.push({ type: 'wreckSmoke', position: { ...w.position } });
      }

      const groundZ = getGroundHeight(w.position.x, w.position.y);
      if (w.position.z <= groundZ) {
        if (w.character === 'mech-trooper') {
          w.position.z = groundZ;
          w.velocity = { x: 0, y: 0, z: 0 };
          w.spinRoll = 0;
          w.spinPitch = 0;
          w.restTimer = 2.5;
          events.push({
            type: 'wreckImpact',
            position: { x: w.position.x, y: w.position.y, z: groundZ },
          });
        } else {
          w.active = false;
          events.push({
            type: 'wreckImpact',
            position: { x: w.position.x, y: w.position.y, z: groundZ },
          });
        }
      }
    }
  }

  collectRenderables(
    camera: CameraState,
    playerSprite: SpriteStackRenderer,
    enemySprite: SpriteStackRenderer,
    out: RenderableItem[],
    width = 384,
    height = 216,
    depthBuffer?: Float32Array
  ): void {
    for (let i = 0; i < this.pool.length; i++) {
      const w = this.pool[i];
      if (!w.active) continue;

      const proj = projectPoint(w.position, camera, { width, height });
      if (!proj.visible) continue;

      if (depthBuffer) {
        const px = Math.min(width - 1, Math.max(0, Math.round(proj.screenX)));
        const py = Math.min(height - 1, Math.max(0, Math.round(proj.screenY)));
        if (proj.depth > depthBuffer[py * width + px] + 16) continue;
      }

      // Destroyed mech: the old unit keeps tumbling as a wreck (no flames, it
      // is dead) instead of vanishing or leaving a jet-shaped wreck behind.
      if (w.character === 'mech-trooper') {
        const mechModel = this.mechModel;
        const relativeYaw = wrapAngle(w.yaw - camera.yaw);
        const wreckPitch = w.pitch;
        const wreckRoll = w.roll;
        out.push({
          depth: proj.depth,
          draw: (ctx) => {
            mechModel.render(ctx, {
              screenX: proj.screenX,
              screenY: proj.screenY,
              scale: proj.scale * 1.04 * MECH_HULL_SCALE,
              relativeYaw,
              cameraPitch: camera.pitch,
              cameraRoll: camera.roll,
              pitch: wreckPitch,
              roll: wreckRoll,
              pose: 'fly',
              flames: { hand: 0, foot: 0, back: 0 },
              timeSec: 0,
            });
          },
        });
        continue;
      }

      const renderer = w.isEnemy ? enemySprite : playerSprite;
      const relativeYaw = wrapAngle(w.yaw - camera.yaw);
      const renderScale = proj.scale * 1.0;
      const jp = {
        screenX: proj.screenX,
        screenY: proj.screenY,
        scale: renderScale,
        relativeYaw,
        cameraPitch: camera.pitch,
        aircraftPitch: w.pitch,
        aircraftRoll: w.roll,
        cameraRoll: camera.roll,
      };
      const rescue = w.isEnemy ? null : this.ensureRescueRenderers();

      out.push({
        depth: proj.depth,
        draw: (ctx) => {
          if (rescue) {
            renderJetWithCanopy(ctx, rescue, jp, w.canopyOpen);
          } else {
            renderer.render(ctx, jp);
          }
        },
      });
    }
  }
}
