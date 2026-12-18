// Records Binance order flow into 1-minute footprint rows and big trades. Called every minute by the database scheduler.
import { createClient } from 'npm:@supabase/supabase-js@2';

const MARKETS: Record<string, { rest: string; code: string; row: number; big: number; pages: number }> = {
  'BTC-SPOT': { rest: 'https://data-api.binance.vision/api/v3/', code: 'BTCUSDT', row: 5, big: 50000, pages: 60 },
  'BTC-PERP': { rest: 'https://fapi.binance.com/fapi/v1/', code: 'BTCUSDT', row: 5, big: 100000, pages: 40 },
  'GOLD': { rest: 'https://fapi.binance.com/fapi/v1/', code: 'XAUUSDT', row: 0.5, big: 20000, pages: 40 },
};
const FIRST_RUN_HOURS = 6;
const r4 = (x: number) => Math.round(x * 1e4) / 1e4;

Deno.serve(async (req) => {
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const { data: cfg } = await db.from('rec_config').select('v').eq('k', 'secret').single();
  if (!cfg || req.headers.get('x-rec-secret') !== cfg.v) return new Response('unauthorized', { status: 401 });
  const sym = new URL(req.url).searchParams.get('sym') || '';
  const m = MARKETS[sym]; if (!m) return new Response('unknown market', { status: 400 });
  try { return Response.json({ sym, result: await record(db, sym, m) }); }
  catch (e) {
    await db.from('rec_state').upsert({ sym, note: 'ERR ' + String((e as Error).message).slice(0, 300), updated_at: new Date().toISOString() });
    return Response.json({ sym, error: String((e as Error).message) }, { status: 500 });
  }
});

async function record(db: any, sym: string, m: typeof MARKETS[string]) {
  const { data: st } = await db.from('rec_state').select('*').eq('sym', sym).maybeSingle();
  const nowMin = Math.floor(Date.now() / 60000) * 60000;
  let url: string;
  if (!st || st.last_id == null) { const s = nowMin - FIRST_RUN_HOURS * 3600000; url = `aggTrades?symbol=${m.code}&startTime=${s}&endTime=${s + 3599000}&limit=1000`; }
  else url = `aggTrades?symbol=${m.code}&fromId=${st.last_id + 1}&limit=1000`;
  const trades: any[] = []; let capped = true;
  for (let page = 0; page < m.pages; page++) {
    const r = await fetch(m.rest + url);
    if (!r.ok) throw new Error(`Binance ${r.status}: ${(await r.text()).slice(0, 120)}`);
    const a = await r.json();
    for (const x of a) trades.push(x);
    const last = a[a.length - 1];
    if (!a.length || a.length < 1000 || last.T >= nowMin) { capped = false; break; }
    url = `aggTrades?symbol=${m.code}&fromId=${last.a + 1}&limit=1000`;
  }
  // keep whole minutes only; if the page limit stopped us mid-minute, that minute waits for the next run
  let cut = nowMin;
  if (capped && trades.length) cut = Math.floor(trades[trades.length - 1].T / 60000) * 60000;
  const done = trades.filter((x) => x.T < cut);
  if (!done.length) return { note: 'nothing new', fetched: trades.length };
  const mins = new Map<number, any>(); const orders = new Map<string, any>();
  for (const x of done) {
    const p = +x.p, q = +x.q, sd = x.m ? -1 : 1, mt = Math.floor(x.T / 60000) * 60000;
    let b = mins.get(mt);
    if (!b) { b = { sym, t: mt, o: p, h: p, l: p, c: p, v: 0, bv: 0, sv: 0, n: 0, row_size: m.row, R: new Map() }; mins.set(mt, b); }
    if (p > b.h) b.h = p; if (p < b.l) b.l = p; b.c = p; b.v += q; b.n++; if (sd > 0) b.bv += q; else b.sv += q;
    const k = Math.floor(p / m.row + 1e-9), row = b.R.get(k) || [0, 0]; row[sd > 0 ? 1 : 0] += q; b.R.set(k, row);
    const key = x.T + ':' + sd, o = orders.get(key);
    if (o) { o.q += q; o.pv += p * q; } else orders.set(key, { t: x.T, s: sd, q, pv: p * q });
  }
  const big = [...orders.values()].filter((o) => o.pv >= m.big).map((o) => ({ sym, t: o.t, s: o.s, p: o.pv / o.q, q: o.q, usd: o.pv }));
  const rows = [...mins.values()].map(({ R, ...b }) => ({ ...b, v: r4(b.v), bv: r4(b.bv), sv: r4(b.sv), rows: [...R.entries()].sort((a, c) => a[0] - c[0]).map(([k, [s, q]]) => [k, r4(s), r4(q)]) }));
  for (let i = 0; i < rows.length; i += 500) { const { error } = await db.from('fp_min').upsert(rows.slice(i, i + 500)); if (error) throw new Error('save bars: ' + error.message); }
  if (big.length) { const { error } = await db.from('big_trades').upsert(big, { onConflict: 'sym,t,s' }); if (error) throw new Error('save big: ' + error.message); }
  const last = done[done.length - 1];
  await db.from('rec_state').upsert({ sym, last_id: last.a, last_t: last.T, note: capped ? 'catching up' : 'ok', updated_at: new Date().toISOString() });
  return { minutes: rows.length, trades: done.length, big: big.length, capped };
}
