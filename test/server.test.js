// End to end: real sockets against a real server on a free port.
import test from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { startServer } from '../src/server.js';

const quick = {
  id: 'nhanh', minPlayers: 1, maxPlayers: 2, lobbySeconds: 30, countdownMs: 50, tickHz: 50,
  profile: (p) => ({ team: p?.team === 'b' ? 'b' : 'a' }),
  create: (room) => ({
    pulls: 0,
    message(player, msg) { if (msg.t === 'pull') { this.pulls++; room.broadcast({ t: 'pulled', id: player.id }, player); } },
    over() { return this.pulls >= 2; },
    result() { return { pulls: this.pulls }; },
  }),
};

function client(port, path = '/ws/nhanh', options = {}) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`, options);
  const inbox = [], waiting = [];
  ws.on('message', (data) => {
    const msg = JSON.parse(data.toString());
    const i = waiting.findIndex((w) => w.t === msg.t);
    if (i >= 0) waiting.splice(i, 1)[0].resolve(msg); else inbox.push(msg);
  });
  return {
    ws,
    send: (msg) => ws.send(JSON.stringify(msg)),
    next: (t) => {
      const i = inbox.findIndex((m) => m.t === t);
      if (i >= 0) return Promise.resolve(inbox.splice(i, 1)[0]);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`no '${t}' message`)), 2000);
        waiting.push({ t, resolve: (m) => { clearTimeout(timer); resolve(m); } });
      });
    },
    opened: () => new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); ws.once('unexpected-response', (_, res) => reject(new Error(String(res.statusCode)))); }),
    closed: () => new Promise((resolve) => ws.once('close', resolve)),
  };
}

test('two players: welcome, lobby, start, a game message, result, and again', async () => {
  const server = await startServer({ port: 0, games: { nhanh: quick }, log: () => {} });
  try {
    const a = client(server.port), b = client(server.port);
    const [wa, wb] = [await a.next('welcome'), await b.next('welcome')];
    assert.equal(wa.game, 'nhanh');
    assert.notEqual(wa.id, wb.id);

    a.send({ t: 'ping', c: 7 });
    const pong = await a.next('pong');
    assert.equal(pong.c, 7);
    assert.ok(Math.abs(pong.now - Date.now()) < 1000);

    a.send({ t: 'join', name: '  Tí  ', profile: { team: 'b' } });
    assert.deepEqual((await a.next('lobby')).players, [{ id: wa.id, name: 'Tí', profile: { team: 'b' } }]);
    b.send({ t: 'join', name: 'Na' });
    await b.next('lobby');
    b.send({ t: 'go' });
    const [sa, sb] = [await a.next('start'), await b.next('start')];
    assert.equal(sa.you, wa.id);
    assert.equal(sb.you, wb.id);
    assert.equal(sa.players.length, 2);
    assert.ok(sa.at > Date.now() - 5000);

    a.send({ t: 'pull' });
    assert.deepEqual(await b.next('pulled'), { t: 'pulled', id: wa.id });
    b.send({ t: 'pull' });
    assert.deepEqual(await a.next('result'), { t: 'result', pulls: 2 });
    assert.equal(server.rooms.stats().rooms, 0);

    a.send({ t: 'join', name: 'Tí', room: 'Nhà Tí' });
    let lobby = await a.next('lobby');
    while (!lobby.private) lobby = await a.next('lobby');       // earlier lobbies are still in the inbox
    assert.equal(lobby.room, 'nht');
    assert.equal(lobby.private, true);
    a.ws.close(); b.ws.close();
  } finally { await server.close(); }
});

test('an unknown game, a foreign origin and a flood are refused', async () => {
  const server = await startServer({ port: 0, games: { nhanh: quick }, origins: ['https://tet2027.site'], log: () => {} });
  try {
    await assert.rejects(client(server.port, '/ws/khong-co', { origin: 'https://tet2027.site' }).opened(), /404/);
    await assert.rejects(client(server.port, '/ws/nhanh', { origin: 'https://evil.example' }).opened(), /403/);
    const ok = client(server.port, '/ws/nhanh', { origin: 'https://tet2027.site' });
    await ok.opened();
    const closed = ok.closed();
    for (let i = 0; i < 80; i++) ok.send({ t: 'ping', c: i });
    assert.equal(await closed, 1008);

    const big = client(server.port, '/ws/nhanh', { origin: 'https://tet2027.site' });
    await big.opened();
    const bigClosed = big.closed();
    big.send({ t: 'join', name: 'x'.repeat(5000) });
    assert.equal(await bigClosed, 1009);

    const res = await fetch(`http://127.0.0.1:${server.port}/up`);
    assert.equal((await res.json()).ok, true);
  } finally { await server.close(); }
});
