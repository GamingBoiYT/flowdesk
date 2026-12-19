// Exchange connections. All public data: no account, no key. Recorded history comes from FlowDesk's own server.
import { history, bigTrades, RECORDED } from './server.js?v=1797670188';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const BN_IV = { 1e3: '1s', 6e4: '1m', 18e4: '3m', 3e5: '5m', 9e5: '15m', 18e5: '30m', 36e5: '1h', 144e5: '4h', 864e5: '1d' };
const HL_IV = { 6e4: '1m', 18e4: '3m', 3e5: '5m', 9e5: '15m', 18e5: '30m', 36e5: '1h', 144e5: '4h', 864e5: '1d' };

// recorded history for the current timeframe (1-minute and slower); returns true when it loaded
async function loadServer(feed) {
  const m = feed.m, tf = m.tf;
  if (!RECORDED.has(m.sym.id) || tf < 6e4) { m.setServer(null, []); return false; }
  const span = feed.opts.span(tf), since = Math.floor((Date.now() - span) / 6e4) * 6e4;
  try {
    const thr = (m.set.big || m.sym.big) * 0.2;
    const [h, big] = await Promise.all([history(m.sym.id, tf, since), bigTrades(m.sym.id, since, thr)]);
    if (!feed.alive || m.tf !== tf) return false;
    m.setServer(h.bars.length ? h : null, big); return h.bars.length > 0;
  } catch { m.srvNote = 'History server unreachable — using live data only'; return false; }
}

export function makeFeed(market, opts) {
  const v = market.sym.venue;
  if (v === 'binance-spot' || v === 'binance-futures') return new BinanceFeed(market, opts);
  if (v === 'hyperliquid') return new HyperliquidFeed(market, opts);
  return new DemoFeed(market, opts);
}

// ---------------------------------------------------------------------------- Binance
class BinanceFeed {
  constructor(m, opts) {
    this.m = m; this.opts = opts; this.code = m.sym.code; this.fut = m.sym.venue === 'binance-futures';
    this.rest = this.fut ? 'https://fapi.binance.com/fapi/v1/' : 'https://data-api.binance.vision/api/v3/';
    // Binance futures now serves trades on /market and the order book on /public
    this.wsTrades = this.fut ? 'wss://fstream.binance.com/market/stream?streams=' : 'wss://data-stream.binance.vision/stream?streams=';
    this.wsBook = this.fut ? 'wss://fstream.binance.com/public/stream?streams=' : null;
    this.firstLive = null; this.lastId = null; this.histLastId = -1;
  }
  async get(path) {
    for (let i = 0; i < 6; i++) {
      if (!this.alive) throw new Error('stopped');
      let r = null;
      try { r = await fetch(this.rest + path); } catch { /* network error: retry */ }
      if (r && r.ok) return r.json();
      if (r && (r.status === 429 || r.status === 418)) {
        const wait = (+r.headers.get('Retry-After') || 30) * 1000;
        this.m.setStatus(`Binance asked to slow down, waiting ${Math.round(wait / 1000)}s`); await sleep(wait); continue;
      }
      if (r && r.status >= 400 && r.status < 500) throw new Error(`Binance said ${r.status} (${(await r.text()).slice(0, 80)})`);
      await sleep(1000 * (i + 1));
    }
    throw new Error('Cannot reach Binance');
  }
  async start() {
    this.alive = true;
    this.m.setStatus('Loading history');
    const [, srv] = await Promise.all([this.loadKlines().catch(e => { if (this.alive) this.m.setStatus(e.message); }), loadServer(this)]);
    if (!this.alive) return;
    this.m.setStatus('Connecting live feed'); this.open(); this.syncBook();
    this.fillDetail(srv);
  }
  // detailed trades the server doesn't have: the last minute or two, or a short window when there is no server history
  fillDetail(srv) {
    // with recorded history only the last stretch is downloaded here (at most 45 minutes); klines cover any older gap
    const m = this.m, start = srv && m.srv ? Math.max(m.srv.end, Date.now() - 45 * 6e4) : Date.now() - (m.tf < 6e4 ? Math.min(1, this.opts.backfillH) : this.opts.backfillH) * 36e5;
    if (!srv && this.opts.backfillH <= 0) return;
    if (m.T.length && m.T[0] <= start + 1000) return;
    this.backfill(start).catch(e => this.alive && this.m.setStatus('History: ' + e.message));
  }
  stop() { this.alive = false; for (const w of [this.ws, this.ws2]) if (w) { w.onclose = null; w.close(); } }
  async setTf() { const [, srv] = await Promise.all([this.loadKlines(), loadServer(this)]); if (this.alive) this.fillDetail(srv); }
  async loadKlines() {
    const iv = BN_IV[this.m.tf];
    if (!iv || (iv === '1s' && this.fut)) { this.m.setKlines([]); return; }
    const a = await this.get(`klines?symbol=${this.code}&interval=${iv}&limit=1000`);
    if (this.alive) this.m.setKlines(a.map(k => ({ t: k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5], bv: +k[9], sv: +k[5] - +k[9], n: k[8] })));
  }
  open() {
    const s = this.code.toLowerCase();
    for (const w of [this.ws, this.ws2]) if (w) { w.onclose = null; try { w.close(); } catch { /* closed */ } }
    const ws = new WebSocket(this.wsBook ? `${this.wsTrades}${s}@aggTrade` : `${this.wsTrades}${s}@aggTrade/${s}@depth@100ms`);
    this.ws = ws;
    if (this.wsBook) {
      const wb = this.ws2 = new WebSocket(`${this.wsBook}${s}@depth@100ms`);
      wb.onmessage = e => { const d = JSON.parse(e.data).data; if (d && d.e === 'depthUpdate') this.onDepth(d); };
      wb.onclose = () => { if (this.alive && this.ws2 === wb) setTimeout(() => { if (this.alive && this.ws2 === wb) { this.ws2 = null; this.open(); this.syncBook(); } }, 2000); };
    }
    ws.onopen = () => { this.m.connected = true; this.m.setStatus('Live'); };
    ws.onmessage = e => {
      const d = JSON.parse(e.data).data; if (!d) return;
      if (d.e === 'aggTrade') {
        if (d.a <= this.histLastId || (this.lastId != null && d.a <= this.lastId)) return;
        if (this.firstLive == null) this.firstLive = d.a;
        if (this.gapFrom != null) { const g = this.gapFrom; this.gapFrom = null; if (d.a > g) this.fillGap(g, d.a); }
        this.lastId = d.a;
        this.m.addLive(d.T, +d.p, +d.q, d.m ? -1 : 1);
      } else if (d.e === 'depthUpdate') this.onDepth(d);
    };
    ws.onclose = () => {
      this.m.connected = false; if (!this.alive) return;
      this.m.setStatus('Reconnecting'); if (this.lastId != null) this.gapFrom = this.lastId + 1;
      setTimeout(() => { if (this.alive) { this.open(); this.syncBook(); } }, 2000);
    };
  }
  // ---- order book: snapshot + live changes, kept in sequence (Binance's documented method)
  syncBook() { this.depthBuf = []; this.synced = false; this.m.book.ok = false; this.loadSnap(); }
  async loadSnap() {
    try {
      const s = await this.get(`depth?symbol=${this.code}&limit=${this.fut ? 1000 : 5000}`);
      const bk = this.m.book; bk.b.clear(); bk.a.clear();
      for (const [p, q] of s.bids) bk.b.set(+p, +q);
      for (const [p, q] of s.asks) bk.a.set(+p, +q);
      this.lastU = s.lastUpdateId; this.synced = false;
      const buf = this.depthBuf || []; this.depthBuf = null; bk.ok = true;
      for (const d of buf) this.applyDepth(d);
      this.m.bookChanged();
    } catch (e) { if (this.alive) { this.m.setStatus('Order book: ' + e.message); this.resync(5000); } }
  }
  onDepth(d) {
    if (this.depthBuf) { this.depthBuf.push(d); if (this.depthBuf.length > 3000) this.depthBuf.shift(); return; }
    if (this.resyncing) return;
    this.applyDepth(d); this.m.bookChanged();
  }
  applyDepth(d) {
    if (this.resyncing) return;
    if (!this.synced) {
      if (this.fut) { if (d.u < this.lastU) return; if (!(d.U <= this.lastU && d.u >= this.lastU)) return this.resync(); }
      else { if (d.u <= this.lastU) return; if (!(d.U <= this.lastU + 1 && d.u >= this.lastU + 1)) return this.resync(); }
      this.synced = true;
    } else if (this.fut ? d.pu !== this.prevU : d.U !== this.prevU + 1) return this.resync();
    this.prevU = d.u;
    const bk = this.m.book;
    for (const [p, q] of d.b) { const x = +q; if (x === 0) bk.b.delete(+p); else bk.b.set(+p, x); }
    for (const [p, q] of d.a) { const x = +q; if (x === 0) bk.a.delete(+p); else bk.a.set(+p, x); }
  }
  resync(ms = 1500) {
    if (this.resyncing) return; this.resyncing = true; this.m.book.ok = false;
    setTimeout(() => { this.resyncing = false; if (this.alive) this.syncBook(); }, ms);
  }
  // ---- past trades for the footprint, downloaded page by page
  async backfill(start) {
    if (this.backfilling) return; this.backfilling = true;
    try { await this._backfill(start); } finally { this.backfilling = false; }
  }
  async _backfill(start) {
    const gap = this.fut ? 520 : 70;
    const out = { t: [], p: [], q: [], s: [] };
    let a = await this.get(`aggTrades?symbol=${this.code}&startTime=${start}&endTime=${start + 3599e3}&limit=1000`);
    let lastId = null;
    while (a.length && this.alive) {
      let stop = false;
      for (const x of a) {
        if (this.firstLive != null && x.a >= this.firstLive) { stop = true; break; }
        out.t.push(x.T); out.p.push(+x.p); out.q.push(+x.q); out.s.push(x.m ? -1 : 1); lastId = x.a;
      }
      const lt = a[a.length - 1].T;
      this.m.histNote = `Loading order flow history ${Math.min(99, Math.round(100 * (lt - start) / (Date.now() - start)))}%`;
      this.m.onChange('status');
      if (stop || (a.length < 1000 && Date.now() - lt < 5000)) break;
      await sleep(gap);
      a = await this.get(`aggTrades?symbol=${this.code}&fromId=${a[a.length - 1].a + 1}&limit=1000`);
    }
    if (!this.alive) return;
    if (this.firstLive == null && lastId != null) this.histLastId = lastId;
    if (this.m.T.length && out.t.length) { const first = this.m.T[0]; const keep = out.t.findIndex(t => t >= first); if (keep >= 0) for (const k of ['t', 'p', 'q', 's']) out[k].length = keep; }
    this.m.histNote = ''; this.m.mergeTrades(out); this.m.setStatus(this.m.connected ? 'Live' : this.m.status);
  }
  async fillGap(from, to) {
    const out = { t: [], p: [], q: [], s: [] }; let id = from;
    try {
      while (id < to && this.alive) {
        const a = await this.get(`aggTrades?symbol=${this.code}&fromId=${id}&limit=1000`);
        if (!a.length) break;
        for (const x of a) { if (x.a >= to) { id = to; break; } out.t.push(x.T); out.p.push(+x.p); out.q.push(+x.q); out.s.push(x.m ? -1 : 1); id = x.a + 1; }
        if (out.t.length > 300000) break;
      }
      if (this.alive) this.m.mergeTrades(out);
    } catch { /* gap stays: shown as thinner footprint for those seconds */ }
  }
}

// ---------------------------------------------------------------------------- Hyperliquid
class HyperliquidFeed {
  constructor(m, opts) { this.m = m; this.opts = opts; this.coin = m.sym.code; this.seen = new Set(); this.seenQ = []; }
  async post(body) {
    for (let i = 0; i < 5; i++) {
      if (!this.alive) throw new Error('stopped');
      try {
        const r = await fetch('https://api.hyperliquid.xyz/info', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        if (r.ok) return r.json();
        if (r.status === 429) { this.m.setStatus('Hyperliquid asked to slow down'); await sleep(10000); continue; }
        if (r.status < 500) throw new Error(`Hyperliquid said ${r.status}`);
      } catch (e) { if (/said/.test(e.message)) throw e; }
      await sleep(1000 * (i + 1));
    }
    throw new Error('Cannot reach Hyperliquid');
  }
  async start() {
    this.alive = true; this.m.setStatus('Loading history');
    const [, srv] = await Promise.all([this.loadKlines().catch(e => { if (this.alive) this.m.setStatus(e.message); }), loadServer(this)]);
    if (!this.alive) return;
    if (!srv) this.m.histNote = 'Footprint builds from now on (no recorded history for this market)';
    this.open(); if (this.m.sym.heatSig) this.openHeat();
  }
  stop() { this.alive = false; for (const w of [this.ws, this.ws2]) if (w) { w.onclose = null; w.close(); } clearInterval(this.ping); }
  async setTf() { await Promise.all([this.loadKlines(), loadServer(this)]); }
  async loadKlines() {
    const iv = HL_IV[this.m.tf]; if (!iv) { this.m.setKlines([]); return; }
    const end = Date.now(), a = await this.post({ type: 'candleSnapshot', req: { coin: this.coin, interval: iv, startTime: end - 1000 * this.m.tf, endTime: end } });
    if (this.alive) this.m.setKlines(a.map(k => ({ t: k.t, o: +k.o, h: +k.h, l: +k.l, c: +k.c, v: +k.v, bv: null, sv: null, n: k.n })));
  }
  sock(subs, onMsg, idx) {
    const ws = new WebSocket('wss://api.hyperliquid.xyz/ws');
    ws.onopen = () => { for (const s of subs) ws.send(JSON.stringify({ method: 'subscribe', subscription: s })); if (!idx) { this.m.connected = true; this.m.setStatus('Live'); } };
    ws.onmessage = e => onMsg(JSON.parse(e.data));
    ws.onclose = () => {
      if (!idx) this.m.connected = false;
      if (this.alive) { if (!idx) this.m.setStatus('Reconnecting'); setTimeout(() => this.alive && (idx ? this.openHeat() : this.open()), 2000); }
    };
    return ws;
  }
  open() {
    clearInterval(this.ping);
    this.ws = this.sock([{ type: 'trades', coin: this.coin }, { type: 'l2Book', coin: this.coin }], msg => {
      if (msg.channel === 'trades') {
        for (const t of msg.data) {
          const id = t.time + ':' + t.tid; if (this.seen.has(id)) continue;
          this.seen.add(id); this.seenQ.push(id); if (this.seenQ.length > 5000) this.seen.delete(this.seenQ.shift());
          this.m.addLive(t.time, +t.px, +t.sz, t.side === 'B' ? 1 : -1);
        }
      } else if (msg.channel === 'l2Book') { this.fillBook(this.m.book, msg.data); this.m.bookChanged(); }
    }, 0);
    this.ping = setInterval(() => { for (const w of [this.ws, this.ws2]) if (w && w.readyState === 1) w.send('{"method":"ping"}'); }, 30000);
  }
  openHeat() {
    this.m.heatBook = this.m.heatBook || { b: new Map(), a: new Map(), ok: false, step: 0 };
    this.ws2 = this.sock([{ type: 'l2Book', coin: this.coin, nSigFigs: this.m.sym.heatSig }], msg => {
      if (msg.channel === 'l2Book') this.fillBook(this.m.heatBook, msg.data);
    }, 1);
  }
  fillBook(bk, d) {
    bk.b.clear(); bk.a.clear(); let step = Infinity, prev = null;
    for (const l of d.levels[0]) { const p = +l.px; bk.b.set(p, +l.sz); if (prev != null) step = Math.min(step, Math.abs(prev - p)); prev = p; }
    for (const l of d.levels[1]) bk.a.set(+l.px, +l.sz);
    bk.step = Number.isFinite(step) ? step : 0; bk.ok = true;
  }
}

// ---------------------------------------------------------------------------- Demo (simulated)
const clampD = x => Math.max(-0.3, Math.min(0.3, x));
class DemoFeed {
  constructor(m) { this.m = m; }
  rnd() { this.seed = (this.seed * 1103515245 + 12345) % 2147483648; return this.seed / 2147483648; }
  start() {
    this.alive = true; this.seed = 7; const m = this.m;
    this.p = 45000; this.anchor = 45000;
    const now = Date.now(), out = { t: [], p: [], q: [], s: [] };
    for (let t = now - 4 * 36e5; t < now; t += 60 + this.rnd() * 500) this.step(t, out);
    m.mergeTrades(out); m.connected = true; m.setStatus('Live (simulated)');
    this.walls = [];
    this.iv = setInterval(() => { const o = { t: [], p: [], q: [], s: [] }; const t = Date.now(); for (let k = 0; k < 3; k++) this.step(t, o); for (let i = 0; i < o.t.length; i++) m.addLive(o.t[i], o.p[i], o.q[i], o.s[i]); }, 120);
    this.iv2 = setInterval(() => this.book(), 250); this.book();
  }
  step(t, o) {
    this.anchor += (this.rnd() - 0.5) * 6 + Math.sin(t / 9e5) * 0.15;
    this.p += (this.anchor - this.p) * 0.03 + (this.rnd() - 0.5) * 4;
    const big = this.rnd() < 0.0012, s = this.rnd() < 0.5 + clampD((this.anchor - this.p) * 0.01) ? 1 : -1;
    const q = big ? 3 + this.rnd() * 20 : Math.exp(this.rnd() * 3 - 4);
    const n = big ? 4 : 1;
    for (let k = 0; k < n; k++) { o.t.push(Math.round(t)); o.p.push(Math.round((this.p + s * k * 2) * 10) / 10); o.q.push(q / n); o.s.push(s); }
  }
  book() {
    const bk = this.m.book, mid = this.p; bk.b.clear(); bk.a.clear();
    for (let i = 1; i <= 400; i++) {
      const wall = (k) => (Math.floor((mid - k) / 50) % 4 === 0 ? 8 : 0);
      bk.b.set(Math.round((mid - i) * 10) / 10, 0.2 + this.rnd() * 2 + wall(i));
      bk.a.set(Math.round((mid + i) * 10) / 10, 0.2 + this.rnd() * 2 + wall(-i));
    }
    bk.ok = true; this.m.bookChanged();
  }
  stop() { this.alive = false; clearInterval(this.iv); clearInterval(this.iv2); }
  async setTf() { this.m.rebuild(); }
}
