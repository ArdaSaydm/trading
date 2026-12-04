window.SV = window.SV || {};

SV.scen = (() => {
  const STATS = {
    short: {
      strong: { with: { n: 1606, p50: 0.54, p100: 0.28, p200: 0.15, usd: 7, tr: 0.51, te: 0.59 }, against: { n: 2352, p50: 0.45, p100: 0.22, p200: 0.09, usd: -6, tr: 0.43, te: 0.46 } },
      base: { with: { n: 4040, p50: 0.52, p100: 0.28, p200: 0.14, usd: 4, tr: 0.51, te: 0.54 }, against: { n: 9604, p50: 0.47, p100: 0.23, p200: 0.12, usd: -3, tr: 0.47, te: 0.47 } }
    },
    long: {
      strong: { with: { n: 2494, p50: 0.53, p100: 0.29, p200: 0.16, usd: 8, tr: 0.57, te: 0.49 }, against: { n: 1813, p50: 0.46, p100: 0.23, p200: 0.11, usd: -3, tr: 0.48, te: 0.44 } },
      base: { with: { n: 10484, p50: 0.5, p100: 0.26, p200: 0.14, usd: 2, tr: 0.51, te: 0.5 }, against: { n: 4271, p50: 0.46, p100: 0.22, p200: 0.1, usd: -4, tr: 0.47, te: 0.44 } }
    },
    rand50: 0.5,
    market: { early: { with: 0.6, against: 0.39 }, late: { with: 0.48, against: 0.4 }, flips: 3, old: 9 }
  };
  const MIN_WIN = 0.58, MIN_N = 100, MIN_SPLIT = 0.55;
  const cache = new Map();
  const LV = [0.05, 0.1, 0.2], STOP = 0.05;
  const STEPS = { '5m': 300, '15m': 900, '1h': 3600, '4h': 14400, '1d': 86400, '1w': 604800, '1M': 2629800 };
  let btcM = null;

  let btcD = null;
  function setMarket(M) { btcM = M && M.length ? M : null; }
  function setBtcDaily(D) { btcD = D && D.length ? D : null; }
  function btcBull(t) {
    const D = btcD;
    if (!D) return null;
    let k = D.length - 1;
    while (k >= 0 && D[k].t + 86400 > t) k--;
    if (k < 200) return null;
    let s = 0;
    for (let j = k - 199; j <= k; j++) s += D[j].c;
    return D[k].c > s / 200 && D[k].c > D[k - 28].c;
  }

  function regime(t) {
    const M = btcM;
    if (!M) return null;
    let k = M.length - 1;
    while (k >= 0 && M[k].t > t) k--;
    const c = k - 1;
    if (c < 12) return null;
    const avg = (j, last) => { let s = last != null ? last : M[j].c; for (let q = j - 9; q < j; q++) s += M[q].c; return s / 10; };
    let dir = 0, since = 0;
    for (let j = 11; j <= c; j++) {
      const s = avg(j), s2 = avg(j - 2), a = M[j].c > s ? 1 : -1, b = s > s2 ? 1 : -1, nd = a === b ? a : dir || a;
      since = nd === dir ? since + 1 : 1; dir = nd;
    }
    const sm = avg(c), sm2 = avg(c - 2);
    const out = { dir, close: M[c].c, sma: sm, dist: (M[c].c - sm) / sm, slope: (sm - sm2) / sm2, side: M[c].c > sm ? 1 : -1, since, month: M[c].t };
    if (k > c) {
      const ns = avg(k, M[k].c), ns2 = avg(k - 2), a = M[k].c > ns ? 1 : -1, b = ns > ns2 ? 1 : -1;
      out.next = { dir: a === b ? a : dir, price: M[k].c, sma: ns, side: a };
    }
    return out;
  }

  function zonesAt(htf, t, price, id) {
    const out = [];
    for (const tf of ['1M', '1w']) {
      const H = htf[tf];
      if (!H || H.length < 4) continue;
      let k = H.length - 1;
      while (k >= 0 && H[k].t > t) k--;
      if (k < 1) continue;
      const key = (id || '') + tf + k + ':' + H[k - 1].t;
      if (!cache.has(key)) { if (cache.size > 300) cache.clear(); cache.set(key, SV.zones.build(H.slice(0, k), tf, t, price)); }
      out.push(...cache.get(key));
    }
    return out;
  }

  function pick(zs, t, pc, a) {
    const list = [];
    for (const z of zs) { const v = z.f(t); if (isFinite(v) && v > 0 && Math.abs(v - pc) / pc <= 0.25) list.push({ name: z.name, tf: z.tf, kind: z.kind, v }); }
    if (!list.length) return { R1: null, S1: null };
    const cl = SV.zones.clusters(list, pc);
    for (const c of cl) c.trends = c.items.filter(x => x.kind === 'trend' || x.kind === 'arc').length;
    return {
      R1: cl.filter(c => c.lo > pc + 0.2 * a).sort((x, y) => x.lo - y.lo)[0] || null,
      S1: cl.filter(c => c.hi < pc - 0.2 * a).sort((x, y) => y.hi - x.hi)[0] || null
    };
  }

  function checks(dir, zone, close, s200, t) {
    const list = [{ ok: zone.items.some(x => x.kind === 'trend'), text: 'Bölgede aylık ya da haftalık trend çizgisi (3 temaslı)' }];
    const strong = list[0].ok, rg = regime(t), aligned = !!rg && rg.dir === dir;
    list.push({ ok: aligned, market: true, text: rg ? `Piyasa yönüyle aynı (BTC aylık: ${rg.dir > 0 ? 'boğa' : 'ayı'})` : 'Piyasa yönü bilinmiyor (BTC aylık veri yok)' });
    return { list, strong, aligned };
  }
  const statsFor = (key, ck) => STATS[key][ck.strong ? 'strong' : 'base'][ck.aligned ? 'with' : 'against'];

  function touched(dir, b, zone) {
    return dir < 0 ? b.h >= zone.lo : b.l <= zone.hi;
  }

  function plan(dir, entry) {
    if (!(entry > 0)) return null;
    return { dir, entry, stop: entry * (1 - dir * STOP), lv: LV.map(x => entry * (1 + dir * x)) };
  }

  function eventAt(bars, ctx, htf, i, id) {
    const b = bars[i], pc = bars[i - 1].c, a = ctx.atr[i - 1];
    if (!a) return [];
    const zs = zonesAt(htf, b.t, b.o, id), { R1, S1 } = pick(zs, b.t, pc, a), out = [];
    for (const dir of [-1, 1]) {
      const zone = dir < 0 ? R1 : S1, opp = dir < 0 ? S1 : R1;
      if (!zone || !touched(dir, b, zone)) continue;
      const ck = checks(dir, zone, b.c, ctx.s200[i], b.t), edge = dir < 0 ? zone.lo : zone.hi;
      const p = plan(dir, dir < 0 ? Math.max(edge, b.o) : Math.min(edge, b.o));
      if (p) out.push({ i, dir, zone, strong: ck.strong, aligned: ck.aligned, checks: ck.list, plan: p, lim: true, late: false });
    }
    return out;
  }

  function follow(bars, ev, upto) {
    const p = ev.plan, d = p.dir;
    let k = 0, pnl = 0, size = 1, st = p.stop;
    if (ev.lim && (d < 0 ? bars[ev.i].h >= st : bars[ev.i].l <= st)) return { k: 'stop', tier: 0, pnl: -STOP, at: ev.i, done: ev.i <= upto };
    for (let m = ev.i + 1; m <= upto; m++) {
      const b = bars[m];
      if (d < 0 ? b.h >= st : b.l <= st) { pnl += size * d * (st - p.entry) / p.entry; return { k: k ? 'be' : 'stop', tier: k, pnl, at: m, done: true }; }
      while (k < 3 && (d < 0 ? b.l <= p.lv[k] : b.h >= p.lv[k])) { const part = k < 2 ? 1 / 3 : size; pnl += part * LV[k]; size -= part; k++; if (k === 1) st = p.entry; }
      if (k === 3) return { k: 'full', tier: 3, pnl, at: m, done: true };
    }
    return { k: 'open', tier: k, pnl: pnl + size * d * (bars[upto].c - p.entry) / p.entry, done: false };
  }

  function history(bars, ctx, htf, closedN, interval, id) {
    const H = Math.round(30 * 86400 / (STEPS[interval] || 14400)), mk = () => ({ n: 0, t: [0, 0, 0, 0], usd: 0 });
    const res = { short: { strong: mk(), base: mk() }, long: { strong: mk(), base: mk() } }, last = { 1: -1e9, '-1': -1e9 };
    for (let i = 260; i < closedN; i++) {
      if (i + H >= closedN) break;
      for (const ev of eventAt(bars, ctx, htf, i, id)) {
        if (i - last[ev.dir] < 6) continue;
        last[ev.dir] = i;
        if (ev.late) continue;
        const o = follow(bars, ev, i + H), g = res[ev.dir < 0 ? 'short' : 'long'][ev.strong ? 'strong' : 'base'];
        g.n++; g.t[o.tier]++; g.usd += o.pnl * 1000;
      }
    }
    return res;
  }

  const TESTED = ['1h', '4h', '1d'];
  function live(bars, ctx, htf, closedN, id, interval) {
    const n = bars.length, cur = bars[n - 1], c = closedN - 1;
    if (c < 30 || !ctx.atr[c]) return null;
    const a = ctx.atr[c], price = cur.c;
    const out = { atr: a, price };
    const zsNow = zonesAt(htf, cur.t, cur.o, id), pcNow = cur.c;
    const now = pick(zsNow, cur.t, pcNow, a);
    out.R1 = now.R1; out.S1 = now.S1;
    const trig = { 1: null, '-1': null };
    for (let j = n - 1; j >= Math.max(31, c - 2); j--) for (const ev of eventAt(bars, ctx, htf, j, id)) if (!trig[ev.dir]) trig[ev.dir] = ev;
    for (const dir of [-1, 1]) {
      const key = dir < 0 ? 'short' : 'long', ev = trig[dir];
      if (ev) {
        const f = follow(bars, ev, n - 1);
        out[key] = { ...ev, state: f.done ? f.k : 'triggered', tier: f.tier, ago: Math.max(0, c - ev.i), live: ev.i > c, stats: STATS[key][ev.strong ? 'strong' : 'base'][ev.aligned ? 'with' : 'against'] };
        if (!f.done) continue;
      }
      const zone = dir < 0 ? now.R1 : now.S1, opp = dir < 0 ? now.S1 : now.R1;
      if (!zone) { if (!out[key]) out[key] = null; continue; }
      const edge = dir < 0 ? zone.lo : zone.hi, distA = (dir < 0 ? edge - price : price - edge) / a, distP = Math.abs(edge - price) / price;
      const state = distP <= 0.012 || (distA <= 1.5 && distP <= 0.05) ? 'near' : 'wait';
      const ck = checks(dir, zone, price, ctx.s200[c], cur.t);
      const p = plan(dir, edge);
      const prev = out[key];
      out[key] = { dir, zone, state, distA: Math.max(0, distA), distP, strong: ck.strong, aligned: ck.aligned, checks: ck.list, plan: p, stats: statsFor(key, ck), done: prev && prev.state !== 'triggered' ? prev : null };
    }
    out.tested = TESTED.includes(interval);
    for (const key of ['short', 'long']) if (out[key]) out[key].tested = out.tested;
    return out;
  }

  const PST = {
    fwedgeL: { n: 398, p50: 0.55, p100: 0.29, p200: 0.17, usd: 8, a: 0.52, b: 0.58, h4: 0.53, d1: 0.68, h4n: 335, d1n: 63 },
    fchanL: { n: 269, p50: 0.57, p100: 0.32, p200: 0.18, usd: 11, a: 0.62, b: 0.5, h4: 0.56, d1: 0.58, h4n: 233, d1n: 36 },
    descL: { n: 92, p50: 0.5, p100: 0.28, p200: 0.17, usd: 4, a: 0.5, b: 0.5, h4: 0.47, d1: 0.64, h4n: 78, d1n: 14 },
    rwedgeS: { n: 252, p50: 0.6, p100: 0.3, p200: 0.16, usd: 11, a: 0.58, b: 0.62, h4: 0.59, d1: 0.68, h4n: 230, d1n: 22 },
    rchanS: { n: 229, p50: 0.48, p100: 0.22, p200: 0.1, usd: -3, a: 0.55, b: 0.43, h4: 0.47, d1: 0.56, h4n: 197, d1n: 32 },
    fwedgeS: { n: 80, p50: 0.63, p100: 0.3, p200: 0.13, usd: 10, a: 0.56, b: 0.67, h4: 0.64, d1: 0.5, h4n: 72, d1n: 8 },
    ascS: { n: 78, p50: 0.65, p100: 0.38, p200: 0.19, usd: 20, a: 0.66, b: 0.65, h4: 0.64, d1: 0.75, h4n: 66, d1n: 12 }
  };
  const PAT_TF = ['4h', '1d'], PAT_RAND = 0.49, PAT_ALL = 0.51;
  const score = st => st ? (st.p50 * st.n + 0.5 * 50) / (st.n + 50) : -1;
  const lineAt = (l, j) => l.lg ? Math.exp(Math.log(l.a.p) + (Math.log(l.b.p) - Math.log(l.a.p)) * (j - l.a.i) / ((l.b.i - l.a.i) || 1)) : l.a.p + (l.b.p - l.a.p) * (j - l.a.i) / ((l.b.i - l.a.i) || 1);

  function patLive(list, bars, ctx, closedN, interval) {
    if (!PAT_TF.includes(interval) || !list) return [];
    const n = bars.length, c = closedN - 1, a = ctx.atr[c], price = bars[n - 1].c, out = [];
    if (!a) return out;
    for (const p of list) {
      for (const dir of [1, -1]) {
        const st0 = PST[p.type + (dir > 0 ? 'L' : 'S')], d1 = interval === '1d';
        const st = st0 && { ...st0, p50: d1 ? st0.d1 : st0.h4, n: d1 ? st0.d1n : st0.h4n };
        if (!st || st.p50 <= 0.5) continue;
        const line = p.lines.find(l => l.role === (dir > 0 ? 'top' : 'bot'));
        if (!line) continue;
        const base = { kind: 'pat', type: p.type, name: p.name, dir, stats: st, score: score(st), tested: true, aligned: (() => { const rg = regime(bars[n - 1].t); return rg ? rg.dir === dir : null; })() };
        if (p.brk != null) {
          if ((p.bull ? 1 : -1) !== dir) continue;
          if (p.brk > c) { const lv = lineAt(line, p.brk) + dir * 0.25 * a; out.push({ ...base, state: 'trying', level: lv, plan: plan(dir, lv) }); continue; }
          const ago = c - p.brk;
          if (ago > 5) continue;
          const ev = { i: p.brk, plan: plan(dir, bars[p.brk].c) }, f = follow(bars, ev, n - 1);
          out.push({ ...base, state: f.done ? f.k : 'triggered', tier: f.tier, ago, level: lineAt(line, p.brk) + dir * 0.25 * a, plan: ev.plan });
          continue;
        }
        if (p.status !== 'forming' || !p.active) continue;
        const lv = lineAt(line, n - 1) + dir * 0.25 * a, distA = dir * (lv - price) / a, distP = Math.abs(lv - price) / price;
        if (distA < 0) { out.push({ ...base, state: 'trying', level: lv, plan: plan(dir, lv) }); continue; }
        out.push({ ...base, state: distA <= 1.5 ? 'near' : 'wait', distA, distP, level: lv, plan: plan(dir, lv) });
      }
    }
    return out.sort((x, y) => y.score - x.score);
  }

  const TST = {
    d1L: { n: 3574, p50: 0.56, p100: 0.3, p200: 0.17, usd: 9, tr: 0.57, te: 0.54, h1: 0.55, h4: 0.56 },
    d1S: { n: 2350, p50: 0.58, p100: 0.36, p200: 0.19, usd: 14, tr: 0.58, te: 0.57, h1: 0.58, h4: 0.57 },
    w1S: { n: 222, p50: 0.54, p100: 0.35, p200: 0.18, usd: 11, tr: 0.53, te: 0.56 }
  };
  const tcache = new Map();
  function trendLines(D, htf, t, price, interval, id) {
    const out = [], keys = new Set();
    const add = (z, src) => {
      if (z.kind !== 'trend') return;
      const k = z.tf + z.name + Math.round(z.f(1.6e9) * 1e4);
      if (keys.has(k)) return;
      keys.add(k); out.push({ ...z, key: k, src });
    };
    if (D && D.length > 60 && (interval === '1h' || interval === '4h')) {
      for (const back of [0, 2]) {
        const m = D.length - back, ck = (id || '') + 'd' + m + ':' + D[m - 1].t;
        if (!tcache.has(ck)) { if (tcache.size > 60) tcache.clear(); tcache.set(ck, SV.zones.build(D.slice(Math.max(0, m - 500), m), '1d', t, price)); }
        for (const z of tcache.get(ck)) add(z, 'd1');
      }
    }
    for (const z of zonesAt(htf, t, price, id)) if (z.tf === '1w' && /yükselen/.test(z.name)) add(z, 'w1');
    return out;
  }

  function trendLive(bars, ctx, htf, D, closedN, interval, id) {
    if (!TESTED.includes(interval)) return [];
    const n = bars.length, c = closedN - 1, a = ctx.atr[c], price = bars[n - 1].c, out = [];
    if (!a || c < 30) return out;
    const rg = regime(bars[n - 1].t);
    for (const z of trendLines(D, htf, bars[n - 1].t, bars[n - 1].o, interval, id)) {
      const dir = /düşen/.test(z.name) ? 1 : -1;
      if (z.src === 'w1' && !(rg && rg.dir < 0)) continue;
      const st = z.src === 'd1' ? (dir > 0 ? TST.d1L : TST.d1S) : TST.w1S;
      const base = { kind: 'trend', name: `${z.name} kırılımı`, line: z.name, touches: z.touches, dir, stats: st, score: score(st), tested: true, aligned: rg ? rg.dir === dir : null };
      let hit = null;
      for (let j = Math.max(1, c - 5); j < n; j++) {
        const v = z.f(bars[j].t), vp = z.f(bars[j - 1].t), aj = ctx.atr[j - 1] || a;
        if (!(v > 0) || !(vp > 0)) continue;
        const pc = bars[j - 1].c, cl = bars[j].c;
        if (dir > 0 ? pc <= vp && cl > v + 0.25 * aj : pc >= vp && cl < v - 0.25 * aj) hit = { j, v, aj };
      }
      if (hit && hit.j > c) { out.push({ ...base, state: 'trying', level: hit.v + dir * 0.25 * hit.aj, plan: plan(dir, hit.v + dir * 0.25 * hit.aj) }); continue; }
      if (hit) {
        const ev = { i: hit.j, plan: plan(dir, bars[hit.j].c) }, f = follow(bars, ev, n - 1);
        out.push({ ...base, state: f.done ? f.k : 'triggered', tier: f.tier, ago: c - hit.j, level: hit.v + dir * 0.25 * hit.aj, plan: ev.plan });
        continue;
      }
      const v = z.f(bars[n - 1].t);
      if (!(v > 0)) continue;
      const lv = v + dir * 0.25 * a, distA = dir * (lv - price) / a, distP = Math.abs(lv - price) / price;
      if (distA < 0 || distA > 4) continue;
      out.push({ ...base, state: distA <= 1.5 ? 'near' : 'wait', distA, distP, level: lv, plan: plan(dir, lv) });
    }
    const best = {};
    const pend = x => x.state === 'near' || x.state === 'wait';
    for (const x of out) if (pend(x) && (!best[x.dir] || x.distA < best[x.dir].distA)) best[x.dir] = x;
    return out.filter(x => !pend(x) || best[x.dir] === x).sort((x, y) => y.score - x.score);
  }

  const RST = {
    '1d': { n: 638, p50: 0.56, p100: null, p200: null, usd: null, tr: 0.58, te: 0.55 },
    '4h': { n: 606, p50: 0.56, p100: null, p200: null, usd: null, tr: 0.6, te: 0.54 }
  };
  const rmem = new Map();
  function brokenFalling(D, id) {
    const n = D.length;
    if (n < 270) return [];
    const ck = (id || '') + n + ':' + D[n - 1].t;
    if (rmem.has(ck)) return rmem.get(ck);
    const A = SV.ind.atr(D), mem = new Map(), DAY = 86400;
    for (let k = Math.max(260, n - 160); k <= n; k++) {
      const d = D[k - 1], T = d.t + DAY, ad = A[k - 1] || 0, intact = new Set();
      for (const z of SV.analysis.htfTrends(D.slice(Math.max(0, k - 2000), k), 5, 0.08, T, d.c, 45)) {
        if (z.dir > 0) continue;
        const key = Math.round(z.at(1.6e9) * 1e4) + ':' + z.t1;
        intact.add(key);
        const m = mem.get(key);
        if (!m) mem.set(key, { at: z.at, seen: T, brk: 0 }); else if (!m.brk) m.seen = T;
      }
      for (const [key, m] of mem) {
        const v = m.at(d.t);
        if (!(v > 0)) continue;
        if (!m.brk) {
          if (T - m.seen > 60 * DAY) { mem.delete(key); continue; }
          if (!intact.has(key) && d.c > v + 0.25 * ad) m.brk = T;
        } else if (T - m.brk > 90 * DAY || d.c < v - 0.25 * ad) mem.delete(key);
      }
    }
    const out = [...mem.values()].filter(m => m.brk);
    if (rmem.size > 60) rmem.clear();
    rmem.set(ck, out);
    return out;
  }
  function retestLive(bars, ctx, D, closedN, interval, id) {
    const st = RST[interval];
    if (!st || !D || D.length < 270) return [];
    const n = bars.length, c = closedN - 1, a = ctx.atr[c], price = bars[n - 1].c, out = [];
    if (!a || c < 30 || btcBull(bars[n - 1].t) !== true) return out;
    const base = { kind: 'retest', name: 'Kırılan günlük düşen trend · geri test', line: 'Kırılmış günlük düşen trend', dir: 1, stats: st, score: score(st), tested: true, aligned: true };
    for (const m of brokenFalling(D, id)) {
      let hit = null;
      for (let j = Math.max(1, c - 5); j < n; j++) {
        const aj = ctx.atr[j - 1] || a, lim = m.at(bars[j].t) + 0.2 * aj, pc = bars[j - 1].c;
        if (!(lim > 0) || !(pc > lim) || pc / lim - 1 > 0.1) continue;
        if (bars[j].l <= lim) { hit = { j, e: Math.min(lim, bars[j].o) }; break; }
      }
      if (hit) {
        const ev = { i: hit.j, plan: plan(1, hit.e), lim: true }, f = follow(bars, ev, n - 1);
        if (!f.done || c - hit.j <= 5) out.push({ ...base, state: f.done ? f.k : 'triggered', tier: f.tier, ago: Math.max(0, c - hit.j), level: hit.e, plan: ev.plan });
        continue;
      }
      const lv = m.at(bars[n - 1].t) + 0.2 * a;
      if (!(lv > 0) || price <= lv || price / lv - 1 > 0.1) continue;
      const distA = (price - lv) / a, distP = (price - lv) / price;
      out.push({ ...base, state: distA <= 1.5 || distP <= 0.012 ? 'near' : 'wait', distA, distP, level: lv, plan: plan(1, lv) });
    }
    return out.sort((x, y) => (x.state === 'triggered' ? 0 : 1) - (y.state === 'triggered' ? 0 : 1) || (x.distP || 0) - (y.distP || 0)).slice(0, 1);
  }

  const strongSt = st => !!st && st.p50 >= MIN_WIN && st.n >= MIN_N && (st.tr == null || (st.tr >= MIN_SPLIT && st.te >= MIN_SPLIT));
  const good = s => !!s && s.tested && s.strong && s.aligned && strongSt(s.stats);

  return { STATS, MIN_WIN, LV, STOP, TESTED, PST, TST, trendLive, strongSt, PAT_TF, PAT_RAND, PAT_ALL, score, zonesAt, live, history, good, regime, setMarket, setBtcDaily, btcBull, retestLive, patLive };
})();
