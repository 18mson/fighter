import type { RenderableItem } from '../types';

export class DepthSorter {
  private readonly items: RenderableItem[] = [];

  clear(): void {
    this.items.length = 0;
  }

  add(item: RenderableItem): void {
    this.items.push(item);
  }

  flush(ctx: CanvasRenderingContext2D): number {
    this.items.sort((a, b) => b.depth - a.depth);
    for (let i = 0; i < this.items.length; i++) {
      this.items[i].draw(ctx);
    }
    return this.items.length;
  }
}
