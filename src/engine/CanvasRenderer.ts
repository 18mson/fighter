import { GAME_CONFIG, QUALITY_HEIGHTS, type QualityPreset } from '../core/GameConfig';
import { PixelBuffer } from './PixelBuffer';

export class CanvasRenderer {
  internalWidth: number = GAME_CONFIG.INTERNAL_WIDTH;
  internalHeight: number = GAME_CONFIG.INTERNAL_HEIGHT;
  displayWidth: number = GAME_CONFIG.INTERNAL_WIDTH * 2;
  displayHeight: number = Math.max(540, GAME_CONFIG.INTERNAL_HEIGHT * 2);
  quality: QualityPreset = 'medium';

  private readonly displayCanvas: HTMLCanvasElement;
  private readonly displayCtx: CanvasRenderingContext2D;
  private readonly bufferCanvas: HTMLCanvasElement;
  private readonly bufferCtx: CanvasRenderingContext2D;
  readonly pixelBuffer: PixelBuffer;

  constructor(displayCanvas: HTMLCanvasElement, initialQuality: QualityPreset = 'medium') {
    this.quality = initialQuality;
    this.internalHeight = QUALITY_HEIGHTS[initialQuality];
    this.displayCanvas = displayCanvas;
    const dCtx = displayCanvas.getContext('2d');
    if (!dCtx) {
      throw new Error('Could not initialize 2D context on display canvas.');
    }
    this.displayCtx = dCtx;

    this.bufferCanvas = document.createElement('canvas');
    this.bufferCanvas.width = this.internalWidth;
    this.bufferCanvas.height = this.internalHeight;
    const bCtx = this.bufferCanvas.getContext('2d');
    if (!bCtx) {
      throw new Error('Could not initialize 2D context on internal buffer canvas.');
    }
    this.bufferCtx = bCtx;
    this.bufferCtx.imageSmoothingEnabled = false;
    this.pixelBuffer = new PixelBuffer(this.internalWidth, this.internalHeight);

    this.resize();
  }

  get context(): CanvasRenderingContext2D {
    return this.bufferCtx;
  }

  get displayContext(): CanvasRenderingContext2D {
    return this.displayCtx;
  }

  get focalScale(): number {
    return this.internalHeight / 216;
  }

  setQuality(quality: QualityPreset): void {
    this.quality = quality;
    this.internalHeight = QUALITY_HEIGHTS[quality];
    this.resize();
  }

  resize(): void {
    const parent = this.displayCanvas.parentElement;
    const availW = Math.max(1, parent ? parent.clientWidth : window.innerWidth);
    const availH = Math.max(1, parent ? parent.clientHeight : window.innerHeight);

    // Clamp aspect ratio between 16:9 and 21:9 so wide screens fill full-bleed without letterbox
    const rawAspect = availW / availH;
    const aspect = Math.max(16 / 9, Math.min(21 / 9, rawAspect));

    this.internalHeight = QUALITY_HEIGHTS[this.quality];
    this.internalWidth = Math.max(256, Math.round((this.internalHeight * aspect) / 2) * 2);

    this.bufferCanvas.width = this.internalWidth;
    this.bufferCanvas.height = this.internalHeight;
    this.bufferCtx.imageSmoothingEnabled = false;
    this.pixelBuffer.resize(this.internalWidth, this.internalHeight);

    // Cover viewport cleanly (full-bleed, zero black bars)
    const scale = Math.max(availW / this.internalWidth, availH / this.internalHeight);
    const targetW = Math.max(1, Math.ceil(this.internalWidth * scale));
    const targetH = Math.max(1, Math.ceil(this.internalHeight * scale));

    // Backing store stays 1:1 with the internal buffer: present() becomes a
    // plain copy instead of a 2x canvas2d upscale every frame (a slow
    // CPU-raster path on weaker machines), and the CSS pixelated upscale to
    // the window is left to the compositor.
    this.displayHeight = this.internalHeight;
    this.displayWidth = this.internalWidth;

    this.displayCanvas.width = this.displayWidth;
    this.displayCanvas.height = this.displayHeight;
    this.displayCanvas.style.width = `${targetW}px`;
    this.displayCanvas.style.height = `${targetH}px`;

    this.displayCtx.imageSmoothingEnabled = false;
  }

  clear(color = '#102542'): void {
    this.bufferCtx.fillStyle = color;
    this.bufferCtx.fillRect(0, 0, this.internalWidth, this.internalHeight);
  }

  flushPixelBuffer(dx = 0, dy = 0): void {
    this.pixelBuffer.flush(this.bufferCtx, dx, dy);
  }

  present(): void {
    this.displayCtx.imageSmoothingEnabled = false;
    this.displayCtx.drawImage(
      this.bufferCanvas,
      0,
      0,
      this.internalWidth,
      this.internalHeight,
      0,
      0,
      this.displayCanvas.width,
      this.displayCanvas.height
    );
  }
}
