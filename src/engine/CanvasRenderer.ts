import { GAME_CONFIG } from '../core/GameConfig';

export class CanvasRenderer {
  readonly internalWidth = GAME_CONFIG.INTERNAL_WIDTH;
  readonly internalHeight = GAME_CONFIG.INTERNAL_HEIGHT;

  private readonly displayCanvas: HTMLCanvasElement;
  private readonly displayCtx: CanvasRenderingContext2D;
  private readonly bufferCanvas: HTMLCanvasElement;
  private readonly bufferCtx: CanvasRenderingContext2D;

  constructor(displayCanvas: HTMLCanvasElement) {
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

    this.resize();
  }

  get context(): CanvasRenderingContext2D {
    return this.bufferCtx;
  }

  resize(): void {
    const parent = this.displayCanvas.parentElement;
    const availW = parent ? parent.clientWidth : window.innerWidth;
    const availH = parent ? parent.clientHeight : window.innerHeight;

    const exactScale = Math.min(availW / this.internalWidth, availH / this.internalHeight);
    const integerScale = Math.floor(exactScale);
    const scale = integerScale >= 1 ? integerScale : exactScale;

    const targetW = Math.max(1, Math.floor(this.internalWidth * scale));
    const targetH = Math.max(1, Math.floor(this.internalHeight * scale));

    this.displayCanvas.width = targetW;
    this.displayCanvas.height = targetH;
    this.displayCanvas.style.width = `${targetW}px`;
    this.displayCanvas.style.height = `${targetH}px`;

    this.displayCtx.imageSmoothingEnabled = false;
  }

  clear(color = '#102542'): void {
    this.bufferCtx.fillStyle = color;
    this.bufferCtx.fillRect(0, 0, this.internalWidth, this.internalHeight);
  }

  present(): void {
    this.displayCtx.imageSmoothingEnabled = false;
    this.displayCtx.clearRect(0, 0, this.displayCanvas.width, this.displayCanvas.height);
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
