import test from 'node:test';
import assert from 'node:assert/strict';
import keoCo from '../src/games/keo-co.js';
import { RULES, SKILLS, createMatch, formTeams, judge, mulberry } from '../src/games/keo-co/sim.js';

const B = RULES.beat;
const human = (id, team) => ({ id, name: `P${id}`, team, bot: false, slot: 0 });
// One player a side and no bots: every move on the rope is one the test made.
function duel() {
  const m = createMatch([human(1, 'a'), human(2, 'b')], mulberry(1));
  m.step(-1);
  return m;
}
/** Steps to `to` in 50 ms steps; `on(t)` runs before each. */
function run(m, to, on = () => {}) {
  for (let t = Math.max(0, m.t) + 0.05; t <= to + 1e-9 && m.winner === null; t += 0.05) { on(t); m.step(t); }
}
/** Calls `fn(beat time)` once for each beat the clock has passed. */
function onBeats(fn) {
  let n = 0;
  return (t) => { for (; n * B <= t; n++) fn(n * B, t); };
}

test('a pull is judged against the drum', () => {
  assert.deepEqual(judge(0), { n: 0, q: 2 });
  assert.deepEqual(judge(3 * B + RULES.perfect - 0.01), { n: 3, q: 2 });
  assert.deepEqual(judge(3 * B - RULES.good + 0.01), { n: 3, q: 1 });
  assert.deepEqual(judge(3.5 * B), { n: 4, q: 0 });
});

test('profiles keep a wish for a team and nothing else', () => {
  assert.deepEqual(keoCo.profile({ team: 'b', cheat: 1 }), { team: 'b' });
  assert.deepEqual(keoCo.profile({ team: 'c' }), { team: '' });
  assert.deepEqual(keoCo.profile(null), { team: '' });
});

test('teams are the same size, wishes are granted while there is room, bots fill the rest', () => {
  const alone = formTeams([{ id: 7, name: 'Tí', want: 'b' }], mulberry(3));
  assert.equal(alone.length, RULES.teamMin * 2);
  assert.deepEqual(alone.find((p) => p.id === 7), { id: 7, name: 'Tí', team: 'b', bot: false, slot: 0 });
  assert.equal(alone.filter((p) => p.bot).length, RULES.teamMin * 2 - 1);
  assert.ok(alone.filter((p) => p.bot).every((p) => p.id < 0 && p.name));

  const crowd = formTeams(Array.from({ length: 8 }, (_, i) => ({ id: i + 1, name: `P${i}`, want: i < 6 ? 'a' : '' })), mulberry(3));
  assert.equal(crowd.filter((p) => p.team === 'a').length, RULES.teamMax);
  assert.equal(crowd.filter((p) => p.team === 'b').length, RULES.teamMax);
  assert.equal(crowd.filter((p) => p.bot).length, 0);

  const three = formTeams([1, 2, 3].map((id) => ({ id, name: 'x', want: '' })), mulberry(5));
  const a = three.filter((p) => p.team === 'a'), b = three.filter((p) => p.team === 'b');
  assert.equal(a.length, b.length);
  assert.ok(Math.abs(a.filter((p) => !p.bot).length - b.filter((p) => !p.bot).length) <= 1);
  // The k-th bot of each side is as good as the other's.
  const bots = formTeams([], mulberry(9));
  assert.deepEqual(bots.filter((p) => p.team === 'a').map((p) => p.level), bots.filter((p) => p.team === 'b').map((p) => p.level));
});

test('pulling on the beat beats mashing', () => {
  const m = duel();
  let mash = 0;
  run(m, 8, onBeats((beat, t) => m.pull(1, t, beat)));
  assert.equal(m.winner, null);
  const onBeat = -m.x;
  assert.ok(onBeat > 1, `the cloth moved ${onBeat} m`);

  const m2 = duel();
  run(m2, 8, (t) => { if (t >= mash) { m2.pull(2, t); mash = t + 0.12; } });
  assert.ok(m2.x > 0 && m2.x < onBeat, `mashing moved it ${m2.x} m, the beat ${onBeat} m`);
  const [row] = m2.snapshot().p.filter((r) => r[0] === 2);
  assert.ok(row[2] < 20, 'the masher is out of breath');
});

test('a pull is dated by the player, within limits, and only one pull a beat is a good one', () => {
  const m = duel();
  m.step(0); m.step(3 * B + 0.2);
  assert.equal(m.pull(1, 3 * B + 0.2, 3 * B).q, 2);                    // sent on the beat, arrived 200 ms later
  assert.equal(m.pull(1, 3 * B + 0.27, 3 * B + 0.01).q, 0);            // the beat is taken
  m.step(5 * B + 0.5);
  assert.equal(m.pull(2, 5 * B + 0.5, 5 * B).q, 1);                    // dated further back than `lag`: good, not perfect
  assert.equal(m.pull(2, 5 * B + 0.51, 6 * B), null);                  // faster than a finger
  assert.equal(m.pull(1, 5 * B + 0.5, NaN), null);
  assert.equal(m.pull(99, 5 * B + 0.5), null);
  assert.equal(createMatch([human(1, 'a'), human(2, 'b')]).pull(1, -1), null);   // the countdown
});

test('the cloth past a line wins; the result names the hardest worker', () => {
  const m = duel();
  run(m, RULES.duration + 1, onBeats((beat, t) => m.pull(2, t, beat)));
  assert.equal(m.winner, 'b');
  assert.ok(m.endedAt < RULES.duration && m.x >= RULES.win);
  assert.deepEqual(m.snapshot().ev.at(-1), ['end', 'b']);
  const result = m.result();
  assert.equal(result.winner, 'b');
  assert.deepEqual(result.rows.map((r) => [r.id, r.title]), [[2, 'luc-si'], [1, 'cho-vui']]);
  assert.equal(result.rows[0].perfect, result.rows[0].pulls);
  assert.equal(result.rows[0].best, RULES.comboMax);
  assert.equal(m.pull(2, m.t + 1), null);                              // nothing after the end
});

test('time up: the side the cloth is on wins, the middle is a draw', () => {
  const still = duel();
  run(still, RULES.duration + 1);
  assert.equal(still.winner, '');
  const m = duel();
  m.step(0); m.pull(1, 0.01, 0);
  run(m, RULES.duration + 1);
  assert.equal(m.winner, 'a');
  assert.ok(m.x < 0 && m.x > -RULES.win);
});

// Hands a player a charm, as a full charge would.
const give = (m, id, skill) => { m.players.get(id).skill = skill; };

test('a charm is charged by good pulls and thrown once', () => {
  const m = duel();
  run(m, 30, onBeats((beat, t) => { m.pull(1, t, beat); m.pull(2, t, beat); }));
  const [a] = m.snapshot().p;
  assert.equal(a[3], 100);
  assert.ok(a[5] >= 1 && a[5] <= SKILLS.length);
  const skill = SKILLS[a[5] - 1].id;
  assert.equal(m.cast(1, m.t), skill);
  assert.equal(m.cast(1, m.t), null);
  const snap = m.snapshot();
  assert.deepEqual(snap.ev, [['cast', 1, skill, 'a']]);
  assert.deepEqual(snap.fx.map((f) => f.slice(0, 3)), [[a[5], 0, 1]]);
  assert.deepEqual(snap.p[0].slice(3, 6), [0, 10, 0]);                 // charge spent, combo kept
});

test('đóng băng and vỏ chuối stop the other team, bùa lú turns its pulls around', () => {
  let m = duel();
  m.step(0); give(m, 1, 'bang'); m.cast(1, 0);
  assert.deepEqual(m.pull(2, 0.01, 0), { q: -1 });
  assert.equal(m.pull(1, 0.01, 0).q, 2);
  m.step(4 * B);                                                        // past the 2.2 s it lasts
  assert.equal(m.snapshot().fx.length, 0);
  assert.equal(m.pull(2, 4 * B).q, 2);

  m = duel();
  m.step(0); m.pull(2, 0.01, 0); m.step(0.1);
  assert.ok(m.x > 0);
  give(m, 1, 'chuoi'); m.cast(1, 0.1);
  assert.ok(m.x < -0.4, 'the rope jumps to the thrower');
  assert.equal(m.players.get(2).power, 0);
  assert.equal(m.pull(2, 0.2).q, -1);

  m = duel();
  m.step(0); give(m, 1, 'lu'); m.cast(1, 0);
  assert.equal(m.pull(2, 0.01, 0).confused, true);
  m.step(0.3);
  assert.ok(m.x < 0, 'the confused pull went the wrong way');
});

test('trâu thần pulls by itself, khổng lồ doubles its caster, mất trọng lực weakens the others', () => {
  let m = duel();
  m.step(0); give(m, 2, 'trau'); m.cast(2, 0);
  run(m, 6);
  const trau = SKILLS.find((s) => s.id === 'trau');
  assert.ok(Math.abs(m.x - trau.force * RULES.speed * trau.lasts) < 0.05, `the buffalo pulled ${m.x} m`);

  const power = (skill, by) => {
    m = duel();
    m.step(0);
    if (skill) { give(m, by, skill); m.cast(by, 0); }
    m.pull(1, 0.01, 0);
    return m.players.get(1).power;
  };
  const plain = power(null);
  assert.equal(power('to', 1), plain * 2);
  assert.ok(Math.abs(power('bay', 2) - plain * 0.35) < 1e-9);
});

test('a whole team on the beat, beat after beat, jerks the rope', () => {
  const m = createMatch([human(1, 'a'), human(3, 'a'), human(2, 'b')], mulberry(1));
  m.step(-1);
  const events = [];
  run(m, RULES.syncBeats * B + 1, onBeats((beat, t) => {
    m.pull(1, t, beat); m.pull(3, t, beat);
    events.push(...m.snapshot().ev);
  }));
  events.push(...m.snapshot().ev);
  assert.ok(events.some((e) => e[0] === 'sync' && e[1] === 'a'));
  assert.ok(!events.some((e) => e[0] === 'sync' && e[1] === 'b'));
});

test('bots play a whole match by themselves, and the same seed plays the same match', () => {
  const play = (seed) => {
    const random = mulberry(seed);
    const m = createMatch(formTeams([], random), random);
    let casts = 0;
    for (let t = -1; m.winner === null; t += 0.05) {
      m.step(t);
      casts += m.snapshot().ev.filter((e) => e[0] === 'cast').length;
      assert.ok(t < RULES.duration + 1);
    }
    return { winner: m.winner, x: m.x, time: m.endedAt, casts };
  };
  const first = play(11);
  assert.ok(first.casts > 0);
  assert.deepEqual(play(11), first);
});

// A room as the core gives it to the game, with a clock the test moves.
function setup(names = ['Tí', 'Na']) {
  let now = -3;
  const sent = [];
  const room = {
    players: names.map((name, i) => ({ id: i + 1, name, profile: keoCo.profile({ team: i % 2 ? 'b' : 'a' }) })),
    time: () => now,
    broadcast: (msg) => sent.push(msg),
  };
  const play = keoCo.create(room, mulberry(4));
  return { room, play, sent, at: (t) => { now = t; play.tick(t); } };
}

test('the room: start lists both sides, taps move the rope, snapshots go out, the result ends it', () => {
  const { room, play, sent, at } = setup();
  const start = play.start();
  assert.equal(start.team.length, RULES.teamMin * 2);
  assert.deepEqual(start.team.filter((p) => !p.bot).map((p) => [p.id, p.name, p.team]), [[1, 'Tí', 'a'], [2, 'Na', 'b']]);
  assert.deepEqual(Object.keys(start.team[0]), ['id', 'name', 'team', 'bot', 'slot']);

  at(-3); at(0);
  assert.equal(play.over(0), false);
  play.message(room.players[0], { t: 'pull', at: 0 });
  play.message(room.players[0], { t: 'pull', at: 'now' });            // rubbish is a pull at the server's time
  play.message(room.players[0], { t: 'emo', e: 2 });
  play.message(room.players[0], { t: 'emo', e: 1 });                  // too soon after the first
  play.message(room.players[0], { t: 'emo', e: 99 });
  play.message({ id: 42 }, { t: 'pull', at: 0 });
  at(0.05);
  const snap = sent.at(-1);
  assert.equal(snap.t, 'snap');
  assert.equal(snap.p.length, RULES.teamMin * 2);
  assert.equal(snap.p.find((r) => r[0] === 1)[6], 1);
  assert.deepEqual(snap.ev, [['emo', 1, 2]]);
  assert.ok(JSON.stringify(snap).length < 600);

  play.leave(room.players[1]);                                         // a bot takes Na's place
  let t = 0.05;
  while (!play.over(t)) { t += 0.05; at(t); assert.ok(t < RULES.duration + 1); }
  const result = play.result(t);
  assert.ok(['a', 'b', ''].includes(result.winner));
  assert.equal(result.rows.length, RULES.teamMin * 2);
  assert.equal(result.rows.find((r) => r.id === 2).bot, true);
  assert.ok(result.rows.find((r) => r.id === 2).pulls > 5, 'the bot that took over kept pulling');
});

test('the rules are the website\'s, when the website is checked out next door', async (t) => {
  const { readFile } = await import('node:fs/promises');
  const site = new URL(`../${process.env.TET2027_DIR || '../tet2027'}/public/games/keo-co/sim.js`, import.meta.url);
  const theirs = await readFile(site, 'utf8').catch(() => null);
  if (theirs === null) { t.skip('no tet2027 checkout beside this project'); return; }
  const ours = await readFile(new URL('../src/games/keo-co/sim.js', import.meta.url), 'utf8');
  assert.equal(ours, theirs, 'run `npm run sync-keo-co`');
});
