// The race's track, from a copy of the track.json the browser reads, sampled the same way (see
// buildTrack in the website's public/games/cho-bo-ve-que.js): a uniform Catmull-Rom spline through `points`,
// 32 steps a segment, resampled every metre.

export function buildTrack(def) {
  const pts = def.points, P = [pts[0], ...pts, pts[pts.length - 1]];
  const dense = [];
  for (let i = 1; i < P.length - 2; i++) {
    const [a, b, c, d] = [P[i - 1], P[i], P[i + 1], P[i + 2]];
    for (let k = 0; k < 32; k++) {
      const t = k / 32, t2 = t * t, t3 = t2 * t;
      const f = (p0, p1, p2, p3) => 0.5 * (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (3 * p1 - p0 - 3 * p2 + p3) * t3);
      dense.push([f(a[0], b[0], c[0], d[0]), f(a[1], b[1], c[1], d[1])]);
    }
  }
  dense.push(pts[pts.length - 1]);
  const cum = [0];
  for (let i = 1; i < dense.length; i++) cum.push(cum[i - 1] + Math.hypot(dense[i][0] - dense[i - 1][0], dense[i][1] - dense[i - 1][1]));
  const n = Math.floor(cum[cum.length - 1]) + 1;
  const X = new Float32Array(n), Z = new Float32Array(n);
  for (let s = 0, j = 0; s < n; s++) {
    while (j < dense.length - 2 && cum[j + 1] < s) j++;
    const u = Math.min(1, Math.max(0, (s - cum[j]) / ((cum[j + 1] - cum[j]) || 1)));
    X[s] = dense[j][0] + (dense[j + 1][0] - dense[j][0]) * u;
    Z[s] = dense[j][1] + (dense[j + 1][1] - dense[j][1]) * u;
  }
  const nearest = (x, z) => {
    let best = 0, bestD = Infinity;
    for (let i = 0; i < n; i++) { const dd = (X[i] - x) ** 2 + (Z[i] - z) ** 2; if (dd < bestD) { bestD = dd; best = i; } }
    return best;
  };
  // The stretch of road each shortcut cuts out: as far as its boxes reach, or from where its line
  // leaves the road to where it rejoins. A light inside one can be passed without a fine.
  const spans = (def.shortcuts || []).map((sc) => {
    const ends = (sc.zones || []).flatMap((zone) => zone.s);
    if (sc.path?.length) ends.push(nearest(...sc.path[0]), nearest(...sc.path[sc.path.length - 1]));
    return [Math.min(...ends), Math.max(...ends)];
  });
  const lights = def.lights.map((l) => ({
    s: l.s, name: l.name, green: l.green, yellow: l.yellow, red: l.red, cycle: l.green + l.yellow + l.red,
    bypass: spans.some(([lo, hi]) => l.s > lo && l.s < hi),
  }));
  return { n, X, Z, lights, finish: def.finish, start: def.start.s, grid: def.start.grid, fine: def.fine, heart: def.heart };
}

/** The light's colour at race time t, as lightState in the browser. */
export function lightColor(light, offset, t) {
  const p = (((t + offset) % light.cycle) + light.cycle) % light.cycle;
  return p < light.green ? 'green' : p < light.green + light.yellow ? 'yellow' : 'red';
}
