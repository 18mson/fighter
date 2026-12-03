import { SeededRandom } from '../core/Random';
import { projectPoint } from '../engine/Projection';
import type { CameraState, RenderableItem, Vector3 } from '../types';

interface Puff { dx: number; dy: number; dz: number; r: number; tone: number; variant: number }
export interface CloudInstance { position: Vector3; velocityX: number; velocityY: number; puffs: Puff[] }

const WORLD_WRAP = 1750;
const BAND = ['#8fa9d6', '#b9cdee', '#e3eefc', '#ffffff'];
const TONES = 3, VARIANTS = 3, S = 40;

/** Pixel-art shaded sphere: 4 light bands, rough edge. tone shifts the whole puff darker (cloud belly). */
function makePuff(seed: number, tone: number): HTMLCanvasElement {
  const c = document.createElement('canvas'); c.width = c.height = S;
  const g = c.getContext('2d'); if (!g) return c;
  const rng = new SeededRandom(seed), ph = [rng.range(0, 6), rng.range(0, 6), rng.range(0, 6)];
  const lx = -0.5, ly = -0.62, lz = 0.6, R = S / 2 - 1;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const px = (x + 0.5 - S / 2) / R, py = (y + 0.5 - S / 2) / R, a = Math.atan2(py, px);
    const edge = 1 - 0.1 * (Math.sin(a * 5 + ph[0]) * 0.5 + Math.sin(a * 9 + ph[1]) * 0.35 + Math.sin(a * 3 + ph[2]) * 0.5);
    const q = (px * px + py * py) / (edge * edge); if (q > 1) continue;
    const nz = Math.sqrt(1 - q), l = px * lx + py * ly + nz * lz;
    const band = Math.max(0, Math.min(3, Math.floor(l * 3.2 + 1.1) - (TONES - 1 - tone)));
    g.fillStyle = BAND[band]; g.fillRect(x, y, 1, 1);
  }
  return c;
}

export class CloudField {
  private readonly sprites: HTMLCanvasElement[][] = [];
  private readonly clouds: CloudInstance[] = [];

  constructor(seed: number, count = 30) {
    const rng = new SeededRandom(seed + 777);
    for (let t = 0; t < TONES; t++) {
      this.sprites.push([]);
      for (let v = 0; v < VARIANTS; v++) this.sprites[t].push(makePuff(seed + v * 131 + t * 17, t));
    }
    for (let i = 0; i < count; i++) {
      const R = rng.range(45, 85), n = 8 + rng.int(0, 5), puffs: Puff[] = [];
      for (let k = 0; k < n; k++) {
        const a = rng.range(0, Math.PI * 2), d = Math.sqrt(rng.next()) * R;
        const dz = rng.next() * R * 0.38 * (1 - (d / R) * 0.55);
        const r = rng.range(R * 0.22, R * 0.42) * (1 - (d / R) * 0.35);
        puffs.push({ dx: Math.cos(a) * d, dy: Math.sin(a) * d * 0.8, dz, r, tone: Math.min(TONES - 1, Math.floor((dz / (R * 0.38)) * TONES)), variant: k % VARIANTS });
      }
      this.clouds.push({
        position: { x: rng.range(-WORLD_WRAP, WORLD_WRAP), y: rng.range(-WORLD_WRAP, WORLD_WRAP), z: rng.range(105, 255) },
        velocityX: rng.range(4, 12), velocityY: rng.range(-3, 4), puffs,
      });
    }
  }

  update(dt: number): void {
    for (const c of this.clouds) {
      c.position.x += c.velocityX * dt; c.position.y += c.velocityY * dt;
      if (c.position.x > WORLD_WRAP) c.position.x = -WORLD_WRAP; if (c.position.x < -WORLD_WRAP) c.position.x = WORLD_WRAP;
      if (c.position.y > WORLD_WRAP) c.position.y = -WORLD_WRAP; if (c.position.y < -WORLD_WRAP) c.position.y = WORLD_WRAP;
    }
  }

  /** Each puff is its own depth-sorted renderable, so the jet can fly INTO a cloud. */
  collectRenderables(camera: CameraState, out: RenderableItem[], width = 640, height = 360): void {
    for (const cloud of this.clouds) {
      for (const p of cloud.puffs) {
        const proj = projectPoint({ x: cloud.position.x + p.dx, y: cloud.position.y + p.dy, z: cloud.position.z + p.dz }, camera, { width, height });
        if (!proj.visible) continue;
        const d = Math.max(3, Math.round(p.r * 2 * proj.scale));
        if (proj.screenX + d < 0 || proj.screenX - d > width || proj.screenY + d < 0 || proj.screenY - d > height) continue;
        const sprite = this.sprites[p.tone][p.variant];
        const alpha = Math.max(0.15, Math.min(0.95, 1.2 - proj.depth / 2600));
        out.push({
          depth: proj.depth,
          draw: (ctx) => {
            ctx.globalAlpha = alpha;
            ctx.drawImage(sprite, Math.round(proj.screenX - d / 2), Math.round(proj.screenY - d / 2), d, d);
            ctx.globalAlpha = 1;
          },
        });
      }
    }
  }
}
