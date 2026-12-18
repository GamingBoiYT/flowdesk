// Markets the app knows about. `row` = default price row size for footprint / profile / heatmap.
// `big` = default big-trade bubble size in US dollars. `standIn` marks a non-CME substitute.
export const BUILTIN = [
  { id: 'BTC-SPOT', short: 'BTC', label: 'BTCUSDT · Binance Spot', venue: 'binance-spot', code: 'BTCUSDT', row: 5, big: 250000, dp: 2 },
  { id: 'BTC-PERP', short: 'BTC.P', label: 'BTCUSDT · Binance Futures', venue: 'binance-futures', code: 'BTCUSDT', row: 5, big: 500000, dp: 1 },
  { id: 'GOLD', short: 'GOLD', label: 'Gold XAUUSDT · Binance (stand-in, not CME GC)', venue: 'binance-futures', code: 'XAUUSDT', row: 0.5, big: 100000, dp: 2, standIn: 'GC' },
  { id: 'NQ', short: 'NQ*', label: 'Nasdaq XYZ100 · Hyperliquid (stand-in, not CME NQ)', venue: 'hyperliquid', code: 'xyz:XYZ100', row: 5, big: 50000, dp: 1, standIn: 'NQ', heatSig: 4 },
  { id: 'ES', short: 'ES*', label: 'S&P 500 · Hyperliquid (stand-in, not CME ES)', venue: 'hyperliquid', code: 'xyz:SP500', row: 1, big: 50000, dp: 2, standIn: 'ES', heatSig: 4 },
  { id: 'DEMO', short: 'DEMO', label: 'Demo (simulated data, for testing)', venue: 'demo', code: 'DEMO', row: 5, big: 150000, dp: 1 },
];

export const TIMEFRAMES = [
  ['5s', 5e3], ['15s', 15e3], ['30s', 30e3], ['1m', 6e4], ['3m', 18e4], ['5m', 3e5], ['15m', 9e5], ['30m', 18e5], ['1h', 36e5], ['4h', 144e5], ['1D', 864e5],
];

// A user-added market: Binance spot / futures symbol or Hyperliquid coin.
export function customSymbol(venue, code) {
  code = code.trim();
  const up = venue === 'hyperliquid' ? code : code.toUpperCase();
  return {
    id: `${venue}:${up}`, short: up.replace(/^xyz:/, '').slice(0, 10),
    label: `${up} · ${venue === 'hyperliquid' ? 'Hyperliquid' : venue === 'binance-spot' ? 'Binance Spot' : 'Binance Futures'}`,
    venue, code: up, row: 0, big: 100000, dp: 2, custom: true,
  };
}

// Pick a sensible row size from a price when the symbol has none.
export function autoRow(price) {
  const raw = price * 0.0001, mag = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 2.5, 5, 10].map(m => m * mag).find(x => x >= raw) || raw;
}
