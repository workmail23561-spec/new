import { fetchJson, num } from '../lib/util.js';

const SPOT_MAP = {
  1: '1s', 60: '1m', 180: '3m', 300: '5m', 900: '15m', 1800: '30m',
  3600: '1h', 7200: '2h', 14400: '4h', 28800: '8h', 86400: '1d', 604800: '1w'
};

const NOISE = /(UP|DOWN|BULL|BEAR)USDT$/;

function toNative(symbol) {
  return symbol.replace('/', '');
}

export default {
  id: 'binance',
  name: 'Binance',
  native: {
    spot: Object.keys(SPOT_MAP).map(Number),
    futures: Object.keys(SPOT_MAP).map(Number)
  },

  async tickers(market) {
    const url = market === 'spot'
      ? 'https://api.binance.com/api/v3/ticker/24hr'
      : 'https://fapi.binance.com/fapi/v1/ticker/24hr';
    const data = await fetchJson(url, { timeout: 9000 });
    if (!Array.isArray(data)) throw new Error('bad binance ticker payload');
    const out = [];
    for (const t of data) {
      const sym = t.symbol || '';
      if (!sym.endsWith('USDT') || NOISE.test(sym)) continue;
      const price = num(t.lastPrice);
      if (!price) continue;
      out.push({
        symbol: sym.slice(0, -4) + '/USDT',
        price,
        change: num(t.priceChangePercent) ?? 0,
        quoteVol: num(t.quoteVolume) ?? 0,
        baseVol: num(t.volume) ?? 0,
        trades: num(t.count)
      });
    }
    return out;
  },

  async klines(symbol, market, baseSec, limit, before) {
    const iv = SPOT_MAP[baseSec];
    if (!iv) return [];
    const path = market === 'spot' ? '/api/v3/klines' : '/fapi/v1/klines';
    const host = market === 'spot' ? 'https://api.binance.com' : 'https://fapi.binance.com';
    const params = new URLSearchParams({ symbol: toNative(symbol), interval: iv, limit: String(Math.min(limit, 1000)) });
    if (before) params.set('endTime', String(before - 1));
    const data = await fetchJson(`${host}${path}?${params}`, { timeout: 9000 });
    if (!Array.isArray(data)) return [];
    return data.map(k => ({
      t: k[0],
      o: +k[1], h: +k[2], l: +k[3], c: +k[4],
      v: +k[5],
      q: +k[7],
      tr: num(k[8])
    })).filter(k => Number.isFinite(k.t));
  }
};
