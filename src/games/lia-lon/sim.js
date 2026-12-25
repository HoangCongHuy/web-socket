// The rules of "Lia và Chạy": running, throwing, the can, tagging, rounds and the bots. No DOM, no clock and no
// Math.random here: the page (lia-lon.js) steps it for a match on one screen, the game server steps a copy of this
// file for an online match, and an online browser steps its own kid with it to hide the network's delay (mirror.js).
// After changing it run `npm run sync-lia-lon` in ../game-server (a test there compares the two files).
//
// Tuning values come from config.js through `tune.<name>`. What a step wants heard or seen goes to `emit`:
//   emit('sfx', name, kid?, ...)   emit('pop', text, x, y, color, size)   emit('puff', x, y, n, color, speed?, life?)
//   emit('shake', n)   emit('clear')   emit('log', text, kid?)
// where a pop's color is a CSS colour, or a kid's number for that kid's own.

export const STEP = 1 / 60;       // simulation step in seconds; motion is per second, never per frame
export const KIDS = 4;
// The court: x across, y from the back wall (0) to the front (600), h up.
export const COURT = { x: 540, top: 24, bottom: 588 }, LINE = 450, RING = { x: 0, y: 170, r: 46 };
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
export const angDiff = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
/** config.js's { value, min, max, step } entries, read live as plain numbers. */
export const tuning = (config) => new Proxy({}, { get: (_, k) => config[k].value });

const STILL = { x: 0, y: 0, act: false };

/**
 * One match. `humans[i]`: a person plays kid i (bots play the others). `wins`: rounds to be champion.
 * `boardTime`: seconds the score sheet stays before the next round starts by itself.
 */
export function createSim({ tune, seed = 1, humans = [], wins = tune.wins_needed, boardTime = 12, emit = () => {} }) {
  function rng() { // mulberry32; every gameplay random call reads this, never Math.random
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), seed | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  // phase: intro → live → timeup → board → intro … or, once somebody is champion, over
  const S = {
    t: 0, round: 0, phase: 'intro', pt: 0, time: 0, freeze: 0, wins,
    kids: Array.from({ length: KIDS }, (_, i) => ({
      id: i, bot: !humans[i], wins: 0, total: 0, role: 'runner',
      x: 0, y: 0, vx: 0, vy: 0, fx: 0, fy: -1, run: 0, pen: 0, knocks: 0, guardTime: 0, ai: {}, was: false, slip: newSlipper(),
    })),
    can: { x: RING.x, y: RING.y, vx: 0, vy: 0, h: 0, vh: 0, roll: 0, mode: 'up' },
    order: [], champ: -1, lastWinner: -1,
  };
  const keeper = () => S.kids.find(k => k.role === 'keeper');
  const sfx = (name, kid = -1, ...rest) => emit('sfx', name, kid, ...rest);
  const pop = (s, x, y, color, size = 34) => emit('pop', s, x, y, color, size);
  const puff = (...a) => emit('puff', ...a);
  const shake = n => emit('shake', n);
  const log = (text, kid = -1) => emit('log', text, kid);

  function newSlipper() { return { mode: 'hand', x: 0, y: 0, vx: 0, vy: 0, h: 0, vh: 0, spin: 0, big: 1 }; }
  function startRound() {
    S.round++; S.phase = 'intro'; S.pt = 0; S.time = tune.round_time; S.freeze = 0; S.order = [];
    emit('clear', true);
    Object.assign(S.can, { x: RING.x, y: RING.y, vx: 0, vy: 0, h: 0, vh: 0, roll: 0, mode: 'up' });
    // Round 1: a bot keeps the can, so the first thing a person does is throw. After that the
    // last round's winner keeps it.
    let g = S.lastWinner;
    if (g < 0) { const bots = S.kids.filter(k => k.bot); const from = bots.length ? bots : S.kids; g = from[Math.floor(rng() * from.length)].id; }
    // Whoever is last throws a bigger slipper.
    let last = null;
    if (S.round > 1) {
      const top = Math.max(...S.kids.map(k => k.wins));
      last = S.kids.filter(k => k.wins < top).sort((a, b) => a.wins - b.wins || b.total - a.total)[0] || null;
    }
    let slot = 0;
    for (const k of S.kids) {
      Object.assign(k, { vx: 0, vy: 0, pen: 0, knocks: 0, guardTime: 0, idle: 0, charge: -1, aim: -Math.PI / 2, aimT: 0, lunge: 0, dive: false, cool: 0,
        down: 0, downMax: 1, shield: 0, safe: 0, setting: 0, tilt: 0, cheer: 0, thrown: 0, fx: 0, fy: -1, ai: {}, was: true });
      // Where the next throw's aim starts, -1..1. Drawn ahead of time, so that an online player's own browser
      // knows it the moment the button goes down.
      k.scatter = ((S.round * 0.618 + k.id * 0.377) % 1) * 2 - 1;
      k.role = k.id === g ? 'keeper' : 'runner';
      k.slip = newSlipper(); k.slip.big = k === last ? tune.trailing_slipper : 1;
      if (k.role === 'keeper') { k.x = 95; k.y = 200; k.fy = 1; k.slip.mode = 'away'; }
      else { k.x = (slot - 1) * 230; k.y = 520; slot++; }
      k.px = k.x; k.py = k.y;
    }
    log('round ' + S.round);
  }

  // ---- Rules ------------------------------------------------------------------------------------
  function knockDown(k, vx, vy, time = tune.fall_time) {
    k.down = k.downMax = time; k.shield = time + tune.fall_shield; k.vx = vx; k.vy = vy; k.charge = -1; k.lunge = 0; k.setting = 0;
    k.tilt = vx >= 0 ? 1 : -1; puff(k.x, k.y, 9, '#e9d3a4'); sfx('fall');
    if (k.role === 'keeper' && S.can.mode === 'held') dropCan(k, vx * 0.6, vy * 0.6);
  }
  function dropCan(k, vx, vy) { Object.assign(S.can, { mode: 'down', x: k.x, y: k.y, vx, vy, h: 30, vh: 60 }); sfx('clink'); }
  function penalty(k, why) { k.pen++; k.total++; pop('+1 phạt: ' + why, k.x, k.y, '#ffe1d6', 26); }
  function tagged(g, k) {
    S.freeze = 0.55; shake(9); emit('clear', false); pop('TÓM!', k.x, k.y, '#ff5a3c', 58); penalty(k, 'bị tóm'); sfx('tag');
    log('tag', k.id);
    g.role = 'runner'; g.slip.mode = 'hand'; g.safe = tune.swap_shield; g.lunge = 0; g.idle = 0; g.ai = {}; g.cheer = 0.8; g.setting = 0; g.down = 0;
    k.role = 'keeper'; k.slip.mode = 'away'; k.ai = {}; k.safe = 0;
    knockDown(k, (k.x - g.x) * 3, (k.y - g.y) * 3, 1);
  }
  function toss(k) {
    const p = k.charge, v = lerp(tune.throw_min, tune.throw_max, p), a = k.aim + Math.sin(k.aimT * 5) * tune.aim_sway;
    Object.assign(k.slip, { mode: 'fly', x: k.x + Math.cos(a) * 22, y: k.y + Math.sin(a) * 22, vx: Math.cos(a) * v, vy: Math.sin(a) * v, h: 22, vh: 55, spin: 0, hitKeeper: false });
    k.slip.px = k.slip.x; k.slip.py = k.slip.y;
    k.charge = -1; k.idle = 0; k.thrown = 0.25; k.ai = {}; sfx('toss', k.id); log('throw');
  }
  function updateKid(k, dt, inp) {
    const can = S.can;
    const press = inp.act && !k.was, release = !inp.act && k.was; k.was = inp.act;
    for (const f of ['shield', 'safe', 'cool', 'cheer', 'thrown']) k[f] = Math.max(0, (k[f] || 0) - dt);
    if (k.role === 'keeper') k.guardTime += dt;
    if (k.down > 0) { // tumbling: sliding on the cement, then up again
      k.down -= dt; k.vx *= 1 - 5 * dt; k.vy *= 1 - 5 * dt; move(k, dt); return;
    }
    let mx = inp.x, my = inp.y; const m = Math.hypot(mx, my); if (m > 1) { mx /= m; my /= m; }
    if (m > 0.2 && k.charge < 0 && k.lunge <= 0) { const n = Math.hypot(mx, my); k.fx = mx / n; k.fy = my / n; }
    let speed = tune.run_speed;
    if (k.role === 'keeper') {
      speed *= Math.min(tune.keeper_speed_max, tune.keeper_speed + tune.keeper_ramp * (S.round - 1));
      if (can.mode === 'held') speed *= tune.carry_speed;
      if (can.mode === 'down' && can.h < 30 && dist(k, can) < 34) { can.mode = 'held'; can.vx = can.vy = 0; sfx('pick'); }
      if (k.setting > 0) {
        k.setting -= dt; mx = my = 0;
        if (k.setting <= 0 && can.mode === 'held') {
          Object.assign(can, { mode: 'up', x: RING.x, y: RING.y, px: RING.x, py: RING.y, h: 0, roll: 0 }); sfx('set'); shake(3);
          pop('LON ĐỨNG!', RING.x, RING.y - 20, '#ff5a3c', 40); log('can up');
        }
      } else if (press && can.mode === 'held') {
        if (dist(k, RING) < RING.r + 12) { k.setting = tune.set_time; k.vx = k.vy = 0; }
      } else if (press && k.lunge <= 0 && k.cool <= 0 && can.mode === 'up') { k.lunge = tune.dive_time; k.dive = true; k.cool = 1; sfx('toss', k.id); }
    } else {
      const home = k.y > LINE, armed = k.slip.mode === 'hand';
      if (home && S.phase === 'live') {
        k.idle += dt;
        if (k.idle > tune.idle_limit) { k.idle = 0; penalty(k, 'trốn lâu quá'); sfx('bad'); }
      } else k.idle = 0;
      if (k.charge >= 0) {
        // Power climbs, then falls back: let go at the length you want.
        k.aimT += dt; const c = (k.aimT / tune.charge_time) % 2; k.charge = c < 1 ? c : 2 - c;
        k.aim = clamp(k.aim + mx * tune.aim_turn * dt, -Math.PI * 0.95, -Math.PI * 0.05);
        k.fx = Math.cos(k.aim); k.fy = Math.sin(k.aim); mx = my = 0;
        if (release) toss(k);
      } else if (press && armed && home) {
        k.charge = 0; k.aimT = 0; k.aim = Math.atan2(RING.y - k.y, RING.x - k.x) + k.scatter * (k.bot ? 0 : tune.aim_scatter); k.scatter = rng() * 2 - 1;
      } else if (press && k.cool <= 0) { k.lunge = tune.shove_time; k.dive = false; k.cool = tune.shove_cooldown; sfx('slap', k.id); }
      const s = k.slip;
      if (s.mode === 'lie' && dist(k, s) < 32) { s.mode = 'hand'; sfx('pick'); pop('Có dép!', k.x, k.y, '#fff6d8', 26); k.ai = {}; log('pick'); }
    }
    if (k.lunge > 0) {
      const v = k.dive ? tune.dive_speed : tune.shove_speed; k.lunge -= dt; k.vx = k.fx * v; k.vy = k.fy * v;
      if (!k.dive) for (const o of S.kids) if (o !== k && o.shield <= 0 && o.down <= 0 && dist(k, o) < 44) {
        if (o.role === 'keeper' && can.mode === 'up') continue;
        k.lunge = 0; knockDown(o, k.fx * tune.shove_force, k.fy * tune.shove_force); sfx('shove'); shake(4); pop('BỘP!', o.x, o.y, '#ffd84a', 34);
      }
      if (k.lunge <= 0 && k.dive) { k.dive = false; k.down = k.downMax = tune.dive_recover; k.tilt = k.fx >= 0 ? 1 : -1; puff(k.x, k.y, 7, '#e9d3a4'); sfx('slap', k.id); }
    } else { const f = Math.min(1, tune.run_accel * dt); k.vx += (mx * speed - k.vx) * f; k.vy += (my * speed - k.vy) * f; }
    move(k, dt);
  }
  function move(k, dt) {
    k.x += k.vx * dt; k.y += k.vy * dt; k.run += Math.hypot(k.vx, k.vy) * dt;
    k.x = clamp(k.x, -COURT.x, COURT.x); k.y = clamp(k.y, COURT.top, k.role === 'keeper' ? LINE - 14 : COURT.bottom);
  }

  function updateSlipper(k, dt) {
    const s = k.slip, can = S.can; s.px = s.x; s.py = s.y;
    if (s.mode !== 'fly') return;
    const v = Math.hypot(s.vx, s.vy), nv = Math.max(0, v - tune.slipper_drag * dt * (s.h > 0 ? 0.55 : 1));
    if (v > 0) { s.vx *= nv / v; s.vy *= nv / v; }
    s.x += s.vx * dt; s.y += s.vy * dt; s.spin += v * dt * 0.045;
    s.vh -= 420 * dt; s.h += s.vh * dt;
    if (s.h < 0) { s.h = 0; if (s.vh < -60) { s.vh *= -0.35; sfx('slap'); } else s.vh = 0; }
    if (Math.abs(s.x) > COURT.x) { s.x = clamp(s.x, -COURT.x, COURT.x); s.vx *= -0.5; sfx('slap'); }
    if (s.y < COURT.top) { s.y = COURT.top; s.vy *= -0.5; sfx('slap'); } else if (s.y > COURT.bottom) { s.y = COURT.bottom; s.vy *= -0.5; }
    const size = tune.slipper_size * s.big;
    if (can.mode === 'up' && nv > tune.knock_speed && dist(s, can) < size + tune.can_size) {
      // The can leaves along the line between the two, so an off-centre hit sends it sideways.
      const push = Math.atan2(can.y - s.y, can.x - s.x), go = Math.atan2(s.vy, s.vx), a = go + angDiff(push, go) * 0.6;
      Object.assign(can, { mode: 'down', vx: Math.cos(a) * (nv * tune.can_kick + 110), vy: Math.sin(a) * (nv * tune.can_kick + 110), h: 6, vh: 170 });
      s.vx = s.vx * 0.45 - Math.cos(a) * 30; s.vy *= 0.45; k.knocks++; S.freeze = 0.09; shake(11); sfx('clang', k.id, clamp(nv / tune.throw_max, 0, 1));
      puff(can.x, can.y, 16, '#fff3d2', 130); pop('KENG!', can.x, can.y - 30, k.id, 62); log('knock', k.id);
    }
    const g = keeper();
    if (g && !s.hitKeeper && s.h < 60 && nv > 160 && g.shield <= 0 && g.down <= 0 && dist(s, g) < size + 18) {
      s.hitKeeper = true; knockDown(g, s.vx * 0.3, s.vy * 0.3, 0.5); s.vx *= 0.65; s.vy *= 0.65; sfx('bonk'); pop('Ui da!', g.x, g.y, '#ffd84a', 32);
    }
    if (nv < 12 && s.h <= 0) { s.vx = s.vy = 0; s.mode = 'lie'; }
  }
  function updateCan(dt) {
    const c = S.can; c.px = c.x; c.py = c.y;
    if (c.mode === 'held') { const g = keeper(); c.x = g.x; c.y = g.y; return; }
    if (c.mode !== 'down') return;
    const v = Math.hypot(c.vx, c.vy), nv = Math.max(0, v - tune.can_drag * dt); if (v > 0) { c.vx *= nv / v; c.vy *= nv / v; }
    c.x += c.vx * dt; c.y += c.vy * dt; c.roll += v * dt * 0.06; c.vh -= 620 * dt; c.h += c.vh * dt;
    if (c.h < 0) { c.h = 0; if (c.vh < -70) { c.vh *= -0.45; sfx('clink'); } else c.vh = 0; }
    if (Math.abs(c.x) > COURT.x - 10) { c.x = clamp(c.x, -COURT.x + 10, COURT.x - 10); c.vx *= -0.6; sfx('clink'); }
    if (c.y < COURT.top + 6) { c.y = COURT.top + 6; c.vy *= -0.6; sfx('clink'); }
    if (c.y > LINE - 26) { c.y = LINE - 26; c.vy *= -0.6; sfx('clink'); }
  }

  // During a hit's freeze nobody moves, but letting go of the button is still noticed afterwards.
  const frozen = (k, inp) => { k.was = k.bot ? k.was : inp.act || (k.was && k.charge >= 0); };
  function updateLive(dt, inputs) {
    for (const k of S.kids) { k.px = k.x; k.py = k.y; }
    if (S.freeze > 0) { S.freeze -= dt; for (const k of S.kids) frozen(k, inputs[k.id] || STILL); return; }
    for (const k of S.kids) updateKid(k, dt, k.bot ? think(k, dt) : inputs[k.id] || STILL);
    for (const k of S.kids) updateSlipper(k, dt);
    updateCan(dt);
    // Bumps: jostling pushes apart; a fast head-on floors both.
    for (let i = 0; i < KIDS; i++) for (let j = i + 1; j < KIDS; j++) {
      const a = S.kids[i], b = S.kids[j], d = dist(a, b) || 0.01; if (d > 34 || a.down > 0 || b.down > 0) continue;
      const nx = (b.x - a.x) / d, ny = (b.y - a.y) / d, close = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
      const tagging = S.can.mode === 'up' && (a.role === 'keeper' || b.role === 'keeper');
      a.x -= nx * (34 - d) / 2; a.y -= ny * (34 - d) / 2; b.x += nx * (34 - d) / 2; b.y += ny * (34 - d) / 2;
      if (close > tune.bump_fall && !tagging && a.shield <= 0 && b.shield <= 0) {
        knockDown(a, -nx * 210, -ny * 210); knockDown(b, nx * 210, ny * 210); shake(6); pop('ỐI!', (a.x + b.x) / 2, (a.y + b.y) / 2, '#ffd84a', 40); log('bump');
      }
    }
    const g = keeper();
    if (S.can.mode === 'up' && g.down <= 0) {
      const reach = g.lunge > 0 ? tune.dive_range : tune.tag_range;
      const k = S.kids.filter(o => o !== g && o.y < LINE && o.safe <= 0 && dist(o, g) < reach).sort((a, b) => dist(a, g) - dist(b, g))[0];
      if (k) tagged(g, k);
    }
    const before = Math.ceil(S.time); S.time = Math.max(0, S.time - dt);
    if (S.time < 10 && Math.ceil(S.time) !== before) sfx('tick');
    if (S.time <= 0) endRound();
  }
  function endRound() {
    S.phase = 'timeup'; S.pt = 0; sfx('go');
    S.order = S.kids.slice().sort((a, b) => a.pen - b.pen || b.knocks - a.knocks || a.guardTime - b.guardTime || a.id - b.id).map(k => k.id);
    const w = S.kids[S.order[0]]; w.wins++; w.cheer = 99; S.lastWinner = w.id;
    if (w.wins >= wins) S.champ = w.id;
    log('round won', w.id);
  }

  // ---- Bots: they press the same stick and button as a person --------------------------------
  function think(k, dt) {
    const can = S.can, ai = k.ai, out = { x: 0, y: 0, act: false };
    ai.t = (ai.t || 0) - dt; const decide = ai.t <= 0; if (decide) ai.t = tune.bot_think * (0.7 + rng() * 0.6);
    const go = (x, y, stop = 8) => { const dx = x - k.x, dy = y - k.y, d = Math.hypot(dx, dy); if (d > stop) { out.x = dx / d; out.y = dy / d; } };
    if (k.role === 'keeper') {
      if (can.mode === 'down') go(can.x, can.y, 4);
      else if (can.mode === 'held') { go(RING.x, RING.y, 14); if (dist(k, RING) < RING.r && k.setting <= 0) out.act = !k.was; }
      else {
        if (decide) {
          const prey = S.kids.filter(o => o !== k && o.y < LINE - 6 && o.safe <= 0.3);
          // Closest first, and those with a short way home are not worth it.
          prey.sort((a, b) => (dist(a, k) - (LINE - a.y) * 0.3) - (dist(b, k) - (LINE - b.y) * 0.3)); ai.prey = prey.length ? prey[0].id : -1;
          ai.dive = rng() < 0.45;
        }
        const o = ai.prey >= 0 ? S.kids[ai.prey] : null;
        if (o && o.y < LINE) {
          const lead = Math.min(0.45, dist(o, k) / 400); go(o.x + o.vx * lead, o.y + o.vy * lead, 0);
          if (ai.dive && dist(o, k) < 92 && k.cool <= 0) out.act = !k.was;
        } else { // wait beside the can, on the side where the slippers lie, out of the line of fire
          const lying = S.kids.filter(q => q.slip.mode === 'lie'); let tx = 100, ty = 150;
          if (lying.length) { const q = lying[Math.floor(S.t / 3) % lying.length].slip; tx = clamp(q.x, -190, 190); ty = clamp(q.y, 90, 330); if (Math.abs(tx) < 70) tx = tx < 0 ? -80 : 80; }
          go(tx + Math.sin(S.t * 1.7) * 22, ty, 16); out.x *= 0.7; out.y *= 0.7;
        }
      }
      return out;
    }
    const s = k.slip, g = keeper(), danger = can.mode === 'up' && k.safe <= 0;
    if (s.mode === 'hand') {
      if (k.y <= LINE + 24) { flee(k, g, danger, out, k.x * 0.92, LINE + 60); return out; }
      if (ai.wait === undefined) { ai.wait = 0.4 + rng() * tune.bot_wait; ai.spot = clamp(k.x + (rng() - 0.5) * 200, -330, 330); ai.depth = LINE + 45 + rng() * 60; }
      ai.wait -= dt;
      if (k.charge >= 0) {
        if (ai.err !== undefined) { k.aim += ai.err; ai.err = undefined; }
        out.act = k.charge < ai.power && k.aimT < tune.charge_time; return out;
      }
      if (ai.wait > 0 || can.mode !== 'up') { go(ai.spot, ai.depth, 12); out.x *= 0.6; out.y *= 0.6; if (k.idle < tune.idle_limit - 1.2) return out; }
      if (!k.was) { // a throw: a target length, and an aim that is off by a human amount
        const d = dist(k, RING), v = Math.sqrt(2 * tune.slipper_drag * d) + 90 + rng() * 170;
        ai.power = clamp((v - tune.throw_min) / (tune.throw_max - tune.throw_min), 0.15, 0.97);
        ai.err = (rng() + rng() + rng() - 1.5) * 2 * tune.bot_aim_error; out.act = true; out.x = out.y = 0;
      }
      return out;
    }
    // The slipper is out there: go when the can is down, when the keeper is far, or when hiding too long.
    if (s.mode === 'fly' && !ai.out) { go(k.x, LINE + 26); return out; }
    if (decide || ai.out === undefined) {
      const mine = dist(k, s) + Math.max(0, LINE - s.y) * 0.5, his = dist(g, s) + 1, others = S.kids.filter(o => o !== k && o.role === 'runner' && o.y < LINE).length;
      if (can.mode !== 'up' || s.y > LINE) ai.out = true;
      else if (k.y > LINE) ai.out = mine < his * tune.bot_nerve || (others > 0 && rng() < 0.12) || k.idle > tune.idle_limit - 2 || g.down > 0.3;
      else if (dist(g, k) < 130 && dist(k, s) > dist(g, k) * 0.8) ai.out = false;
      else ai.out = true;
      ai.shove = rng() < tune.bot_shove;
    }
    if (ai.out) {
      go(s.x, s.y, 2);
      if (danger && dist(g, k) < 120 && dist(k, s) > 50) flee(k, g, danger, out, s.x, s.y);
      const o = S.kids.find(q => q !== k && q.down <= 0 && q.shield <= 0 && dist(q, k) < 58 && (q.role === 'runner' || can.mode !== 'up'));
      if (ai.shove && o && k.y < LINE && k.cool <= 0 && (o.x - k.x) * k.fx + (o.y - k.y) * k.fy > 0) out.act = !k.was;
    } else if (k.y > LINE + 20) { go(clamp(s.x, -420, 420), LINE + 34, 14); out.x *= 0.7; out.y *= 0.7; }
    else flee(k, g, danger, out, k.x, LINE + 50);
    return out;
  }
  function flee(k, g, danger, out, tx, ty) { // to the target, bending away from the keeper
    let dx = tx - k.x, dy = ty - k.y; const d = Math.hypot(dx, dy) || 1; dx /= d; dy /= d;
    const q = dist(k, g); if (danger && q < 170 && q > 0) { const w = (170 - q) / 95; dx += (k.x - g.x) / q * w; dy += (k.y - g.y) / q * w * 0.6; }
    const n = Math.hypot(dx, dy) || 1; out.x = dx / n; out.y = dy / n;
  }

  /** Leaves the score sheet: the next round, or the end of the match. */
  function advance() {
    if (S.phase !== 'board') return;
    if (S.champ >= 0) { S.phase = 'over'; S.pt = 0; } else startRound();
  }
  /** One step of the whole match. `inputs[i]`: { x, y, act } of the person playing kid i; the stick is -1..1 a side. */
  function step(dt, inputs = []) {
    S.t += dt; S.pt += dt;
    if (S.phase === 'intro') { for (const k of S.kids) k.was = !k.bot; if (S.pt > 1.7) { S.phase = 'live'; S.pt = 0; sfx('go'); } }
    else if (S.phase === 'live') updateLive(dt, inputs);
    else if (S.phase === 'timeup') { for (const k of S.kids) { k.px = k.x; k.py = k.y; k.vx = k.vy = 0; k.charge = -1; k.lunge = 0; k.down = 0; } if (S.pt > 1.5) { S.phase = 'board'; S.pt = 0; sfx('win'); } }
    else if (S.phase === 'board' && S.pt > boardTime) advance();
  }
  /** One step of kid i alone, the others standing where they were last seen: what an online browser runs ahead of the server. */
  function stepAlone(i, dt, inp) {
    const k = S.kids[i]; k.px = k.x; k.py = k.y;
    if (S.phase === 'intro') { k.was = true; return; }
    if (S.phase !== 'live') return;
    if (S.freeze > 0) { S.freeze -= dt; frozen(k, inp); return; }
    updateKid(k, dt, inp);
    if (k.down <= 0) for (const o of S.kids) { const d = dist(k, o); if (o === k || o.down > 0 || d > 34 || d < 0.01) continue; const q = (34 - d) / 2 / d; k.x += (k.x - o.x) * q; k.y += (k.y - o.y) * q; }
  }
  /** A person comes or goes: a bot plays the kid meanwhile. */
  function setBot(i, bot) { const k = S.kids[i]; if (k.bot === bot) return; k.bot = bot; k.ai = {}; k.charge = -1; k.was = !bot; }

  return { state: S, keeper, startRound, advance, step, stepAlone, setBot };
}

// ---- The match on the wire ------------------------------------------------------------------------
// Everything that is drawn or that stepAlone() needs, as short arrays: see packState() for the order.
const PHASES = ['intro', 'live', 'timeup', 'board', 'over'], SLIP = ['hand', 'fly', 'lie', 'away'], CAN = ['up', 'down', 'held'];
const KID_NUM = ['x', 'y', 'vx', 'vy', 'fx', 'fy', 'run', 'pen', 'knocks', 'wins', 'total', 'idle', 'charge', 'aim', 'aimT', 'lunge', 'cool', 'down', 'downMax', 'shield', 'safe', 'setting', 'tilt', 'cheer', 'thrown', 'scatter'];
const KID_FLAG = ['bot', 'was', 'dive'], SLIP_NUM = ['x', 'y', 'vx', 'vy', 'h', 'vh', 'spin', 'big'], CAN_NUM = ['x', 'y', 'vx', 'vy', 'h', 'vh', 'roll'];
const FINE = new Set(['fx', 'fy', 'charge', 'aim', 'aimT', 'scatter', 'lunge', 'cool', 'down']); // three decimals; the rest get two, distances one
const COARSE = new Set(['x', 'y', 'vx', 'vy', 'run', 'h', 'vh']);
const short = (o, f) => { const m = FINE.has(f) ? 1000 : COARSE.has(f) ? 10 : 100; return Math.round((o[f] || 0) * m) / m || 0; };

export function packState(S) {
  return {
    s: [S.round, PHASES.indexOf(S.phase), short(S, 'pt'), short(S, 'time'), short(S, 'freeze'), S.champ, S.wins, ...S.order],
    c: [CAN.indexOf(S.can.mode), ...CAN_NUM.map(f => short(S.can, f))],
    k: S.kids.map(k => [KID_FLAG.reduce((n, f, i) => n + (k[f] ? 1 << i : 0), k.role === 'keeper' ? 8 : 0), ...KID_NUM.map(f => short(k, f)),
      SLIP.indexOf(k.slip.mode), ...(k.slip.mode === 'fly' || k.slip.mode === 'lie' ? SLIP_NUM.map(f => short(k.slip, f)) : [k.slip.big])]),
  };
}
/** Writes a packed state over the one of a createSim(). `t`: the match time it belongs to. */
export function unpackState(S, m, t) {
  let phase; [S.round, phase, S.pt, S.time, S.freeze, S.champ, S.wins] = m.s; S.phase = PHASES[phase]; S.order = m.s.slice(7); S.t = t;
  S.can.mode = CAN[m.c[0]]; CAN_NUM.forEach((f, i) => { S.can[f] = m.c[i + 1]; }); S.can.px = S.can.x; S.can.py = S.can.y;
  m.k.forEach((a, n) => {
    const k = S.kids[n], s = k.slip, at = KID_NUM.length + 1;
    KID_FLAG.forEach((f, i) => { k[f] = Boolean(a[0] & 1 << i); }); k.role = a[0] & 8 ? 'keeper' : 'runner';
    KID_NUM.forEach((f, i) => { k[f] = a[i + 1]; }); k.px = k.x; k.py = k.y;
    s.mode = SLIP[a[at]];
    if (a.length > at + 2) SLIP_NUM.forEach((f, i) => { s[f] = a[at + 1 + i]; }); else s.big = a[at + 1];
    s.px = s.x; s.py = s.y;
  });
}
