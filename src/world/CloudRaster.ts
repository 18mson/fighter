import type { CameraState } from '../types';
import {
  FACE_NX,
  FACE_NY,
  FACE_NZ,
  FACE_PX,
  FACE_PY,
  FACE_PZ,
  type CloudLevel,
} from './CloudVoxels';

/**
 * Software rasterizer for stacked-layer clouds. Surface voxels are visited far-to-near (exact painter's order for
 * a voxel grid, no sorting), and each one is drawn as a lit top face plus a shaded side face, so every layer shows
 * a white ledge over a lavender wall. Damaged voxels dissolve pixel by pixel with a dither pattern pinned to the
 * voxel, so erosion never shimmers when the camera moves.
 */

export interface RasterCamera {
  x: number;
  y: number;
  z: number;
  cY: number;
  sY: number;
  cP: number;
  sP: number;
  cR: number;
  sR: number;
  focal: number;
  width: number;
  height: number;
  near: number;
}

export function makeRasterCamera(cam: CameraState, width: number, height: number, near: number): RasterCamera {
  return {
    x: cam.position.x,
    y: cam.position.y,
    z: cam.position.z,
    cY: Math.cos(cam.yaw),
    sY: Math.sin(cam.yaw),
    cP: Math.cos(cam.pitch),
    sP: Math.sin(cam.pitch),
    cR: Math.cos(cam.roll),
    sR: Math.sin(cam.roll),
    focal: cam.focalLength,
    width,
    height,
    near,
  };
}

/** One output layer. A cloud is split into several bands when aircraft are inside it (see CloudField). */
export interface RasterBand {
  buf: Uint32Array;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  /** Voxels drawn into this band. */
  count: number;
}

export function resetBand(b: RasterBand): void {
  b.minX = 1e9;
  b.minY = 1e9;
  b.maxX = -1;
  b.maxY = -1;
  b.count = 0;
}

// Palette slots
export const PAL_BOTTOM = 0;
export const PAL_SHADE = 1;
export const PAL_SUN = 2;
export const PAL_TOP = 3;


let ordI = new Int16Array(0);
let ordJ = new Int16Array(0);
let ordK = new Int16Array(0);

/** Far-to-near visiting order along one axis: both ends converge on the camera's own cell. */
function fillOrder(out: Int16Array, n: number, f: number): void {
  const c = Math.min(n - 1, Math.max(0, Math.floor(f)));
  let w = 0;
  for (let i = 0; i < c; i++) out[w++] = i;
  for (let i = n - 1; i >= c; i--) out[w++] = i;
}

function plot(
  b: RasterBand,
  W: number,
  H: number,
  x0: number,
  y0: number,
  w: number,
  h: number,
  color: number
): void {
  const xa = x0 < 0 ? 0 : x0;
  const ya = y0 < 0 ? 0 : y0;
  const xb = x0 + w > W ? W : x0 + w;
  const yb = y0 + h > H ? H : y0 + h;
  if (xa >= xb || ya >= yb) return;
  const buf = b.buf;
  for (let y = ya; y < yb; y++) {
    const row = y * W;
    for (let x = xa; x < xb; x++) buf[row + x] = color;
  }
  if (xa < b.minX) b.minX = xa;
  if (ya < b.minY) b.minY = ya;
  if (xb - 1 > b.maxX) b.maxX = xb - 1;
  if (yb - 1 > b.maxY) b.maxY = yb - 1;
}

/**
 * Draws one cloud level into `bands`.
 * @param origin world position of the grid's minimum corner
 * @param palette ABGR colours indexed by PAL_*
 * @param splits ascending camera depths that divide the cloud into bands (band 0 = nearest); null = one band
 * @param depthBuffer optional terrain depth buffer (same size as the viewport): voxels behind terrain are skipped
 */
export function rasterizeCloud(
  level: CloudLevel,
  origin: { x: number; y: number; z: number },
  cam: RasterCamera,
  palette: Uint32Array,
  bands: RasterBand[],
  splits: ArrayLike<number> | null,
  depthBuffer?: Float32Array
): void {
  const { nx, ny, nz, vs, faces, rowSurf } = level;
  const W = cam.width;
  const H = cam.height;
  const { cY, sY, cP, sP, cR, sR } = cam;
  // A cube seen at a diagonal is wider on screen (up to x1.41) than one seen square-on
  const footprint = Math.abs(cY) + Math.abs(sY);

  if (ordI.length < nx) ordI = new Int16Array(nx);
  if (ordJ.length < ny) ordJ = new Int16Array(ny);
  if (ordK.length < nz) ordK = new Int16Array(nz);

  // Camera in fractional grid-index space
  const fx = (cam.x - origin.x) / vs;
  const fy = (cam.y - origin.y) / vs;
  const fz = (cam.z - origin.z) / vs;
  fillOrder(ordI, nx, fx);
  fillOrder(ordJ, ny, fy);
  fillOrder(ordK, nz, fz);

  // The world->camera transform is linear, so cell centres are T + i*A + j*B + k*C.
  const rot = (dx: number, dy: number, dz: number, out: number[]): void => {
    const x1 = dx * cY - dy * sY;
    const y1 = dx * sY + dy * cY;
    const y2 = y1 * cP + dz * sP;
    const z2 = -y1 * sP + dz * cP;
    out[0] = x1 * cR - z2 * sR; // screen x
    out[1] = y2; // depth
    out[2] = x1 * sR + z2 * cR; // screen up
  };
  const t: number[] = [0, 0, 0];
  const a: number[] = [0, 0, 0];
  const b: number[] = [0, 0, 0];
  const c: number[] = [0, 0, 0];
  const half = vs * 0.5;
  rot(origin.x + half - cam.x, origin.y + half - cam.y, origin.z + half - cam.z, t);
  rot(vs, 0, 0, a);
  rot(0, vs, 0, b);
  rot(0, 0, vs, c);

  const sz = nx * ny;
  const nSplit = splits ? splits.length : 0;

  for (let kk = 0; kk < nz; kk++) {
    const k = ordK[kk];
    const cellZ = origin.z + (k + 0.5) * vs;
    const dzw = cam.z - cellZ;
    const kx = t[0] + k * c[0];
    const kd = t[1] + k * c[1];
    const ku = t[2] + k * c[2];
    for (let jj = 0; jj < ny; jj++) {
      const j = ordJ[jj];
      if (rowSurf[j + k * ny] === 0) continue;
      const jx = kx + j * b[0];
      const jd = kd + j * b[1];
      const ju = ku + j * b[2];
      const rowBase = j * nx + k * sz;
      const hy = fy - (j + 0.5);
      for (let ii = 0; ii < nx; ii++) {
        const i = ordI[ii];
        const idx = rowBase + i;
        const f = faces[idx];
        if (f === 0) continue;

        // Which exposed faces can the camera actually see?
        let vis = 0;
        if (f & FACE_PX && fx > i + 1) vis |= FACE_PX;
        if (f & FACE_NX && fx < i) vis |= FACE_NX;
        if (f & FACE_PY && fy > j + 1) vis |= FACE_PY;
        if (f & FACE_NY && fy < j) vis |= FACE_NY;
        if (f & FACE_PZ && fz > k + 1) vis |= FACE_PZ;
        if (f & FACE_NZ && fz < k) vis |= FACE_NZ;
        if (vis === 0) continue;

        const depth = jd + i * a[1];
        if (depth <= cam.near) continue;
        const sxw = jx + i * a[0];
        const suw = ju + i * a[2];
        const scale = cam.focal / depth;
        const sx = W * 0.5 + sxw * scale;
        const sy = H * 0.5 - suw * scale;
        // ceil: neighbouring voxels must overlap, or hairline gaps open between columns
        let bs = Math.ceil(vs * scale);
        if (bs < 1) bs = 1;
        if (sx + bs < 0 || sx - bs > W || sy + bs * 2 < 0 || sy - bs * 2 > H) continue;

        if (depthBuffer) {
          const px = sx < 0 ? 0 : sx >= W ? W - 1 : sx | 0;
          const py = sy < 0 ? 0 : sy >= H ? H - 1 : sy | 0;
          if (depth > depthBuffer[py * W + px] + 18) continue;
        }

        let bandIdx = 0;
        while (bandIdx < nSplit && depth > (splits as ArrayLike<number>)[bandIdx]) bandIdx++;
        const band = bands[bandIdx];

        // How much of the cube's screen height is top/bottom face vs side face
        const hx = fx - (i + 0.5);
        const wx = hx * vs;
        const wy = hy * vs;
        const ray = Math.sqrt(wx * wx + wy * wy + dzw * dzw) || 1;
        const vertical = Math.abs(dzw) / ray;
        const horizontal = Math.sqrt(Math.max(0, 1 - vertical * vertical));

        const verticalVis = vis & (FACE_PZ | FACE_NZ);
        const sideVis = vis & (FACE_PX | FACE_NX | FACE_PY | FACE_NY);
        let topRows = 0;
        let sideRows = 0;
        let topColor = 0;
        let sideColor = 0;
        if (verticalVis) {
          topRows = Math.max(1, Math.ceil(bs * vertical * footprint - 0.01));
          topColor = palette[verticalVis & FACE_PZ ? PAL_TOP : PAL_BOTTOM];
        }
        if (sideVis) {
          // pick the side face the camera looks at most squarely
          let face = 0;
          const xFace = sideVis & (FACE_PX | FACE_NX);
          const yFace = sideVis & (FACE_PY | FACE_NY);
          face = xFace && (!yFace || Math.abs(hx) >= Math.abs(hy)) ? xFace : yFace;
          sideRows = Math.max(1, Math.ceil(bs * horizontal - 0.01));
          // Sun comes from -x / -y. The lower third of the cloud is in its own shadow: darker walls (belly).
          const sunny = (face & (FACE_NX | FACE_NY)) !== 0;
          const belly = k < nz * 0.34;
          sideColor = palette[sunny ? (belly ? PAL_SHADE : PAL_SUN) : belly ? PAL_BOTTOM : PAL_SHADE];
        }

        const total = topRows + sideRows;
        if (total === 0) continue;
        const bw = Math.ceil(bs * footprint - 0.01);
        const x0 = Math.round(sx - bw * 0.5);
        let y0 = Math.round(sy - total * 0.5);
        if (verticalVis & FACE_NZ) {
          // seen from below: side wall above, underside below
          if (sideRows) {
            plot(band, W, H, x0, y0, bw, sideRows, sideColor);
            y0 += sideRows;
          }
          plot(band, W, H, x0, y0, bw, topRows, topColor);
        } else {
          if (topRows) {
            plot(band, W, H, x0, y0, bw, topRows, topColor);
            y0 += topRows;
          }
          if (sideRows) plot(band, W, H, x0, y0, bw, sideRows, sideColor);
        }
        band.count++;
      }
    }
  }
}
