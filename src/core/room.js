// A room: a lobby that fills, a countdown, the game, a result. The room knows nothing about any
// game; it drives a game module (see src/games/README in the project's README) through these hooks:
//
//   export default {
//     id: 'cho-bo-ve-que',
//     minPlayers: 1, maxPlayers: 8,
//     lobbySeconds: 15,          // from the first player's arrival to the start
//     hostStarts: true,          // optional: a private room has no clock, it waits for its host's 'go'
//     uniqueNames: true,         // optional: no two players of a room share a name, the nameless are 'Khách 1', …
//     countdownMs: 5000,         // from 'start' to the game's time 0
//     tickHz: 12,
//     profile(raw) → object      // a player's cleaned-up profile
//     create(room) → {           // one per room, made when the game starts
//       start() → object         // extra fields for the 'start' message
//       message(player, msg)     // a message the core does not know
//       leave(player)
//       tick(t) → void           // t: seconds of game time (negative during the countdown)
//       over(t) → boolean
//       result(t) → object       // fields for the 'result' message
//     }
//   }

import { uniqueName } from './protocol.js';

let nextRoom = 1;

export class Room {
  constructor(game, key, isPrivate, onClose, now = () => Date.now()) {
    this.game = game;
    this.key = key;
    this.private = isPrivate;
    this.name = `${game.id}#${nextRoom++}`;
    this.players = [];
    this.phase = 'lobby';            // lobby | playing | closed
    this.onClose = onClose;
    this.busy = () => false;         // is this private room's last round still being played? set by Rooms
    this.now = now;
    this.startsAt = 0;               // lobby: when the game starts (ms)
    this.zero = 0;                   // playing: the server clock at game time 0 (ms)
    this.play = null;
    this.timer = null;
  }

  get open() { return this.phase === 'lobby' && this.players.length < this.game.maxPlayers; }

  /** No clock in the lobby: only the host starts the game. */
  get waits() { return this.private && Boolean(this.game.hostStarts); }

  /** Whoever hosted this room's last round, else the one who has been here longest. */
  get host() { return this.players.find((p) => p.hosts === this.key) || this.players[0]; }

  /** Game time in seconds. */
  time() { return (this.now() - this.zero) / 1000; }

  add(player) {
    if (!this.open) return false;
    player.room = this;
    this.players.push(player);
    this.rename(player);
    if (this.players.length === 1) {
      this.startsAt = this.waits ? Infinity : this.now() + this.game.lobbySeconds * 1000;
      this.timer = setInterval(() => this.lobbyTick(), 250);
    }
    if (this.players.length >= this.game.maxPlayers && !this.waits) this.startsAt = Math.min(this.startsAt, this.now() + 3000);
    this.sendLobby();
    return true;
  }

  /** A player who joins the lobby they are already in only changes their name or profile. */
  update(player, key, name, profile) {
    if (this.phase !== 'lobby' || this.key !== key) return false;
    player.name = name;
    player.profile = profile;
    this.rename(player);
    this.sendLobby();
    return true;
  }

  rename(player) {
    if (this.game.uniqueNames) player.name = uniqueName(player.name, this.players.filter((p) => p !== player).map((p) => p.name));
  }

  remove(player) {
    const i = this.players.indexOf(player);
    if (i < 0) return;
    this.players.splice(i, 1);
    player.room = null;
    if (this.phase === 'playing') {
      this.play.leave?.(player);
      this.broadcast({ t: 'left', id: player.id });
    }
    if (!this.players.length) this.close();
    else if (this.phase === 'lobby') this.sendLobby();
  }

  /** A player asks to start now. */
  go(player) {
    if (this.waits && player !== this.host) return;
    if (this.phase === 'lobby' && this.players.length >= this.game.minPlayers) this.startsAt = Math.min(this.startsAt, this.now());
  }

  lobbyTick() {
    if (this.phase !== 'lobby') return;
    if (this.now() < this.startsAt) return;
    if (this.players.length < this.game.minPlayers) { this.startsAt = this.waits ? Infinity : this.now() + this.game.lobbySeconds * 1000; this.sendLobby(); return; }
    this.begin();
  }

  begin() {
    clearInterval(this.timer);
    if (this.private) this.host.hosts = this.key;      // still the host when the friends come back for another round
    this.phase = 'playing';
    this.zero = this.now() + this.game.countdownMs;
    this.play = this.game.create(this);
    const extra = this.play.start?.() || {};
    const players = this.roster();
    for (const p of this.players) p.send({ t: 'start', at: this.zero, players, you: p.id, ...extra });
    this.timer = setInterval(() => this.tick(), 1000 / this.game.tickHz);
  }

  tick() {
    if (this.phase !== 'playing') return;
    const t = this.time();
    try {
      this.play.tick?.(t);
      if (this.play.over(t)) this.finish(t);
    } catch (error) {
      console.error(`[${this.name}] game error`, error);
      this.broadcast({ t: 'error', code: 'game', message: 'Phòng gặp lỗi, vui lòng vào lại.' });
      this.close();
    }
  }

  finish(t) {
    this.broadcast({ t: 'result', ...this.play.result(t) });
    this.close();
  }

  close() {
    if (this.phase === 'closed') return;
    this.phase = 'closed';
    clearInterval(this.timer);
    for (const p of this.players) p.room = null;
    this.players = [];
    this.onClose(this);
  }

  message(player, msg) {
    if (this.phase === 'playing') this.play.message?.(player, msg);
  }

  roster() { return this.players.map((p) => ({ id: p.id, name: p.name, profile: p.profile })); }

  sendLobby() {
    this.broadcast({ t: 'lobby', room: this.key, private: this.private, players: this.roster(), host: this.host.id, busy: this.busy(), in: this.startsAt === Infinity ? null : Math.max(0, Math.ceil((this.startsAt - this.now()) / 1000)), max: this.game.maxPlayers });
  }

  broadcast(msg, except = null) {
    const text = JSON.stringify(msg);
    for (const p of this.players) if (p !== except) p.sendText(text);
  }
}

/** Every room of every game, and the matchmaking. */
export class Rooms {
  constructor(games, { maxRooms = 200, now } = {}) {
    this.games = games;
    this.maxRooms = maxRooms;
    this.now = now;
    this.rooms = new Set();
  }

  /** Puts the player in a lobby: the private room `key` names, or any open public room. */
  join(player, game, key) {
    let room = null;
    for (const r of this.rooms) {
      if (r.game !== game || !r.open) continue;
      if (key ? r.private && r.key === key : !r.private) { room = r; break; }
    }
    if (!room) {
      // A private room that is already racing: its link now opens the next round's lobby.
      if (this.rooms.size >= this.maxRooms) return null;
      room = new Room(game, key, Boolean(key), (closed) => this.closed(closed), this.now);
      if (key) room.busy = () => [...this.rooms].some((r) => r.game === game && r.key === key && r.phase === 'playing');
      this.rooms.add(room);
    }
    return room.add(player) ? room : null;
  }

  /** Forgets a closed room, and tells the friends waiting for its round to end. */
  closed(room) {
    this.rooms.delete(room);
    if (room.private) for (const r of this.rooms) if (r.game === room.game && r.key === room.key && r.phase === 'lobby') r.sendLobby();
  }

  stats() {
    let players = 0;
    for (const r of this.rooms) players += r.players.length;
    return { rooms: this.rooms.size, players };
  }

  closeAll() { for (const r of [...this.rooms]) r.close(); }
}
