import type { WebSocket } from 'ws';
import { encode, type ProfileSummary, type ServerMessage } from '@hyperhax/shared';
import type { Room } from './room';

export interface QueuedInput {
  s: number;
  b: number;
}

let nextId = 1;

/** One connected browser tab. */
export class Conn {
  /** The player's id in the room; a rejoin swaps it so the new connection keeps the seat. */
  id = nextId++;
  name = 'Player';
  avatar = '';
  hello = false;
  /** Secret session token sent by the browser. */
  token = '';
  /** A Google sign-in is being verified. */
  signingIn = false;
  profile: ProfileSummary | null = null;
  room: Room | null = null;
  /** Inputs received but not yet applied by the simulation. */
  inputs: QueuedInput[] = [];
  /** Last applied input bits; reused while the queue is empty. */
  bits = 0;
  /** Seq of the last applied input. */
  ack = 0;
  ping = 0;
  /** When the socket last answered a WebSocket ping. */
  lastPong = Date.now();
  private chatTimes: number[] = [];

  constructor(readonly ws: WebSocket) {}

  send(msg: ServerMessage): void {
    this.sendRaw(encode(msg));
  }

  sendRaw(data: Uint8Array): void {
    if (this.ws.readyState === this.ws.OPEN) this.ws.send(data);
  }

  /** Allows 6 chat messages per 6 seconds. */
  allowChat(): boolean {
    const now = Date.now();
    this.chatTimes = this.chatTimes.filter((t) => now - t < 6000);
    if (this.chatTimes.length >= 6) return false;
    this.chatTimes.push(now);
    return true;
  }

  resetInputs(): void {
    this.inputs = [];
    this.bits = 0;
  }
}
