// Market data model: every trade (price, size, aggressor side) is kept and turned into
// candles, footprint rows, big-trade bubbles, order book, heatmap snapshots and buy/sell domination.
const MAX_TRADES = 1500000, MAX_BARS = 6000, MAX_BIG = 30000, MAX_SECS = 900;

export class Market {
  constructor(sym, tf, settings) {
    this.sym = sym; this.tf = tf; this.row = sym.row || 1; this.set = settings;
    this.kl = [];                                   // exchange candles for the current timeframe
    this.T = []; this.P = []; this.Q = []; this.S = []; // trades: time ms, price, size, side (+1 buy aggressor, -1 sell)
    this.bars = []; this.big = []; this.cur = null;
    this.book = { b: new Map(), a: new Map(), ok: false, step: 0 };
    this.heatBook = null;                           // optional wider (coarser) book used only for the heatmap
    this.heat = [];
    this.secs = [];                                 // per-second aggressive buy / sell volume
    this.srv = null; this.srvBig = [];                // recorded history from FlowDesk's server
    this.heatLayer = null;
    this.version = 0; this.bookVersion = 0; this.status = 'Connecting'; this.connected = false;
    this.last = NaN; this.histNote = '';
    this.onChange = () => {};
  }
  get keepUsd() { return (this.set.big || this.sym.big) * 0.2; }
  setStatus(s) { this.status = s; this.onChange('status'); }
  setTf(tf) { this.tf = tf; this.rebuild(); }
  setRow(r) { this.row = r; this.rebuild(); this.heat = []; if (this.heatLayer) this.heatLayer.reset(r); }
  setKlines(arr) { this.kl = arr; if (!Number.isFinite(this.last) && arr.length) this.last = arr[arr.length - 1].c; this.rebuild(); }

  // ---- bars -------------------------------------------------------------------------------
  _newBar(bars, bt, p) {
    const prev = bars[bars.length - 1], tf = this.tf;
    if (prev && bt <= prev.t) return prev;
    if (prev && bt > prev.t + tf) {
      const gap = Math.min(Math.round((bt - prev.t) / tf) - 1, 3000);
      for (let g = 1; g <= gap; g++) bars.push({ t: prev.t + g * tf, o: prev.c, h: prev.c, l: prev.c, c: prev.c, v: 0, bv: 0, sv: 0, n: 0, fp: new Map() });
    }
    const b = { t: bt, o: p, h: p, l: p, c: p, v: 0, bv: 0, sv: 0, n: 0, fp: new Map() };
    bars.push(b); return b;
  }
  _add(b, p, q, s) {
    if (p > b.h) b.h = p; if (p < b.l) b.l = p; b.c = p; b.v += q; b.n++;
    if (b.bv == null) { b.bv = 0; b.sv = 0; b.partial = true; }
    if (s > 0) b.bv += q; else b.sv += q;
    if (b.fp) { const k = Math.floor(p / this.row + 1e-9), r = b.fp.get(k); if (r) r[s > 0 ? 1 : 0] += q; else b.fp.set(k, s > 0 ? [0, q] : [q, 0]); }
  }
  // recorded server history for the current timeframe
  setServer(h, big) {
    this.srv = h && h.bars.length ? h : null; this.srvBig = big || [];
    if (this.srv && Number.isFinite(this.srv.bars[this.srv.bars.length - 1].c) && !Number.isFinite(this.last)) this.last = this.srv.bars[this.srv.bars.length - 1].c;
    this.recomputeBig(); this.rebuild();
  }
  rebuild() {
    const tf = this.tf, bars = [], T = this.T, S = this.srv && this.srv.bars.length && tf >= 6e4 ? this.srv : null;
    const cov = S ? S.bars[0].t : T.length ? Math.ceil(T[0] / tf) * tf : Infinity; // first bar fully covered by detailed data
    for (const k of this.kl) { if (k.t >= cov) break; bars.push({ ...k, fp: null }); }
    if (S) {
      const k = Math.max(1, Math.round(this.row / S.row));
      for (const sb of S.bars) {
        const prev = bars[bars.length - 1];
        if (prev && sb.t <= prev.t) continue;
        if (prev && sb.t > prev.t + tf) { const gap = Math.min(Math.round((sb.t - prev.t) / tf) - 1, 3000); for (let g = 1; g <= gap; g++) bars.push({ t: prev.t + g * tf, o: prev.c, h: prev.c, l: prev.c, c: prev.c, v: 0, bv: 0, sv: 0, n: 0, fp: new Map() }); }
        const fp = new Map();
        for (const [ri, s, q] of sb.rows) { const key = Math.floor(ri / k), o = fp.get(key); if (o) { o[0] += s; o[1] += q; } else fp.set(key, [+s, +q]); }
        bars.push({ t: sb.t, o: sb.o, h: sb.h, l: sb.l, c: sb.c, v: sb.v, bv: sb.bv, sv: sb.sv, n: sb.n, fp });
      }
    }
    let from = S ? S.end : cov;
    if (S && (!T.length || T[0] > S.end + 6e4)) { // server behind or trades not downloaded yet: exchange candles fill the gap
      const tc = T.length ? Math.ceil(T[0] / tf) * tf : Infinity, lastT = bars.length ? bars[bars.length - 1].t : -Infinity;
      for (const k of this.kl) if (k.t > lastT && k.t < tc) bars.push({ ...k, fp: null });
      if (T.length) from = tc;
    }
    let b = S ? bars[bars.length - 1] : null;
    for (let i = 0; i < T.length; i++) {
      if (T[i] < from) continue;
      const bt = Math.floor(T[i] / tf) * tf;
      if (!b || bt > b.t) b = this._newBar(bars, bt, this.P[i]);
      this._add(b, this.P[i], this.Q[i], this.S[i]);
    }
    if (bars.length > MAX_BARS) bars.splice(0, bars.length - MAX_BARS);
    this.bars = bars; this.covStart = cov; this.version++; this.rebuilds = (this.rebuilds || 0) + 1; this.onChange('bars');
  }
  // a trade arriving live
  addLive(t, p, q, s) {
    this.T.push(t); this.P.push(p); this.Q.push(q); this.S.push(s);
    if (this.T.length > MAX_TRADES) this._trimTrades();
    this._bigMerge(t, p, q, s); this._secAdd(t, q, s); this.last = p;
    const bt = Math.floor(t / this.tf) * this.tf;
    let b = this.bars[this.bars.length - 1];
    if (!b || bt > b.t) { b = this._newBar(this.bars, bt, p); if (this.bars.length > MAX_BARS + 500) { this.bars.splice(0, 500); this.rebuilds = (this.rebuilds || 0) + 1; } }
    else if (bt < b.t) { const j = this.barIndex(t); if (j >= 0) b = this.bars[j]; }
    this._add(b, p, q, s);
    this.version++; this.onChange('trade');
  }
  // merge a batch of older trades (history download or a reconnect gap) and rebuild
  mergeTrades(h) {
    if (!h.t.length) return;
    const T = this.T.concat(h.t), P = this.P.concat(h.p), Q = this.Q.concat(h.q), S = this.S.concat(h.s);
    const idx = new Uint32Array(T.length); for (let i = 0; i < idx.length; i++) idx[i] = i;
    idx.sort((a, b) => T[a] - T[b] || a - b);
    this.T = Array.from(idx, i => T[i]); this.P = Array.from(idx, i => P[i]);
    this.Q = Array.from(idx, i => Q[i]); this.S = Array.from(idx, i => S[i]);
    if (this.T.length > MAX_TRADES) this._trimTrades();
    this.last = this.P[this.P.length - 1];
    this.recomputeBig(); this.rebuild();
  }
  _trimTrades() {
    const n = Math.floor(this.T.length * 0.25);
    this.T.splice(0, n); this.P.splice(0, n); this.Q.splice(0, n); this.S.splice(0, n);
  }
  barIndex(t) { // binary search: bar containing time t
    const B = this.bars; let lo = 0, hi = B.length - 1;
    if (!B.length || t < B[0].t) return -1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (B[m].t <= t) lo = m; else hi = m - 1; }
    return lo;
  }

  // ---- big trades: fills of one market order (same millisecond, same side) are joined -----
  _bigMerge(t, p, q, s) {
    const c = this.cur;
    if (c && c.t === t && c.s === s) { c.q += q; c.pv += p * q; return; }
    this._flushBig(); this.cur = { t, s, q, pv: p * q };
  }
  _flushBig() {
    const c = this.cur; if (!c) return; this.cur = null;
    if (c.pv >= this.keepUsd) {
      this.big.push({ t: c.t, p: c.pv / c.q, q: c.q, s: c.s, usd: c.pv });
      if (this.big.length > MAX_BIG) this.big.splice(0, this.big.length - MAX_BIG);
    }
  }
  recomputeBig() {
    const end = this.srv ? this.srv.end : -Infinity;
    this.big = this.srvBig.filter(o => o.t < end); this.cur = null;
    for (let i = 0; i < this.T.length; i++) if (this.T[i] >= end) this._bigMerge(this.T[i], this.P[i], this.Q[i], this.S[i]);
  }

  // ---- buyer / seller domination ------------------------------------------------------
  _secAdd(t, q, s) {
    const sec = Math.floor(t / 1000), L = this.secs[this.secs.length - 1];
    if (!L || sec > L[0]) { this.secs.push([sec, s > 0 ? q : 0, s > 0 ? 0 : q]); if (this.secs.length > MAX_SECS) this.secs.shift(); }
    else if (sec === L[0]) { if (s > 0) L[1] += q; else L[2] += q; }
  }
  domination(seconds) {
    const now = Math.floor(Date.now() / 1000); let b = 0, s = 0;
    for (let i = this.secs.length - 1; i >= 0 && this.secs[i][0] > now - seconds; i--) { b += this.secs[i][1]; s += this.secs[i][2]; }
    return { b, s, pct: b + s > 0 ? b / (b + s) : 0.5 };
  }
  bookImbalance(pct) { // share of resting size on the bid side within +/- pct of mid
    const m = this.mid(); if (!Number.isFinite(m)) return 0.5;
    let b = 0, a = 0;
    for (const [p, q] of this.book.b) if (p >= m * (1 - pct)) b += q;
    for (const [p, q] of this.book.a) if (p <= m * (1 + pct)) a += q;
    return b + a > 0 ? b / (b + a) : 0.5;
  }

  // ---- order book ----------------------------------------------------------------------
  bestBid() { let m = -Infinity; for (const p of this.book.b.keys()) if (p > m) m = p; return m; }
  bestAsk() { let m = Infinity; for (const p of this.book.a.keys()) if (p < m) m = p; return m; }
  mid() {
    if (this.book.ok) { const b = this.bestBid(), a = this.bestAsk(); if (Number.isFinite(b) && Number.isFinite(a) && a >= b) return (a + b) / 2; }
    return this.last;
  }
  bookChanged() { this.bookVersion++; this.onChange('book'); }

  // one heatmap column: resting size per price row, around the mid price
  sampleHeat(rangePct, maxCols) {
    const fine = this.book, src = this.heatBook && this.heatBook.ok ? this.heatBook : fine;
    if (!src.ok) return;
    const mid = this.mid(); if (!Number.isFinite(mid)) return;
    const row = this.row, lo = Math.floor(mid * (1 - rangePct) / row), hi = Math.floor(mid * (1 + rangePct) / row), n = hi - lo + 1;
    if (n <= 0 || n > 6000) return;
    const arr = new Float32Array(n), step = src.step > row ? src.step : 0, spread = step ? Math.max(1, Math.round(step / row)) : 1;
    const put = (p, q, dir) => {
      const r0 = Math.floor(p / row + 1e-9) - lo;
      for (let k = 0; k < spread; k++) { const r = r0 + dir * k; if (r >= 0 && r < n) arr[r] += q / spread; }
    };
    for (const [p, q] of src.b) put(p, q, -1);
    for (const [p, q] of src.a) put(p, q, 1);
    if (src !== fine && fine.ok) { // overwrite the rows the detailed book covers with exact sizes
      const touched = new Set();
      const exact = (p, q) => { const r = Math.floor(p / row + 1e-9) - lo; if (r < 0 || r >= n) return; if (!touched.has(r)) { touched.add(r); arr[r] = 0; } arr[r] += q; };
      for (const [p, q] of fine.b) exact(p, q); for (const [p, q] of fine.a) exact(p, q);
    }
    const snap = { t: Date.now(), lo, a: arr, bid: this.bestBid(), ask: this.bestAsk() };
    this.heat.push(snap);
    if (this.heat.length > maxCols) this.heat.splice(0, this.heat.length - maxCols);
    if (this.heatLayer) this.heatLayer.add(snap, mid, this.heat);
  }
  tick() { // called every second
    if (this.cur && Date.now() - this.cur.t > 300) { this._flushBig(); this.onChange('big'); }
  }
}
