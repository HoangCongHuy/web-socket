const lap = 900, finish = lap * 3;
const clamp = (x, limit) => Math.max(-limit, Math.min(limit, x));
const gates = Array.from({ length: 12 }, (_, i) => ({
  d: 55 + i * 75, x: [-.6, .55, 0, -.5, .65][i % 5], mud: i % 3 === 1,
}));

export default {
  id: 'sky-sprint', minPlayers: 1, maxPlayers: 6, lobbySeconds: 20, countdownMs: 3000, tickHz: 30,
  profile: () => ({}),
  create(room) {
    const racers = room.roster();
    const humans = racers.length;
    while (racers.length < 6) racers.push({ id: -racers.length, name: ['','Mây','Bắp','Gió','Mít','Sấm'][racers.length] });
    racers.forEach((p,i) => Object.assign(p, {
      color:i, x:(i%3-1)*.55, d:i < 3 ? 0 : -6, v:0, boost:0, charge:0, time:null,
    }));
    const inputs = new Map();
    let last = 0;
    return {
      start: () => ({ gates, lap }),
      message({id}, m) {
        if (m.t === 'drive') inputs.set(id, {
          turn: [-1,1].includes(m.turn) ? m.turn : 0, drift:m.drift === true,
        });
      },
      leave({id}) {
        inputs.delete(id);
        const i = racers.findIndex(p => p.id === id);
        if (i >= 0) racers.splice(i,1);
      },
      tick(t) {
        const dt = Math.max(0, Math.min(.1,t-last));
        last = Math.max(0,t);
        for (const p of racers) {
          if (!dt || p.time !== null) continue;
          const bot = p.color >= humans;
          const input = inputs.get(p.id);
          const curve = Math.sin(p.d * Math.PI / 150);
          const turn = bot ? clamp(Math.sin(t+p.color)*.6-p.x*2,1) : input?.turn || 0;
          const sliding = input?.drift && turn && Math.abs(curve) > .4;
          if (sliding) p.charge = Math.min(1,p.charge+dt);
          else {
            if (p.charge >= .48) p.boost = Math.max(p.boost,p.charge*1.6);
            p.charge = 0;
          }
          p.x = clamp(p.x + dt*(turn*(sliding ? .85 : 1.35)-curve*.48*p.v/50),1.18);
          p.boost = Math.max(0,p.boost-dt);
          const target = Math.abs(p.x)>1 ? 23 : p.boost ? 76 : bot ? 43+p.color : 50;
          p.v += clamp(target-p.v,dt*30);
          const next = p.d + p.v*dt;
          for (const g of gates) {
            const at = Math.floor(p.d/lap)*lap+g.d;
            if (p.d < at && next >= at && Math.abs(g.x-p.x)<.24) {
              if (g.mud) { p.v *= .35; p.boost = 0; }
              else p.boost = 2;
            }
          }
          if (next >= finish) p.time = t-(next-finish)/p.v;
          p.d = Math.min(next,finish);
        }
        room.broadcast({t:'race', racers, seconds:t});
      },
      over: t => t >= 100 || racers.every(p => p.color >= humans || p.time !== null),
      result: () => ({ racers: racers.sort((a,b) => b.d-a.d || a.time-b.time) }),
    };
  },
};
