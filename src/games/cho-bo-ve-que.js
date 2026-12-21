// "Chở bồ về quê", the scooter race. Every browser simulates its own bike and reports where it is;
// this module keeps what must not be left to a browser: the clock, the lights, who ran a red light
// (the fines stay secret until the result), who finished when, and the ranking. No bots online: a
// player alone in the room races alone.
//
// Client → server
//   { t: 'pos', s, d, v, h, y, hp, cut, fall }   about 12 a second: track coordinates (metres along, metres to
//                                                the right), speed, heading, height off the ground, ❤️ left,
//                                                on a shortcut, lying on the road
//   { t: 'honk' }
// Server → client
//   start: { seed, offsets, slots }              the traffic seed, each light's offset in its cycle (s), and
//                                                each player's place on the grid ({ id: slot })
//   { t: 'snap', at, r: [[id, s, d, v, h, y, flags]] }   flags: 1 fallen, 2 finished
//   { t: 'honk', id }
//   result: { rows: [{ id, name, bo, time, dnf, fines: [{ light, at }], hp, total }] }   best first

import { readFileSync } from 'node:fs';
import { cleanName, num } from '../core/protocol.js';
import { buildTrack, lightColor } from './cho-bo-ve-que/track.js';

// tracks/cho-bo-ve-que.json is a copy of the website's public/games/cho-bo-ve-que/track.json: the two must be
// the same file, or the lights and the finish line are in different places (`npm run sync-track`).
const TRACK_FILE = process.env.CHO_BO_TRACK || new URL('../../tracks/cho-bo-ve-que.json', import.meta.url);
export const track = buildTrack(JSON.parse(readFileSync(TRACK_FILE, 'utf8')));

const BIKES = ['ga', 'so', 'con'];
const COLORS = ['do', 'xanh', 'vang', 'den', 'hong', 'trang'];
export const RULES = {
  maxSpeed: 40,          // m/s: faster than any bike with a boost; a report beyond it is ignored
  minFinish: 45,         // seconds: nobody gets home sooner
  afterFirst: 60,        // seconds the rest have once the first is home
  maxRace: 480,          // seconds, whatever happens
  silent: 20,            // seconds without a report: the rider is taken to have gone
};

export default {
  id: 'cho-bo-ve-que',
  minPlayers: 1,
  maxPlayers: track.grid.length,
  lobbySeconds: 15,
  countdownMs: 5000,
  tickHz: 12,

  profile(raw) {
    const p = raw && typeof raw === 'object' ? raw : {};
    return {
      bo: cleanName(p.bo, 'Bồ'),
      bike: BIKES.includes(p.bike) ? p.bike : 'ga',
      color: COLORS.includes(p.color) ? p.color : 'do',
    };
  },

  create(room, random = Math.random) {
    const offsets = track.lights.map((l) => Math.round(random() * l.cycle * 1000) / 1000);
    const seed = Math.floor(random() * 1e9);
    const riders = new Map();
    room.players.forEach((p, slot) => {
      const [ds, d] = track.grid[slot];
      riders.set(p.id, {
        id: p.id, name: p.name, bo: p.profile.bo, slot,
        s: track.start + ds, d, v: 0, h: 0, y: 0, hp: 100, fall: false,
        seen: -Infinity, fines: [], finish: null, gone: false,
      });
    });
    let firstHome = null;

    function report(r, msg, t) {
      const s = num(msg.s, 0, track.n - 1), d = num(msg.d, -60, 60), v = num(msg.v, 0, RULES.maxSpeed);
      if (s === null || d === null || v === null) return;
      const dt = Number.isFinite(r.seen) ? Math.max(0.02, t - r.seen) : 1;
      // No going backwards past a light and no teleporting: such a report changes nothing.
      if (s - r.s > RULES.maxSpeed * dt + 6) return;
      const prev = r.s;
      r.seen = t;
      r.s = s; r.d = d; r.v = v;
      r.h = num(msg.h, -7, 7, 0); r.y = num(msg.y, 0, 30, 0);
      r.hp = Math.round(num(msg.hp, 0, 100, r.hp));
      r.fall = msg.fall === true;
      if (t <= 0 || r.finish !== null) return;
      track.lights.forEach((light, i) => {
        if (!(prev < light.s && s >= light.s)) return;
        const when = t - (s - light.s) / Math.max(v, 1);          // when the line was crossed
        if (lightColor(light, offsets[i], when) !== 'red') return;
        if (msg.cut === true && light.bypass) return;             // round the back, on a shortcut
        if (!r.fines.some((f) => f.light === i)) r.fines.push({ light: i, at: Math.round(when * 10) / 10 });
      });
      if (s >= track.finish) {
        const time = t - (s - track.finish) / Math.max(v, 1);
        if (time < RULES.minFinish) return;
        r.finish = Math.round(time * 1000) / 1000;
        firstHome ??= t;
      }
    }

    const total = (r, time) => time + r.fines.length * track.fine + (100 - r.hp) * track.heart;

    return {
      riders,
      start() {
        return { seed, offsets, slots: Object.fromEntries([...riders.values()].map((r) => [r.id, r.slot])) };
      },
      message(player, msg) {
        const r = riders.get(player.id);
        if (!r) return;
        if (msg.t === 'pos') report(r, msg, room.time());
        else if (msg.t === 'honk') room.broadcast({ t: 'honk', id: r.id }, player);
      },
      leave(player) {
        const r = riders.get(player.id);
        if (r) r.gone = true;
      },
      tick(t) {
        const rows = [];
        for (const r of riders.values()) {
          if (r.gone) continue;
          rows.push([r.id, round(r.s, 100), round(r.d, 100), round(r.v, 10), round(r.h, 1000), round(r.y, 100), (r.fall ? 1 : 0) | (r.finish !== null ? 2 : 0)]);
        }
        room.broadcast({ t: 'snap', at: Math.round(t * 1000) / 1000, r: rows });
      },
      over(t) {
        if (t > RULES.maxRace) return true;
        if (firstHome !== null && t - firstHome > RULES.afterFirst) return true;
        const racing = [...riders.values()].filter((r) => !r.gone && r.finish === null && !(t > 0 && t - Math.max(r.seen, 0) > RULES.silent));
        return t > 0 && racing.length === 0;
      },
      result(t) {
        const rows = [...riders.values()].map((r) => {
          const dnf = r.finish === null, time = dnf ? Math.round(t * 1000) / 1000 : r.finish;
          return { id: r.id, name: r.name, bo: r.bo, time, dnf, fines: r.fines, hp: r.hp, total: Math.round(total(r, time) * 1000) / 1000 };
        });
        rows.sort((a, b) => a.dnf - b.dnf || a.total - b.total);
        return { rows };
      },
    };
  },
};

const round = (value, scale) => Math.round(value * scale) / scale;
