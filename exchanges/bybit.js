import { fetchJson, num } from '../lib/util.js';

// v5 интервалы Bybit (секунды -> строка)
const MAP = {
  60: '1', 180: '3', 300: '5', 900: '15', 1800: '30', 3600: '60',
  7200: '120', 14400: '240', 28800: '360', 43200: '720',
  86400: 'D', 604800: 'W', 2592000: 'M'
};
const NOISE = /(UP|DOWN|BULL|BEAR)USDT$|^[A-Z0-9]{2,10}[35][LM]USDT$/;

function toNative(symbol) {
  return symbol.replace('/', '');
}

async function getTickers(category) {
  const data = await fetchJson(
    `https://api.bybit.com/v5/market/tickers?category=${category}`, { timeout: 9000 }
  );
  return data?.result?.list ?? [];
}

async function getKlines(category, native, iv, limit, before) {
  const params = new URLSearchParams({ category, symbol: native, interval: iv, limit: String(Math.min(limit, 1000)) });
  if (before) params.set('end', String(before - 1));
  const data = await fetchJson(`https://api.bybit.com/v5/market/kline?${params}`, { timeout: 9000 });
  const list = data?.result?.list ?? [];
  // newest first: [start, open, high, low, close, volume, turnover]
  return list.map(k => ({
    t: +k[0],
    o: +k[1], h: +k[2], l: +k[3], c: +k[4],
    v: +k[5],
    q: +k[6],
    tr: num(k[7])
  })).filter(k => Number.isFinite(k.t)).reverse();
}

export default {
  id: 'bybit',
  name: 'Bybit',
  native: {
    spot: Object.keys(MAP).map(Number),
    futures: Object.keys(MAP).map(Number)
  },

  async tickers(market) {
    const list = await getTickers(market === 'spot' ? 'spot' : 'linear');
    const out = [];
    for (const t of list) {
      const sym = t.symbol || '';
      if (!sym.endsWith('USDT') || NOISE.test(sym)) continue;
      if (market === 'futures' && !/USDT$/.test(sym)) continue;
      const price = num(t.lastPrice);
      if (!price) continue;
      const pct = num(t.price24hPcnt);
      out.push({
        symbol: sym.slice(0, -4) + '/USDT',
        price,
        change: pct != null ? pct * 100 : 0,
        quoteVol: num(t.turnover24h) ?? 0,
        baseVol: num(t.volume24h) ?? 0,
        trades: num(t.tradeCount)
      });
    }
    return out;
  },

  async klines(symbol, market, baseSec, limit, before) {
    const iv = MAP[baseSec];
    if (!iv) return [];
    return getKlines(market === 'spot' ? 'spot' : 'linear', toNative(symbol), iv, limit, before);
  }
};
