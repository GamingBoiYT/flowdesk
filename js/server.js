// FlowDesk's own server: recorded order flow history and settings sync.
// The publishable key is meant to be public; the database only allows reading market data
// and reading/writing settings through a private sync code.
const URL_ = 'https://kvcerzowfvjetbzrlyzw.supabase.co';
const KEY = 'sb_publishable_4nKn3YE0dhcDmC3YEhBdXw_UjV9kpQ4';
export const RECORDED = new Set(['BTC-SPOT', 'BTC-PERP', 'GOLD', 'NQ', 'ES']);

async function rpc(name, body, signal) {
  const r = await fetch(`${URL_}/rest/v1/rpc/${name}`, { method: 'POST', headers: { apikey: KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
  if (!r.ok) throw new Error(`server ${r.status}`);
  return r.json();
}

// bars for one timeframe since a time; rows come back at the server's row size
export async function history(sym, tf, since, signal) {
  const h = await rpc('get_history', { p_sym: sym, p_tf: tf, p_since: Math.floor(since) }, signal);
  return {
    end: h.end, row: h.row,
    bars: (h.bars || []).map(a => ({ t: a[0], o: a[1], h: a[2], l: a[3], c: a[4], v: +a[5], bv: +a[6], sv: +a[7], n: a[8], rows: a[9] })),
  };
}
export async function bigTrades(sym, since, minUsd, signal) {
  const a = await rpc('get_big', { p_sym: sym, p_since: Math.floor(since), p_min: minUsd }, signal);
  return a.map(x => ({ t: x[0], s: x[1], p: x[2], q: x[3], usd: x[4] }));
}

// ---- settings sync ---------------------------------------------------------------------
export function newCode() { const b = new Uint8Array(18); crypto.getRandomValues(b); return [...b].map(x => x.toString(16).padStart(2, '0')).join(''); }
export async function pullSettings(code) {
  const a = await rpc('get_settings', { p_code: code });
  return Array.isArray(a) && a.length ? { data: a[0].data, at: Date.parse(a[0].updated_at) } : null;
}
export async function pushSettings(code, data) { return Date.parse(await rpc('save_settings', { p_code: code, p_data: data })); }

// Telegram alerts: the bot token goes to the server once and is never sent back to any device.
export async function alertsGet(code) { return rpc('alerts_get', { p_code: code }); }
export async function alertsSave(code, cfg, token = null) {
  const r = await fetch(`${URL_}/rest/v1/rpc/alerts_save`, { method: 'POST', headers: { apikey: KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ p_code: code, p_cfg: cfg, p_token: token }) });
  if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.message || `server ${r.status}`); }
  return true;
}
export async function alertsAction(code, action) {
  const r = await fetch(`${URL_}/functions/v1/alerts?action=${action}`, { method: 'POST', headers: { apikey: KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) });
  const j = await r.json().catch(() => ({ error: `server ${r.status}` }));
  if (!r.ok || j.error) throw new Error(j.error || `server ${r.status}`);
  return j;
}
