import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanName, cleanRoomKey, num } from '../src/core/protocol.js';
import { Rooms } from '../src/core/room.js';

test('names are trimmed, cut and stripped of control characters', () => {
  assert.equal(cleanName('  Tí   Tèo  '), 'Tí Tèo');
  assert.equal(cleanName('a'.repeat(40)).length, 12);
  assert.equal(cleanName('\u202eevil\u0007'), 'evil');
  assert.equal(cleanName('   '), 'Bạn');
  assert.equal(cleanName(42, 'Bồ'), 'Bồ');
});

test('room keys keep letters, digits and dashes only', () => {
  assert.equal(cleanRoomKey('Nhà-Tí 2027!'), 'nh-t2027');
  assert.equal(cleanRoomKey(undefined), '');
});

test('num refuses what is not a finite number', () => {
  assert.equal(num(5, 0, 3), 3);
  assert.equal(num(NaN, 0, 3), null);
  assert.equal(num('5', 0, 3, 1), 1);
});

// A game that ends when told to, and a clock the test moves.
function setup(overrides = {}) {
  let clock = 1_000_000;
  const log = [];
  const game = {
    id: 'thu', minPlayers: 1, maxPlayers: 3, lobbySeconds: 10, countdownMs: 2000, tickHz: 10,
    profile: (p) => p || {},
    create: (room) => ({
      done: false,
      start: () => ({ hello: room.players.length }),
      message(player, msg) { if (msg.t === 'end') this.done = true; log.push([player.id, msg.t]); },
      over() { return this.done; },
      result: (t) => ({ t }),
    }),
    ...overrides,
  };
  const rooms = new Rooms({ thu: game }, { now: () => clock });
  let id = 1;
  const player = () => { const p = { id: id++, name: 'P', profile: {}, room: null, got: [], send(m) { this.got.push(m); }, sendText(text) { this.got.push(JSON.parse(text)); } }; return p; };
  return { game, rooms, player, log, advance: (ms) => { clock += ms; } };
}

test('players are matched into the same open public room, private keys apart', () => {
  const { game, rooms, player } = setup();
  const [a, b, c, d] = [player(), player(), player(), player()];
  rooms.join(a, game, '');
  rooms.join(b, game, '');
  rooms.join(c, game, 'nha-ti');
  rooms.join(d, game, 'nha-ti');
  assert.equal(a.room, b.room);
  assert.equal(c.room, d.room);
  assert.notEqual(a.room, c.room);
  assert.equal(rooms.stats().rooms, 2);
  assert.deepEqual(a.got.at(-1).players.map((p) => p.id), [1, 2]);
  rooms.closeAll();
});

test('a full room starts in three seconds and the next player gets a new one', () => {
  const { game, rooms, player } = setup();
  const [a, b, c, d] = [player(), player(), player(), player()];
  for (const p of [a, b, c]) rooms.join(p, game, '');
  assert.equal(c.got.at(-1).in, 3);
  rooms.join(d, game, '');
  assert.notEqual(d.room, a.room);
  rooms.closeAll();
});

test('lobby, start, game messages, result, and the room is gone', () => {
  const { game, rooms, player, log, advance } = setup();
  const [a, b] = [player(), player()];
  rooms.join(a, game, '');
  rooms.join(b, game, '');
  const room = a.room;
  room.lobbyTick();
  assert.equal(room.phase, 'lobby');
  room.go();
  room.lobbyTick();
  assert.equal(room.phase, 'playing');
  const start = a.got.at(-1);
  assert.equal(start.t, 'start');
  assert.equal(start.you, a.id);
  assert.equal(start.hello, 2);
  assert.equal(room.time(), -2);
  room.message(b, { t: 'wave' });
  assert.deepEqual(log, [[b.id, 'wave']]);
  advance(5000);
  room.message(a, { t: 'end' });
  room.tick();
  assert.deepEqual(b.got.at(-1), { t: 'result', t: 3 });
  assert.equal(a.room, null);
  assert.equal(rooms.stats().rooms, 0);
});

test('leaving mid-game tells the others, and an empty room closes', () => {
  const { game, rooms, player } = setup();
  const [a, b] = [player(), player()];
  rooms.join(a, game, '');
  rooms.join(b, game, '');
  const room = a.room;
  room.go(); room.lobbyTick();
  room.remove(a);
  assert.deepEqual(b.got.at(-1), { t: 'left', id: a.id });
  room.remove(b);
  assert.equal(rooms.stats().rooms, 0);
});

test('a game that throws closes its room instead of the server', () => {
  const { game, rooms, player } = setup({ create: () => ({ over() { throw new Error('boom'); }, result: () => ({}) }) });
  const a = player();
  rooms.join(a, game, '');
  const room = a.room;
  room.go(); room.lobbyTick();
  const error = console.error; console.error = () => {};
  room.tick();
  console.error = error;
  assert.equal(a.got.at(-1).t, 'error');
  assert.equal(rooms.stats().rooms, 0);
});
