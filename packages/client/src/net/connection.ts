import { decode, encode, type ClientMessage, type ServerMessage } from '@hyperhax/shared';

type Handler = (msg: ServerMessage) => void;
type StatusHandler = (status: 'connecting' | 'open' | 'closed') => void;

/** WebSocket transport with automatic reconnects. */
export class Connection {
  private ws: WebSocket | null = null;
  private retry = 0;
  private timer: number | undefined;

  constructor(
    private readonly onMessage: Handler,
    private readonly onStatus: StatusHandler,
    private readonly onOpen: () => void,
  ) {}

  connect(): void {
    clearTimeout(this.timer);
    this.onStatus('connecting');
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${location.host}/ws`);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      this.onStatus('open');
      this.onOpen();
    };
    ws.onmessage = (ev) => {
      if (!(ev.data instanceof ArrayBuffer)) return;
      try {
        this.onMessage(decode<ServerMessage>(new Uint8Array(ev.data)));
      } catch (e) {
        console.error('bad message', e);
      }
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.onStatus('closed');
      const delay = Math.min(8000, 500 * 2 ** this.retry++);
      this.timer = window.setTimeout(() => this.connect(), delay);
    };
  }

  get open(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  send(msg: ClientMessage): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(encode(msg) as Uint8Array<ArrayBuffer>);
  }
}
