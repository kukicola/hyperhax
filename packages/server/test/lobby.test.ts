import { EventEmitter } from 'node:events';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WebSocket } from 'ws';
import { decode, encode, PROTOCOL_VERSION, type ClientMessage, type ServerMessage } from '@hyperhax/shared';
import { Lobby } from '../src/lobby';
import { ProfileStore } from '../src/store';

class FakeSocket extends EventEmitter {
  readonly OPEN = 1;
  readyState = 1;
  sent: ServerMessage[] = [];
  ping = vi.fn();
  send(data: Uint8Array) {
    this.sent.push(decode<ServerMessage>(data));
  }
  terminate() {
    this.readyState = 3;
    this.emit('close');
  }
  receive(msg: ClientMessage) {
    this.emit('message', Buffer.from(encode(msg)), true);
  }
}

function connect(lobby: Lobby) {
  const ws = new FakeSocket();
  lobby.connect(ws as unknown as WebSocket);
  ws.receive({ t: 'hello', v: PROTOCOL_VERSION, name: 'Alice', avatar: '' });
  return ws;
}

describe('heartbeat', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('drops a silent connection from its room, and keeps one that answers pings', () => {
    vi.useFakeTimers();
    const store = new ProfileStore(join(mkdtempSync(join(tmpdir(), 'hyperhax-')), 'profiles.json'));
    const lobby = new Lobby(store);
    const silent = connect(lobby);
    const alive = connect(lobby);
    silent.receive({ t: 'createRoom', name: 'Cup', password: '', maxPlayers: 4 });
    const [room] = lobby.rooms.values();
    alive.receive({ t: 'joinRoom', id: room.id, password: '' });
    expect(room.members.length).toBe(2);

    for (let s = 0; s < 12; s += 2) {
      vi.advanceTimersByTime(2000);
      lobby.pingAll();
      alive.emit('pong');
    }
    expect(silent.ping).toHaveBeenCalled();
    expect(silent.readyState).toBe(3);
    expect(alive.readyState).toBe(1);
    expect(room.members.length).toBe(1);
    expect(lobby.conns.size).toBe(1);
    store.flush();
  });
});
