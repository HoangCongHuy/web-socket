import test from 'node:test';
import assert from 'node:assert/strict';
import race, { track, RULES } from '../src/games/cho-bo-ve-que.js';
import { lightColor } from '../src/games/cho-bo-ve-que/track.js';

test('the track is sampled as the browser samples it', () => {
  assert.equal(track.n, 1850);
  assert.equal(track.grid.length, 8);
  assert.ok(Math.abs(track.X[50]) < 0.01 && Math.abs(track.Z[50] - 10) < 0.5);
  assert.deepEqual(track.lights.map((l) => l.bypass), [true, true, false]);
});

test('a light goes green, yellow, red', () => {
  const light = track.lights[0];
  assert.equal(lightColor(light, 0, 0), 'green');
  assert.equal(lightColor(light, 0, light.green + 0.5), 'yellow');
  assert.equal(lightColor(light, 0, light.green + light.yellow + 0.5), 'red');
  assert.equal(lightColor(light, 0, -0.5), 'red');
  assert.equal(lightColor(light, 3, light.cycle - 3), 'green');
});

test('profiles fall back to what the game knows', () => {
  assert.deepEqual(race.profile({ bo: '  Na  ', bike: 'con', color: 'hong' }), { bo: 'Na', bike: 'con', color: 'hong' });
  assert.deepEqual(race.profile({ bike: 'xe tăng', color: '<b>' }), { bo: 'Bồ', bike: 'ga', color: 'do' });
  assert.deepEqual(race.profile(null), { bo: 'Bồ', bike: 'ga', color: 'do' });
});

// A room with a clock the test moves, all lights' offsets 0 (random → 0).
function setup(names = ['Tí', 'Na']) {
  let now = 0;
  const sent = [];
  const room = {
    players: names.map((name, i) => ({ id: i + 1, name, profile: race.profile({ bo: `Bồ ${name}` }) })),
    time: () => now,
    broadcast: (msg, except) => sent.push([msg, except?.id ?? null]),
  };
  const play = race.create(room, () => 0);
  const ride = (id, t, s, extra = {}) => { now = t; play.message(room.players[id - 1], { t: 'pos', s, d: 1, v: 15, h: 0, y: 0, hp: 100, ...extra }); };
  // Puts a rider somewhere without riding there: as if they had reported from `s` at time `t`.
  const place = (id, s, t) => Object.assign(play.riders.get(id), { s, seen: t });
  return { room, play, sent, ride, place, at: (t) => { now = t; } };
}
const [L0, L1] = track.lights;
const RED0 = L0.green + L0.yellow + 1;     // a second into the first light's red

test('the start tells every rider their slot and the lights', () => {
  const { play } = setup();
  const start = play.start();
  assert.deepEqual(start.slots, { 1: 0, 2: 1 });
  assert.deepEqual(start.offsets, [0, 0, 0]);
});

test('crossing the line on red is a fine, once, on green or yellow is not', () => {
  const { play, ride, place } = setup();
  place(1, L0.s - 5, RED0 - 1);
  ride(1, RED0, L0.s + 1);
  ride(1, RED0 + 0.1, L0.s + 2);
  place(2, L0.s - 5, 1);
  ride(2, 2, L0.s + 3);                       // green
  assert.deepEqual(play.riders.get(1).fines.map((f) => f.light), [0]);
  assert.deepEqual(play.riders.get(2).fines, []);
});

test('the crossing is timed back to the line, not to the report', () => {
  const { play, ride, place } = setup();
  const turnsRed = L0.green + L0.yellow;
  place(1, L0.s - 6, turnsRed - 0.5);
  ride(1, turnsRed + 0.2, L0.s + 6);          // 6 m past at 15 m/s: crossed 0.4 s ago, on yellow
  assert.deepEqual(play.riders.get(1).fines, []);
});

test('a shortcut passes its own light without a fine, but not a light with no shortcut', () => {
  const { play, ride, place } = setup();
  place(1, L0.s - 5, RED0 - 1);
  ride(1, RED0, L0.s + 1, { cut: true });
  assert.deepEqual(play.riders.get(1).fines, []);
  const last = track.lights[2], red = last.green + last.yellow + 1;
  place(1, last.s - 5, red - 1);
  ride(1, red, last.s + 1, { cut: true });
  assert.deepEqual(play.riders.get(1).fines.map((f) => f.light), [2]);
});

test('a jump down the road is ignored', () => {
  const { play, ride } = setup();
  ride(1, 1, 60);
  ride(1, 1.1, 900);
  assert.equal(play.riders.get(1).s, 60);
  play.message({ id: 1 }, { t: 'pos', s: 'far', d: 0, v: 1 });
  play.message({ id: 1 }, { t: 'pos', s: NaN, d: 0, v: 1 });
  assert.equal(play.riders.get(1).s, 60);
});

test('nobody is home before the fastest possible time', () => {
  const { play, ride } = setup();
  play.riders.get(1).s = track.finish - 3; play.riders.get(1).seen = 9;
  ride(1, 10, track.finish + 1);
  assert.equal(play.riders.get(1).finish, null);
});

test('the race ends when all are home; the result ranks time, fines and hearts', () => {
  const { play, ride, at } = setup(['Tí', 'Na']);
  for (const id of [1, 2]) { play.riders.get(id).s = track.finish - 3; play.riders.get(id).seen = 99; }
  play.riders.get(1).fines.push({ light: 0, at: 20 });       // Tí is first home but was fined
  ride(1, 100, track.finish + 1.5);                          // 1.5 m past at 15 m/s: home at 99.9
  assert.equal(play.over(100), false);
  ride(2, 104, track.finish, { hp: 90 });
  assert.equal(play.over(104), true);
  at(104);
  const { rows } = play.result(104);
  assert.deepEqual(rows.map((r) => r.name), ['Na', 'Tí']);
  assert.equal(rows[0].total, 104 + 10 * track.heart);
  assert.equal(rows[1].time, 99.9);
  assert.equal(rows[1].total, 99.9 + track.fine);
  assert.equal(rows[0].bo, 'Bồ Na');
});

test('the rest have a minute once the first is home, then they did not finish', () => {
  const { play, ride, place } = setup();
  play.riders.get(1).s = track.finish - 3; play.riders.get(1).seen = 99;
  ride(1, 100, track.finish);
  place(2, 800, 100);
  ride(2, 100 + RULES.afterFirst - 1, 801);
  assert.equal(play.over(100 + RULES.afterFirst - 1), false);
  assert.equal(play.over(100 + RULES.afterFirst + 1), true);
  const { rows } = play.result(161);
  assert.deepEqual(rows.map((r) => [r.name, r.dnf]), [['Tí', false], ['Na', true]]);
});

test('a rider who left or fell silent does not hold the room open', () => {
  const { room, play, ride, place } = setup();
  play.riders.get(1).s = track.finish - 3; play.riders.get(1).seen = 99;
  ride(1, 100, track.finish);
  place(2, 800, 100);
  assert.equal(play.over(101), false);
  assert.equal(play.over(100 + RULES.silent + 1), true);
  play.leave(room.players[1]);
  assert.equal(play.over(101), true);
});

test('honks reach the others, snapshots carry everyone still in the room', () => {
  const { room, play, sent, ride } = setup();
  play.message(room.players[0], { t: 'honk' });
  assert.deepEqual(sent.at(-1), [{ t: 'honk', id: 1 }, 1]);
  ride(1, 1, 61.234, { fall: true });
  play.leave(room.players[1]);
  play.tick(1);
  const [snap] = sent.at(-1);
  assert.equal(snap.t, 'snap');
  assert.deepEqual(snap.r, [[1, 61.23, 1, 15, 0, 0, 1]]);
});

test('the track is the website\'s, when the website is checked out next door', async (t) => {
  const { readFile } = await import('node:fs/promises');
  const site = new URL(`../${process.env.TET2027_DIR || '../tet2027'}/public/games/cho-bo-ve-que/track.json`, import.meta.url);
  const theirs = await readFile(site, 'utf8').catch(() => null);
  if (theirs === null) { t.skip('no tet2027 checkout beside this project'); return; }
  const ours = await readFile(new URL('../tracks/cho-bo-ve-que.json', import.meta.url), 'utf8');
  assert.equal(ours, theirs, 'run `npm run sync-track`');
});
