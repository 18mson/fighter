export interface ProfilerSnapshot {
  avgFrameMs: number;
  p95FrameMs: number;
  terrainMs: number;
  spritesMs: number;
  postMs: number;
  hudMs: number;
  sortTimeMs: number;
  renderablesCount: number;
}

const MAX_SAMPLES = 60;

export class RenderProfiler {
  private readonly frameSamples: number[] = [];
  private terrainMs = 0;
  private spritesMs = 0;
  private postMs = 0;
  private hudMs = 0;
  private sortTimeMs = 0;
  private renderablesCount = 0;

  recordFrame(
    frameMs: number,
    sortMs: number,
    renderablesCount: number,
    terrainMs = 0,
    spritesMs = 0,
    postMs = 0,
    hudMs = 0
  ): void {
    this.frameSamples.push(frameMs);
    if (this.frameSamples.length > MAX_SAMPLES) {
      this.frameSamples.shift();
    }
    this.terrainMs = terrainMs;
    this.spritesMs = spritesMs;
    this.postMs = postMs;
    this.hudMs = hudMs;
    this.sortTimeMs = sortMs;
    this.renderablesCount = renderablesCount;
  }

  getSnapshot(): ProfilerSnapshot {
    if (this.frameSamples.length === 0) {
      return {
        avgFrameMs: 0,
        p95FrameMs: 0,
        terrainMs: 0,
        spritesMs: 0,
        postMs: 0,
        hudMs: 0,
        sortTimeMs: 0,
        renderablesCount: 0,
      };
    }
    let sum = 0;
    for (let i = 0; i < this.frameSamples.length; i++) {
      sum += this.frameSamples[i];
    }
    const sorted = [...this.frameSamples].sort((a, b) => a - b);
    const p95Idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95));
    return {
      avgFrameMs: sum / this.frameSamples.length,
      p95FrameMs: sorted[p95Idx],
      terrainMs: this.terrainMs,
      spritesMs: this.spritesMs,
      postMs: this.postMs,
      hudMs: this.hudMs,
      sortTimeMs: this.sortTimeMs,
      renderablesCount: this.renderablesCount,
    };
  }
}
