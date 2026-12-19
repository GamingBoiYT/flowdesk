// Price ladder (DOM): resting bids / asks, today's traded volume at each price, last trade.
import { profileOf } from './studies.js?v=1797672935';
import { T, upA, dnA, amA, inkA } from './theme.js?v=1797672935';
const UI = (px, w = 600) => `${w} ${px}px -apple-system, BlinkMacSystemFont, "Segoe UI Variable Text", "Segoe UI", "Inter Variable", system-ui, sans-serif`;
const NUM = '500 11px "Roboto Mono Variable", ui-monospace, monospace';

export class Ladder {
  constructor(canvas, app) {
    this.cv = canvas; this.g = canvas.getContext('2d'); this.app = app; this.offset = 0; this.k = 1;
    this.vapT = 0; this.vap = new Map();
    canvas.addEventListener('wheel', e => { e.preventDefault(); this.offset += Math.sign(e.deltaY) * 3; this.app.chart.invalidate(); }, { passive: false });
    canvas.addEventListener('dblclick', () => { this.offset = 0; });
    let y0 = null, o0 = 0;
    canvas.addEventListener('pointerdown', e => { y0 = e.clientY; o0 = this.offset; canvas.setPointerCapture(e.pointerId); });
    canvas.addEventListener('pointermove', e => { if (y0 != null) this.offset = o0 + Math.round((e.clientY - y0) / 16); });
    canvas.addEventListener('pointerup', () => { y0 = null; });
  }
  draw() {
    const m = this.app.market, cv = this.cv; if (!m || cv.offsetParent === null) return;
    const d = Math.min(2, devicePixelRatio || 1), W = cv.clientWidth, H = cv.clientHeight; if (!W || !H) return;
    if (cv.width !== Math.round(W * d) || cv.height !== Math.round(H * d)) { cv.width = Math.round(W * d); cv.height = Math.round(H * d); }
    const g = this.g; g.setTransform(d, 0, 0, d, 0, 0); g.fillStyle = T.bg; g.fillRect(0, 0, W, H);
    const k = Math.max(1, this.app.set.domRows || 1), row = m.row * k, mid = m.mid();
    if (!Number.isFinite(mid)) { g.fillStyle = T.axis; g.font = UI(12, 500); g.fillText('Waiting for the order book…', 12, 22); return; }
    if (Date.now() - this.vapT > 1000) { // today's volume at price
      this.vapT = Date.now(); const B = m.bars, day = Math.floor(Date.now() / 864e5) * 864e5; let i0 = B.length; while (i0 > 0 && B[i0 - 1].t >= day) i0--;
      this.vap = profileOf(B, i0, B.length - 1, m.row);
    }
    const rh = 16, n = Math.floor((H - 22) / rh), center = Math.floor(mid / row) - this.offset, top = center + Math.floor(n / 2);
    const bid = new Map(), ask = new Map(), vb = new Map(), vs = new Map();
    const bin = p => Math.floor(p / row + 1e-9);
    for (const [p, q] of m.book.b) { const r = bin(p); if (r <= top && r > top - n) bid.set(r, (bid.get(r) || 0) + q); }
    for (const [p, q] of m.book.a) { const r = bin(p); if (r <= top && r > top - n) ask.set(r, (ask.get(r) || 0) + q); }
    for (const [r0, [s, q]] of this.vap) { const r = Math.floor(r0 / k); if (r <= top && r > top - n) { vs.set(r, (vs.get(r) || 0) + s); vb.set(r, (vb.get(r) || 0) + q); } }
    let mb = 0, mv = 0; for (const v of [...bid.values(), ...ask.values()]) mb = Math.max(mb, v); for (const r of vb.keys()) mv = Math.max(mv, vb.get(r) + (vs.get(r) || 0));
    const cw = [W * 0.17, W * 0.2, W * 0.26, W * 0.2, W * 0.17], xs = [0]; for (const c of cw) xs.push(xs[xs.length - 1] + c);
    g.font = NUM; g.textBaseline = 'middle';
    g.fillStyle = T.axis; g.textAlign = 'center'; g.font = UI(10, 650); ['SOLD', 'BID', 'PRICE', 'ASK', 'BOUGHT'].forEach((t, i) => g.fillText(t, xs[i] + cw[i] / 2, 11)); g.font = NUM;
    const last = m.last, lr = bin(last), q = v => v >= 1e4 ? (v / 1e3).toFixed(1) + 'k' : v >= 100 ? v.toFixed(0) : v.toFixed(2);
    for (let i = 0; i < n; i++) {
      const r = top - i, y = 22 + i * rh, b = bid.get(r) || 0, a = ask.get(r) || 0, sb = vb.get(r) || 0, ss = vs.get(r) || 0;
      g.fillStyle = i % 2 ? inkA(0.025) : T.bg; g.fillRect(0, y, W, rh);
      if (b) { g.fillStyle = upA(0.15 + 0.55 * b / mb); g.fillRect(xs[2] - cw[1] * b / mb, y + 1, cw[1] * b / mb, rh - 2); }
      if (a) { g.fillStyle = dnA(0.15 + 0.55 * a / mb); g.fillRect(xs[3], y + 1, cw[3] * a / mb, rh - 2); }
      if (ss && mv) { g.fillStyle = dnA(.22); g.fillRect(xs[1] - cw[0] * ss / mv, y + 2, cw[0] * ss / mv, rh - 4); }
      if (sb && mv) { g.fillStyle = upA(.22); g.fillRect(xs[4], y + 2, cw[4] * sb / mv, rh - 4); }
      if (r === lr) { g.fillStyle = amA(.18); g.fillRect(xs[2], y, cw[2], rh); }
      g.fillStyle = T.ink2; g.textAlign = 'right';
      if (ss) g.fillText(q(ss), xs[1] - 3, y + rh / 2); if (b) { g.fillStyle = b > mb * 0.5 ? T.text : T.upL; g.fillText(q(b), xs[2] - 3, y + rh / 2); }
      g.textAlign = 'left'; g.fillStyle = a > mb * 0.5 ? T.text : T.dnL; if (a) g.fillText(q(a), xs[3] + 3, y + rh / 2);
      g.fillStyle = T.ink2; if (sb) g.fillText(q(sb), xs[4] + 3, y + rh / 2);
      g.textAlign = 'center'; g.fillStyle = r === lr ? T.amber : T.axis; g.fillText((r * row).toFixed(m.sym.dp), xs[2] + cw[2] / 2, y + rh / 2);
    }
    
  }
}
