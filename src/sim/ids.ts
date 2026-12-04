/** Stable identifiers so peers never refer to entities by array index. */
export type EntityId = number;
export type PlayerId = number;

/** Sentinel meaning "no entity". */
export const NO_ID: EntityId = -1;

export class IdAllocator {
  private nextValue = 1;

  next(): EntityId {
    return this.nextValue++;
  }

  peek(): EntityId {
    return this.nextValue;
  }

  /** Used when applying a snapshot so newly spawned ids continue exactly where the source left off. */
  restore(value: number): void {
    this.nextValue = value;
  }
}
