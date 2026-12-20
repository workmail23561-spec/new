import { fetchJson, num } from '../lib/util.js';

const SPOT_MAP = {
  60: '1min', 180: '3min', 300: '5min', 900: '15min', 1800: '30min',
  3600: '1hour', 14400: '4hour', 28800: '8hour', 43200: '12hour',
  86400: '1day', 604800: '1week'
};
const FUT_MAP = {
  60: '1min', 300: '5min', 900: '15min', 1800: '30min',
  3600: '1hour', 14400: '4hour', 86400: '1day', 604800: '1week'
};

const NOISE = /[35][LM]-USDT$|(UP|DOWN|BULL|BEAR)-USDT$/;

function toNative(symbol, market) {
  const [base, quote] = symbol.split('/');
  return market === 'futures' ? `${base}-${quote}M` : `${base}-${quote}`;
}

async function getAllTickers(url) {
  const data = await fetchJson(url, { timeout: 9000 });
  return data?.data?.ticker ?? [];
}

export default {
  id: 'kucoin',
  name: 'KuCoin',
  native: {
    spot: Object.keys(SPOT_MAP).map(Number),
    futures: Object.keys(FUT_MAP).map(Number)
  },

  async tickers(market) {
    const url = market === 'spot'
      ? 'https://api.kucoin.com/api/v1/market/allTickers'
      : 'https://api-futures.kucoin.com/api/v1/market/allTickers';
    const list = await getAllTickers(url);
    const out = [];
    for (const t of list) {
      const sym = t.symbol || '';
      if (!sym.endsWith('-USDT') && !sym.endsWith('-USDTM')) continue;
      if (NOISE.test(sym)) continue;
      const symbol = sym.endsWith('-USDTM')
        ? sym.replace('-USDTM', '/USDT')
        : sym.replace('-USDT', '/USDT');
      const price = num(t.last);
      if (!price) continue;
      const rate = num(t.changeRate);
      out.push({
        symbol,
        price,
        change: rate != null ? rate * 100 : 0,
        quoteVol: num(t.volValue) ?? 0,
        baseVol: num(t.vol) ?? 0,
        trades: null
      });
    }
    return out;
  },

  async klines(symbol, market, baseSec, limit, before) {
    const map = market === 'spot' ? SPOT_MAP : FUT_MAP;
    const type = map[baseSec];
    if (!type) return [];
    const params = new URLSearchParams({ type, symbol: toNative(symbol, market) });
    const span = baseSec * Math.min(limit, 1500);
    const endSec = before ? Math.floor(before / 1000) - 1 : Math.floor(Date.now() / 1000);
    params.set('endAt', String(endSec));
    params.set('startAt', String(endSec - span));
    const host = market === 'spot' ? 'https://api.kucoin.com' : 'https://api-futures.kucoin.com';
    const data = await fetchJson(`${host}/api/v1/market/candles?${params}`, { timeout: 9000 });
    const list = data?.data ?? [];
    // KuCoin: [time, open, close, high, low, volume, turnover] (новые сверху)
    return list.map(k => ({
      t: +k[0] * 1000,
      o: +k[1], c: +k[2], h: +k[3], l: +k[4],
      v: +k[5],
      q: num(k[6]) ?? (+k[5] * +k[2]),
      tr: null
    })).filter(k => Number.isFinite(k.t)).sort((a, b) => a.t - b.t);
  }
};
