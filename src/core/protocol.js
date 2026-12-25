// What crosses the socket, for every game. One JSON object a message, `t` names it.
//
// Client → server
//   { t: 'join', name, room?, profile? }   enter a lobby: `room` is a private room's key (from a shared link),
//                                          without it the player is matched into an open public room;
//                                          `profile` is the game's own (bike, colour, …)
//   { t: 'go' }                            start the room now instead of waiting out the lobby
//   { t: 'leave' }                         leave the room, keep the socket
//   { t: 'ping', c }                       clock sync; answered with { t: 'pong', c, now }
//   anything else                          handed to the game the room is playing
//
// Server → client
//   { t: 'welcome', id, game }             once, on connecting
//   { t: 'lobby', room, private, players: [{ id, name, profile }], host, busy, in }   `in` seconds until the start;
//                                          null: the room waits for `host` (a player's id) to send 'go';
//                                          `busy`: an earlier round of this private room is still being played
//   { t: 'start', at, players, you, ...game }   `at` is the server's clock (ms) when the game's time is 0
//   { t: 'left', id }
//   { t: 'result', ...game }               the room is over; join again for another round
//   { t: 'error', code, message }
//   anything else                          from the game

export const LIMITS = {
  messageBytes: 2048,
  messagesPerSecond: 60,
  nameLength: 12,
  roomKeyLength: 24,
};

/** A display name: whitespace collapsed, control characters dropped, cut to length. */
export function cleanName(value, fallback = 'Bạn') {
  if (typeof value !== 'string') return fallback;
  const text = [...value.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim()];
  return text.slice(0, LIMITS.nameLength).join('') || fallback;
}

export const GUEST = 'Khách';

/** `name`, numbered when somebody in `taken` already has it: 'huy' → 'huy 2'. A guest always gets a number. */
export function uniqueName(name, taken) {
  const used = new Set(taken.map((t) => t.toLowerCase())), guest = name === GUEST;
  if (!guest && !used.has(name.toLowerCase())) return name;
  for (let n = guest ? 1 : 2; ; n++) {
    const tail = ` ${n}`, text = [...name].slice(0, LIMITS.nameLength - tail.length).join('').trimEnd() + tail;
    if (!used.has(text.toLowerCase())) return text;
  }
}

/** A private room's key, or '' for a public room. */
export function cleanRoomKey(value) {
  if (typeof value !== 'string') return '';
  return value.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, LIMITS.roomKeyLength);
}

/** A finite number within [lo, hi], else `fallback`. */
export function num(value, lo, hi, fallback = null) {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(hi, Math.max(lo, value)) : fallback;
}
