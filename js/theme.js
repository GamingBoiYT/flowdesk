// One shared colour set for the canvas: theme (dark / light) plus the user's buy and sell colours.
// Candles, bubbles, profile, delta, footprint and ladder all read from here, so they always match.
const DARK = {
  bg: '#0B0B0D', grid: 'rgba(255,255,255,0.045)', axis: '#8E8E93', text: '#F2F2F7', ink2: '#C7C7CC',
  line: 'rgba(255,255,255,0.09)', line2: 'rgba(255,255,255,0.16)', cross: '#636366',
  tip: 'rgba(30,30,32,0.94)', tag: '#3A3A3C', amber: '#FF9F0A', up: '#30D158', dn: '#FF453A',
};
const LIGHT = {
  bg: '#FFFFFF', grid: 'rgba(0,0,0,0.05)', axis: '#6E6E73', text: '#1D1D1F', ink2: '#3A3A3C',
  line: 'rgba(0,0,0,0.09)', line2: 'rgba(0,0,0,0.16)', cross: '#AEAEB2',
  tip: 'rgba(255,255,255,0.95)', tag: '#E5E5EA', amber: '#E08600', up: '#1FA855', dn: '#E5342A',
};
export const DEFAULT_COLORS = { dark: { up: DARK.up, dn: DARK.dn, bg: DARK.bg }, light: { up: LIGHT.up, dn: LIGHT.dn, bg: LIGHT.bg } };

export const T = { mode: 'dark' };
const rgb = h => { const m = /^#?([0-9a-f]{6})$/i.exec(h || ''); if (!m) return [128, 128, 128]; const n = parseInt(m[1], 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
const mix = (h, w, f) => { const [r, g, b] = rgb(h); return `rgb(${Math.round(r + (w - r) * f)},${Math.round(g + (w - g) * f)},${Math.round(b + (w - b) * f)})`; };
export const upA = a => `rgba(${T.upRgb},${a})`;
export const dnA = a => `rgba(${T.dnRgb},${a})`;
export const inkA = a => `rgba(${T.inkRgb},${a})`;
export const bgA = a => `rgba(${T.bgRgb},${a})`;
export const amA = a => `rgba(${T.amRgb},${a})`;

// mode: 'dark' | 'light'; colors: { up, dn, bg } chosen by the user (any missing value uses the theme default)
export function applyTheme(mode, colors = {}) {
  const base = mode === 'light' ? LIGHT : DARK;
  Object.assign(T, base, { mode });
  if (colors.up) T.up = colors.up; if (colors.dn) T.dn = colors.dn; if (colors.bg) T.bg = colors.bg;
  T.upRgb = rgb(T.up).join(','); T.dnRgb = rgb(T.dn).join(','); T.inkRgb = rgb(T.text).join(','); T.bgRgb = rgb(T.bg).join(','); T.amRgb = rgb(T.amber).join(',');
  // brighter (dark theme) or deeper (light theme) versions for outlines and highlighted numbers
  const toward = mode === 'light' ? 0 : 255, f = mode === 'light' ? 0.25 : 0.35;
  T.upL = mix(T.up, toward, f); T.dnL = mix(T.dn, toward, f);
  T.onTag = mode === 'light' ? '#FFFFFF' : '#0B0B0D';
  return T;
}
applyTheme('dark');
