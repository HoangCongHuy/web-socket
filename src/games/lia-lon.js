// "Lia lon" (Lia và Chạy): four kids, a can and a flying slipper. The whole match is decided here: browsers only send
// the stick and the button.
//
// The rules live in lia-lon/sim.js and their numbers in lia-lon/config.js, copies of the website's
// public/games/lia-lon/ (the browser runs the same files for a match on one screen, and to move the player's own kid
// before the server's answer arrives). They must be the same files: `npm run sync-lia-lon`.
//
// Client → server
//   join.profile = { kid }           0–3 (Tèo, Bi, Tí, Lan) or -1 for any
//   { t: 'in', n, x, y, a }          30 a second: the stick (-1..1 a side) and the button (0/1); each one lasts two
//                                    steps of the game, `n` counts up from 1
// Server → client
//   start: { kids: [{ id, name, bot }], wins }     who plays which kid (the index), bots (negative ids) included
//   { t: 'snap', at, a, s, c, k, ev }     30 a second: `a[i]` is the last `n` used for kid i (7.5: half of 8); s, c, k: see packState()
//                                    in lia-lon/sim.js; `ev`: sounds and words, as sim.js emits them
//   result: { winner, rows: [{ id, name, kid, bot, wins, total }] }

import { num } from '../core/protocol.js';
import { CONFIG } from './lia-lon/config.js';
import { KIDS, STEP, createSim, packState, tuning } from './lia-lon/sim.js';

const NAMES = ['Tèo', 'Bi', 'Tí', 'Lan'];
const INPUT_STEPS = 2;        // steps one input lasts; the browser counts the same (HELD in mirror.js)
const QUEUE = 12;             // inputs waiting at most
const AWAY = 3;               // seconds without a message before a bot takes over (a sleeping tab, a dead network)
const MAX_STEPS = 12;         // steps in one tick at most: after a stall the match slows down instead of leaping
const MAX_TIME = 20 * 60;     // a match cannot go on for ever
const tune = tuning(CONFIG);

/** Which kid each player gets: the wish while it is free, first come first served; then any that is left. */
export function seatKids(players, random = Math.random) {
  const seats = Array(KIDS).fill(null), rest = [];
  for (const p of players) { const want = p.profile.kid; if (want >= 0 && !seats[want]) seats[want] = p; else rest.push(p); }
  for (const p of rest) { const free = seats.flatMap((s, i) => (s ? [] : [i])); seats[free[Math.floor(random() * free.length)]] = p; }
  return seats;
}

export default {
  id: 'lia-lon',
  minPlayers: 1,                 // alone in the room: bots play the others
  maxPlayers: KIDS,
  lobbySeconds: 15,              // public rooms; a private one waits for its host
  hostStarts: true,
  uniqueNames: true,
  countdownMs: 1500,             // the first round has its own intro after it
  tickHz: 30,

  profile(raw) {
    const kid = raw && typeof raw === 'object' ? raw.kid : -1;
    return { kid: Number.isInteger(kid) && kid >= 0 && kid < KIDS ? kid : -1 };
  },

  create(room, random = Math.random) {
    const seats = seatKids(room.players, random);
    const pads = seats.map((p) => p && { queue: [], now: { n: 0, x: 0, y: 0, act: false }, used: INPUT_STEPS, heard: 0 });
    const roster = seats.map((p, i) => ({ id: p ? p.id : -1 - i, name: p ? p.name : NAMES[i], bot: !p }));
    const kidOf = (player) => seats.indexOf(player);
    let ev = [], steps = 0, skipped = 0;
    const sim = createSim({
      tune, seed: Math.floor(random() * 2 ** 31), humans: seats.map(Boolean), wins: tune.online_wins, boardTime: tune.online_board,
      emit: (type, ...args) => { if (type !== 'log') ev.push([type, ...args.map((v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v))]); },
    });
    sim.startRound();

    /** The input kid i's player holds during this step. */
    function input(pad) {
      if (pad.used >= INPUT_STEPS && pad.queue.length) { pad.now = pad.queue.shift(); pad.used = 0; }
      // Inputs piled up behind a slow network: use them up faster, without losing a press.
      pad.used += pad.queue.length > 2 ? INPUT_STEPS : 1;
      return pad.now;
    }
    /** The input last used, less the share of it still to come: 7.5 is half of input 8. */
    const ack = (pad) => (pad ? pad.now.n - Math.max(0, INPUT_STEPS - pad.used) / INPUT_STEPS : 0);

    return {
      sim,
      start() { return { kids: roster, wins: tune.online_wins }; },
      message(player, msg) {
        const pad = pads[kidOf(player)];
        if (!pad || msg.t !== 'in' || !Number.isSafeInteger(msg.n) || msg.n <= (pad.queue.at(-1) ?? pad.now).n) return;
        pad.heard = room.time();
        pad.queue.push({ n: msg.n, x: num(msg.x, -1, 1, 0), y: num(msg.y, -1, 1, 0), act: msg.a === 1 });
        if (pad.queue.length > QUEUE) pad.queue.shift();
      },
      leave(player) {
        const i = kidOf(player);
        if (i < 0) return;
        seats[i] = pads[i] = null;
        roster[i].bot = true;
        sim.setBot(i, true);
      },
      tick(t) {
        const due = Math.floor(Math.max(0, t) / STEP) - skipped - steps;
        if (due > MAX_STEPS) skipped += due - MAX_STEPS;
        pads.forEach((pad, i) => {
          if (!pad) return;
          const away = t - pad.heard > AWAY;
          if (away) { pad.queue.length = 0; pad.now = { n: pad.now.n, x: 0, y: 0, act: false }; pad.used = INPUT_STEPS; }
          sim.setBot(i, away);
        });
        for (let q = Math.min(due, MAX_STEPS); q > 0 && sim.state.phase !== 'over'; q--) {
          steps++;
          sim.step(STEP, pads.map((pad) => pad && input(pad)));
        }
        const at = t < 0 ? t : steps * STEP;
        room.broadcast({ t: 'snap', at: Math.round(at * 1000) / 1000, a: pads.map(ack), ...packState(sim.state), ev });
        ev = [];
      },
      over(t) { return sim.state.phase === 'over' || t > MAX_TIME; },
      result() {
        const kids = sim.state.kids.slice().sort((a, b) => b.wins - a.wins || a.total - b.total || a.id - b.id);
        return { winner: sim.state.champ, rows: kids.map((k) => ({ id: roster[k.id].id, name: roster[k.id].name, kid: k.id, bot: roster[k.id].bot, wins: k.wins, total: k.total })) };
      },
    };
  },
};
