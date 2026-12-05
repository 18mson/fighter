/** Round to 3 decimals: far below anything visible, and it removes 17-digit float noise from the wire. */
const round3 = (v: number): number => Math.round(v * 1000) / 1000;

/** Serializes a message for the network. Every number is rounded; the receiver gets plain JSON. */
export function encodeWire(msg: unknown): string {
  return JSON.stringify(msg, (_key, value: unknown) =>
    typeof value === 'number' && Number.isFinite(value) && !Number.isInteger(value) ? round3(value) : value
  );
}

export function decodeWire(raw: string): unknown {
  return JSON.parse(raw);
}
