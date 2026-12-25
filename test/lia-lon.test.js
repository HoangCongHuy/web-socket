import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import liaLon, { seatKids } from '../src/games/lia-lon.js';
import * as rules from '../src/games/lia-lon/sim.js';
import { CONFIG } from '../src/games/lia-lon/config.js';
import { Room, Rooms } from '../src/core/room.js';
import { GUEST, uniqueName } from '../src/core/protocol.js';

const { STEP, LINE, RING, createSim, packState, unpackState, tuning } = rules;
const tune = tuning(CONFIG), SITE = process.env.TET2027_DIR || new URL('../../tet2027', import.meta.url).pathname;
const random = (seed) => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;

/** A match in a stand-in room whose clock the test moves; `inbox` is what the room broadcast. */
function match(players, seed = 5) {
  const inbox = [];
  const room = { t: -1.5, time: () => room.t, broadcast: (m) => inbox.push(JSON.parse(JSON.stringify(m))), players: players.map((p, i) => ({ id: i + 1, name: `P${i + 1}`, profile: { kid: -1 }, ...p })) };
  const play = liaLon.create(room, random(seed));
  const run = (seconds, each = () => {}) => { for (const end = room.t + seconds; room.t < end - 1e-9;) { room.t += 1 / 30; each(room.t); play.tick(room.t); } };
  return { room, play, inbox, run, S: play.sim.state };
}

test('a profile keeps a wish for a kid and nothing else', () => {
  assert.deepEqual(liaLon.profile({ kid: 2, cheat: 1 }), { kid: 2 });
  for (const raw of [null, {}, { kid: 4 }, { kid: -7 }, { kid: 1.5 }, { kid: '1' }, 'x']) assert.deepEqual(liaLon.profile(raw), { kid: -1 });
});

test('wishes are granted first come first served, and nobody shares a kid', () => {
  const p = [3, 3, -1, 0].map((kid, id) => ({ id, profile: { kid } }));
  for (let s = 1; s < 20; s++) {
    const seats = seatKids(p, random(s));
    assert.equal(seats[3], p[0]); assert.equal(seats[0], p[3]);
    assert.equal(new Set(seats).size, 4);
  }
  assert.equal(seatKids([p[0]], random(1)).filter(Boolean).length, 1);
});

test('the start names every kid, bots included', () => {
  const { kids, wins } = match([{ profile: { kid: 1 } }]).play.start();
  assert.deepEqual(kids[1], { id: 1, name: 'P1', bot: false });
  assert.deepEqual(kids.map((k) => k.bot), [true, false, true, true]);
  assert.ok(kids.filter((k) => k.bot).every((k) => k.id < 0 && k.name));
  assert.equal(wins, tune.online_wins);
});

test('nothing moves before time 0; afterwards the match keeps the clock, whatever the ticks', () => {
  const m = match([{}]);
  m.run(1.4);
  assert.equal(m.S.t, 0);
  m.run(5.1);
  assert.ok(Math.abs(m.S.t - m.room.t) < 2 * STEP, `${m.S.t} ${m.room.t}`);
  m.room.t += 30; m.play.tick(m.room.t);                       // the process stood still
  assert.ok(m.S.t < 6);
  const before = m.S.t; m.run(1);
  assert.ok(Math.abs(m.S.t - before - 1) < 0.1);
});

test('a player runs, charges and throws; junk and old inputs are ignored', () => {
  const m = match([{ profile: { kid: 0 } }]), me = m.room.players[0], kid = m.S.kids[0];
  m.S.kids.forEach((k) => { if (k !== kid) k.idle = 0; });
  let n = 0; const send = (x, y, a) => () => m.play.message(me, { t: 'in', n: ++n, x, y, a });
  m.run(1.5 + 1.8, send(0, 0, 0));
  assert.equal(m.S.phase, 'live');
  assert.equal(kid.role, 'runner');                            // a bot keeps the can first
  const x = kid.x; m.run(0.3, send(50, 0, 0));                 // the stick is clamped to 1
  assert.ok(kid.x > x + 20 && kid.x < x + 0.3 * tune.run_speed + 1, String(kid.x - x));
  for (const bad of [{ n: 1, x: -1 }, { n: '9999', x: -1 }, { n: NaN }, { n: 1e300 }, {}]) m.play.message(me, { t: 'in', y: 0, a: 1, ...bad });
  m.run(0.1, send(0, 0, 0));
  assert.equal(kid.charge, -1);
  m.run(0.5, send(0, 0, 1));
  assert.ok(kid.charge > 0.2);
  m.run(0.1, send(0, 0, 0));
  assert.equal(kid.slip.mode, 'fly');
  m.play.message(me, { t: 'in', n: ++n, x: 'a', y: null, a: 'yes' });
  m.run(0.2);
  assert.ok(Number.isFinite(kid.x) && Number.isFinite(kid.y));
});

test('a press shorter than a tick is not lost behind a burst', () => {
  const m = match([{ profile: { kid: 0 } }]), me = m.room.players[0], kid = m.S.kids[0];
  let n = 0; m.run(3.5, () => m.play.message(me, { t: 'in', n: ++n, x: 0, y: 0, a: 0 }));
  for (const a of [0, 0, 1, 1, 0, 0, 0, 0]) m.play.message(me, { t: 'in', n: ++n, x: 0, y: 0, a });
  m.run(0.4);
  assert.equal(kid.slip.mode, 'fly');
  assert.equal(m.inbox.at(-1).a[0], n);
});

test('a bot plays for whoever falls silent or leaves', () => {
  const m = match([{ profile: { kid: 0 } }, { profile: { kid: 1 } }]), [a, b] = m.room.players;
  let n = 0; const send = () => m.play.message(a, { t: 'in', n: ++n, x: 0, y: 0, a: 0 });
  m.run(6, send);
  assert.deepEqual([m.S.kids[0].bot, m.S.kids[1].bot], [false, true]);
  m.play.message(b, { t: 'in', n: 1, x: 0, y: 0, a: 0 }); m.run(0.1, send);
  assert.equal(m.S.kids[1].bot, false);
  m.play.leave(b); m.run(1, send);
  assert.equal(m.S.kids[1].bot, true);
  m.play.message(b, { t: 'in', n: 2, x: 0, y: 0, a: 0 });      // too late
  assert.equal(m.play.result().rows.find((r) => r.kid === 1).bot, true);
});

test('a match ends with a champion, in messages of a sane size', () => {
  for (const seed of [1, 2, 3]) {
    const m = match([{}], seed);
    let size = 0, guard = 0;
    while (!m.play.over(m.room.t) && guard++ < 1200) { m.run(1); for (const s of m.inbox.splice(0)) size = Math.max(size, JSON.stringify(s).length); }
    const { winner, rows } = m.play.result();
    assert.equal(m.S.phase, 'over');
    assert.equal(rows[0].kid, winner);
    assert.equal(rows[0].wins, tune.online_wins);
    assert.equal(rows.length, 4);
    assert.ok(size < 1500, `${size} bytes`);
  }
});

test('a state survives the wire', () => {
  const sim = createSim({ tune, seed: 9 }), copy = createSim({ tune });
  sim.startRound(); copy.startRound();
  for (let i = 0; i < 60 * 200; i++) {
    sim.step(STEP); if (i % 97) continue;
    const packed = JSON.parse(JSON.stringify(packState(sim.state)));
    unpackState(copy.state, packed, sim.state.t);
    assert.deepEqual(packState(copy.state), packed);
    assert.equal(copy.keeper().id, sim.keeper().id);
  }
});

test('through a real room: lobby, start, snapshots', () => {
  let now = 1000; const got = [];
  const room = new Room(liaLon, '', false, () => {}, () => now);
  const p = { id: 4, name: 'Tí', profile: liaLon.profile({ kid: 2 }), send: (m) => got.push(m), sendText: (s) => got.push(JSON.parse(s)) };
  try {
    room.add(p); room.go(); room.lobbyTick();
    const start = got.find((m) => m.t === 'start');
    assert.equal(start.kids[2].id, 4); assert.equal(start.you, 4);
    now += 2000; room.tick();
    const snap = got.at(-1);
    assert.equal(snap.t, 'snap'); assert.equal(snap.k.length, 4);
  } finally { room.close(); }
});

test('a private room waits for its host, even when full; the host keeps the job for the next round', () => {
  let now = 1000; const rooms = new Rooms({ 'lia-lon': liaLon }, { now: () => now });
  const player = (id) => { const p = { id, name: `P${id}`, profile: { kid: -1 }, room: null, got: [], send: (m) => p.got.push(m), sendText: (s) => p.got.push(JSON.parse(s)) }; return p; };
  const ps = [1, 2, 3, 4].map(player), [a, b] = ps;
  try {
    for (const p of ps) rooms.join(p, liaLon, 'nha-ti');
    const room = a.room, lobby = () => b.got.filter((m) => m.t === 'lobby').at(-1);
    assert.equal(lobby().in, null); assert.equal(lobby().host, 1);
    now += 3600e3; room.lobbyTick(); assert.equal(room.phase, 'lobby');
    room.go(b); room.lobbyTick(); assert.equal(room.phase, 'lobby');        // not the host
    assert.ok(room.update(a, 'nha-ti', 'Tí', { kid: 2 }));                    // choosing a kid does not cost the host the room
    assert.equal(lobby().host, 1); assert.deepEqual(lobby().players[0], { id: 1, name: 'Tí', profile: { kid: 2 } });
    assert.equal(room.update(a, 'cho-khac', 'Tí', {}), false);
    room.go(a); room.lobbyTick(); assert.equal(room.phase, 'playing');
    room.close();
    rooms.join(b, liaLon, 'nha-ti'); assert.equal(lobby().host, 2);
    rooms.join(a, liaLon, 'nha-ti'); assert.equal(lobby().host, 1);
    a.room.remove(a); assert.equal(lobby().host, 2);                          // the host left: the next one
    b.room.go(b); b.room.lobbyTick(); assert.equal(b.room.phase, 'playing');
    const c = player(9); rooms.join(c, liaLon, ''); assert.equal(c.got.at(-1).in, liaLon.lobbySeconds);   // a public room still counts down
  } finally { rooms.closeAll(); }
});

test('a friend who comes late to a private room is told that a round is on, and when it ends', () => {
  let now = 1000; const rooms = new Rooms({ 'lia-lon': liaLon }, { now: () => now }), got = [];
  const player = (id, sendText = () => {}) => ({ id, name: `P${id}`, profile: { kid: -1 }, room: null, send() {}, sendText });
  const a = player(1), late = player(2, (s) => got.push(JSON.parse(s)));
  try {
    rooms.join(a, liaLon, 'nha-ti'); a.room.go(a); a.room.lobbyTick();
    rooms.join(late, liaLon, 'nha-ti');
    assert.notEqual(late.room, a.room); assert.equal(got.at(-1).busy, true);
    a.room.close();
    assert.equal(got.at(-1).busy, false);
    rooms.join(a, liaLon, 'nha-ti');
    assert.equal(a.room, late.room); assert.equal(got.at(-1).players.length, 2);
  } finally { rooms.closeAll(); }
});

test('nobody shares a name', () => {
  assert.equal(uniqueName('huy', ['Na']), 'huy');
  assert.equal(uniqueName('Huy', ['huy', 'huy 2']), 'Huy 3');
  assert.equal(uniqueName('Nguyễn Thắng', ['nguyễn thắng']), 'Nguyễn Thắ 2');
  assert.equal(uniqueName(GUEST, []), 'Khách 1');
  const rooms = new Rooms({}), ps = [1, 2, 3, 4].map((id) => ({ id, name: id < 3 ? GUEST : 'huy', profile: { kid: -1 }, room: null, send() {}, sendText() {} }));
  try {
    for (const p of ps) rooms.join(p, liaLon, 'nha-ti');
    assert.deepEqual(ps.map((p) => p.name), ['Khách 1', 'Khách 2', 'huy', 'huy 2']);
    ps[0].room.update(ps[0], 'nha-ti', 'huy', {}); assert.equal(ps[0].name, 'huy 3');
    ps[2].room.update(ps[2], 'nha-ti', 'huy', {}); assert.equal(ps[2].name, 'huy');      // one's own name is not taken
  } finally { rooms.closeAll(); }
});

// ---- The browser's side (../tet2027), when it is there -------------------------------------------------
const site = { skip: !existsSync(`${SITE}/public/games/lia-lon/mirror.js`) && 'the website is not beside this project' };

test('the rules are the same files as the website\'s', site, () => {
  for (const f of ['sim.js', 'config.js']) assert.equal(readFileSync(new URL(`../src/games/lia-lon/${f}`, import.meta.url), 'utf8'), readFileSync(`${SITE}/public/games/lia-lon/${f}`, 'utf8'), `${f}: npm run sync-lia-lon`);
});

test('a browser behind a slow network sees its own kid answer at once and stay in place', site, async () => {
  const { createMirror } = await import(`${SITE}/public/games/lia-lon/mirror.js`);
  const m = match([{ profile: { kid: 0 } }]), me = m.room.players[0], jitter = random(3), heard = [];
  const mirror = createMirror(rules, { tune, kid: 0, wins: 2, emit: (...e) => heard.push(e) });
  const up = [], down = []; let latest = { up: 0, down: 0 }, worst = 0, moved = null, pressed = null, jumps = 0, last = null;
  const late = (dir, t) => (latest[dir] = Math.max(latest[dir], t + 0.05 + jitter() * 0.03));   // 100–160 ms there and back
  for (let i = 0; i < 60 * 24; i++) {
    const t = i / 60;
    while (up[0]?.at <= t) m.play.message(me, up.shift().msg);
    if (i % 2 === 0) { m.room.t = t - 1.5; m.play.tick(m.room.t); for (const s of m.inbox.splice(0)) down.push({ at: late('down', t), msg: s }); }
    while (down[0]?.at <= t) mirror.push(down.shift().msg, t);
    const x = i % 140 < 70 ? 1 : -1, act = i % 400 > 300 && i % 400 < 330;
    const out = mirror.step({ x: act ? 0 : x, y: 0, act });
    if (out) up.push({ at: late('up', t), msg: out });
    mirror.frame(t);
    const k = mirror.state.kids[0], calm = mirror.state.phase === 'live' && k.down <= 0 && k.lunge <= 0 && mirror.state.freeze <= 0;
    if (calm) worst = Math.max(worst, Math.hypot(mirror.offset.x, mirror.offset.y));
    if (calm && last && Math.abs(k.x - last.x) > 14) jumps++;
    last = calm ? { x: k.x } : null;
    if (act && pressed === null && mirror.state.phase === 'live' && k.slip.mode === 'hand') { pressed = i; }
    if (pressed !== null && moved === null && k.charge >= 0) moved = i;
  }
  assert.ok(moved !== null && moved - pressed <= 1, `the button answered after ${moved - pressed} steps`);
  assert.ok(worst < 40, `corrected by ${worst}`);
  assert.equal(jumps, 0);
  assert.ok(heard.some((e) => e[0] === 'sfx' && e[1] === 'toss'));
  assert.equal(mirror.state.kids.filter((k) => k.role === 'keeper').length, 1);
});

test('a browser next to the server: an input used up before its second step', site, async () => {
  const { createMirror } = await import(`${SITE}/public/games/lia-lon/mirror.js`);
  const m = match([{ profile: { kid: 0 } }]), mirror = createMirror(rules, { tune, kid: 0, wins: 2 });
  for (let i = 0; i < 60 * 8; i++) {
    const t = i / 60, out = mirror.step({ x: i % 80 < 40 ? 1 : -1, y: 0, act: false });
    if (out) m.play.message(m.room.players[0], out);
    m.room.t = t - 1.5; m.play.tick(m.room.t); for (const s of m.inbox.splice(0)) mirror.push(s, t);
    mirror.frame(t);
  }
  assert.equal(mirror.state.phase, 'live');
  assert.ok(Math.hypot(mirror.offset.x, mirror.offset.y) < 12);
});
