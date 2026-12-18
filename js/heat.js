// Heatmap kept as an image in time x price space: one column per order book snapshot.
// Panning and zooming only rescale this image, so scrolling stays smooth.
let LUT = null;
export function heatLut() {
  if (LUT) return LUT; LUT = new Uint8ClampedArray(256 * 4);
  // charcoal -> slate -> teal -> amber -> ivory (Departure Board palette)
  const stops = [[0, 14, 14, 13, 0], [0.05, 24, 34, 46, 110], [0.22, 34, 70, 96, 190], [0.42, 38, 128, 132, 220], [0.62, 160, 160, 90, 232], [0.78, 242, 181, 58, 242], [0.9, 250, 210, 120, 250], [1, 246, 240, 226, 255]];
  for (let i = 0; i < 256; i++) {
    const t = i / 255; let k = 0; while (k < stops.length - 2 && stops[k + 1][0] < t) k++;
    const [t0, ...a] = stops[k], [t1, ...b] = stops[k + 1], f = (t - t0) / (t1 - t0 || 1);
    for (let c = 0; c < 4; c++) LUT[i * 4 + c] = a[c] + (b[c] - a[c]) * f;
  }
  return LUT;
}

export class HeatLayer {
  constructor(row, maxCols, stepMs) {
    this.row = row; this.max = maxCols; this.step = stepMs; this.contrast = 1.6; this.filter = 0;
    this.cv = document.createElement('canvas'); this.g = this.cv.getContext('2d', { willReadFrequently: false });
    this.reset(row);
  }
  reset(row) { this.row = row ?? this.row; this.R0 = null; this.R1 = null; this.n = 0; this.t0 = 0; this.t1 = 0; this.scale = 0; this.version = (this.version || 0) + 1; }
  // place the price band around the current price (+-3%); recentre when price leaves it
  band(mid, all) {
    const r = Math.floor(mid / this.row);
    if (this.R0 != null && r > this.R0 + (this.R1 - this.R0) * 0.15 && r < this.R1 - (this.R1 - this.R0) * 0.15) return false;
    this.R0 = Math.floor(mid * 0.97 / this.row); this.R1 = Math.ceil(mid * 1.03 / this.row);
    const h = Math.min(4000, this.R1 - this.R0 + 1); this.R1 = this.R0 + h - 1;
    this.cv.width = this.max; this.cv.height = h; this.n = 0; this.t1 = 0;
    for (const s of all.slice(-this.max)) this.paint(s, true);
    return true;
  }
  add(snap, mid, all) {
    if (this.band(mid, all)) return; // a re-centre already painted everything, this snapshot included
    this.paint(snap, false);
  }
  setLook(contrast, filter, all) {
    if (contrast === this.contrast && filter === this.filter) return;
    this.contrast = contrast; this.filter = filter;
    if (this.R0 != null) { this.g.clearRect(0, 0, this.cv.width, this.cv.height); this.n = 0; this.t1 = 0; for (const s of all.slice(-this.max)) this.paint(s, true); }
  }
  paint(s, replay) {
    if (!replay || s.k == null) { // per-column scale: a slow-moving 98th percentile of resting size
      const nz = []; for (let i = 0; i < s.a.length; i++) if (s.a[i] > 0) nz.push(s.a[i]);
      nz.sort((x, y) => x - y); const p = nz.length ? nz[Math.floor(nz.length * 0.98)] : 0;
      if (p > 0) this.scale = this.scale ? this.scale * 0.9 + p * 0.1 : p;
      s.k = this.scale || 1;
    }
    // keep time spacing honest: blank columns for gaps (app was in the background)
    let adv = 1;
    if (this.t1 && s.t - this.t1 > this.step * 2.5) adv = Math.min(600, Math.round((s.t - this.t1) / this.step));
    const W = this.cv.width, H = this.cv.height, g = this.g;
    if (this.n + adv > W) { const sh = this.n + adv - W; g.globalCompositeOperation = 'copy'; g.drawImage(this.cv, -sh, 0); g.globalCompositeOperation = 'source-over'; this.n -= sh; this.t0 += sh * this.step; }
    if (!this.n) this.t0 = s.t - (adv - 1) * this.step;
    this.n += adv; this.t1 = s.t;
    const x = this.n - 1, col = g.createImageData(1, H), D = col.data, lut = heatLut(), cut = this.filter / 100;
    for (let y = 0; y < H; y++) {
      const k = this.R1 - y - s.lo; if (k < 0 || k >= s.a.length) continue;
      const v = s.a[k]; if (!(v > 0)) continue;
      const t = Math.min(1, Math.pow(v / s.k, 1 / this.contrast)); if (t < cut) continue;
      const q = (t * 255) | 0, o = y * 4; D[o] = lut[q * 4]; D[o + 1] = lut[q * 4 + 1]; D[o + 2] = lut[q * 4 + 2]; D[o + 3] = lut[q * 4 + 3];
    }
    g.clearRect(x, 0, 1, H); g.putImageData(col, x, 0);
    this.version++;
  }
}
