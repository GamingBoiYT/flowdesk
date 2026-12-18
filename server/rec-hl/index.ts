// Records Hyperliquid trades (it has no trade-history download) for ~55 s per call; the database turns them into 1-minute footprint rows.
import { createClient } from 'npm:@supabase/supabase-js@2';

const MARKETS: Record<string, { coin: string; row: number; big: number }> = {
  'NQ': { coin: 'xyz:XYZ100', row: 5, big: 10000 },
  'ES': { coin: 'xyz:SP500', row: 1, big: 10000 },
};
const LISTEN_MS = 55000;

Deno.serve(async (req) => {
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
  const { data: cfg } = await db.from('rec_config').select('v').eq('k', 'secret').single();
  if (!cfg || req.headers.get('x-rec-secret') !== cfg.v) return new Response('unauthorized', { status: 401 });
  const byCoin = Object.fromEntries(Object.entries(MARKETS).map(([id, m]) => [m.coin, id]));
  let buf: any[] = [], saved = 0, errors: string[] = [];
  const save = async () => {
    if (!buf.length) return; const rows = buf; buf = [];
    const { error } = await db.from('hl_trades').upsert(rows, { onConflict: 'sym,tid,t', ignoreDuplicates: true });
    if (error) errors.push(error.message); else saved += rows.length;
  };
  await new Promise<void>((resolve) => {
    const ws = new WebSocket('wss://api.hyperliquid.xyz/ws');
    const end = setTimeout(() => { try { ws.close(); } catch { /* closed */ } resolve(); }, LISTEN_MS);
    const tick = setInterval(save, 10000);
    ws.onopen = () => { for (const m of Object.values(MARKETS)) ws.send(JSON.stringify({ method: 'subscribe', subscription: { type: 'trades', coin: m.coin } })); };
    ws.onmessage = (e) => {
      const msg = JSON.parse(e.data as string); if (msg.channel !== 'trades') return;
      for (const t of msg.data) { const sym = byCoin[t.coin]; if (sym) buf.push({ sym, tid: t.tid, t: t.time, p: +t.px, q: +t.sz, s: t.side === 'B' ? 1 : -1 }); }
    };
    ws.onerror = () => { errors.push('websocket error'); };
    ws.onclose = () => { clearTimeout(end); clearInterval(tick); resolve(); };
  });
  await save();
  const from = Math.floor(Date.now() / 60000) * 60000 - 4 * 60000;
  const agg: Record<string, unknown> = {};
  for (const [id, m] of Object.entries(MARKETS)) {
    const { data, error } = await db.rpc('hl_aggregate', { p_sym: id, p_row: m.row, p_big: m.big, p_from: from });
    agg[id] = error ? 'ERR ' + error.message : data;
  }
  await db.from('rec_state').upsert({ sym: 'HL', last_t: Date.now(), note: errors.length ? errors.join('; ').slice(0, 300) : `ok, ${saved} trades`, updated_at: new Date().toISOString() });
  return Response.json({ saved, agg, errors });
});
