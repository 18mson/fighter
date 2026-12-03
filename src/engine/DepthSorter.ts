import type { RenderableItem } from '../types';

const BUCKETS = 256;

export class DepthSorter {
  private readonly items: RenderableItem[] = [];
  private readonly bucketCounts = new Int32Array(BUCKETS + 1);
  private readonly writePtr = new Int32Array(BUCKETS + 1);
  private order = new Int32Array(8192);

  clear(): void {
    this.items.length = 0;
  }

  add(item: RenderableItem): void {
    this.items.push(item);
  }

  /**
   * O(N) back-to-front bucket sort with per-bucket insertion sort for exact ordering
   * and zero per-frame array/comparator allocations.
   */
  flush(ctx: CanvasRenderingContext2D): number {
    const n = this.items.length;
    if (n === 0) return 0;

    if (this.order.length < n) {
      this.order = new Int32Array(Math.max(n, this.order.length * 2));
    }

    let dMin = Infinity;
    let dMax = -Infinity;
    for (let i = 0; i < n; i++) {
      const d = this.items[i].depth;
      if (d < dMin) dMin = d;
      if (d > dMax) dMax = d;
    }

    const span = dMax - dMin;
    if (span <= 1e-6) {
      for (let i = 0; i < n; i++) {
        this.items[i].draw(ctx);
      }
      return n;
    }

    const bk = this.bucketCounts;
    const wp = this.writePtr;
    bk.fill(0);
    const invSpan = (BUCKETS - 1) / span;

    for (let i = 0; i < n; i++) {
      const b = ((dMax - this.items[i].depth) * invSpan) | 0;
      bk[b + 1]++;
    }

    for (let b = 1; b <= BUCKETS; b++) {
      bk[b] += bk[b - 1];
    }

    wp.set(bk);
    for (let i = 0; i < n; i++) {
      const b = ((dMax - this.items[i].depth) * invSpan) | 0;
      this.order[wp[b]++] = i;
    }

    // Insertion sort within each bucket for exact back-to-front order
    for (let b = 0; b < BUCKETS; b++) {
      const start = bk[b];
      const end = bk[b + 1];
      for (let i = start + 1; i < end; i++) {
        const keyIdx = this.order[i];
        const keyDepth = this.items[keyIdx].depth;
        let j = i - 1;
        while (j >= start && this.items[this.order[j]].depth < keyDepth) {
          this.order[j + 1] = this.order[j];
          j--;
        }
        this.order[j + 1] = keyIdx;
      }
    }

    for (let k = 0; k < n; k++) {
      this.items[this.order[k]].draw(ctx);
    }
    return n;
  }
}
