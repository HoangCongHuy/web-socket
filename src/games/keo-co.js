// "Kéo co", the tug of war: Đội Đào against Đội Mai, pulling on the beat of the drum and throwing charms
// that have never heard of physics. The whole match is decided here: browsers only send taps.
//
// The rules live in keo-co/sim.js, a copy of the website's public/games/keo-co/sim.js (the browser runs
// the same file for a match against bots). The two must be the same file: `npm run sync-keo-co`.
//
// Client → server
//   join.profile = { team }          'a' (Đội Đào), 'b' (Đội Mai) or '' for either
//   { t: 'pull', at }                one tap; `at` is the game time (s) the player tapped at, by their
//                                    synced clock, so a slow network does not turn a good pull into a late one
//   { t: 'cast' }                    throw the charm, once it is charged
//   { t: 'emo', e }                  a face over the player's head (index into EMOTES)
// Server → client
//   start: { team: [{ id, name, team, bot, slot }] }     both sides, bots (negative ids) included
//   { t: 'snap', at, x, s, p, fx, ev }                    20 a second: see snapshot() in keo-co/sim.js
//   result: { winner, x, time, rows: [{ id, name, team, bot, pulls, perfect, best, casts, work, title }] }

import { num } from '../core/protocol.js';
import { RULES, EMOTES, createMatch, formTeams } from './keo-co/sim.js';

const EMOTE_EVERY = 1.2;       // seconds between two faces from one player

export default {
  id: 'keo-co',
  minPlayers: 1,                 // alone in the room: bots take the other places
  maxPlayers: RULES.teamMax * 2,
  lobbySeconds: 12,
  countdownMs: 4000,
  tickHz: 20,

  profile(raw) {
    const team = raw && typeof raw === 'object' ? raw.team : '';
    return { team: team === 'a' || team === 'b' ? team : '' };
  },

  create(room, random = Math.random) {
    const roster = formTeams(room.players.map((p) => ({ id: p.id, name: p.name, want: p.profile.team })), random);
    const match = createMatch(roster, random);
    const emoted = new Map();

    return {
      match,
      start() {
        return { team: roster.map(({ id, name, team, bot, slot }) => ({ id, name, team, bot, slot })) };
      },
      message(player, msg) {
        const t = room.time();
        if (msg.t === 'pull') match.pull(player.id, t, num(msg.at, -60, RULES.duration + 60, t));
        else if (msg.t === 'cast') match.cast(player.id, t);
        else if (msg.t === 'emo') {
          if (t - (emoted.get(player.id) ?? -Infinity) < EMOTE_EVERY || !Number.isInteger(msg.e) || msg.e < 0 || msg.e >= EMOTES.length) return;
          emoted.set(player.id, t);
          match.emote(player.id, msg.e);
        }
      },
      leave(player) { match.leave(player.id); },
      tick(t) {
        match.step(t);
        room.broadcast({ t: 'snap', ...match.snapshot() });
      },
      over(t) { return match.winner !== null || t > RULES.duration + 10; },
      result() { return match.result(); },
    };
  },
};
