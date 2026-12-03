/**
 * Packs 8-bit RGB into little-endian 32-bit ABGR for Uint32Array ImageData writes.
 */
export function packAbgr(r: number, g: number, b: number, a = 255): number {
  return ((a & 0xff) << 24) | ((b & 0xff) << 16) | ((g & 0xff) << 8) | (r & 0xff);
}

export function unpackRgb(abgr: number): [number, number, number] {
  return [abgr & 0xff, (abgr >>> 8) & 0xff, (abgr >>> 16) & 0xff];
}

function createImageDataCompat(width: number, height: number): ImageData {
  if (typeof ImageData !== 'undefined') {
    return new ImageData(width, height);
  }
  return {
    width,
    height,
    colorSpace: 'srgb',
    data: new Uint8ClampedArray(width * height * 4),
  } as ImageData;
}

/**
 * Direct Uint32Array wrapper around Canvas ImageData for fast per-pixel world rendering.
 */
export class PixelBuffer {
  width: number;
  height: number;
  imageData: ImageData;
  pixels: Uint32Array;

  constructor(width: number, height: number) {
    this.width = Math.max(1, width | 0);
    this.height = Math.max(1, height | 0);
    this.imageData = createImageDataCompat(this.width, this.height);
    this.pixels = new Uint32Array(this.imageData.data.buffer);
  }

  resize(width: number, height: number): void {
    const w = Math.max(1, width | 0);
    const h = Math.max(1, height | 0);
    if (w === this.width && h === this.height) return;
    this.width = w;
    this.height = h;
    this.imageData = createImageDataCompat(w, h);
    this.pixels = new Uint32Array(this.imageData.data.buffer);
  }

  clear(abgr: number): void {
    this.pixels.fill(abgr >>> 0);
  }

  setPixel(x: number, y: number, abgr: number): void {
    if (x < 0 || x >= this.width || y < 0 || y >= this.height) return;
    this.pixels[y * this.width + x] = abgr >>> 0;
  }

  fillColumn(x: number, yStart: number, yEnd: number, abgr: number): void {
    if (x < 0 || x >= this.width) return;
    const ys = yStart < 0 ? 0 : yStart | 0;
    const ye = yEnd > this.height ? this.height : yEnd | 0;
    const w = this.width;
    const c = abgr >>> 0;
    for (let y = ys; y < ye; y++) {
      this.pixels[y * w + x] = c;
    }
  }

  flush(ctx: CanvasRenderingContext2D, dx = 0, dy = 0): void {
    if (typeof ImageData !== 'undefined' && this.imageData instanceof ImageData) {
      ctx.putImageData(this.imageData, dx | 0, dy | 0);
    }
  }
}
