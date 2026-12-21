// Kéo co: the rules of the tug of war, with nothing of the browser or of the server in them.
//
// The website runs this file for a match against bots ("Tập với máy") and for the picture behind the
// first screen; the game server (the separate project game-server) runs a copy of it for online
// matches, where it is the only authority. This file is the source: after changing it, run
// `npm run sync-keo-co` in game-server, or the two sides play by different rules.
//
// The field: the red cloth on the rope starts at x = 0. Team 'a' (Đội Đào) stands on the negative
// side and pulls the cloth towards −x; team 'b' (Đội Mai) pulls towards +x. A team wins when the
// cloth reaches its line (∓RULES.win metres), or holds the cloth on its side when time runs out.
//
// A pull is one tap. The drum beats every RULES.beat seconds (beat n at n × beat, the first with
// "Kéo!" at 0): a pull on the beat is strong, cheap and charges the player's charm; a pull off the
// beat is weak and tiring. A full charm is one of SKILLS, none of which has heard of physics.

export const RULES = {
  beat: 0.64,                    // seconds between drum beats
  perfect: 0.1, good: 0.2,       // a pull this close to a beat (seconds either side) is "chuẩn" / "được"
  lag: 0.35,                     // how far back a pull may be dated (the time it spent on the network)
  tapGap: 0.06,                  // seconds between two pulls of one player; anything faster is dropped
  win: 5,                        // metres the cloth must travel
  duration: 70,                  // seconds; then the side the cloth is on wins
  sprint: 15, sprintGain: 1.5,   // the last seconds: every pull counts for more
  teamMin: 3, teamMax: 4,        // pullers a side; bots fill the gaps
  tau: 0.55,                     // seconds a pull keeps the rope tight (e-folding time)
  strength: [0.5, 1.6, 3],       // of a pull off the beat, good, perfect
  cost: [0.09, 0.04, 0.02],      // stamina each takes (of 1)
  regen: 0.3,                    // stamina a second
  winded: 0.3,                   // strength left when out of breath
  comboStep: 0.1, comboMax: 10,  // each perfect pull in a row adds 10 %, up to double
  charge: [0, 0.025, 0.06],      // charm earned by a pull off the beat, good, perfect (of 1)
  behind: 0.8,                   // … and up to this much more for the team that is losing ground
  speed: 0.075,                   // m/s of rope for each unit one team out-pulls the other by
  sync: 0.25, syncBeats: 2,      // metres the rope jumps when a whole team lands this many beats in a row
  silent: 6,                     // seconds: a pull this long ago and the puller's row says "idle"
};

// A snapshot names a skill by its place here, counted from 1. `lasts` is in seconds.
export const SKILLS = [
  { id: 'trau', icon: '🐃', name: 'Trâu thần', text: 'Trâu thần giáng trần kéo giúp đội bạn', lasts: 4, force: 4 },
  { id: 'bang', icon: '🧊', name: 'Đóng băng', text: 'Đội kia đông cứng, khỏi kéo', lasts: 2.2 },
  { id: 'bay', icon: '🎈', name: 'Mất trọng lực', text: 'Đội kia bay lơ lửng, kéo yếu xìu', lasts: 3.5, mult: 0.35 },
  { id: 'to', icon: '🍄', name: 'Khổng lồ', text: 'Bạn to gấp đôi, khoẻ gấp đôi', lasts: 5, mult: 2 },
  { id: 'chuoi', icon: '🍌', name: 'Vỏ chuối', text: 'Đội kia trượt ngã chổng vó', lasts: 1.3, jerk: 0.5 },
  { id: 'lu', icon: '🌀', name: 'Bùa lú', text: 'Đội kia kéo ngược về phía bạn', lasts: 2.2, mult: 0.5 },
];
const SKILL = Object.fromEntries(SKILLS.map((s, i) => [s.id, { ...s, index: i + 1 }]));

export const EMOTES = ['💪', '😝', '😭', '🔥'];

// What the result calls each puller. The first that fits wins; `key` is what travels.
export const TITLES = {
  'luc-si': 'Lực sĩ làng',
  'ganh': 'Gánh cả đội',
  'vua-nhip': 'Vua nhịp trống',
  'thay-bua': 'Thầy bùa',
  'may-bam': 'Máy bấm',
  'cho-vui': 'Kéo cho vui',
  'dan-lang': 'Dân làng',
};

const BOT_NAMES = ['Tí', 'Tèo', 'Na', 'Mận', 'Cu Bin', 'Bé Ba', 'Chú Tư', 'Dì Sáu', 'Thằng Bờm', 'Chị Hai', 'Út Mít', 'Anh Cả'];

/** A small seeded generator, for matches that must replay the same way. */
export function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

function gauss(random) {
  const u = Math.max(random(), 1e-9), v = random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/** Which beat a pull at game time `at` belongs to, and how well it hit: 2 perfect, 1 good, 0 off. */
export function judge(at) {
  const n = Math.max(0, Math.round(at / RULES.beat));
  const off = Math.abs(at - n * RULES.beat);
  return { n, q: off <= RULES.perfect ? 2 : off <= RULES.good ? 1 : 0 };
}

/**
 * Two teams of the same size out of the people in a room. `humans`: [{ id, name, want }], `want` 'a',
 * 'b' or anything else for "either". A wish is granted while the team has room; bots (negative ids)
 * fill both sides up to the larger one, and to RULES.teamMin. Returns the roster createMatch takes:
 * [{ id, name, team, bot, slot, level }], slot 0 nearest the cloth.
 */
export function formTeams(humans, random = Math.random) {
  const teams = { a: [], b: [] };
  const other = (team) => (team === 'a' ? 'b' : 'a');
  const seat = (h, team) => teams[teams[team].length < RULES.teamMax ? team : other(team)].push(h);
  for (const h of humans) if (h.want === 'a' || h.want === 'b') seat(h, h.want);
  for (const h of humans) {
    if (h.want === 'a' || h.want === 'b') continue;
    const diff = teams.a.length - teams.b.length;
    seat(h, diff < 0 ? 'a' : diff > 0 ? 'b' : random() < 0.5 ? 'a' : 'b');
  }
  const size = Math.max(teams.a.length, teams.b.length, RULES.teamMin);
  const taken = new Set(humans.map((h) => h.name));
  const names = BOT_NAMES.filter((name) => !taken.has(name));
  const levels = Array.from({ length: size }, () => random());      // the k-th bot of each side is as good
  let nextBot = -1;
  const roster = [];
  for (const team of ['a', 'b']) {
    const list = teams[team].map((h) => ({ id: h.id, name: h.name, team, bot: false }));
    for (let k = 0; list.length < size; k++) {
      const name = names.splice(Math.floor(random() * names.length), 1)[0] || 'Máy';
      list.push({ id: nextBot--, name, team, bot: true, level: levels[k] });
    }
    list.forEach((p, slot) => roster.push({ ...p, slot }));
  }
  return roster;
}

const botOf = (level) => ({
  sigma: 0.08 + level * 0.06,        // how far off the beat its pulls land (seconds, one deviation)
  skip: 0.05 + level * 0.12,         // how often it misses a beat altogether
  slow: 0.3 + level * 0.9,           // seconds before it notices it has been confused
  n: 1, at: Infinity, castAt: Infinity, aware: Infinity,
});

/**
 * One match. `roster` as formTeams returns it. The caller owns the clock: it calls step(t) with the
 * game time in seconds (negative during the countdown), pull/cast/emote as players act, and reads
 * snapshot() for what to show. Nothing here reads a real clock.
 */
export function createMatch(roster, random = Math.random) {
  const players = new Map();
  const list = roster.map((r) => ({
    id: r.id, name: r.name, team: r.team === 'b' ? 'b' : 'a', isBot: Boolean(r.bot), slot: r.slot || 0,
    power: 0, stamina: 1, energy: 0, combo: 0, skill: null,
    last: -Infinity, beat: -1, n: 0, q: 0,
    pulls: 0, perfect: 0, best: 0, casts: 0, work: 0, left: false,
    bot: r.bot ? botOf(r.level ?? random()) : null,
  }));
  for (const p of list) players.set(p.id, p);
  const size = { a: list.filter((p) => p.team === 'a').length, b: list.filter((p) => p.team === 'b').length };
  const dir = (team) => (team === 'a' ? -1 : 1);

  const m = {
    players, list, t: null, x: 0, v: 0,
    winner: null,                 // 'a' | 'b' | '' (a draw) once the match is over
    endedAt: null,
    fx: [],                       // { k, team, by, until }: `team` cast it
    events: [],                   // one-off things since the last snapshot
    beats: new Map(),             // beat → { a, b }: perfect pulls on it, for "đồng lòng"
    judged: 0,                    // the next beat to count
    streak: { a: 0, b: 0 },       // beats in a row the whole team landed
  };

  /** Is skill `k`, cast by the other team (or with `mine`, by this player), still on at `t`? */
  const hit = (p, k, t) => m.fx.some((f) => f.k === k && f.team !== p.team && f.until > t);
  const blocked = (p, t) => hit(p, 'bang', t) || hit(p, 'chuoi', t);

  function tug(p, now, at) {
    if (m.winner !== null || now < 0 || now - p.last < RULES.tapGap) return null;
    p.last = now;
    if (blocked(p, now)) { p.n++; p.q = -1; return { q: -1 }; }
    const { n, q: hitQ } = judge(Math.min(now, Math.max(now - RULES.lag, at)));
    const q = hitQ > 0 && p.beat === n ? 0 : hitQ;            // one good pull a beat
    if (q > 0) p.beat = n;
    p.combo = q === 2 ? Math.min(RULES.comboMax, p.combo + 1) : q === 1 ? p.combo : 0;
    p.best = Math.max(p.best, p.combo);
    let force = RULES.strength[q] * (q > 0 ? 1 + RULES.comboStep * p.combo : 1);
    const winded = p.stamina < RULES.cost[q];
    if (winded) force *= RULES.winded;
    p.stamina = Math.max(0, p.stamina - RULES.cost[q]);
    if (hit(p, 'bay', now)) force *= SKILL.bay.mult;
    if (m.fx.some((f) => f.k === 'to' && f.by === p.id && f.until > now)) force *= SKILL.to.mult;
    if (now > RULES.duration - RULES.sprint) force *= RULES.sprintGain;
    const confused = hit(p, 'lu', now);
    if (confused) force *= -SKILL.lu.mult;
    p.power += force; p.work += force;
    p.pulls++; p.n++; p.q = q;
    if (q === 2) p.perfect++;
    if (!confused) {
      if (q === 2) {
        const count = m.beats.get(n) || { a: 0, b: 0 };
        count[p.team]++;
        m.beats.set(n, count);
      }
      if (!p.skill) {
        const behind = Math.max(0, -dir(p.team) * m.x / RULES.win);       // 0 → 1 as the cloth nears the other line
        p.energy = Math.min(1, p.energy + RULES.charge[q] * (1 + RULES.behind * behind));
        if (p.energy >= 1) {
          p.skill = SKILLS[Math.floor(random() * SKILLS.length)].id;
          if (p.bot) p.bot.castAt = now + 0.5 + random() * 2.5;
        }
      }
    }
    return { q, winded, confused, combo: p.combo };
  }

  function cast(p, now) {
    if (m.winner !== null || now < 0 || !p.skill || blocked(p, now)) return null;
    const def = SKILL[p.skill];
    m.fx.push({ k: def.id, team: p.team, by: p.id, until: now + def.lasts });
    p.skill = null; p.energy = 0; p.casts++;
    const foes = list.filter((o) => o.team !== p.team);
    if (def.id === 'chuoi') {
      for (const o of foes) o.power = Math.min(o.power, 0);
      m.x += dir(p.team) * def.jerk;
    }
    if (def.id === 'lu') for (const o of foes) if (o.bot) o.bot.aware = now + o.bot.slow * (0.5 + random());
    m.events.push(['cast', p.id, def.id, p.team]);
    if (p.bot && random() < 0.4) m.events.push(['emo', p.id, random() < 0.5 ? 1 : 3]);
    return def.id;
  }

  function botsAct(t) {
    for (const p of list) {
      const b = p.bot;
      if (!b) continue;
      if (b.at === Infinity) b.at = b.n * RULES.beat + gauss(random) * b.sigma;
      while (b.at <= t) {
        const noticed = hit(p, 'lu', b.at) && b.at >= b.aware;        // confused, and it knows: hands off
        if (!noticed) tug(p, Math.max(b.at, 0), b.at);
        b.n += random() < b.skip ? 2 : 1;
        b.at = b.n * RULES.beat + Math.max(-0.3, Math.min(0.3, gauss(random) * b.sigma));
      }
      if (p.skill && t >= b.castAt) cast(p, t);
    }
  }

  function end(winner, t) {
    m.winner = winner; m.endedAt = t; m.v = 0;
    m.events.push(['end', winner]);
  }

  m.pull = (id, now, at = now) => {
    const p = players.get(id);
    return p && !p.bot && typeof at === 'number' && Number.isFinite(at) ? tug(p, now, at) : null;
  };
  m.cast = (id, now) => {
    const p = players.get(id);
    return p && !p.bot ? cast(p, now) : null;
  };
  m.emote = (id, e) => {
    const p = players.get(id);
    if (p && Number.isInteger(e) && e >= 0 && e < EMOTES.length) m.events.push(['emo', p.id, e]);
  };
  /** A player who goes is replaced by a bot, so the teams stay the same size. */
  m.leave = (id) => {
    const p = players.get(id);
    if (!p || p.bot) return;
    p.left = true; p.isBot = true;
    p.bot = botOf(random());
    p.bot.n = Math.max(1, Math.ceil(((m.t ?? 0) + 0.3) / RULES.beat));
    if (p.skill) p.bot.castAt = (m.t ?? 0) + 1;
  };

  m.step = (t) => {
    const dt = m.t === null ? 0 : t - m.t;
    if (m.t !== null && dt <= 0) return;
    m.t = t;
    if (m.winner !== null || t < 0 || dt <= 0) return;
    botsAct(t);
    const keep = Math.exp(-dt / RULES.tau);
    const pull = { a: 0, b: 0 };
    for (const p of list) {
      p.power *= keep;
      p.stamina = Math.min(1, p.stamina + RULES.regen * dt);
      pull[p.team] += p.power;
    }
    for (const f of m.fx) if (f.k === 'trau' && f.until > t) pull[f.team] += SKILL.trau.force;
    m.v = RULES.speed * (pull.b - pull.a);
    m.x += m.v * dt;
    // A beat is counted once every pull that could belong to it has arrived.
    for (; t >= m.judged * RULES.beat + RULES.perfect + RULES.lag; m.judged++) {
      const count = m.beats.get(m.judged);
      m.beats.delete(m.judged);
      for (const team of ['a', 'b']) {
        m.streak[team] = count && count[team] >= size[team] ? m.streak[team] + 1 : 0;
        if (m.streak[team] < RULES.syncBeats) continue;
        m.streak[team] = 0;
        m.x += dir(team) * RULES.sync;
        m.events.push(['sync', team]);
      }
    }
    m.fx = m.fx.filter((f) => f.until > t);
    if (m.x <= -RULES.win) end('a', t);
    else if (m.x >= RULES.win) end('b', t);
    else if (t >= RULES.duration) end(m.x < -0.02 ? 'a' : m.x > 0.02 ? 'b' : '', t);
  };

  /**
   * What a screen needs, small enough to send 20 times a second:
   * { at, x, s: [beats in a row team a landed together, team b], p: [[id, power × 10, stamina %, charm %, combo, skill (0: none), pulls so far mod 256, last pull + 1]],
   *   fx: [[skill, team (0: a, 1: b), by, seconds left]], ev: [[kind, ...]] }
   * "last pull": −1 blocked (frozen or on the ground), 0 off the beat, 1 good, 2 perfect. Reading it empties `ev`.
   */
  m.snapshot = () => {
    const t = m.t ?? 0;
    const ev = m.events;
    m.events = [];
    return {
      at: Math.round(t * 1000) / 1000,
      x: Math.round(m.x * 1000) / 1000,
      s: [m.streak.a, m.streak.b],
      p: list.map((p) => [p.id, Math.round(p.power * 10), Math.round(p.stamina * 100), Math.round(p.energy * 100), p.combo,
        p.skill ? SKILL[p.skill].index : 0, p.n & 255, p.q + 1]),
      fx: m.fx.map((f) => [SKILL[f.k].index, f.team === 'a' ? 0 : 1, f.by, Math.round((f.until - t) * 10) / 10]),
      ev,
    };
  };

  /** { winner, x, time, rows: [{ id, name, team, bot, pulls, perfect, best, casts, work, title }] }, hardest worker first. */
  m.result = () => {
    const rows = list.map((p) => ({
      id: p.id, name: p.name, team: p.team, bot: p.isBot, pulls: p.pulls, perfect: p.perfect, best: p.best, casts: p.casts,
      work: Math.round(p.work * 10) / 10, title: '',
    }));
    rows.sort((a, b) => b.work - a.work);
    const top = (rowsOf, value, least) => rowsOf.reduce((best, r) => (!r.title && (!best || value(r) > value(best)) && value(r) >= least ? r : best), null);
    const give = (row, key) => { if (row) row.title = key; };
    give(rows[0], 'luc-si');
    if (m.winner) give(top(rows.filter((r) => r.team !== m.winner), (r) => r.work, 1), 'ganh');
    give(top(rows, (r) => (r.pulls >= 10 ? r.perfect / r.pulls : 0), 0.5), 'vua-nhip');
    give(top(rows, (r) => r.casts, 2), 'thay-bua');
    give(top(rows, (r) => r.pulls, 60), 'may-bam');
    give(top(rows, (r) => -r.work, -Infinity), 'cho-vui');
    for (const r of rows) r.title ||= 'dan-lang';
    return { winner: m.winner ?? '', x: Math.round(m.x * 100) / 100, time: Math.round((m.endedAt ?? m.t ?? 0) * 10) / 10, rows };
  };

  return m;
}
