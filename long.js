window.SV = window.SV || {};

SV.long = (() => {
  const ST = {
    zone: { name: 'Destek bölgesi limiti', tf: '1G', n: 316, p: [0.43, 0.36, 0.35], r: [0.35, 0.27, 0.25] },
    cs: { name: 'Ters eğimli formasyon kırılımı', tf: '1G', n: 90, p: [0.58, 0.44, 0.35], r: [0.33, 0.25, 0.21] },
    flag: { name: 'Boğa bayrağı / flama', tf: '4s', n: 208, p: [0.5, null, null], r: [0.38, null, null] },
    retest: { name: 'Düşen trend kırılımı + geri test', tf: '4s', n: 949, p: [0.47, 0.36, 0.26], r: [0.39, null, null] }
  };
  const CS = ['fwedge', 'fchan', 'desc'], FLAG = ['bflag', 'bpen'];
  const ORDER = { triggered: 0, near: 1, wait: 2 };
  const now = () => Date.now() / 1000;
  const closed = (H, step) => H && H.length && H[H.length - 1].t + step > now() ? H.slice(0, -1) : (H || []);
  const clampStop = (entry, s) => entry * (1 - Math.min(0.25, Math.max(0.05, 1 - s / entry)));
  const lineAt = (l, j) => l.lg ? Math.exp(Math.log(l.a.p) + (Math.log(l.b.p) - Math.log(l.a.p)) * (j - l.a.i) / ((l.b.i - l.a.i) || 1)) : l.a.p + (l.b.p - l.a.p) * (j - l.a.i) / ((l.b.i - l.a.i) || 1);
  const upper = p => p.lines.filter(l => l.role === 'top' || l.role === 'box').sort((x, y) => Math.max(y.a.p, y.b.p) - Math.max(x.a.p, x.b.p))[0];

  function objects(Wc, htf, t, price, id) {
    const out = [];
    for (const z of SV.scen.zonesAt(htf, t, price, id)) { const v = z.f(t); if (v > 0) out.push({ p: v, name: z.name }); }
    for (const c of SV.analysis.channel(Wc, 3, t, price)) out.push({ p: c.now, name: c.dir > 0 ? (c.brk ? 'Kırılan log destek' : 'Log destek') : 'Log direnç' });
    for (const k of SV.analysis.keyLines(Wc, 3, t, price)) out.push({ p: k.now / Math.exp(k.bw / 2), name: 'Uzun vadeli bant' });
    if (Wc.length >= 55) out.push({ p: Math.max(...Wc.slice(-55).map(b => b.h)), name: '55 hafta zirvesi' });
    return out;
  }

  function ladder(entry, objs, atrD, extra) {
    const min = entry * (1 + Math.max(0.05, atrD / entry));
    const up = [...objs, ...(extra || [])].filter(o => o.p >= min).sort((x, y) => x.p - y.p), out = [];
    for (const o of up) {
      const l = out[out.length - 1];
      if (l && o.p / l.p - 1 < 0.012) { if (!l.names.includes(o.name)) l.names.push(o.name); continue; }
      out.push({ p: o.p, names: [o.name] });
      if (out.length === 3) break;
    }
    return out;
  }

  function warnings(W, M, Wc, t, price) {
    const out = [];
    const rm = M && M.length > 15 ? SV.ind.rsi(M.map(b => b.c)).pop() : null, rw = W && W.length > 15 ? SV.ind.rsi(W.map(b => b.c)).pop() : null;
    if (rm >= 80 || rw >= 85) out.push({ k: 'hot', text: `Aşırı ısınma · aylık RSI ${Math.round(rm || 0)}, haftalık ${Math.round(rw || 0)}` });
    const ch = SV.analysis.channel(Wc, 3, t, price).find(c => c.dir > 0 && c.brk);
    const D55 = Wc.slice(-55), lo = Math.min(...D55.map(b => b.l)), hi = Math.max(...D55.map(b => b.h)), pos = hi > lo ? (price - lo) / (hi - lo) : 0.5;
    if (ch) out.push({ k: 'weak', text: 'Haftalık log destek kırık' });
    else if (pos < 0.1) out.push({ k: 'weak', text: '55 haftalık kanalın dibinde' });
    return out;
  }

  function sellMarks(W, M) {
    if (!W || !M || M.length < 16) return [];
    const mc = M.map(b => b.c), out = [];
    let j = 0, prev = 0;
    for (let i = 0; i < W.length; i++) {
      while (j + 1 < M.length && M[j + 1].t <= W[i].t) j++;
      if (M[j].t > W[i].t || j < 14) { prev = 0; continue; }
      const r = SV.ind.rsi([...mc.slice(0, j), W[i].c]).pop();
      if (r >= 80 && prev < 80) out.push({ t: W[i].t, p: W[i].h, rsi: r });
      prev = r;
    }
    return out;
  }

  function detect(o) {
    const t = now(), price = o.price, cards = [];
    const Wc = closed(o.w1, 604800), Dall = o.d1 || [];
    if (Dall.length < 210 || Wc.length < 60) return { cards, warn: [] };
    const Dc = closed(Dall, 86400), dctx = SV.analysis.indicators(Dall), nD = Dall.length, cD = Dc.length - 1;
    const atrD = dctx.atr[cD], s200 = dctx.s200[cD], s50 = dctx.s50[cD];
    if (!atrD) return { cards, warn: [] };
    const objs = objects(Wc, o.htf, t, price, o.id), warn = warnings(o.w1, o.m1, Wc, t, price);
    const add = (type, state, entry, stop, extra, more) => cards.push({ type, ...ST[type], state, entry, stop, targets: ladder(entry, objs, atrD, extra), warn, ...more });

    if (s200 && Dc[cD].c > s200) {
      const L = SV.scen.live(Dall, dctx, o.htf, Dc.length, 'L' + o.id, '1d'), z = L && L.long;
      if (z && z.plan && ORDER[z.state] != null && (z.state === 'triggered' || z.distP <= 0.15)) add('zone', z.state, z.plan.entry, z.plan.entry * 0.9, null, { what: z.zone.names.join(' + '), ago: z.ago, distP: z.distP, unit: 'gün' });
    }

    for (const p of SV.patterns.detect(Dall, dctx, { pivot: 5 }).patterns) {
      if (!CS.includes(p.type)) continue;
      const tg = p.target > 0 ? [{ p: p.target, name: 'Formasyon hedefi' }] : null;
      if (p.brk != null && p.bull === true && p.brk <= cD && cD - p.brk <= 5) { const e = Dall[p.brk].c; add('cs', 'triggered', e, e * 0.9, tg, { what: p.name, ago: cD - p.brk, unit: 'gün' }); continue; }
      if (p.status !== 'forming' || !p.active) continue;
      const l = upper(p);
      if (!l) continue;
      const lv = lineAt(l, nD - 1) + 0.25 * atrD, distP = (lv - price) / price;
      if (distP < 0 || distP > 0.15) continue;
      add('cs', distP <= Math.min(0.05, 1.5 * atrD / price) ? 'near' : 'wait', lv, lv * 0.9, tg, { what: p.name, distP, close: true });
    }

    const H = o.h4;
    if (H && H.length > 200) {
      const hctx = SV.analysis.indicators(H), nH = H.length, cH = closed(H, 14400).length - 1, aH = hctx.atr[cH];
      if (aH && s50 && s200 && s50 > s200) {
        for (const p of SV.patterns.detect(H, hctx, { pivot: 5 }).patterns) {
          if (!FLAG.includes(p.type)) continue;
          let low = Infinity;
          for (let k = Math.max(0, p.start); k <= Math.min(nH - 1, p.last); k++) low = Math.min(low, H[k].l);
          const tg = p.target > 0 ? [{ p: p.target, name: 'Formasyon hedefi' }] : null;
          if (p.brk != null && p.bull === true && p.brk <= cH && cH - p.brk <= 5) { const e = H[p.brk].c; add('flag', 'triggered', e, clampStop(e, low - 0.25 * aH), tg, { what: p.name, ago: cH - p.brk, unit: 'mum' }); continue; }
          if (p.status !== 'forming' || !p.active) continue;
          const l = upper(p);
          if (!l) continue;
          const lv = lineAt(l, nH - 1) + 0.25 * aH, distP = (lv - price) / price;
          if (distP < 0 || distP > 0.08) continue;
          add('flag', distP <= Math.min(0.03, 1.5 * aH / price) ? 'near' : 'wait', lv, clampStop(lv, low - 0.25 * aH), tg, { what: p.name, distP, close: true });
        }
      }
      if (aH) {
        const lines = SV.zones.build(Dc.slice(-500), '1d', t, price).filter(z => z.kind === 'trend' && /düşen/.test(z.name));
        for (const z of lines) {
          let brk = -1, far = false, ret = -1;
          for (let j = Math.max(1, cH - 120); j <= cH; j++) {
            const v = z.f(H[j].t), vp = z.f(H[j - 1].t), a = hctx.atr[j - 1] || aH;
            if (!(v > 0) || !(vp > 0)) continue;
            if (brk < 0) { if (H[j - 1].c <= vp && H[j].c > v + 0.25 * a) brk = j; continue; }
            if (H[j].c < v - 0.25 * a) { brk = -1; far = false; continue; }
            if (!far) { if (H[j].c >= v + a) far = true; continue; }
            if (H[j].l <= v + 0.25 * a && H[j].c > H[j].o && H[j].c > v) { ret = j; break; }
          }
          if (ret >= 0 && cH - ret <= 5) { const e = H[ret].c; add('retest', 'triggered', e, clampStop(e, H[ret].l - 0.5 * atrD), null, { what: z.name, ago: cH - ret, unit: 'mum' }); continue; }
          if (brk < 0 || !far || ret >= 0) continue;
          const v = z.f(H[nH - 1].t), lv = v + 0.25 * aH, distP = (price - lv) / price;
          if (!(v > 0) || distP < 0 || distP > 0.12) continue;
          add('retest', distP <= Math.min(0.03, 1.5 * aH / price) ? 'near' : 'wait', lv, clampStop(lv, v - 0.5 * atrD), null, { what: z.name, distP });
        }
      }
    }

    const best = {};
    for (const c of cards) {
      const b = best[c.type];
      if (!b || ORDER[c.state] < ORDER[b.state] || (ORDER[c.state] === ORDER[b.state] && (c.distP || 0) < (b.distP || 0))) best[c.type] = c;
    }
    const list = Object.values(best).filter(c => c.targets.length).sort((x, y) => ORDER[x.state] - ORDER[y.state] || (y.p[0] - y.r[0]) - (x.p[0] - x.r[0]));
    return { cards: list, warn };
  }

  return { detect, sellMarks, warnings, ST };
})();
