// Every chart study: order flow tools, classic indicators, and user-written ones.
// calc(bars, params, env) -> result (cached by the chart); draw(env, result, params) paints it.
import * as ta from './ta.js?v=1797670188';
const { isN, col, clamp } = ta;

// ------------------------------------------------------------------ drawing helpers
function line(env, a, color, w = 1.5, dash) {
  const { g, ch, pane, i0, i1 } = env; g.strokeStyle = color; g.lineWidth = w; if (dash) g.setLineDash(dash);
  g.beginPath(); let on = false;
  for (let i = Math.max(0, i0 - 1); i <= Math.min(a.length - 1, i1 + 1); i++) {
    const v = a[i]; if (!isN(v)) { on = false; continue; }
    const x = ch.x(i), y = pane.y(v); if (on) g.lineTo(x, y); else { g.moveTo(x, y); on = true; }
  }
  g.stroke(); g.setLineDash([]); g.lineWidth = 1;
}
function stepLine(env, a, color, w = 1.2, dash) {
  const { g, ch, pane, i0, i1 } = env; g.strokeStyle = color; g.lineWidth = w; if (dash) g.setLineDash(dash);
  g.beginPath(); let prev = null;
  for (let i = i0; i <= Math.min(a.length - 1, i1); i++) {
    const v = a[i]; if (!isN(v)) { prev = null; continue; }
    const x0 = ch.x(i) - ch.bw / 2, x1 = ch.x(i) + ch.bw / 2, y = pane.y(v);
    if (prev === null || prev !== v) g.moveTo(x0, y); g.lineTo(x1, y); prev = v;
  }
  g.stroke(); g.setLineDash([]); g.lineWidth = 1;
}
function hist(env, a, color, base = 0) {
  const { g, ch, pane, i0, i1 } = env, w = Math.max(1, ch.bw * 0.7), yb = pane.y(base);
  for (let i = i0; i <= Math.min(a.length - 1, i1); i++) {
    const v = a[i]; if (!isN(v)) continue; const y = pane.y(v);
    g.fillStyle = typeof color === 'function' ? color(v, i) : color; g.fillRect(ch.x(i) - w / 2, Math.min(y, yb), w, Math.max(1, Math.abs(y - yb)));
  }
}
function band(env, up, lo, fill) {
  const { g, ch, pane, i0, i1 } = env; g.fillStyle = fill; let seg = [];
  const flush = () => { if (seg.length > 1) { g.beginPath(); seg.forEach((i, k) => k ? g.lineTo(ch.x(i), pane.y(up[i])) : g.moveTo(ch.x(i), pane.y(up[i]))); for (let k = seg.length - 1; k >= 0; k--) g.lineTo(ch.x(seg[k]), pane.y(lo[seg[k]])); g.closePath(); g.fill(); } seg = []; };
  for (let i = Math.max(0, i0 - 1); i <= Math.min(up.length - 1, i1 + 1); i++) { if (isN(up[i]) && isN(lo[i])) seg.push(i); else flush(); } flush();
}
function hline(env, v, color, dash, label) {
  const { g, ch, pane } = env; if (!isN(v)) return; const y = Math.round(pane.y(v)) + 0.5;
  g.strokeStyle = color; if (dash) g.setLineDash(dash); g.beginPath(); g.moveTo(0, y); g.lineTo(ch.pw, y); g.stroke(); g.setLineDash([]);
  if (label) { g.fillStyle = color; g.font = MONO10; g.textAlign = 'right'; g.textBaseline = 'bottom'; g.fillText(label, ch.pw - 4, y - 1); }
}
function segment(env, i0, i1, v, color, dash, label, w = 1) {
  const { g, ch, pane } = env; if (!isN(v)) return; const y = Math.round(pane.y(v)) + 0.5;
  g.strokeStyle = color; g.lineWidth = w; if (dash) g.setLineDash(dash); g.beginPath(); g.moveTo(ch.x(i0) - ch.bw / 2, y); g.lineTo(ch.x(i1) + ch.bw / 2, y); g.stroke(); g.setLineDash([]); g.lineWidth = 1;
  if (label) { g.fillStyle = color; g.font = MONO10; g.textAlign = 'left'; g.textBaseline = 'bottom'; g.fillText(label, Math.max(2, ch.x(i0) - ch.bw / 2 + 2), y - 1); }
}
const MONO10 = '600 10px "Roboto Mono Variable", ui-monospace, monospace';
const hexA = (hex, a) => { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; };
const fx = (v, d = 2) => isN(v) ? (Math.abs(v) >= 1e6 ? (v / 1e6).toFixed(2) + 'M' : Math.abs(v) >= 1e4 ? (v / 1e3).toFixed(1) + 'k' : v.toFixed(d)) : '–';
const fitArrays = (...keys) => (r, i0, i1) => { let lo = Infinity, hi = -Infinity; for (const k of keys) { const a = r && r[k]; if (!a) continue; for (let i = i0; i <= i1; i++) if (isN(a[i])) { lo = Math.min(lo, a[i]); hi = Math.max(hi, a[i]); } } return isN(lo) ? [lo, hi] : null; };
const dayKey = t => Math.floor(t / 864e5);
// Trading sessions: crypto days start 00:00 UTC; CME-style markets (gold, Nasdaq, S&P stand-ins) start 18:00 New York time.
const NY = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', timeZoneName: 'shortOffset' }), nyCache = new Map();
function nyOffsetH(t) {
  const h = Math.floor(t / 36e5); let o = nyCache.get(h);
  if (o == null) { const z = NY.formatToParts(new Date(t)).find(x => x.type === 'timeZoneName'); o = parseInt((z && z.value || 'GMT-5').replace('GMT', ''), 10); if (!Number.isFinite(o)) o = -5; nyCache.set(h, o); }
  return o;
}
export const sessKey = (t, cme) => cme ? Math.floor((t + (nyOffsetH(t) + 6) * 36e5) / 864e5) : Math.floor(t / 864e5);
export function sessionStart(t, cme) {
  if (!cme) return Math.floor(t / 864e5) * 864e5;
  const k = sessKey(t, cme); let s = k * 864e5 - (nyOffsetH(t) + 6) * 36e5;
  if (sessKey(s, cme) !== k) s += 36e5; if (sessKey(s - 1, cme) === k) s -= 36e5;
  return s;
}
const isCme = m => !!(m && m.sym && m.sym.standIn);
function days(bars, cme = false) { const out = []; let cur = null; bars.forEach((b, i) => { const d = sessKey(b.t, cme); if (!cur || cur.d !== d) { cur = { d, i0: i, i1: i, h: b.h, l: b.l, o: b.o, c: b.c }; out.push(cur); } else { cur.i1 = i; cur.h = Math.max(cur.h, b.h); cur.l = Math.min(cur.l, b.l); cur.c = b.c; } }); return out; }

// volume at price for bars a..b (footprint rows where we have them, else the bar's volume spread over its range)
export function profileOf(bars, a, b, row) {
  const map = new Map();
  for (let i = Math.max(0, a); i <= b && i < bars.length; i++) {
    const x = bars[i];
    if (x.fp && x.fp.size) { for (const [r, [s, q]] of x.fp) { const o = map.get(r); if (o) { o[0] += s; o[1] += q; } else map.set(r, [s, q]); } continue; }
    if (!x.v) continue;
    const r0 = Math.floor(x.l / row + 1e-9), r1 = Math.floor(x.h / row + 1e-9), n = r1 - r0 + 1, buy = x.bv != null && x.v ? x.bv / x.v : 0.5;
    if (n > 2000) continue;
    for (let r = r0; r <= r1; r++) { const o = map.get(r), v = x.v / n; if (o) { o[0] += v * (1 - buy); o[1] += v * buy; } else map.set(r, [v * (1 - buy), v * buy]); }
  }
  return map;
}
function valueArea(map, pct) {
  const rows = [...map.keys()].sort((x, y) => x - y); if (!rows.length) return null;
  const tot = r => { const o = map.get(r); return o ? o[0] + o[1] : 0; };
  let poc = rows[0]; for (const r of rows) if (tot(r) > tot(poc)) poc = r;
  const all = rows.reduce((a, r) => a + tot(r), 0); let lo = poc, hi = poc, acc = tot(poc);
  while (acc < all * pct && (lo > rows[0] || hi < rows[rows.length - 1])) {
    const up = hi < rows[rows.length - 1] ? tot(hi + 1) : -1, dn = lo > rows[0] ? tot(lo - 1) : -1;
    if (up >= dn) { hi++; acc += Math.max(0, up); } else { lo--; acc += Math.max(0, dn); }
  }
  return { poc, lo, hi, rows, max: tot(poc) };
}

// ------------------------------------------------------------------ order flow studies
const heatmap = {
  id: 'heatmap', name: 'Heatmap (order book)', group: 'Order flow', pane: 'main', layer: 'under', noLegend: true,
  def: { contrast: 1.6, opacity: 0.9, bbo: true, filter: 0 },
  schema: { contrast: { label: 'Contrast', min: 0.5, max: 4, step: 0.1 }, opacity: { label: 'Opacity', min: 0.1, max: 1, step: 0.05 }, bbo: { label: 'Best bid/ask lines' }, filter: { label: 'Hide sizes below (%)', min: 0, max: 60, step: 1 } },
  draw(env, r, p) {
    const { g, ch, m, pane } = env, L = m.heatLayer; if (!L || !L.n || L.R0 == null) return;
    L.setLook(p.contrast, p.filter, m.heat);
    const x0 = ch.tx(L.t0), x1 = ch.tx(L.t0 + L.n * L.step), y0 = pane.y((L.R1 + 1) * L.row), y1 = pane.y(L.R0 * L.row);
    if (x1 < 0 || x0 > ch.pw) return;
    g.globalAlpha = p.opacity; g.imageSmoothingEnabled = (x1 - x0) < L.n; g.imageSmoothingQuality = 'medium';
    g.drawImage(L.cv, 0, 0, L.n, L.cv.height, x0, y0, x1 - x0, y1 - y0);
    g.globalAlpha = 1; g.imageSmoothingEnabled = true;
    if (p.bbo) {
      const H = m.heat, tv = m.bars[Math.max(0, env.i0)].t;
      let lo = 0, hi = H.length; while (lo < hi) { const k = (lo + hi) >> 1; if (H[k].t < tv) lo = k + 1; else hi = k; }
      for (const [k, c] of [['bid', 'rgba(61,187,138,.85)'], ['ask', 'rgba(229,87,77,.85)']]) {
        g.strokeStyle = c; g.lineWidth = 1; g.beginPath(); let on = false, py = 0, pt = 0;
        for (let j = Math.max(0, lo - 1); j < H.length; j++) {
          const s = H[j]; if (!isN(s[k])) { on = false; continue; }
          const x = ch.tx(s.t), y = pane.y(s[k]); if (x > ch.pw + 4) break;
          if (on && s.t - pt < L.step * 3) { g.lineTo(x, py); g.lineTo(x, y); } else g.moveTo(x, y);
          on = true; py = y; pt = s.t;
        }
        g.stroke();
      }
    }
  },
};
const vprofile = {
  id: 'vprofile', heavy: true, name: 'Volume Profile', group: 'Order flow', pane: 'main', layer: 'under',
  def: { mode: 'session', prev: true, width: 22, va: 70, poc: true, lines: true, split: true, bars: 300, ver: 2 },
  schema: { mode: { label: 'Range', opts: ['session', 'days', 'visible', 'lastbars'] }, prev: { label: "Previous session's POC / VAH / VAL" }, width: { label: 'Width (% of chart)', min: 5, max: 60, step: 1 }, va: { label: 'Value area %', min: 50, max: 95, step: 1 }, poc: { label: 'POC line' }, lines: { label: 'VAH / VAL lines' }, split: { label: 'Show buy/sell split' }, bars: { label: 'Bars (last bars mode)', min: 20, max: 5000, step: 10 } },
  calc(bars, p, { m, row }) {
    const cme = isCme(m);
    if (p.mode === 'days') return days(bars, cme).map(d => ({ ...d, prof: profileOf(bars, d.i0, d.i1, row) }));
    if (p.mode !== 'session' || !bars.length) return [];
    const ds = days(bars, cme), cur = ds[ds.length - 1], prev = ds.length > 1 ? ds[ds.length - 2] : null;
    const out = { cur: profileOf(bars, cur.i0, cur.i1, row), from: cur.i0 };
    // only trust the previous session if we hold it from (near) its start
    if (prev && p.prev && bars[prev.i0].t - sessionStart(bars[prev.i0].t, cme) < 2 * 36e5) out.prevVa = valueArea(profileOf(bars, prev.i0, prev.i1, row), p.va / 100);
    return out;
  },
  draw(env, r, p) {
    const { g, ch, m, B, i0, i1, pane } = env;
    if (p.mode === 'days') { if (r) for (const d of r) if (d.i1 >= i0 && d.i0 <= i1) drawProfile(env, d.prof, p, ch.x(d.i0) - ch.bw / 2, Math.max(20, (d.i1 - d.i0 + 1) * ch.bw * (p.width / 40)), 'left'); return; }
    if (p.mode === 'session') {
      if (!r || !r.cur) return;
      const pv = r.prevVa;
      if (pv) {
        const lv = [[(pv.poc + 0.5) * m.row, 'pPOC', 'rgba(242,181,58,.55)'], [(pv.hi + 1) * m.row, 'pVAH', 'rgba(238,231,216,.35)'], [pv.lo * m.row, 'pVAL', 'rgba(238,231,216,.35)']];
        g.font = MONO10; g.textAlign = 'left'; g.textBaseline = 'bottom';
        for (const [v, t, c] of lv) {
          const y = Math.round(pane.y(v)) + 0.5; if (y < pane.top || y > pane.top + pane.h) continue;
          g.strokeStyle = c; g.setLineDash([2, 4]); g.beginPath(); g.moveTo(0, y); g.lineTo(ch.pw, y); g.stroke(); g.setLineDash([]);
          g.fillStyle = c; g.fillText(t + ' ' + ch.fmt(v, m.sym.dp), 6, y - 2);
        }
      }
      drawProfile(env, r.cur, p, ch.pw, ch.pw * p.width / 100, 'right');
      return;
    }
    const a = p.mode === 'lastbars' ? B.length - p.bars : i0, b = p.mode === 'lastbars' ? B.length - 1 : i1;
    drawProfile(env, profileOf(B, a, b, m.row), p, ch.pw, ch.pw * p.width / 100, 'right');
  },
  info: () => '',
};
function drawProfile(env, map, p, x0, width, side) {
  const { g, ch, m, pane } = env, va = valueArea(map, p.va / 100); if (!va) return;
  const pxRow = pane.h / ((pane.max - pane.min) / m.row), k = Math.max(1, Math.ceil(2 / pxRow)), merged = new Map();
  for (const [r, o] of map) { const kk = Math.floor(r / k), x = merged.get(kk); if (x) { x[0] += o[0]; x[1] += o[1]; } else merged.set(kk, [o[0], o[1]]); }
  let mx = 0; for (const o of merged.values()) mx = Math.max(mx, o[0] + o[1]);
  const size = m.row * k;
  for (const [kk, [s, q]] of merged) {
    const y1 = pane.y((kk + 1) * size), y2 = pane.y(kk * size); if (y2 < pane.top || y1 > pane.top + pane.h) continue;
    const inVa = kk * k >= va.lo && kk * k <= va.hi, w = (s + q) / mx * width, h = Math.max(1, y2 - y1 - (y2 - y1 > 3 ? 1 : 0));
    const a = inVa ? 0.5 : 0.22;
    if (p.split) {
      const ws = s / (s + q || 1) * w;
      g.fillStyle = `rgba(229,87,77,${a})`; side === 'right' ? g.fillRect(x0 - w, y1, ws, h) : g.fillRect(x0, y1, ws, h);
      g.fillStyle = `rgba(61,187,138,${a})`; side === 'right' ? g.fillRect(x0 - w + ws, y1, w - ws, h) : g.fillRect(x0 + ws, y1, w - ws, h);
    } else { g.fillStyle = `rgba(185,178,163,${a})`; side === 'right' ? g.fillRect(x0 - w, y1, w, h) : g.fillRect(x0, y1, w, h); }
  }
  // labels for levels off the top or bottom of the chart stay pinned to that edge with an arrow, stacked
  let upN = 0, dnN = 0;
  const lab = (y, text, color) => {
    let yy = y, t = text; const top = pane.top + 10, bot = pane.top + pane.h - 10;
    if (y < top) { yy = top + 18 * upN++; t = '▲ ' + text; } else if (y > bot) { yy = bot - 18 * dnN++; t = '▼ ' + text; }
    g.font = MONO10; const w = g.measureText(t).width + 10; g.fillStyle = 'rgba(14,14,13,.85)'; g.fillRect(ch.pw - w - 2, yy - 8, w, 16); g.fillStyle = color; g.textAlign = 'right'; g.textBaseline = 'middle'; g.fillText(t, ch.pw - 7, yy);
  };
  const across = (y, color, dash, lw) => { g.strokeStyle = color; g.lineWidth = lw; g.setLineDash(dash); g.beginPath(); if (side === 'right') { g.moveTo(0, y); g.lineTo(ch.pw, y); } else { g.moveTo(x0, y); g.lineTo(x0 + width * 1.6, y); } g.stroke(); g.setLineDash([]); g.lineWidth = 1; };
  if (p.lines) {
    const yh = pane.y((va.hi + 1) * m.row), yl = pane.y(va.lo * m.row);
    across(yh, 'rgba(238,231,216,.5)', [5, 4], 1); across(yl, 'rgba(238,231,216,.5)', [5, 4], 1);
    if (side === 'right') { lab(yh, 'VAH ' + ch.fmt((va.hi + 1) * m.row, m.sym.dp), '#EEE7D8'); lab(yl, 'VAL ' + ch.fmt(va.lo * m.row, m.sym.dp), '#EEE7D8'); }
  }
  if (p.poc) {
    const y = pane.y((va.poc + 0.5) * m.row); across(y, '#F2B53A', [], 1.4);
    if (side === 'right') lab(y, 'POC ' + ch.fmt((va.poc + 0.5) * m.row, m.sym.dp), '#F2B53A');
  }
}

const hvn = {
  id: 'hvn', heavy: true, name: 'HVN Levels', group: 'Order flow', pane: 'main', layer: 'under',
  def: { block: 60, strength: 50, per: 2, text: true },
  schema: { block: { label: 'Block (minutes)', min: 5, max: 1440, step: 5 }, strength: { label: 'Min strength %', min: 10, max: 100, step: 5 }, per: { label: 'Levels per block', min: 1, max: 5, step: 1 }, text: { label: 'Show volume and buy %' } },
  calc(bars, p, { row, tf }) {
    const blk = Math.max(p.block * 6e4, tf), zones = [], groups = new Map(), now = bars.length ? bars[bars.length - 1].t + tf : 0;
    bars.forEach((b, i) => { const k = Math.floor(b.t / blk); const x = groups.get(k); if (x) x.i1 = i; else groups.set(k, { i0: i, i1: i }); });
    for (const [k, { i0, i1 }] of groups) {
      const start = k * blk, end = start + blk; if (end > now) continue;
      const prof = profileOf(bars, i0, i1, row); if (!prof.size) continue;
      const keys = [...prof.keys()], lo = Math.min(...keys), n = Math.max(...keys) - lo + 1; if (n > 3000) continue;
      const raw = new Float64Array(n), rb = new Float64Array(n);
      for (const [r, [s, q]] of prof) { raw[r - lo] = s + q; rb[r - lo] = q; }
      const sm = new Float64Array(n); for (let i = 0; i < n; i++) { let a = 0, c = 0; for (let j = Math.max(0, i - 2); j <= Math.min(n - 1, i + 2); j++) { a += raw[j]; c++; } sm[i] = a / c; }
      let mx = 0; for (const v of sm) mx = Math.max(mx, v);
      const used = new Uint8Array(n), order = [...sm.keys()].sort((x, y) => sm[y] - sm[x]); let found = 0;
      for (const i of order) {
        if (found >= p.per || sm[i] < mx * p.strength / 100) break;
        if (used[i]) continue; let peak = true; for (let j = Math.max(0, i - 4); j <= Math.min(n - 1, i + 4); j++) if (sm[j] > sm[i]) { peak = false; break; } if (!peak) continue;
        let a = i, z = i;
        while (a > 0 && !used[a - 1] && sm[a - 1] >= sm[i] * 0.6 && i - a < 8) a--;
        while (z < n - 1 && !used[z + 1] && sm[z + 1] >= sm[i] * 0.6 && z - i < 8) z++;
        let v = 0, bv = 0; for (let j = a; j <= z; j++) { v += raw[j]; bv += rb[j]; }
        for (let j = Math.max(0, a - 3); j <= Math.min(n - 1, z + 3); j++) used[j] = 1;
        const zl = (lo + a) * row, zh = (lo + z + 1) * row;
        let endIdx = null; for (let j = i1 + 1; j < bars.length; j++) if (bars[j].l <= zh && bars[j].h >= zl) { endIdx = j; break; }
        zones.push({ i0, from: i1 + 1, end: endIdx, lo: zl, hi: zh, v, buy: v ? bv / v : 0.5 }); found++;
      }
    }
    return zones;
  },
  draw(env, zones, p) {
    const { g, ch, pane, B, i0, i1 } = env; g.font = MONO10; g.textBaseline = 'middle';
    for (const z of zones) {
      const end = z.end ?? B.length + 30; if (end < i0 || z.i0 > i1) continue;
      const x1 = Math.max(0, ch.x(z.i0) - ch.bw / 2), x2 = Math.min(ch.pw, ch.x(end) + ch.bw / 2), y = pane.y(z.hi), h = Math.max(3, pane.y(z.lo) - y);
      const buy = z.buy >= 0.5, live = z.end == null;
      g.fillStyle = buy ? `rgba(64,140,180,${live ? 0.34 : 0.12})` : `rgba(242,181,58,${live ? 0.3 : 0.1})`; g.fillRect(x1, y, x2 - x1, h);
      if (live) { g.fillStyle = buy ? 'rgba(96,178,220,.8)' : 'rgba(242,181,58,.8)'; g.fillRect(x1, y, x2 - x1, 1); g.fillRect(x1, y + h - 1, x2 - x1, 1); }
      if (p.text && x2 - x1 > 70) { const t = `${fx(z.v, 0)} | ${Math.round(Math.max(z.buy, 1 - z.buy) * 100)}%`; g.font = MONO10; g.textAlign = 'left'; g.textBaseline = 'middle'; const lx = Math.max(x1, 0) + 6; g.fillStyle = 'rgba(14,14,13,.7)'; g.fillRect(lx - 3, y + h / 2 - 7, g.measureText(t).width + 6, 14); g.fillStyle = '#EEE7D8'; g.fillText(t, lx, y + h / 2); }
    }
  },
  info: z => `${z.filter(x => x.end == null).length} untouched`,
};

const bubbles = {
  id: 'bubbles', name: 'Big Trades', group: 'Order flow', pane: 'main', layer: 'top',
  def: { scale: 1, label: 'usd', side: 'both', opacity: 0.55 },
  schema: { scale: { label: 'Bubble size', min: 0.3, max: 3, step: 0.1 }, label: { label: 'Label', opts: ['usd', 'qty', 'none'] }, side: { label: 'Show', opts: ['both', 'buy', 'sell'] }, opacity: { label: 'Opacity', min: 0.1, max: 1, step: 0.05 } },
  draw(env, _r, p) {
    const { g, ch, m, pane, B } = env, thr = m.set.big || m.sym.big, L = m.big; if (!L.length || !B.length) return;
    const tA = B[Math.max(0, env.i0)].t, tB = B[Math.min(B.length - 1, env.i1)].t + m.tf;
    let lo = 0, hi = L.length; while (lo < hi) { const k = (lo + hi) >> 1; if (L[k].t < tA) lo = k + 1; else hi = k; }
    g.textAlign = 'center'; g.textBaseline = 'middle';
    const vis = [];
    for (let i = lo; i < L.length && L[i].t < tB; i++) {
      const o = L[i]; if (o.usd < thr || (p.side === 'buy' && o.s < 0) || (p.side === 'sell' && o.s > 0)) continue;
      const x = ch.tx(o.t), y = pane.y(o.p), r = Math.min(46, 6 + 9 * Math.sqrt(o.usd / thr)) * p.scale;
      if (x + r < 0 || x - r > ch.pw) continue;
      vis.push({ o, x, y, r });
      g.beginPath(); g.arc(x, y, r, 0, 7); g.fillStyle = o.s > 0 ? `rgba(61,187,138,${p.opacity})` : `rgba(229,87,77,${p.opacity})`; g.fill();
      g.lineWidth = 1.2; g.strokeStyle = o.s > 0 ? '#7FE0B8' : '#FF9A90'; g.stroke(); g.lineWidth = 1;
    }
    if (p.label === 'none') return;
    // Labels last, biggest first; a label that would overlap one already drawn is skipped.
    vis.sort((a, b) => b.o.usd - a.o.usd);
    const boxes = [];
    for (const v of vis) {
      if (v.r < 9) continue;
      const fs = Math.max(9, Math.min(13, v.r * 0.55)), t = p.label === 'usd' ? '$' + fx(v.o.usd, 0) : fx(v.o.q, v.o.q < 10 ? 2 : 1);
      g.font = `600 ${fs}px "Roboto Mono Variable", ui-monospace, monospace`;
      const w = g.measureText(t).width + 4, h = fs + 3, bx = { l: v.x - w / 2, r: v.x + w / 2, t: v.y - h / 2, b: v.y + h / 2 };
      if (boxes.some(q => bx.l < q.r && bx.r > q.l && bx.t < q.b && bx.b > q.t)) continue;
      boxes.push(bx);
      g.fillStyle = '#F6F0E2'; g.fillText(t, v.x, v.y);
    }
  },
  info: (r, i, p) => '',
};

const trend = {
  id: 'trend', heavy: true, name: 'Advanced Overall Trend', group: 'Order flow', pane: 'main', layer: 'top',
  def: { fast: 20, mid: 50, slow: 200, len: 20, htf: 4, tint: true },
  schema: { fast: { label: 'Fast EMA', min: 2, max: 200 }, mid: { label: 'Mid EMA', min: 5, max: 400 }, slow: { label: 'Slow EMA', min: 20, max: 1000 }, len: { label: 'Slope / CVD window', min: 5, max: 200 }, htf: { label: 'Higher timeframe (x)', min: 2, max: 24 }, tint: { label: 'Tint background' } },
  calc(bars, p, { tf }) {
    const c = col(bars, 'c'), e1 = ta.ema(c, p.fast), e2 = ta.ema(c, p.mid), e3 = ta.ema(c, p.slow), a = ta.atr(bars, 14), vw = ta.vwap(bars).v;
    const slope = ta.linreg(c, p.len).slope, cd = ta.cumDelta(bars), cdc = cd.map(x => x.c), okd = cd.map(x => x.ok), cds = ta.linreg(cdc, p.len).slope, vavg = ta.sma(bars.map(b => b.v), p.len);
    const adx = ta.dmi(bars, 14).adx;
    const H = ta.htf(bars, tf, p.htf, gs => { const gc = gs.map(x => x.c), ge = ta.ema(gc, 20), sd = ta.stdev(gc, 20); return gc.map((v, i) => isN(ge[i]) && sd[i] > 0 ? clamp((v - ge[i]) / sd[i], -1, 1) : NaN); });
    const score = bars.map((b, i) => {
      const parts = [];
      const sg = (x, y) => isN(x) && isN(y) ? Math.sign(x - y) : NaN;
      const al = [sg(b.c, e1[i]), sg(e1[i], e2[i]), sg(e2[i], e3[i])].filter(isN); if (al.length) parts.push([al.reduce((s, x) => s + x, 0) / al.length, 0.25]);
      if (isN(vw[i]) && a[i] > 0) parts.push([clamp((b.c - vw[i]) / a[i], -1, 1), 0.15]);
      if (isN(slope[i]) && a[i] > 0) parts.push([clamp(slope[i] * p.len / (2 * a[i]), -1, 1), 0.2]);
      let full = true; for (let j = i - p.len + 1; j <= i; j++) if (j < 0 || !okd[j]) { full = false; break; }
      if (full && isN(cds[i]) && vavg[i] > 0) parts.push([clamp(cds[i] / (vavg[i] * 0.15), -1, 1), 0.2]);
      if (isN(H[i])) parts.push([H[i], 0.2]);
      if (parts.length < 2) return NaN;
      const w = parts.reduce((s, x) => s + x[1], 0); return 100 * parts.reduce((s, x) => s + x[0] * x[1], 0) / w;
    });
    return { score, adx };
  },
  draw(env, r, p) {
    const { g, ch, pane, i0, i1, B } = env, h = 7, y = pane.top + pane.h - h;
    for (let i = i0; i <= i1; i++) {
      const s = r.score[i]; if (!isN(s)) continue; const a = Math.min(1, Math.abs(s) / 70), chop = r.adx[i] < 18;
      const c = s > 15 ? `rgba(61,187,138,${0.3 + 0.7 * a})` : s < -15 ? `rgba(229,87,77,${0.3 + 0.7 * a})` : 'rgba(143,136,123,.5)';
      g.fillStyle = c; g.fillRect(ch.x(i) - ch.bw / 2, y, ch.bw + 0.5, chop ? h / 2 : h);
      if (p.tint && Math.abs(s) > 35) { g.fillStyle = s > 0 ? 'rgba(61,187,138,0.035)' : 'rgba(229,87,77,0.035)'; g.fillRect(ch.x(i) - ch.bw / 2, pane.top, ch.bw + 0.5, pane.h - h); }
    }
    const last = r.score[B.length - 1]; env.ch.app.trendNow = { score: last, adx: r.adx[B.length - 1] };
  },
  info: (r, i) => trendLabel(r.score[i], r.adx[i]),
};
export function trendLabel(s, adx) {
  if (!isN(s)) return 'not enough data';
  const t = s > 60 ? 'Strong uptrend' : s > 25 ? 'Uptrend' : s > -25 ? 'Range / no clear trend' : s > -60 ? 'Downtrend' : 'Strong downtrend';
  return `${t} ${s >= 0 ? '+' : ''}${s.toFixed(0)}${isN(adx) && adx < 18 ? ' · choppy' : ''}`;
}

const domination = {
  id: 'domination', name: 'Buyer / Seller Domination', group: 'Order flow', pane: 'sub', h: 70, fixed: [-50, 50], dp: 0,
  def: { smooth: 10 }, schema: { smooth: { label: 'Smoothing bars', min: 1, max: 100 } },
  calc(bars, p) {
    const pct = bars.map(b => b.bv != null && b.bv + b.sv > 0 ? 100 * b.bv / (b.bv + b.sv) - 50 : NaN);
    const wsum = bars.map((b, i) => { let x = 0, y = 0; for (let j = Math.max(0, i - p.smooth + 1); j <= i; j++) if (bars[j].bv != null) { x += bars[j].bv; y += bars[j].sv; } return x + y > 0 ? 100 * x / (x + y) - 50 : NaN; });
    return { pct, sm: wsum };
  },
  draw(env, r) { hist(env, r.pct, v => v >= 0 ? 'rgba(61,187,138,.75)' : 'rgba(229,87,77,.75)'); line(env, r.sm, '#EEE7D8', 1.3); hline(env, 0, '#2E2C27'); },
  info(r, i, p) { const v = r.sm[i]; return isN(v) ? `buyers ${(50 + v).toFixed(0)}% / sellers ${(50 - v).toFixed(0)}% (last ${p.smooth} bars)` : 'no buy/sell data'; },
};

const volume = {
  id: 'volume', name: 'Volume', group: 'Order flow', pane: 'sub', h: 70, def: { split: true, ma: 20 }, schema: { split: { label: 'Split buy / sell' }, ma: { label: 'Average (0 = off)', min: 0, max: 200 } },
  calc(bars, p) { const v = bars.map(b => b.v); return { v, b: bars.map(b => b.bv ?? NaN), ma: p.ma ? ta.sma(v, p.ma) : null }; },
  range: (r, i0, i1) => { let hi = 0; for (let i = i0; i <= i1; i++) hi = Math.max(hi, r.v[i] || 0); return [0, hi]; },
  draw(env, r, p) {
    const { g, ch, pane, i0, i1, B } = env, w = Math.max(1, ch.bw * 0.7), yb = pane.y(0);
    for (let i = i0; i <= i1; i++) {
      const v = r.v[i], b = r.b[i], x = ch.x(i) - w / 2;
      if (p.split && isN(b)) { const yv = pane.y(v), yb2 = pane.y(b); g.fillStyle = 'rgba(61,187,138,.8)'; g.fillRect(x, yb2, w, yb - yb2); g.fillStyle = 'rgba(229,87,77,.8)'; g.fillRect(x, yv, w, yb2 - yv); }
      else { g.fillStyle = B[i].c >= B[i].o ? 'rgba(61,187,138,.6)' : 'rgba(229,87,77,.6)'; g.fillRect(x, pane.y(v), w, yb - pane.y(v)); }
    }
    if (r.ma) line(env, r.ma, '#F2B53A', 1.2);
  },
  info: (r, i) => `${fx(r.v[i])}${isN(r.b[i]) ? `  buy ${fx(r.b[i])} sell ${fx(r.v[i] - r.b[i])}` : ''}`,
};
const delta = {
  id: 'delta', name: 'Delta', group: 'Order flow', pane: 'sub', h: 70, def: {}, schema: {},
  calc: bars => ({ d: col(bars, 'delta') }),
  draw(env, r) { hist(env, r.d, v => v >= 0 ? 'rgba(61,187,138,.85)' : 'rgba(229,87,77,.85)'); hline(env, 0, '#2E2C27'); },
  info: (r, i) => isN(r.d[i]) ? fx(r.d[i]) : 'no data',
};
const deltaPct = {
  id: 'deltapct', name: 'Delta %', group: 'Order flow', pane: 'sub', h: 60, def: {}, schema: {},
  calc: bars => ({ d: bars.map(b => b.bv != null && b.v ? 100 * (b.bv - b.sv) / b.v : NaN) }),
  draw(env, r) { hist(env, r.d, v => v >= 0 ? 'rgba(61,187,138,.85)' : 'rgba(229,87,77,.85)'); hline(env, 0, '#2E2C27'); },
  info: (r, i) => isN(r.d[i]) ? r.d[i].toFixed(1) + '%' : 'no data',
};
const cvd = {
  id: 'cvd', name: 'Cumulative Delta', group: 'Order flow', pane: 'sub', h: 90, def: { reset: 'day', style: 'candles' },
  schema: { reset: { label: 'Reset', opts: ['day', 'never'] }, style: { label: 'Style', opts: ['candles', 'line'] } },
  calc(bars, p) { const c = ta.cumDelta(bars, p.reset === 'day' ? 864e5 : 0); return { c, h: c.map(x => x.ok ? x.h : NaN), l: c.map(x => x.ok ? x.l : NaN), v: c.map(x => x.ok ? x.c : NaN) }; },
  range: fitArrays('h', 'l'),
  draw(env, r, p) {
    if (p.style === 'line') { line(env, r.v, '#7fb2ff', 1.5); return; }
    const { g, ch, pane, i0, i1 } = env, w = Math.max(1, ch.bw * 0.7);
    for (let i = i0; i <= i1; i++) { const x = r.c[i]; if (!x.ok) continue; const y1 = pane.y(Math.max(x.o, x.c)), y2 = pane.y(Math.min(x.o, x.c)); g.fillStyle = x.c >= x.o ? '#3DBB8A' : '#E5574D'; g.fillRect(ch.x(i) - w / 2, y1, w, Math.max(1, y2 - y1)); }
  },
  info: (r, i) => isN(r.v[i]) ? fx(r.v[i]) : 'no data',
};
const trades = {
  id: 'trades', name: 'Trades count', group: 'Order flow', pane: 'sub', h: 60, def: {}, schema: {},
  calc: bars => ({ n: bars.map(b => b.n ?? NaN) }), range: (r, i0, i1) => { let hi = 0; for (let i = i0; i <= i1; i++) hi = Math.max(hi, r.n[i] || 0); return [0, hi]; },
  draw(env, r) { hist(env, r.n, 'rgba(127,178,255,.7)'); }, info: (r, i) => fx(r.n[i], 0),
};
const bigflow = {
  id: 'bigflow', heavy: true, name: 'Big Trades Flow', group: 'Order flow', pane: 'sub', h: 60, def: {}, schema: {},
  calc(bars, p, { m, tf }) {
    const out = bars.map(() => 0), thr = m.set.big || m.sym.big, B0 = bars.length ? bars[0].t : 0;
    for (const o of m.big) { if (o.usd < thr) continue; const i = Math.floor((o.t - B0) / tf); if (i >= 0 && i < out.length) out[i] += o.s * o.usd; }
    return { v: out };
  },
  draw(env, r) { hist(env, r.v, v => v >= 0 ? 'rgba(61,187,138,.85)' : 'rgba(229,87,77,.85)'); hline(env, 0, '#2E2C27'); },
  info: (r, i) => `net big $${fx(r.v[i], 0)}`,
};
const oi = {
  id: 'oi', heavy: true, name: 'Open Interest', group: 'Order flow', pane: 'sub', h: 70, def: {}, schema: {},
  calc(bars, p, { m, tf }) {
    if (m.sym.venue !== 'binance-futures') return { v: bars.map(() => NaN), note: 'Binance futures only' };
    const per = tf <= 3e5 ? '5m' : tf <= 9e5 ? '15m' : tf <= 18e5 ? '30m' : tf <= 36e5 ? '1h' : tf <= 144e5 ? '4h' : '1d';
    if (m.oiPer !== per && !m.oiBusy) {
      m.oiBusy = true;
      fetch(`https://fapi.binance.com/futures/data/openInterestHist?symbol=${m.sym.code}&period=${per}&limit=500`).then(r => r.json()).then(a => { if (Array.isArray(a)) { m.oi = a.map(x => [x.timestamp, +x.sumOpenInterest]); m.oiPer = per; m.version++; m.onChange('bars'); } }).catch(() => {}).finally(() => { m.oiBusy = false; });
    }
    const O = m.oi || []; let j = 0;
    return { v: bars.map(b => { while (j < O.length - 1 && O[j + 1][0] <= b.t) j++; return O.length && O[j][0] <= b.t ? O[j][1] : NaN; }) };
  },
  draw(env, r) { stepLine(env, r.v, '#c39bff', 1.5); }, info: (r, i) => r.note || fx(r.v[i]),
};


// BTC options walls from Deribit (free public data; Deribit reports open interest about 8 hours late).
// Call wall = strike with the most open call contracts, put wall = the most open put contracts, for the chosen expiry.
const OPT = { at: 0, busy: false, rows: null, err: null };
try { const c = JSON.parse(localStorage.getItem('ofp.v1.optwalls') || 'null'); if (c && c.rows) Object.assign(OPT, { at: c.at, rows: c.rows }); } catch {}
const MON = { JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5, JUL: 6, AUG: 7, SEP: 8, OCT: 9, NOV: 10, DEC: 11 };
function optExpiry(code) { const m = /^(\d{1,2})([A-Z]{3})(\d{2})$/.exec(code); return m ? Date.UTC(2000 + +m[3], MON[m[2]], +m[1], 8) : NaN; }
function optFetch(onDone) {
  if (OPT.busy || Date.now() - OPT.at < 15 * 6e4) return;
  OPT.busy = true;
  fetch('https://www.deribit.com/api/v2/public/get_book_summary_by_currency?currency=BTC&kind=option')
    .then(r => r.json()).then(j => {
      if (!j || !Array.isArray(j.result)) throw new Error('bad reply');
      OPT.rows = j.result.map(x => { const [, e, k, cp] = x.instrument_name.split('-'); return [e, +k, cp, x.open_interest]; }).filter(x => x[3] > 0);
      OPT.at = Date.now(); OPT.err = null;
      try { localStorage.setItem('ofp.v1.optwalls', JSON.stringify({ at: OPT.at, rows: OPT.rows })); } catch {}
      onDone();
    }).catch(e => { OPT.err = String(e.message || e); OPT.at = Date.now() - 13 * 6e4; }) // retry in ~2 minutes
    .finally(() => { OPT.busy = false; });
}
const optwalls = {
  id: 'optwalls', name: 'Options Walls (BTC)', group: 'Levels', pane: 'main', layer: 'under',
  def: { expiry: 'weekly', count: 1 },
  schema: { expiry: { label: 'Expiry', opts: ['weekly', 'next weekly', 'all'] }, count: { label: 'Walls per side', min: 1, max: 3, step: 1 } },
  draw(env, _r, p) {
    const { g, ch, m, pane } = env;
    if (!/BTC/.test(m.sym.code || '')) return;
    optFetch(() => { m.version++; m.onChange && m.onChange('bars'); });
    if (!OPT.rows) return;
    // Weekly options expire on Fridays at 08:00 UTC; pick the nearest (or the one after) that hasn't expired.
    const now = Date.now(), fr = [...new Set(OPT.rows.map(x => x[0]))].map(e => [e, optExpiry(e)]).filter(([, t]) => t > now && new Date(t).getUTCDay() === 5).sort((a, b) => a[1] - b[1]);
    const pick = p.expiry === 'all' ? null : (fr[p.expiry === 'next weekly' ? 1 : 0] || fr[0]);
    if (p.expiry !== 'all' && !pick) return;
    const calls = new Map(), puts = new Map();
    for (const [e, k, cp, oi] of OPT.rows) { if (pick && e !== pick[0]) continue; const M = cp === 'C' ? calls : puts; M.set(k, (M.get(k) || 0) + oi); }
    const top = M => [...M.entries()].sort((a, b) => b[1] - a[1]).slice(0, p.count);
    const tag = pick ? new Date(pick[1]).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }) : 'all expiries';
    const lines = [...top(calls).map(([k, v], i) => [k, v, i, 'CALL WALL', '229,87,77']), ...top(puts).map(([k, v], i) => [k, v, i, 'PUT WALL', '61,187,138'])];
    let upN = 0, dnN = 0; const topY = pane.top + 10, botY = pane.top + pane.h - 10;
    g.font = MONO10; g.textBaseline = 'middle'; g.textAlign = 'left';
    for (const [k, v, i, name, rgb] of lines) {
      const a = i === 0 ? 0.9 : 0.5, y = Math.round(pane.y(k)) + 0.5;
      if (y >= pane.top && y <= pane.top + pane.h) {
        g.strokeStyle = `rgba(${rgb},${a})`; g.lineWidth = i === 0 ? 1.6 : 1; g.setLineDash(i === 0 ? [] : [6, 4]);
        g.beginPath(); g.moveTo(0, y); g.lineTo(ch.pw, y); g.stroke(); g.setLineDash([]); g.lineWidth = 1;
      }
      let yy = y, t = `${name}${i ? ' ' + (i + 1) : ''} ${ch.fmt(k, 0)} · ${tag} · ${Math.round(v).toLocaleString("en-US")} BTC`;
      if (y < topY) { yy = topY + 18 * upN++; t = '▲ ' + t; } else if (y > botY) { yy = botY - 18 * dnN++; t = '▼ ' + t; }
      const w = g.measureText(t).width + 10;
      g.fillStyle = 'rgba(14,14,13,.85)'; g.fillRect(4, yy - 8, w, 16); g.fillStyle = `rgba(${rgb},${Math.max(a, 0.75)})`; g.fillText(t, 9, yy);
    }
  },
  info: () => '',
};

// developing point of control for each day
const dpoc = {
  id: 'dpoc', heavy: true, name: 'Developing POC', group: 'Order flow', pane: 'main', def: { color: '#F2B53A' }, schema: { color: { label: 'Color', type: 'color' } },
  calc(bars, p, { row }) {
    const out = ta.nan(bars.length); let day = -1, map = null, best = null, bv = -1;
    bars.forEach((b, i) => {
      if (dayKey(b.t) !== day) { day = dayKey(b.t); map = new Map(); best = null; bv = -1; }
      const one = profileOf(bars, i, i, row);
      for (const [r, [s, q]] of one) { const v = (map.get(r) || 0) + s + q; map.set(r, v); if (v > bv) { bv = v; best = r; } }
      out[i] = best == null ? NaN : (best + 0.5) * row;
    });
    return { v: out };
  },
  draw(env, r, p) { stepLine(env, r.v, p.color, 1.5, [4, 3]); }, info: (r, i) => fx(r.v[i]),
};
const stacked = {
  id: 'stacked', heavy: true, name: 'Stacked Imbalances', group: 'Order flow', pane: 'main', layer: 'under',
  def: { ratio: 3, count: 3 }, schema: { ratio: { label: 'Imbalance ratio', min: 1.5, max: 10, step: 0.5 }, count: { label: 'Rows in a row', min: 2, max: 8 } },
  calc(bars, p, { row }) {
    const zones = [];
    bars.forEach((b, i) => {
      if (!b.fp || b.fp.size < p.count) return;
      for (const side of [1, -1]) {
        let run = [];
        const keys = [...b.fp.keys()].sort((x, y) => x - y);
        for (const r of keys) {
          const [s, q] = b.fp.get(r), other = b.fp.get(r - side) || [0, 0];
          const ok = side > 0 ? q > 0 && q >= p.ratio * Math.max(other[0], 1e-12) : s > 0 && s >= p.ratio * Math.max((b.fp.get(r + 1) || [0, 0])[1], 1e-12);
          if (ok && (!run.length || r === run[run.length - 1] + 1)) run.push(r);
          else { if (run.length >= p.count) zones.push(mk(run, side, i)); run = ok ? [r] : []; }
        }
        if (run.length >= p.count) zones.push(mk(run, side, i));
      }
    });
    function mk(run, side, i) {
      const lo = run[0] * row, hi = (run[run.length - 1] + 1) * row; let end = null;
      for (let j = i + 1; j < bars.length; j++) if (side > 0 ? bars[j].l < lo : bars[j].h > hi) { end = j; break; }
      return { i, lo, hi, side, end };
    }
    return zones;
  },
  draw(env, z) {
    const { g, ch, pane, i0, i1, B } = env;
    for (const s of z) {
      const e = s.end ?? B.length + 30; if (e < i0 || s.i > i1) continue;
      g.fillStyle = s.side > 0 ? 'rgba(59,232,160,.22)' : 'rgba(255,107,107,.22)';
      g.fillRect(ch.x(s.i) - ch.bw / 2, pane.y(s.hi), ch.x(e) - ch.x(s.i) + ch.bw, Math.max(2, pane.y(s.lo) - pane.y(s.hi)));
    }
  },
  info: z => `${z.filter(x => x.end == null).length} active`,
};

// ------------------------------------------------------------------ classic overlays
const ma = (id, name, fn) => ({
  id, name, group: 'Moving averages', pane: 'main', def: { len: 20, src: 'c', color: '#f5c542', width: 1.5 },
  schema: { len: { label: 'Length', min: 1, max: 1000 }, src: { label: 'Source', opts: ['c', 'o', 'h', 'l', 'hl2', 'hlc3', 'ohlc4'] }, color: { label: 'Color', type: 'color' }, width: { label: 'Width', min: 0.5, max: 5, step: 0.5 } },
  calc: (bars, p) => ({ v: fn(col(bars, p.src), p.len) }), fit: fitArrays('v'),
  draw(env, r, p) { line(env, r.v, p.color, p.width); }, info: (r, i) => fx(r.v[i]),
});
const vwapS = {
  id: 'vwap', name: 'VWAP', group: 'Volume', pane: 'main', def: { color: '#B9A6E8', b1: 1, b2: 2, bands: true, reset: 'day' },
  schema: { color: { label: 'Color', type: 'color' }, bands: { label: 'Bands' }, b1: { label: 'Band 1 (x st.dev)', min: 0.1, max: 5, step: 0.1 }, b2: { label: 'Band 2 (x st.dev)', min: 0.1, max: 5, step: 0.1 }, reset: { label: 'Reset', opts: ['day', 'week'] } },
  calc(bars, p) { const { v, sd } = ta.vwap(bars, p.reset === 'week' ? 6048e5 : 864e5); return { v, u1: v.map((x, i) => x + p.b1 * sd[i]), l1: v.map((x, i) => x - p.b1 * sd[i]), u2: v.map((x, i) => x + p.b2 * sd[i]), l2: v.map((x, i) => x - p.b2 * sd[i]) }; },
  draw(env, r, p) { if (p.bands) for (const k of ['u1', 'l1', 'u2', 'l2']) line(env, r[k], hexA(p.color, k[1] === '1' ? 0.5 : 0.3), 1, [3, 4]); line(env, r.v, p.color, 1.6); },
  info: (r, i) => fx(r.v[i]),
};
const bb = {
  id: 'bb', name: 'Bollinger Bands', group: 'Volatility', pane: 'main', def: { len: 20, mult: 2, color: '#5fb0ff' },
  schema: { len: { label: 'Length', min: 2, max: 500 }, mult: { label: 'St.dev', min: 0.5, max: 5, step: 0.1 }, color: { label: 'Color', type: 'color' } },
  calc(bars, p) { const c = col(bars, 'c'), m = ta.sma(c, p.len), s = ta.stdev(c, p.len); return { m, u: m.map((v, i) => v + p.mult * s[i]), l: m.map((v, i) => v - p.mult * s[i]) }; },
  draw(env, r, p) { band(env, r.u, r.l, 'rgba(95,176,255,.06)'); line(env, r.u, p.color, 1); line(env, r.l, p.color, 1); line(env, r.m, p.color, 1, [4, 3]); }, info: (r, i) => `${fx(r.u[i])} / ${fx(r.l[i])}`,
};
const keltner = {
  id: 'keltner', name: 'Keltner Channel', group: 'Volatility', pane: 'main', def: { len: 20, mult: 2, color: '#ffa94d' },
  schema: { len: { label: 'Length', min: 2, max: 500 }, mult: { label: 'ATR x', min: 0.5, max: 5, step: 0.1 }, color: { label: 'Color', type: 'color' } },
  calc(bars, p) { const m = ta.ema(col(bars, 'c'), p.len), a = ta.atr(bars, p.len); return { m, u: m.map((v, i) => v + p.mult * a[i]), l: m.map((v, i) => v - p.mult * a[i]) }; },
  draw(env, r, p) { line(env, r.u, p.color, 1); line(env, r.l, p.color, 1); line(env, r.m, p.color, 1, [4, 3]); }, info: (r, i) => `${fx(r.u[i])} / ${fx(r.l[i])}`,
};
const donchian = {
  id: 'donchian', name: 'Donchian Channel', group: 'Volatility', pane: 'main', def: { len: 20, color: '#66d9e8' }, schema: { len: { label: 'Length', min: 2, max: 500 }, color: { label: 'Color', type: 'color' } },
  calc(bars, p) { const u = ta.highest(bars.map(b => b.h), p.len), l = ta.lowest(bars.map(b => b.l), p.len); return { u, l, m: u.map((v, i) => (v + l[i]) / 2) }; },
  draw(env, r, p) { line(env, r.u, p.color, 1); line(env, r.l, p.color, 1); line(env, r.m, p.color, 1, [2, 3]); }, info: (r, i) => `${fx(r.u[i])} / ${fx(r.l[i])}`,
};
const supertrendS = {
  id: 'supertrend', name: 'Supertrend', group: 'Trend', pane: 'main', def: { len: 10, mult: 3 }, schema: { len: { label: 'ATR length', min: 2, max: 200 }, mult: { label: 'Multiplier', min: 0.5, max: 10, step: 0.1 } },
  calc: (bars, p) => ta.supertrend(bars, p.len, p.mult),
  draw(env, r) { line(env, r.line.map((v, i) => r.dir[i] > 0 ? v : NaN), '#3DBB8A', 1.6); line(env, r.line.map((v, i) => r.dir[i] < 0 ? v : NaN), '#E5574D', 1.6); },
  info: (r, i) => `${r.dir[i] > 0 ? 'up' : 'down'} ${fx(r.line[i])}`,
};
const psarS = {
  id: 'psar', name: 'Parabolic SAR', group: 'Trend', pane: 'main', def: { step: 0.02, max: 0.2, color: '#e9ecef' }, schema: { step: { label: 'Step', min: 0.005, max: 0.1, step: 0.005 }, max: { label: 'Max', min: 0.05, max: 0.5, step: 0.01 }, color: { label: 'Color', type: 'color' } },
  calc: (bars, p) => ({ v: ta.psar(bars, p.step, p.max) }),
  draw(env, r, p) { const { g, ch, pane, i0, i1 } = env; g.fillStyle = p.color; for (let i = i0; i <= i1; i++) if (isN(r.v[i])) g.fillRect(ch.x(i) - 1.5, pane.y(r.v[i]) - 1.5, 3, 3); }, info: (r, i) => fx(r.v[i]),
};
const ichimoku = {
  id: 'ichimoku', name: 'Ichimoku Cloud', group: 'Trend', pane: 'main', def: { t: 9, k: 26, s: 52 }, schema: { t: { label: 'Conversion', min: 2, max: 100 }, k: { label: 'Base', min: 2, max: 200 }, s: { label: 'Span B', min: 2, max: 400 } },
  calc(bars, p) {
    const H = bars.map(b => b.h), L = bars.map(b => b.l);
    const mid = n => { const a = ta.highest(H, n), b = ta.lowest(L, n); return a.map((v, i) => (v + b[i]) / 2); };
    const conv = mid(p.t), base = mid(p.k), sb = mid(p.s), n = bars.length + p.k, A = ta.nan(n), Bs = ta.nan(n);
    for (let i = 0; i < bars.length; i++) { A[i + p.k] = (conv[i] + base[i]) / 2; Bs[i + p.k] = sb[i]; }
    return { conv, base, A, B: Bs };
  },
  draw(env, r) {
    const e2 = { ...env, i1: env.i1 + 30 };
    band(e2, r.A.map((v, i) => v >= r.B[i] ? v : NaN), r.B.map((v, i) => r.A[i] >= v ? v : NaN), 'rgba(61,187,138,.12)');
    band(e2, r.B.map((v, i) => v > r.A[i] ? v : NaN), r.A.map((v, i) => r.B[i] > v ? v : NaN), 'rgba(229,87,77,.12)');
    line(env, r.conv, '#5fb0ff', 1); line(env, r.base, '#ff8787', 1);
  },
  info: (r, i) => `conv ${fx(r.conv[i])} base ${fx(r.base[i])}`,
};
const linregS = {
  id: 'linreg', name: 'Linear Regression Channel', group: 'Trend', pane: 'main', def: { len: 100, mult: 2, color: '#74c0fc' }, schema: { len: { label: 'Bars', min: 10, max: 2000 }, mult: { label: 'St.dev', min: 0.5, max: 5, step: 0.1 }, color: { label: 'Color', type: 'color' } },
  calc(bars, p) {
    const n = Math.min(p.len, bars.length), c = col(bars, 'c').slice(-n); if (n < 3) return null;
    let sx = 0, sy = 0, sxy = 0, sxx = 0; c.forEach((v, i) => { sx += i; sy += v; sxy += i * v; sxx += i * i; });
    const m = (n * sxy - sx * sy) / (n * sxx - sx * sx), b = (sy - m * sx) / n; let e = 0; c.forEach((v, i) => { e += (v - (b + m * i)) ** 2; }); const sd = Math.sqrt(e / n);
    return { i0: bars.length - n, m, b, sd };
  },
  draw(env, r, p) {
    if (!r) return; const { g, ch, pane } = env, i1 = r.i0 + Math.round((env.B.length - r.i0) - 1);
    for (const [k, d] of [[0, []], [p.mult, [4, 3]], [-p.mult, [4, 3]]]) { g.strokeStyle = p.color; g.setLineDash(d); g.beginPath(); g.moveTo(ch.x(r.i0), pane.y(r.b + k * r.sd)); g.lineTo(ch.x(i1), pane.y(r.b + r.m * (i1 - r.i0) + k * r.sd)); g.stroke(); }
    g.setLineDash([]);
  },
  info: r => r ? `slope ${fx(r.m, 3)}/bar` : '',
};

// ------------------------------------------------------------------ levels
const pivots = {
  id: 'pivots', name: 'Pivot Points (daily)', group: 'Levels', pane: 'main', def: { r3: false }, schema: { r3: { label: 'Show R3 / S3' } },
  calc(bars) { const D = days(bars); return D.map((d, k) => { if (!k) return null; const y = D[k - 1], P = (y.h + y.l + y.c) / 3; return { i0: d.i0, i1: d.i1, P, R1: 2 * P - y.l, S1: 2 * P - y.h, R2: P + y.h - y.l, S2: P - y.h + y.l, R3: y.h + 2 * (P - y.l), S3: y.l - 2 * (y.h - P) }; }).filter(Boolean); },
  draw(env, r, p) { for (const d of r) { if (d.i1 < env.i0 || d.i0 > env.i1) continue; for (const k of ['P', 'R1', 'S1', 'R2', 'S2', ...(p.r3 ? ['R3', 'S3'] : [])]) segment(env, d.i0, d.i1 + (d.i1 === env.B.length - 1 ? 20 : 0), d[k], k === 'P' ? '#F2B53A' : k[0] === 'R' ? '#ff8787' : '#69db7c', [5, 3], k); } },
  info: r => r.length ? `P ${fx(r[r.length - 1].P)}` : '',
};
const prevday = {
  id: 'prevday', name: 'Previous Day High/Low/Close', group: 'Levels', pane: 'main', def: { open: true }, schema: { open: { label: "Today's open" } },
  calc(bars) { const D = days(bars); return D.map((d, k) => k ? { i0: d.i0, i1: d.i1, H: D[k - 1].h, L: D[k - 1].l, C: D[k - 1].c, O: d.o } : null).filter(Boolean); },
  draw(env, r, p) { for (const d of r) { if (d.i1 < env.i0 || d.i0 > env.i1) continue; const e = d.i1 + (d.i1 === env.B.length - 1 ? 20 : 0); segment(env, d.i0, e, d.H, '#ffa94d', [6, 3], 'PDH'); segment(env, d.i0, e, d.L, '#ffa94d', [6, 3], 'PDL'); segment(env, d.i0, e, d.C, '#adb5bd', [2, 3], 'PDC'); if (p.open) segment(env, d.i0, e, d.O, '#74c0fc', [2, 2], 'Open'); } },
  info: r => r.length ? `PDH ${fx(r[r.length - 1].H)} PDL ${fx(r[r.length - 1].L)}` : '',
};
const ib = {
  id: 'ib', name: 'Initial Balance', group: 'Levels', pane: 'main', def: { start: 870, len: 60 }, schema: { start: { label: 'Start (minutes after 00:00 UTC; 870 = NY open)', min: 0, max: 1439 }, len: { label: 'Length (minutes)', min: 5, max: 480, step: 5 } },
  calc(bars, p) {
    const out = []; for (const d of days(bars)) {
      const s = d.d * 864e5 + p.start * 6e4, e = s + p.len * 6e4; let h = -Infinity, l = Infinity, f = null;
      for (let i = d.i0; i <= d.i1; i++) { const b = bars[i]; if (b.t >= s && b.t < e) { h = Math.max(h, b.h); l = Math.min(l, b.l); if (f == null) f = i; } }
      if (f != null) out.push({ i0: f, i1: d.i1, h, l });
    } return out;
  },
  draw(env, r) { const { g, ch, pane } = env; for (const d of r) { if (d.i1 < env.i0 || d.i0 > env.i1) continue; const e = d.i1 + (d.i1 === env.B.length - 1 ? 20 : 0); g.fillStyle = 'rgba(116,192,252,.06)'; g.fillRect(ch.x(d.i0) - ch.bw / 2, pane.y(d.h), ch.x(e) - ch.x(d.i0) + ch.bw, pane.y(d.l) - pane.y(d.h)); segment(env, d.i0, e, d.h, '#74c0fc', null, 'IBH'); segment(env, d.i0, e, d.l, '#74c0fc', null, 'IBL'); } },
  info: r => r.length ? `IBH ${fx(r[r.length - 1].h)} IBL ${fx(r[r.length - 1].l)}` : '',
};
const sessionHL = {
  id: 'sessionhl', name: 'Day High / Low', group: 'Levels', pane: 'main', def: {}, schema: {},
  calc(bars) { const h = ta.nan(bars.length), l = ta.nan(bars.length); for (const d of days(bars)) { let a = -Infinity, b = Infinity; for (let i = d.i0; i <= d.i1; i++) { a = Math.max(a, bars[i].h); b = Math.min(b, bars[i].l); h[i] = a; l[i] = b; } } return { h, l }; },
  draw(env, r) { stepLine(env, r.h, 'rgba(255,255,255,.4)', 1, [2, 2]); stepLine(env, r.l, 'rgba(255,255,255,.4)', 1, [2, 2]); }, info: (r, i) => `${fx(r.h[i])} / ${fx(r.l[i])}`,
};

// ------------------------------------------------------------------ oscillators (sub panes)
const osc = (id, name, group, def, schema, calc, opts = {}) => ({
  id, name, group, pane: 'sub', h: opts.h || 70, def, schema, calc, fixed: opts.fixed, dp: opts.dp,
  draw(env, r, p) { for (const lv of opts.levels ? opts.levels(p) : []) hline(env, lv, '#2E2C27', [3, 3]); (opts.paint || ((e, rr) => line(e, rr.v, p.color || '#7fb2ff', 1.5)))(env, r, p); },
  info: opts.info || ((r, i) => fx(r.v[i])),
});
const SUBS = [
  osc('rsi', 'RSI', 'Oscillators', { len: 14, color: '#b197fc', lo: 30, hi: 70 }, { len: { label: 'Length', min: 2, max: 200 }, color: { label: 'Color', type: 'color' }, lo: { label: 'Oversold', min: 1, max: 50 }, hi: { label: 'Overbought', min: 50, max: 99 } }, (b, p) => ({ v: ta.rsi(col(b, 'c'), p.len) }), { fixed: [0, 100], levels: p => [p.lo, 50, p.hi], dp: 0 }),
  osc('macd', 'MACD', 'Oscillators', { f: 12, s: 26, sig: 9 }, { f: { label: 'Fast', min: 2, max: 200 }, s: { label: 'Slow', min: 2, max: 400 }, sig: { label: 'Signal', min: 2, max: 100 } }, (b, p) => ta.macdFull(col(b, 'c'), p.f, p.s, p.sig), {
    paint(env, r) { hist(env, r.hist, v => v >= 0 ? 'rgba(61,187,138,.7)' : 'rgba(229,87,77,.7)'); line(env, r.macd, '#5fb0ff', 1.4); line(env, r.signal, '#ffa94d', 1.2); }, info: (r, i) => `${fx(r.macd[i])} / ${fx(r.signal[i])}`, levels: () => [0] }),
  osc('stoch', 'Stochastic', 'Oscillators', { k: 14, d: 3, sm: 3 }, { k: { label: '%K', min: 2, max: 200 }, d: { label: '%D', min: 1, max: 50 }, sm: { label: 'Smooth', min: 1, max: 50 } }, (b, p) => ta.stoch(b, p.k, p.d, p.sm), { fixed: [0, 100], levels: () => [20, 80], paint(env, r) { line(env, r.k, '#5fb0ff', 1.4); line(env, r.d, '#ffa94d', 1.2); }, info: (r, i) => `${fx(r.k[i], 1)} / ${fx(r.d[i], 1)}` }),
  osc('stochrsi', 'Stochastic RSI', 'Oscillators', { rl: 14, sl: 14, k: 3, d: 3 }, { rl: { label: 'RSI length', min: 2, max: 200 }, sl: { label: 'Stoch length', min: 2, max: 200 }, k: { label: '%K', min: 1, max: 50 }, d: { label: '%D', min: 1, max: 50 } }, (b, p) => ta.stochRsi(col(b, 'c'), p.rl, p.sl, p.k, p.d), { fixed: [0, 100], levels: () => [20, 80], paint(env, r) { line(env, r.k, '#5fb0ff', 1.4); line(env, r.d, '#ffa94d', 1.2); }, info: (r, i) => `${fx(r.k[i], 1)} / ${fx(r.d[i], 1)}` }),
  osc('atr', 'ATR', 'Volatility', { len: 14, color: '#ffa94d' }, { len: { label: 'Length', min: 1, max: 500 }, color: { label: 'Color', type: 'color' } }, (b, p) => ({ v: ta.atr(b, p.len) })),
  osc('adx', 'ADX / DMI', 'Trend', { len: 14 }, { len: { label: 'Length', min: 2, max: 200 } }, (b, p) => ta.dmi(b, p.len), { levels: () => [20, 25], paint(env, r) { line(env, r.adx, '#F2B53A', 1.6); line(env, r.pdi, '#3DBB8A', 1); line(env, r.mdi, '#E5574D', 1); }, info: (r, i) => `ADX ${fx(r.adx[i], 1)} +DI ${fx(r.pdi[i], 1)} -DI ${fx(r.mdi[i], 1)}` }),
  osc('cci', 'CCI', 'Oscillators', { len: 20, color: '#66d9e8' }, { len: { label: 'Length', min: 2, max: 500 }, color: { label: 'Color', type: 'color' } }, (b, p) => ({ v: ta.cci(b, p.len) }), { levels: () => [-100, 0, 100] }),
  osc('mfi', 'Money Flow Index', 'Volume', { len: 14, color: '#69db7c' }, { len: { label: 'Length', min: 2, max: 200 }, color: { label: 'Color', type: 'color' } }, (b, p) => ({ v: ta.mfi(b, p.len) }), { fixed: [0, 100], levels: () => [20, 80], dp: 0 }),
  osc('obv', 'On Balance Volume', 'Volume', { color: '#74c0fc' }, { color: { label: 'Color', type: 'color' } }, b => ({ v: ta.obv(b) })),
  osc('willr', 'Williams %R', 'Oscillators', { len: 14, color: '#e599f7' }, { len: { label: 'Length', min: 2, max: 200 }, color: { label: 'Color', type: 'color' } }, (b, p) => ({ v: ta.willr(b, p.len) }), { fixed: [-100, 0], levels: () => [-20, -80], dp: 0 }),
  osc('roc', 'Rate of Change %', 'Oscillators', { len: 10, color: '#ffd43b' }, { len: { label: 'Length', min: 1, max: 500 }, color: { label: 'Color', type: 'color' } }, (b, p) => ({ v: ta.roc(col(b, 'c'), p.len) }), { levels: () => [0] }),
  osc('mom', 'Momentum', 'Oscillators', { len: 10, color: '#ffd43b' }, { len: { label: 'Length', min: 1, max: 500 }, color: { label: 'Color', type: 'color' } }, (b, p) => ({ v: ta.mom(col(b, 'c'), p.len) }), { levels: () => [0] }),
];

export const BUILTIN_STUDIES = [
  heatmap, vprofile, hvn, bubbles, trend, stacked, dpoc,
  volume, delta, deltaPct, cvd, domination, bigflow, trades, oi,
  vwapS, ma('ema', 'EMA', ta.ema), ma('sma', 'SMA', ta.sma), ma('wma', 'WMA', ta.wma), ma('hma', 'Hull MA', ta.hma),
  bb, keltner, donchian, supertrendS, psarS, ichimoku, linregS,
  pivots, prevday, ib, sessionHL, optwalls, ...SUBS,
];
export const STUDY_MAP = Object.fromEntries(BUILTIN_STUDIES.map(s => [s.id, s]));

// ------------------------------------------------------------------ user-written indicators
export const CUSTOM_TEMPLATE = `// Your own indicator. bars[i] has: t o h l c v buy sell delta trades
// ta has: sma ema rma wma hma stdev highest lowest atr rsi macdFull stoch dmi cci mfi obv vwap linreg crossover crossunder
// Return a list of lines to draw. type: 'line' | 'hist' | 'dots'
function indicator(bars, ta, p) {
  const close = bars.map(b => b.c);
  const fast = ta.ema(close, 9), slow = ta.ema(close, 21);
  return [
    { name: 'EMA 9', values: fast, color: '#ffd43b' },
    { name: 'EMA 21', values: slow, color: '#74c0fc' },
  ];
}`;
export function registerCustom(c) {
  let fn = null, err = null;
  try { fn = new Function('bars', 'ta', 'p', `"use strict";\n${c.code}\n;return typeof indicator === 'function' ? indicator(bars, ta, p) : undefined;`); }
  catch (e) { err = e.message; }
  const def = {
    id: 'custom:' + c.id, name: c.name || 'My indicator', group: 'My indicators', pane: c.pane === 'sub' ? 'sub' : 'main', h: 80, def: {}, schema: {}, custom: c.id,
    calc(bars) {
      if (err) throw new Error(err);
      const view = bars.map(b => ({ t: b.t, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v, buy: b.bv ?? NaN, sell: b.sv ?? NaN, delta: b.bv != null ? b.bv - b.sv : NaN, trades: b.n ?? NaN }));
      const out = fn(view, ta, {}); if (!Array.isArray(out)) throw new Error('indicator() must return a list of lines');
      return { plots: out };
    },
    range(r, i0, i1) { let lo = Infinity, hi = -Infinity; for (const pl of r.plots) for (let i = i0; i <= i1; i++) { const v = pl.values && pl.values[i]; if (isN(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); } } if (r.plots.some(pl => pl.type === 'hist')) { lo = Math.min(lo, 0); hi = Math.max(hi, 0); } return isN(lo) ? [lo, hi] : null; },
    draw(env, r) {
      for (const pl of r.plots) {
        if (!pl.values) continue; const c = pl.color || '#ffd43b';
        if (pl.type === 'hist') hist(env, pl.values, c); else if (pl.type === 'dots') { const { g, ch, pane, i0, i1 } = env; g.fillStyle = c; for (let i = i0; i <= i1; i++) if (isN(pl.values[i])) g.fillRect(ch.x(i) - 2, pane.y(pl.values[i]) - 2, 4, 4); }
        else line(env, pl.values, c, pl.width || 1.5);
      }
    },
    info: (r, i) => r.plots.map(pl => `${pl.name || ''} ${fx(pl.values ? pl.values[i] : NaN)}`).join('  '),
  };
  if (def.pane === 'main') def.fit = (r, i0, i1) => def.range(r, i0, i1);
  STUDY_MAP[def.id] = def; return def;
}
export function unregisterCustom(id) { delete STUDY_MAP['custom:' + id]; }
