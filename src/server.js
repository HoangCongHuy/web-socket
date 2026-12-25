// The game server: one WebSocket endpoint a game, /ws/<game id>. It sits behind nginx, which ends TLS
// and passes the upgrade on (see README.md). Rooms live in memory; nothing is stored.

import { createServer } from 'node:http';
import { WebSocketServer } from 'ws';
import { GUEST, LIMITS, cleanName, cleanRoomKey } from './core/protocol.js';
import { Rooms } from './core/room.js';
import { GAMES } from './games/index.js';

export function startServer({
  port = Number(process.env.PORT || 8020),
  host = process.env.HOST || '127.0.0.1',
  // Comma-separated origins allowed to connect, e.g. "https://tet2027.site". Empty: any (development).
  origins = (process.env.ALLOWED_ORIGINS || '').split(',').map((o) => o.trim()).filter(Boolean),
  maxConnections = Number(process.env.MAX_CONNECTIONS || 500),
  games = GAMES,
  log = console.log,
} = {}) {
  const rooms = new Rooms(games);
  let nextId = 1, connections = 0;

  const http = createServer((req, res) => {
    if (req.url === '/up') {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ ok: true, games: Object.keys(games), connections, ...rooms.stats() }));
      return;
    }
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('Not found');
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: LIMITS.messageBytes, perMessageDeflate: false });

  http.on('upgrade', (req, socket, head) => {
    const refuse = (status) => { socket.write(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`); socket.destroy(); };
    const match = /^\/ws\/([a-z0-9-]+)\/?(?:\?.*)?$/.exec(req.url || '');
    const game = match && Object.hasOwn(games, match[1]) ? games[match[1]] : null;
    if (!game) return refuse('404 Not Found');
    if (origins.length && !origins.includes(req.headers.origin)) return refuse('403 Forbidden');
    if (connections >= maxConnections) return refuse('503 Service Unavailable');
    wss.handleUpgrade(req, socket, head, (ws) => connect(ws, game));
  });

  function connect(ws, game) {
    connections++;
    const player = {
      id: nextId++, name: 'Bạn', profile: {}, room: null, game,
      send(msg) { this.sendText(JSON.stringify(msg)); },
      // A client that cannot keep up is dropped rather than buffered without end.
      sendText(text) {
        if (ws.readyState !== ws.OPEN) return;
        if (ws.bufferedAmount > 256 * 1024) { ws.terminate(); return; }
        ws.send(text);
      },
    };
    let alive = true, count = 0, windowStart = Date.now();
    player.send({ t: 'welcome', id: player.id, game: game.id });

    ws.on('message', (data, isBinary) => {
      const now = Date.now();
      if (now - windowStart >= 1000) { windowStart = now; count = 0; }
      if (++count > LIMITS.messagesPerSecond || isBinary) { ws.close(1008, 'too many messages'); return; }
      let msg;
      try { msg = JSON.parse(data.toString()); } catch { return; }
      if (!msg || typeof msg !== 'object' || typeof msg.t !== 'string') return;
      switch (msg.t) {
        case 'ping':
          player.send({ t: 'pong', c: typeof msg.c === 'number' ? msg.c : 0, now });
          break;
        case 'join': {
          const name = cleanName(msg.name, game.uniqueNames ? GUEST : undefined), profile = game.profile(msg.profile), key = cleanRoomKey(msg.room);
          if (player.room?.update(player, key, name, profile)) break;
          if (player.room) player.room.remove(player);
          Object.assign(player, { name, profile });
          if (!rooms.join(player, game, key)) player.send({ t: 'error', code: 'full', message: 'Máy chủ đang đầy, thử lại sau ít phút.' });
          break;
        }
        case 'go': player.room?.go(player); break;
        case 'leave': player.room?.remove(player); break;
        default: player.room?.message(player, msg);
      }
    });
    ws.on('pong', () => { alive = true; });
    const heartbeat = setInterval(() => {
      if (!alive) { ws.terminate(); return; }
      alive = false;
      ws.ping();
    }, 15000);
    ws.on('close', () => {
      clearInterval(heartbeat);
      connections--;
      player.room?.remove(player);
    });
    ws.on('error', () => ws.terminate());
  }

  return new Promise((resolve) => {
    http.listen(port, host, () => {
      const address = http.address();
      log(`game server on ${host}:${address.port} · games: ${Object.keys(games).join(', ')}`);
      resolve({
        port: address.port,
        rooms,
        close: () => new Promise((done) => {
          rooms.closeAll();
          for (const client of wss.clients) client.terminate();
          wss.close();
          http.close(() => done());
        }),
      });
    });
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const server = await startServer();
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close().then(() => process.exit(0)));
}
