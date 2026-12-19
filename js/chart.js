// Canvas chart: price pane (candles / footprint / cluster), sub-panes, axes, pan & zoom by mouse or touch.
import { STUDY_MAP } from './studies.js?v=1797673042';

import { T as C, upA, dnA, inkA, bgA } from './theme.js?v=1797673042';
const MONO = (px, w = 500) => `${w} ${px}px "Roboto Mono Variable", ui-monospace, Menlo, monospace`;
const SANS = (px, w = 500) => `${w} ${px}px -apple-system, BlinkMacSystemFont, "Segoe UI Variable Text", "Segoe UI", "Inter Variable", system-ui, sans-serif`;
export const COLORS = C;

export class Chart {
  constructor(canvas, app) {
    this.cv = canvas; this.g = canvas.getContext('2d'); this.app = app;
    this.bw = 9; this.end = null; this.follow = true; this.yAuto = true; this.yMin = 0; this.yMax = 1;
    this.mouse = null; this.dirty = true; this.cache = new Map(); this.lastDraw = 0;
    this.heatImg = document.createElement('canvas'); this.heatKey = '';
    this.bind();
    const loop = () => { requestAnimationFrame(loop); const now = performance.now(), gap = this.active || this.mom ? 0 : app.lowPower ? 120 : 45; if (this.dirty && now - this.lastDraw >= gap) { this.dirty = false; this.lastDraw = now; this.draw(); } };
    requestAnimationFrame(loop);
  }
  get m() { return this.app.market; }
  invalidate() { this.dirty = true; }

  // ---------------------------------------------------------------- layout
  layout() {
    const d = Math.min(2, devicePixelRatio || 1), r = this.cv.getBoundingClientRect(), W = Math.max(50, r.width), H = Math.max(50, r.height);
    if (this.cv.width !== Math.round(W * d) || this.cv.height !== Math.round(H * d)) { this.cv.width = Math.round(W * d); this.cv.height = Math.round(H * d); }
    this.g.setTransform(d, 0, 0, d, 0, 0);
    const m0 = this.m, L0 = m0 && m0.bars && m0.bars[m0.bars.length - 1];
    this.g.font = MONO(10.5, 650);
    const need = Math.ceil(this.g.measureText(L0 ? this.fmt(L0.c, m0.sym.dp) : '00,000.0').width) + 12;
    const axisW = Math.max(W < 500 ? 54 : 66, need), timeH = 18;
    this.W = W; this.H = H; this.pw = W - axisW; this.axisW = axisW;
    const subs = this.app.studies.filter(s => s.on && STUDY_MAP[s.id] && STUDY_MAP[s.id].pane === 'sub');
    const avail = H - timeH, subH = subs.length ? Math.min(avail * 0.45, subs.reduce((a, s) => a + (s.h || 70), 0)) : 0;
    const scale = subs.length ? subH / subs.reduce((a, s) => a + (s.h || 70), 0) : 1;
    const top0 = Math.min(this.topInset || 0, avail * 0.4); this.main = this.pane('main', top0, avail - subH - top0);
    let y = avail - subH; this.subs = [];
    for (const s of subs) { const h = (s.h || 70) * scale; this.subs.push({ st: s, p: this.pane(s.uid, y, h) }); y += h; }
    this.timeY = avail;
  }
  pane(id, top, h) {
    const p = { id, top, h, min: 0, max: 1 };
    p.y = v => top + 4 + (p.max - v) / (p.max - p.min || 1) * (h - 8);
    p.v = y => p.max - (y - top - 4) / (h - 8) * (p.max - p.min || 1);
    return p;
  }
  // bar index <-> x
  x(i) { return this.pw - (this.end - i) * this.bw - this.bw / 2; }
  idxAt(x) { return Math.round(this.end - (this.pw - x - this.bw / 2) / this.bw); }
  tx(t) { const B = this.m.bars, tf = this.m.tf; if (!B.length) return 0; return this.x((t - B[0].t) / tf) - this.bw / 2; }

  // ---------------------------------------------------------------- data for studies (cached per data version)
  results(st, bars) {
    const def = STUDY_MAP[st.id]; if (!def || !def.calc) return null;
    // heavy studies refresh at most once a second while only the live bar changes
    const ver = def.heavy ? Math.floor(performance.now() / (this.app.lowPower ? 3000 : 1000)) : this.m.version;
    const key = st.uid, v = `${ver}|${this.m.rebuilds}|${bars.length}|${JSON.stringify(st.p)}|${this.m.tf}|${this.m.row}|${this.m.sym.id}|${this.m.set.big}`;
    const c = this.cache.get(key); if (c && c.v === v) return c.r;
    let r = null;
    try { r = def.calc(bars, st.p, { m: this.m, tf: this.m.tf, row: this.m.row, st }); st.err = null; }
    catch (e) { st.err = e.message; }
    this.cache.set(key, { v, r }); return r;
  }

  // ---------------------------------------------------------------- draw
  draw() {
    const g = this.g, m = this.m; this.layout();
    g.fillStyle = C.bg; g.fillRect(0, 0, this.W, this.H);
    if (!m) return;
    const B = m.bars;
    if (!B.length) { g.fillStyle = C.axis; g.font = SANS(13); g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(m.status || 'Loading…', this.W / 2, this.H / 2); return; }
    const right = this.app.set.rightBars ?? 8;
    if (this.follow || this.end == null) this.end = B.length - 1 + (this.gap ?? right);
    this.end = Math.max(5, Math.min(this.end, B.length - 1 + this.pw / this.bw - 5));
    const i0 = Math.max(0, Math.floor(this.idxAt(0)) - 1), i1 = Math.min(B.length - 1, Math.ceil(this.idxAt(this.pw)) + 1);
    this.i0 = i0; this.i1 = i1;
    const studies = this.app.studies.filter(s => s.on && STUDY_MAP[s.id]);
    const res = new Map(); for (const s of studies) res.set(s.uid, this.results(s, B));

    // main pane price range
    const mp = this.main;
    if (this.yAuto) {
      let hi = -Infinity, lo = Infinity;
      for (let i = i0; i <= i1; i++) { if (B[i].h > hi) hi = B[i].h; if (B[i].l < lo) lo = B[i].l; }
      for (const s of studies) { const d = STUDY_MAP[s.id]; if (d.pane === 'main' && d.fit) { const r = d.fit(res.get(s.uid), i0, i1, s.p); if (r) { hi = Math.max(hi, r[1]); lo = Math.min(lo, r[0]); } } }
      if (!Number.isFinite(hi)) { hi = m.last + 1; lo = m.last - 1; }
      const pad = (hi - lo) * 0.08 || m.row * 5; this.yMax = hi + pad; this.yMin = lo - pad;
    }
    mp.max = this.yMax; mp.min = this.yMin;

    g.save(); g.beginPath(); g.rect(0, mp.top, this.pw, mp.h); g.clip();
    this.grid(mp, true);
    const env = { g, ch: this, m, B, i0, i1, pane: mp, C };
    for (const layer of ['under', 'price', 'over', 'top']) {
      if (layer === 'price') { this.drawPrice(env); continue; }
      for (const s of studies) { const d = STUDY_MAP[s.id]; if (d.pane === 'main' && (d.layer || 'over') === layer && d.draw) this.safeDraw(d, env, res.get(s.uid), s); }
    }
    this.lastLine(mp);
    g.restore();
    this.legend(studies, res);

    // sub panes
    for (const { st, p } of this.subs) {
      const d = STUDY_MAP[st.id], r = res.get(st.uid);
      let lo = Infinity, hi = -Infinity;
      if (r && d.range) { const x = d.range(r, i0, i1, st.p); if (x) { lo = x[0]; hi = x[1]; } }
      else if (r) for (const k of Object.keys(r)) { const a = r[k]; if (!Array.isArray(a)) continue; for (let i = i0; i <= i1; i++) { const v = a[i]; if (Number.isFinite(v)) { if (v < lo) lo = v; if (v > hi) hi = v; } } }
      if (!Number.isFinite(lo)) { lo = 0; hi = 1; } if (hi === lo) { hi += 1; lo -= 1; }
      if (d.fixed) { lo = d.fixed[0]; hi = d.fixed[1]; }
      const pad = (hi - lo) * 0.06; p.min = lo - pad; p.max = hi + pad;
      g.save(); g.beginPath(); g.rect(0, p.top, this.W, p.h); g.clip();
      g.fillStyle = C.bg; g.fillRect(0, p.top, this.W, p.h);
      g.fillStyle = C.line; g.fillRect(0, p.top, this.W, 1);
      g.save(); g.beginPath(); g.rect(0, p.top, this.pw, p.h); g.clip();
      this.grid(p, false);
      if (r) this.safeDraw(d, { ...env, pane: p }, r, st);
      g.restore();
      this.axisLabels(p, d.dp ?? null);
      g.fillStyle = C.axis; g.font = SANS(10.5, 600); g.textAlign = 'left'; g.textBaseline = 'top';
      const info = r && d.info ? d.info(r, Math.min(i1, this.crossIdx ?? B.length - 1), st.p) : '';
      const nm = (st.name || d.name).toUpperCase(), nw = g.measureText(nm).width; g.fillText(nm, 8, p.top + 5); g.fillStyle = C.text; g.font = MONO(10.5); g.fillText(`${st.err ? 'error: ' + st.err : info}`, 18 + nw, p.top + 5);
      g.restore();
    }
    this.axisLabels(mp, m.sym.dp, true);
    this.timeAxis();
    this.crosshair();
  }
  safeDraw(d, env, r, st) { try { if (r || !d.calc) d.draw(env, r, st.p, st); } catch (e) { st.err = e.message; } }

  grid(p, isMain) {
    const g = this.g, ticks = this.ticks(p.min, p.max, Math.max(2, Math.floor(p.h / (isMain ? 60 : 30))));
    g.fillStyle = C.grid; for (const v of ticks) g.fillRect(0, Math.round(p.y(v)), this.pw, 1);
    if (isMain) { const step = Math.max(1, Math.round(110 / this.bw)); for (let i = this.i0 - (this.i0 % step); i <= this.i1; i += step) if (i >= 0) g.fillRect(Math.round(this.x(i)), p.top, 1, p.h); }
  }
  ticks(lo, hi, n) {
    const raw = (hi - lo) / n, mag = 10 ** Math.floor(Math.log10(raw || 1)), step = [1, 2, 2.5, 5, 10].map(k => k * mag).find(x => x >= raw) || raw;
    const out = []; for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) out.push(v); return out;
  }
  fmt(v, dp) { if (!Number.isFinite(v)) return ''; const a = Math.abs(v); if (dp == null) dp = a >= 1000 ? 0 : a >= 10 ? 1 : a >= 1 ? 2 : 4; return v.toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp }); }
  axisLabels(p, dp, cap = false) {
    const g = this.g; g.fillStyle = C.bg; g.fillRect(this.pw, p.top, this.axisW, p.h);
    g.fillStyle = C.line; g.fillRect(this.pw, p.top, 1, p.h);
    g.fillStyle = C.axis; g.font = MONO(10.5); g.textAlign = 'left'; g.textBaseline = 'middle';
    const tk = this.ticks(p.min, p.max, Math.max(2, Math.floor(p.h / (p === this.main ? 60 : 30)))), step = tk.length > 1 ? tk[1] - tk[0] : 1;
    const sd = Math.max(0, Math.min(4, Math.ceil(-Math.log10(step) + 0.001)));
    const sdp = dp == null ? sd : cap ? Math.min(dp, sd) : dp;
    for (const v of tk) {
      const y = p.y(v); if (y > p.top + 6 && y < p.top + p.h - 6) g.fillText(Math.abs(v) < step * 1e-6 ? '0' : this.compact(v, sdp, p === this.main), this.pw + 5, y);
    }
    if (p === this.main) {
      const m = this.m, L = m.bars[m.bars.length - 1], y = p.y(L.c);
      if (y > p.top && y < p.top + p.h) { g.fillStyle = L.c >= L.o ? C.up : C.dn; g.fillRect(this.pw + 1, y - 9, this.axisW - 1, 18); g.fillStyle = C.onTag; g.font = MONO(10.5, 650); g.fillText(this.fmt(L.c, m.sym.dp), this.pw + 5, y); }
    }
  }
  compact(v, dp, main = false) {
    const a = Math.abs(v);
    if (!main && a >= 1e6) return (v / 1e6).toFixed(1) + 'M';
    if (!main && a >= 1e4) return (v / 1e3).toFixed(0) + 'k';
    return this.fmt(v, dp);
  }
  lastLine(p) {
    const B = this.m.bars, L = B[B.length - 1], y = Math.round(p.y(L.c)) + 0.5, g = this.g;
    g.strokeStyle = L.c >= L.o ? C.up : C.dn; g.setLineDash([2, 3]); g.beginPath(); g.moveTo(0, y); g.lineTo(this.pw, y); g.stroke(); g.setLineDash([]);
  }
  timeAxis() {
    const g = this.g, B = this.m.bars, y = this.timeY; g.fillStyle = C.bg; g.fillRect(0, y, this.W, this.H - y);
    g.fillStyle = C.line; g.fillRect(0, y, this.W, 1);
    g.fillStyle = C.axis; g.font = MONO(10.5); g.textAlign = 'center'; g.textBaseline = 'middle';
    const step = Math.max(1, Math.round(110 / this.bw)), daily = this.m.tf >= 864e5;
    for (let i = this.i0 - (this.i0 % step); i <= this.i1; i += step) {
      if (i < 0) continue; const d = new Date(B[i].t), x = this.x(i);
      const s = daily ? d.toLocaleDateString([], { day: '2-digit', month: 'short' }) : (d.getHours() === 0 && d.getMinutes() === 0 ? d.toLocaleDateString([], { day: '2-digit', month: 'short' }) : d.toTimeString().slice(0, 5));
      g.fillText(s, x, y + 9);
    }
  }
  legend(studies, res) {
    if (this.app.set.legend === false || this.app.phone) return;
    const g = this.g; g.font = SANS(11, 550); g.textAlign = 'left'; g.textBaseline = 'top';
    let y = this.main.top + 6; const i = Math.min(this.i1, this.crossIdx ?? this.m.bars.length - 1);
    for (const s of studies) {
      const d = STUDY_MAP[s.id]; if (d.pane !== 'main' || d.noLegend) continue;
      const r = res.get(s.uid), txt = `${s.name || d.name}${s.err ? '  ⚠ ' + s.err : ''}  ${r && d.info ? d.info(r, i, s.p) : ''}`;
      g.fillStyle = bgA(.72); g.fillRect(6, y - 2, g.measureText(txt).width + 10, 16);
      g.fillStyle = s.p.color || C.text; g.fillText(txt, 11, y); y += 17;
    }
  }

  // ---------------------------------------------------------------- price drawing
  drawPrice(env) {
    const style = this.app.set.style || 'auto', m = this.m, B = m.bars, p = this.main, g = this.g;
    const rowPx = p.h / ((p.max - p.min) / m.row);
    let mode = style;
    if (style === 'auto') mode = this.bw >= 64 ? 'footprint' : this.bw >= 14 ? 'cluster' : 'candles';
    if (mode === 'none') return;
    if (mode === 'line') {
      g.strokeStyle = C.text; g.lineWidth = 1.5; g.beginPath();
      for (let i = this.i0; i <= this.i1; i++) { const x = this.x(i), y = p.y(B[i].c); i === this.i0 ? g.moveTo(x, y) : g.lineTo(x, y); }
      g.stroke(); g.lineWidth = 1; return;
    }
    for (let i = this.i0; i <= this.i1; i++) {
      const b = B[i];
      if (mode !== 'candles' && b.fp && b.fp.size) {
        if (mode === 'footprint') this.footprint(b, i, rowPx); else this.cluster(b, i, rowPx);
      } else this.candle(b, i, mode !== 'candles' && b.fp == null);
    }
  }
  candle(b, i, thin) {
    const g = this.g, p = this.main, x = this.x(i), up = b.c >= b.o, w = Math.max(1, Math.floor(this.bw * (thin ? 0.5 : 0.7)));
    g.fillStyle = up ? C.up : C.dn;
    g.fillRect(Math.round(x) - (this.bw > 3 ? 0.5 : 0), p.y(b.h), 1, Math.max(1, p.y(b.l) - p.y(b.h)));
    if (this.bw > 2) { const y1 = p.y(Math.max(b.o, b.c)), y2 = p.y(Math.min(b.o, b.c)); g.fillRect(Math.round(x - w / 2), y1, w, Math.max(1, y2 - y1)); }
  }
  // merge footprint rows so each displayed row is at least `minPx` tall
  rows(b, rowPx, minPx) {
    const m = this.m, k = Math.max(1, Math.ceil(minPx / Math.max(rowPx, 0.0001))), out = new Map();
    for (const [r, [s, q]] of b.fp) { const kk = Math.floor(r / k); const o = out.get(kk); if (o) { o[0] += s; o[1] += q; } else out.set(kk, [s, q]); }
    return { k, rows: out, size: m.row * k };
  }
  cluster(b, i, rowPx) {
    const g = this.g, p = this.main, x = this.x(i), { rows, size } = this.rows(b, rowPx, 3);
    let mx = 0, poc = null; for (const [r, [s, q]] of rows) if (s + q > mx) { mx = s + q; poc = r; }
    const w = this.bw * 0.86;
    for (const [r, [s, q]] of rows) {
      const y1 = p.y((r + 1) * size), y2 = p.y(r * size), t = (s + q) / mx, d = q - s;
      g.fillStyle = d >= 0 ? upA((0.18 + 0.75 * t).toFixed(2)) : dnA((0.18 + 0.75 * t).toFixed(2));
      g.fillRect(x - w / 2, y1, w * (0.25 + 0.75 * t), Math.max(1, y2 - y1 - (y2 - y1 > 3 ? 1 : 0)));
    }
    if (poc != null) { g.strokeStyle = C.amber; g.strokeRect(x - w / 2, p.y((poc + 1) * size), w, Math.max(1, p.y(poc * size) - p.y((poc + 1) * size))); }
    this.bodyMark(b, x, w);
  }
  bodyMark(b, x, w) { // thin candle outline beside a cluster/footprint
    const g = this.g, p = this.main; g.fillStyle = b.c >= b.o ? C.up : C.dn;
    g.fillRect(x - w / 2 - 3, p.y(Math.max(b.o, b.c)), 2, Math.max(1, Math.abs(p.y(b.o) - p.y(b.c))));
  }
  footprint(b, i, rowPx) {
    const g = this.g, p = this.main, x = this.x(i), fs = Math.min(12, Math.max(9, this.bw / 9));
    const { rows, size } = this.rows(b, rowPx, fs + 3), set = this.app.set, ratio = set.imbRatio || 3;
    let mx = 0, poc = null; for (const [r, [s, q]] of rows) if (s + q > mx) { mx = s + q; poc = r; }
    const w = this.bw * 0.9, left = x - w / 2;
    g.font = MONO(fs); g.textBaseline = 'middle';
    const dec = this.app.qtyDp;
    for (const [r, [s, q]] of rows) {
      const y1 = p.y((r + 1) * size), y2 = p.y(r * size), h = y2 - y1, t = (s + q) / mx, d = q - s;
      { const al = (0.08 + 0.42 * Math.min(1, Math.abs(d) / (mx * 0.5 || 1))).toFixed(2); g.fillStyle = d >= 0 ? upA(al) : dnA(al); }
      g.fillRect(left, y1 + 0.5, w, Math.max(1, h - 1));
      // volume bar behind numbers
      g.fillStyle = inkA(.05); g.fillRect(left, y1 + 0.5, w * t, Math.max(1, h - 1));
      const below = rows.get(r - 1), above = rows.get(r + 1);
      const buyImb = below && q >= ratio * Math.max(below[0], 1e-12) && q > 0, sellImb = above && s >= ratio * Math.max(above[1], 1e-12) && s > 0;
      g.textAlign = 'right'; g.fillStyle = sellImb ? T.dnL : C.ink2; g.font = MONO(fs, sellImb ? 700 : 450);
      g.fillText(this.qty(s, dec), x - 3, y1 + h / 2);
      g.textAlign = 'left'; g.fillStyle = buyImb ? T.upL : C.ink2; g.font = MONO(fs, buyImb ? 700 : 450);
      g.fillText(this.qty(q, dec), x + 3, y1 + h / 2);
    }
    g.fillStyle = inkA(.22); g.fillRect(x - 0.5, p.y(b.h), 1, p.y(b.l) - p.y(b.h));
    if (poc != null) { g.strokeStyle = C.amber; g.lineWidth = 1.2; g.strokeRect(left, p.y((poc + 1) * size), w, p.y(poc * size) - p.y((poc + 1) * size)); g.lineWidth = 1; }
    this.bodyMark(b, x, w);
    // bar summary under the bar
    if (b.bv != null) {
      const d = b.bv - b.sv; g.textAlign = 'center'; g.font = MONO(fs, 600);
      let lowRow = Infinity; for (const r of rows.keys()) lowRow = Math.min(lowRow, r);
      g.fillStyle = d >= 0 ? C.up : C.dn; g.fillText((d >= 0 ? '+' : '') + this.qty(d, dec), x, p.y(lowRow * size) + fs / 2 + 4);
    }
  }
  qty(v, dp) {
    const a = Math.abs(v);
    if (a >= 1e6) return (v / 1e6).toFixed(1) + 'M'; if (a >= 1e4) return (v / 1e3).toFixed(1) + 'k';
    if (a >= 100) return v.toFixed(0); if (a >= 10) return v.toFixed(Math.min(1, dp)); return v.toFixed(Math.min(2, dp));
  }

  // ---------------------------------------------------------------- crosshair
  crosshair() {
    const ms = this.mouse; this.crossIdx = null; if (!ms || ms.x > this.pw || ms.y > this.timeY) return;
    const g = this.g, B = this.m.bars, i = Math.max(0, Math.min(B.length - 1, this.idxAt(ms.x))); this.crossIdx = i;
    g.strokeStyle = C.cross; g.setLineDash([3, 3]); g.beginPath();
    g.moveTo(Math.round(this.x(i)) + 0.5, 0); g.lineTo(Math.round(this.x(i)) + 0.5, this.timeY);
    g.moveTo(0, Math.round(ms.y) + 0.5); g.lineTo(this.pw, Math.round(ms.y) + 0.5); g.stroke(); g.setLineDash([]);
    const inMain = ms.y < this.main.top + this.main.h, pane = inMain ? this.main : (this.subs.find(s => ms.y >= s.p.top && ms.y < s.p.top + s.p.h) || {}).p;
    if (pane) { const v = pane.v(ms.y); g.fillStyle = C.tag; g.fillRect(this.pw + 1, ms.y - 9, this.axisW - 1, 18); g.fillStyle = C.text; g.font = MONO(10.5, 600); g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillText(inMain ? this.fmt(v, this.m.sym.dp) : this.compact(v), this.pw + 4, ms.y); }
    const b = B[i], d = new Date(b.t), dv = b.bv != null ? b.bv - b.sv : null;
    const lines = [
      `${d.toLocaleDateString([], { day: '2-digit', month: 'short' })} ${d.toTimeString().slice(0, 8)}`,
      `O ${this.fmt(b.o, this.m.sym.dp)}  H ${this.fmt(b.h, this.m.sym.dp)}`, `L ${this.fmt(b.l, this.m.sym.dp)}  C ${this.fmt(b.c, this.m.sym.dp)}`,
      `Vol ${this.qty(b.v, 2)}  Trades ${b.n ?? '-'}`,
      dv == null ? 'Delta: no data for this bar' : `Buy ${this.qty(b.bv, 2)}  Sell ${this.qty(b.sv, 2)}  Δ ${dv >= 0 ? '+' : ''}${this.qty(dv, 2)}`,
    ];
    g.font = MONO(10.5); const w = Math.max(...lines.map(l => g.measureText(l).width)) + 20, x0 = ms.x + 16 + w > this.pw ? ms.x - 16 - w : ms.x + 16, y0 = Math.min(ms.y + 12, this.timeY - lines.length * 15 - 10);
    const th = lines.length * 16 + 14; g.save(); g.shadowColor = 'rgba(0,0,0,.28)'; g.shadowBlur = 18; g.shadowOffsetY = 6; g.fillStyle = C.tip; g.fillRect(x0, y0, w, th); g.restore(); g.strokeStyle = C.line2; g.strokeRect(x0 + .5, y0 + .5, w - 1, th - 1);
    g.textAlign = 'left'; g.textBaseline = 'top'; lines.forEach((l, k) => { g.fillStyle = k ? C.text : C.axis; g.fillText(l, x0 + 10, y0 + 8 + k * 16); });
    const tl = d.toTimeString().slice(0, 8), tw = g.measureText(tl).width + 12; g.fillStyle = C.tag; g.fillRect(this.x(i) - tw / 2, this.timeY + 1, tw, 16); g.fillStyle = C.text; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(tl, this.x(i), this.timeY + 9);
  }

  // ---------------------------------------------------------------- interaction
  // When the newest bar is on screen the chart follows it and keeps the empty space you dragged in on the right.
  settle() {
    const B = this.m && this.m.bars; if (!B || !B.length || this.end == null) return;
    const last = B.length - 1;
    if (this.end >= last - 0.5) { this.follow = true; this.gap = Math.max(0, this.end - last); } else this.follow = false;
  }
  reset() { this.yAuto = true; this.follow = true; this.gap = null; this.invalidate(); }
  // momentum after a flick: the chart keeps gliding and eases to a stop
  fling(samples) {
    const now = performance.now(), recent = samples.filter(s => now - s[0] < 90); if (recent.length < 2) return;
    const [t0, x0] = recent[0], [t1, x1] = recent[recent.length - 1]; let v = (x1 - x0) / Math.max(8, t1 - t0); // px per ms
    if (Math.abs(v) < 0.25) return;
    const mom = this.mom = { v }; let last = now;
    const step = t => {
      if (this.mom !== mom) return; const dt = Math.min(40, t - last); last = t;
      this.end -= mom.v * dt / this.bw; mom.v *= Math.pow(0.94, dt / 16); this.follow = false; this.invalidate();
      const B = this.m && this.m.bars; if (B) this.end = Math.max(5, Math.min(this.end, B.length - 1 + this.pw / this.bw - 5));
      if (Math.abs(mom.v) > 0.02) requestAnimationFrame(step); else { this.mom = null; this.settle(); }
    };
    requestAnimationFrame(step);
  }
  bind() {
    const cv = this.cv, pts = new Map(); let drag = null, pinch = null, lastTap = 0, press = null;
    const pos = e => { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    cv.addEventListener('pointerdown', e => {
      cv.setPointerCapture(e.pointerId); const p = pos(e); pts.set(e.pointerId, p); this.active = true;
      if (pts.size === 2) {
        const [a, b] = [...pts.values()]; pinch = { d: Math.abs(a.x - b.x) || 1, bw: this.bw, end: this.end, cx: (a.x + b.x) / 2, dy: Math.abs(a.y - b.y) || 1, rng: [this.yMin, this.yMax] }; drag = null; return;
      }
      const now = Date.now();
      if (now - lastTap < 300) this.reset();
      lastTap = now;
      this.mom = null;
      drag = { x: p.x, y: p.y, end: this.end, yMin: this.yMin, yMax: this.yMax, axis: p.x > this.pw, moved: false, touch: e.pointerType === 'touch', samples: [[performance.now(), p.x]] };
      if (e.pointerType === 'touch') { press = setTimeout(() => { if (drag && !drag.moved) { drag.cross = true; this.mouse = p; this.invalidate(); } }, 380); }
      else this.mouse = p;
    });
    cv.addEventListener('pointermove', e => {
      const p = pos(e); if (pts.has(e.pointerId)) pts.set(e.pointerId, p);
      if (pinch && pts.size >= 2) {
        const [a, b] = [...pts.values()], d = Math.abs(a.x - b.x) || 1;
        this.bw = Math.max(1.5, Math.min(240, pinch.bw * d / pinch.d));
        const idx = pinch.end - (this.pw - pinch.cx - pinch.bw / 2) / pinch.bw; this.end = idx + (this.pw - pinch.cx - this.bw / 2) / this.bw;
        const dy = Math.abs(a.y - b.y) || 1;
        if (pinch.dy > 60 && dy > 60 && Math.abs(dy / pinch.dy - 1) > 0.15) { const mid = (pinch.rng[0] + pinch.rng[1]) / 2, h = (pinch.rng[1] - pinch.rng[0]) * pinch.dy / dy; this.yAuto = false; this.yMin = mid - h / 2; this.yMax = mid + h / 2; }
        this.follow = false; this.invalidate(); return;
      }
      if (drag) {
        if (drag.cross) { this.mouse = p; this.invalidate(); return; }
        const dx = p.x - drag.x, dy = p.y - drag.y; if (Math.abs(dx) + Math.abs(dy) > 4) { drag.moved = true; clearTimeout(press); }
        if (!drag.moved) return;
        if (drag.axis) { const f = Math.exp(dy / 150), mid = (drag.yMin + drag.yMax) / 2, h = (drag.yMax - drag.yMin) * f; this.yAuto = false; this.yMin = mid - h / 2; this.yMax = mid + h / 2; }
        else {
          this.end = drag.end - dx / this.bw; this.follow = false;
          drag.samples.push([performance.now(), p.x]); if (drag.samples.length > 6) drag.samples.shift();
          if (!this.yAuto) { const sh = dy / this.main.h * (drag.yMax - drag.yMin); this.yMin = drag.yMin + sh; this.yMax = drag.yMax + sh; }
        }
        if (!drag.touch) this.mouse = p;
        this.invalidate(); return;
      }
      if (e.pointerType !== 'touch') { this.mouse = p; this.invalidate(); }
    });
    const up = e => {
      pts.delete(e.pointerId); clearTimeout(press); if (!pts.size) this.active = false;
      if (pts.size < 2) pinch = null;
      if (drag && drag.touch) this.mouse = null;
      if (drag && !drag.moved && !drag.touch && drag.cross) this.mouse = null;
      if (drag && drag.moved && !drag.axis && !drag.cross) this.fling(drag.samples);
      drag = null;
      if (!this.mom) this.settle();
      this.invalidate();
    };
    cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
    cv.addEventListener('pointerleave', e => { if (e.pointerType !== 'touch' && !drag) { this.mouse = null; this.invalidate(); } });
    cv.addEventListener('wheel', e => {
      e.preventDefault(); const p = pos(e);
      if (p.x > this.pw || e.shiftKey) { const f = Math.exp(e.deltaY / 400), mid = (this.yMin + this.yMax) / 2, h = (this.yMax - this.yMin) * f; this.yAuto = false; this.yMin = mid - h / 2; this.yMax = mid + h / 2; this.invalidate(); return; }
      const idx = this.end - (this.pw - p.x - this.bw / 2) / this.bw, f = Math.exp(-e.deltaY / 500);
      this.bw = Math.max(1.5, Math.min(240, this.bw * f)); this.end = idx + (this.pw - p.x - this.bw / 2) / this.bw;
      this.settle(); this.invalidate();
    }, { passive: false });
    cv.addEventListener('dblclick', () => this.reset());
    new ResizeObserver(() => this.invalidate()).observe(cv);
  }
}
