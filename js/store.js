// Saved settings (browser storage). Every read/write is guarded: storage can be missing or full.
const KEY = 'ofp.v1.';
export function load(name, fallback) {
  try { const s = localStorage.getItem(KEY + name); return s == null ? fallback : JSON.parse(s); } catch { return fallback; }
}
export function save(name, value) {
  try { localStorage.setItem(KEY + name, JSON.stringify(value)); } catch { /* storage unavailable */ }
}
