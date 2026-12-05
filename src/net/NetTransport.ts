/**
 * One end of a message pipe between two peers. Anything that can send/receive JSON-able
 * messages can implement this: the in-memory loopback below now, PeerJS DataConnection later.
 */
export interface NetEndpoint {
  send(msg: unknown): void;
  /** Registers the (single) receive handler. */
  onMessage(handler: (msg: unknown) => void): void;
  onClose(handler: () => void): void;
  close(): void;
  isOpen(): boolean;
}

export interface LinkStats {
  messagesSent: number;
  bytesSent: number;
  messagesDropped: number;
}
