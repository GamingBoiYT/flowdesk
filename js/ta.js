// Indicator maths. Every function returns an array the same length as its input; NaN where not ready.
export const isN = Number.isFinite;
export const nan = n => new Array(n).fill(NaN);
export const col = (bars, k) => bars.map(b => {
  switch (k) {
    case 'o': return b.o; case 'h': return b.h; case 'l': return b.l;
    case 'hl2': return (b.h + b.l) / 2; case 'hlc3': return (b.h + b.l + b.c) / 3;
    case 'ohlc4': return (b.o + b.h + b.l + b.c) / 4; case 'v': return b.v;
    case 'delta': return b.bv == null ? NaN : b.bv - b.sv;
    default: return b.c;
  }
});

export function sma(a, n) {
  const o = nan(a.length); let s = 0, c = 0;
  for (let i = 0; i < a.length; i++) {
    if (isN(a[i])) { s += a[i]; c++; }
    if (i >= n && isN(a[i - n])) { s -= a[i - n]; c--; }
    if (i >= n - 1 && c === n) o[i] = s / n;
  }
  return o;
}
function smooth(a, n, k) {
  const o = nan(a.length); let e = NaN, cnt = 0, s = 0;
  for (let i = 0; i < a.length; i++) {
    const v = a[i];
    if (!isN(v)) { o[i] = e; continue; }
    if (cnt < n) { s += v; cnt++; if (cnt === n) { e = s / n; o[i] = e; } }
    else { e = v * k + e * (1 - k); o[i] = e; }
  }
  return o;
}
export const ema = (a, n) => smooth(a, n, 2 / (n + 1));
export const rma = (a, n) => smooth(a, n, 1 / n);
export function wma(a, n) {
  const o = nan(a.length), d = n * (n + 1) / 2;
  for (let i = n - 1; i < a.length; i++) {
    let s = 0, ok = true;
    for (let j = 0; j < n; j++) { const v = a[i - j]; if (!isN(v)) { ok = false; break; } s += v * (n - j); }
    if (ok) o[i] = s / d;
  }
  return o;
}
export function hma(a, n) {
  const h = wma(a, Math.max(1, n >> 1)), f = wma(a, n);
  return wma(h.map((v, i) => 2 * v - f[i]), Math.max(1, Math.round(Math.sqrt(n))));
}
export function stdev(a, n) {
  const o = nan(a.length);
  for (let i = n - 1; i < a.length; i++) {
    let s = 0, s2 = 0, ok = true;
    for (let j = i - n + 1; j <= i; j++) { const v = a[j]; if (!isN(v)) { ok = false; break; } s += v; s2 += v * v; }
    if (ok) o[i] = Math.sqrt(Math.max(0, s2 / n - (s / n) ** 2));
  }
  return o;
}
export function highest(a, n) {
  const o = nan(a.length);
  for (let i = n - 1; i < a.length; i++) { let m = -Infinity; for (let j = i - n + 1; j <= i; j++) if (a[j] > m) m = a[j]; o[i] = m; }
  return o;
}
export function lowest(a, n) {
  const o = nan(a.length);
  for (let i = n - 1; i < a.length; i++) { let m = Infinity; for (let j = i - n + 1; j <= i; j++) if (a[j] < m) m = a[j]; o[i] = m; }
  return o;
}
export const tr = bars => bars.map((b, i) => i ? Math.max(b.h - b.l, Math.abs(b.h - bars[i - 1].c), Math.abs(b.l - bars[i - 1].c)) : b.h - b.l);
export const atr = (bars, n) => rma(tr(bars), n);
export function rsi(a, n) {
  const up = a.map((v, i) => i ? Math.max(0, v - a[i - 1]) : NaN), dn = a.map((v, i) => i ? Math.max(0, a[i - 1] - v) : NaN);
  const u = rma(up, n), d = rma(dn, n);
  return u.map((x, i) => !isN(x) || !isN(d[i]) ? NaN : d[i] === 0 ? 100 : 100 - 100 / (1 + x / d[i]));
}
export function macdFull(a, f, s, sig) {
  const ef = ema(a, f), es = ema(a, s), m = ef.map((v, i) => v - es[i]), g = ema(m, sig);
  return { macd: m, signal: g, hist: m.map((v, i) => v - g[i]) };
}
export function stoch(bars, k, d, sm) {
  const hh = highest(bars.map(b => b.h), k), ll = lowest(bars.map(b => b.l), k);
  const raw = bars.map((b, i) => hh[i] - ll[i] > 0 ? 100 * (b.c - ll[i]) / (hh[i] - ll[i]) : NaN);
  const K = sma(raw, sm); return { k: K, d: sma(K, d) };
}
export function stochRsi(a, rl, sl, k, d) {
  const r = rsi(a, rl), hh = highest(r, sl), ll = lowest(r, sl);
  const raw = r.map((v, i) => hh[i] - ll[i] > 0 ? 100 * (v - ll[i]) / (hh[i] - ll[i]) : NaN);
  const K = sma(raw, k); return { k: K, d: sma(K, d) };
}
export function dmi(bars, n) {
  const pdm = bars.map((b, i) => { if (!i) return NaN; const u = b.h - bars[i - 1].h, d = bars[i - 1].l - b.l; return u > d && u > 0 ? u : 0; });
  const mdm = bars.map((b, i) => { if (!i) return NaN; const u = b.h - bars[i - 1].h, d = bars[i - 1].l - b.l; return d > u && d > 0 ? d : 0; });
  const t = rma(tr(bars).map((v, i) => i ? v : NaN), n), p = rma(pdm, n), m = rma(mdm, n);
  const pdi = p.map((v, i) => 100 * v / t[i]), mdi = m.map((v, i) => 100 * v / t[i]);
  const dx = pdi.map((v, i) => v + mdi[i] > 0 ? 100 * Math.abs(v - mdi[i]) / (v + mdi[i]) : NaN);
  return { pdi, mdi, adx: rma(dx, n) };
}
export function cci(bars, n) {
  const tp = col(bars, 'hlc3'), m = sma(tp, n);
  return tp.map((v, i) => {
    if (!isN(m[i])) return NaN; let md = 0;
    for (let j = i - n + 1; j <= i; j++) md += Math.abs(tp[j] - m[i]);
    md /= n; return md ? (v - m[i]) / (0.015 * md) : 0;
  });
}
export function mfi(bars, n) {
  const tp = col(bars, 'hlc3'), o = nan(bars.length);
  for (let i = n; i < bars.length; i++) {
    let p = 0, q = 0;
    for (let j = i - n + 1; j <= i; j++) { const f = tp[j] * bars[j].v; if (tp[j] > tp[j - 1]) p += f; else if (tp[j] < tp[j - 1]) q += f; }
    o[i] = q ? 100 - 100 / (1 + p / q) : 100;
  }
  return o;
}
export function obv(bars) { let s = 0; return bars.map((b, i) => { if (i) s += b.c > bars[i - 1].c ? b.v : b.c < bars[i - 1].c ? -b.v : 0; return s; }); }
export function willr(bars, n) {
  const hh = highest(bars.map(b => b.h), n), ll = lowest(bars.map(b => b.l), n);
  return bars.map((b, i) => hh[i] - ll[i] > 0 ? -100 * (hh[i] - b.c) / (hh[i] - ll[i]) : NaN);
}
export const roc = (a, n) => a.map((v, i) => i >= n && a[i - n] ? 100 * (v - a[i - n]) / a[i - n] : NaN);
export const mom = (a, n) => a.map((v, i) => i >= n ? v - a[i - n] : NaN);
export function linreg(a, n) {
  const val = nan(a.length), slope = nan(a.length);
  const sx = n * (n - 1) / 2, sxx = (n - 1) * n * (2 * n - 1) / 6, den = n * sxx - sx * sx;
  for (let i = n - 1; i < a.length; i++) {
    let sy = 0, sxy = 0, ok = true;
    for (let j = 0; j < n; j++) { const v = a[i - n + 1 + j]; if (!isN(v)) { ok = false; break; } sy += v; sxy += j * v; }
    if (!ok) continue;
    const m = (n * sxy - sx * sy) / den, b = (sy - m * sx) / n;
    slope[i] = m; val[i] = b + m * (n - 1);
  }
  return { val, slope };
}
export function supertrend(bars, n, mult) {
  const a = atr(bars, n), line = nan(bars.length), dir = nan(bars.length);
  let up = NaN, dn = NaN, d = 1;
  for (let i = 0; i < bars.length; i++) {
    if (!isN(a[i])) continue;
    const m = (bars[i].h + bars[i].l) / 2, u0 = m - mult * a[i], d0 = m + mult * a[i], pc = i ? bars[i - 1].c : bars[i].c;
    up = isN(up) && pc > up ? Math.max(u0, up) : u0;
    dn = isN(dn) && pc < dn ? Math.min(d0, dn) : d0;
    if (d === 1 && bars[i].c < up) d = -1; else if (d === -1 && bars[i].c > dn) d = 1;
    dir[i] = d; line[i] = d === 1 ? up : dn;
  }
  return { line, dir };
}
export function psar(bars, step, max) {
  const o = nan(bars.length); if (bars.length < 2) return o;
  let up = bars[1].c >= bars[0].c, sar = up ? bars[0].l : bars[0].h, ep = up ? bars[1].h : bars[1].l, af = step;
  for (let i = 1; i < bars.length; i++) {
    const b = bars[i];
    sar = sar + af * (ep - sar);
    if (up) {
      sar = Math.min(sar, bars[i - 1].l, i > 1 ? bars[i - 2].l : bars[i - 1].l);
      if (b.l < sar) { up = false; sar = ep; ep = b.l; af = step; }
      else if (b.h > ep) { ep = b.h; af = Math.min(max, af + step); }
    } else {
      sar = Math.max(sar, bars[i - 1].h, i > 1 ? bars[i - 2].h : bars[i - 1].h);
      if (b.h > sar) { up = true; sar = ep; ep = b.h; af = step; }
      else if (b.l < ep) { ep = b.l; af = Math.min(max, af + step); }
    }
    o[i] = sar;
  }
  return o;
}
// Volume-weighted average price, reset at UTC day start (or every `resetMs`), with standard-deviation bands.
export function vwap(bars, resetMs = 86400000) {
  const v = nan(bars.length), sd = nan(bars.length);
  let pv = 0, vv = 0, p2 = 0, day = -1;
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i], d = Math.floor(b.t / resetMs);
    if (d !== day) { day = d; pv = vv = p2 = 0; }
    const tp = (b.h + b.l + b.c) / 3;
    pv += tp * b.v; vv += b.v; p2 += tp * tp * b.v;
    if (vv > 0) { v[i] = pv / vv; sd[i] = Math.sqrt(Math.max(0, p2 / vv - v[i] * v[i])); }
    else v[i] = i ? v[i - 1] : b.c;
  }
  return { v, sd };
}
export function cumDelta(bars, resetMs = 0) {
  let s = 0, day = -1;
  return bars.map(b => {
    if (resetMs) { const d = Math.floor(b.t / resetMs); if (d !== day) { day = d; s = 0; } }
    const o = s; if (b.bv != null) s += b.bv - b.sv;
    return { o, c: s, h: Math.max(o, s), l: Math.min(o, s), ok: b.bv != null };
  });
}
// Resample bars into a higher timeframe (k bars per bucket) and project a value back on every bar.
export function htf(bars, tf, mult, fn) {
  const big = tf * mult, groups = []; let cur = null;
  for (const b of bars) {
    const t = Math.floor(b.t / big) * big;
    if (!cur || cur.t !== t) { cur = { t, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v, idx: [] }; groups.push(cur); }
    cur.h = Math.max(cur.h, b.h); cur.l = Math.min(cur.l, b.l); cur.c = b.c; cur.v += b.v; cur.idx.push(groups.length - 1);
  }
  const val = fn(groups), out = nan(bars.length); let gi = -1, last = null;
  for (let i = 0; i < bars.length; i++) {
    const t = Math.floor(bars[i].t / big) * big;
    if (!last || last !== t) { gi++; last = t; }
    out[i] = gi > 0 ? val[gi - 1] : NaN; // use the last *closed* higher-timeframe bar: no peeking
  }
  return out;
}
export const crossover = (a, b, i) => a[i] > b[i] && a[i - 1] <= b[i - 1];
export const crossunder = (a, b, i) => a[i] < b[i] && a[i - 1] >= b[i - 1];
export const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
