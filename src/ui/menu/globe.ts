/** Dot-matrix hologram globe with procedural continents and room pings. No assets needed. */

function h3(x: number, y: number, z: number): number {
  const s = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453;
  return s - Math.floor(s);
}
function lerp(a: number, b: number, t: number): number { return a + (b - a) * t; }
function vnoise(x: number, y: number, z: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = x - xi, yf = y - yi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
  const c = (dx: number, dy: number, dz: number): number => h3(xi + dx, yi + dy, zi + dz);
  return lerp(
    lerp(lerp(c(0, 0, 0), c(1, 0, 0), u), lerp(c(0, 1, 0), c(1, 1, 0), u), v),
    lerp(lerp(c(0, 0, 1), c(1, 0, 1), u), lerp(c(0, 1, 1), c(1, 1, 1), u), v), w);
}
function land(lat: number, lon: number): boolean {
  const x = Math.cos(lat) * Math.cos(lon), y = Math.sin(lat), z = Math.cos(lat) * Math.sin(lon);
  const n = vnoise(x * 2.4 + 5, y * 2.4 + 5, z * 2.4 + 5) * 0.65 + vnoise(x * 5.5, y * 5.5, z * 5.5) * 0.35;
  return n > 0.5 && Math.abs(lat) < 1.32;
}

interface Dot { lat: number; lon: number; land: boolean }

const DOTS: Dot[] = (() => {
  const out: Dot[] = [];
  const rows = 30;
  for (let r = 0; r < rows; r++) {
    const lat = -Math.PI / 2 + ((r + 0.5) / rows) * Math.PI;
    const n = Math.max(6, Math.round(rows * 2 * Math.cos(lat)));
    for (let i = 0; i < n; i++) {
      const lon = (i / n) * Math.PI * 2;
      out.push({ lat, lon, land: land(lat, lon) });
    }
  }
  return out;
})();

export interface Ping { lat: number; lon: number }

/** Deterministic map from a room code to a point on land-ish latitudes so pings stay put between refreshes. */
export function pingForCode(code: string): Ping {
  let h = 2166136261;
  for (const ch of code) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  const a = ((h >>> 0) % 1000) / 1000, b = (((h >>> 10) >>> 0) % 1000) / 1000;
  return { lat: (a - 0.5) * 2 * 1.0, lon: b * Math.PI * 2 };
}

export function drawGlobe(canvas: HTMLCanvasElement, t: number, pings: Ping[]): void {
  const c = canvas.getContext('2d');
  if (!c) return;
  const W = canvas.width, H = canvas.height, R = Math.min(W, H) * 0.47, cx = W / 2, cy = H / 2;
  c.clearRect(0, 0, W, H);
  const tilt = 0.38, rot = t * 0.35;
  const g = c.createRadialGradient(cx, cy, R * 0.2, cx, cy, R * 1.15);
  g.addColorStop(0, 'rgba(60,200,200,.14)'); g.addColorStop(0.85, 'rgba(60,220,210,.2)'); g.addColorStop(1, 'rgba(60,220,210,0)');
  c.fillStyle = g; c.beginPath(); c.arc(cx, cy, R * 1.15, 0, Math.PI * 2); c.fill();
  const body = c.createRadialGradient(cx - R * 0.3, cy - R * 0.3, R * 0.1, cx, cy, R);
  body.addColorStop(0, 'rgba(70,210,215,.55)'); body.addColorStop(1, 'rgba(20,110,130,.55)');
  c.fillStyle = body; c.beginPath(); c.arc(cx, cy, R, 0, Math.PI * 2); c.fill();
  const project = (lat: number, lon: number): { x: number; y: number; z: number } => {
    const l = lon + rot;
    let x = Math.cos(lat) * Math.sin(l), y = Math.sin(lat), z = Math.cos(lat) * Math.cos(l);
    const y2 = y * Math.cos(tilt) - z * Math.sin(tilt), z2 = y * Math.sin(tilt) + z * Math.cos(tilt);
    y = y2; z = z2;
    return { x: cx + x * R, y: cy - y * R, z };
  };
  const px = Math.max(2, Math.round(W / 70));
  for (const d of DOTS) {
    const p = project(d.lat, d.lon);
    if (p.z < -0.02) { if (d.land && p.z > -0.5) { c.fillStyle = 'rgba(80,200,200,.1)'; c.fillRect(Math.round(p.x), Math.round(p.y), 1, 1); } continue; }
    const lit = 0.45 + 0.55 * p.z;
    c.fillStyle = d.land ? `rgba(${150 + 80 * lit | 0},255,${235 | 0},${0.35 + 0.65 * lit})` : `rgba(40,150,170,${0.12 + 0.2 * lit})`;
    const s = d.land ? px : Math.max(1, px - 1);
    c.fillRect(Math.round(p.x - s / 2), Math.round(p.y - s / 2), s, s);
  }
  c.strokeStyle = 'rgba(150,255,240,.55)'; c.lineWidth = 1.5;
  c.beginPath(); c.arc(cx, cy, R, 0, Math.PI * 2); c.stroke();
  pings.forEach((pg, i) => {
    const p = project(pg.lat, pg.lon);
    if (p.z < 0.05) return;
    const ph = (t * 0.9 + i * 0.37) % 1;
    c.strokeStyle = `rgba(255,230,140,${1 - ph})`; c.lineWidth = 1.5;
    c.beginPath(); c.arc(p.x, p.y, 2 + ph * 11, 0, Math.PI * 2); c.stroke();
    c.fillStyle = '#ffe58a'; c.fillRect(Math.round(p.x) - 1, Math.round(p.y) - 1, 3, 3);
  });
  // Scanline sweep.
  const sy = cy - R + ((t * 0.5) % 1) * R * 2;
  c.fillStyle = 'rgba(180,255,245,.14)'; c.fillRect(cx - R, sy, R * 2, 2);
}
