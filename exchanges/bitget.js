import { fetchJson, num } from '../lib/util.js';

const SPOT_MAP = {
  60: '1min', 180: '3min', 300: '5min', 900: '15min', 1800: '30min',
  3600: '1h', 14400: '4h', 86400: '1D', 604800: '1W', 2592000: '1M'
};
const FUT_MAP = {
  60: '1min', 300: '5min', 900: '15min', 1800: '30min',
  3600: '1h', 14400: '4h', 86400: '1D', 604800: '1W'
};

const NOISE = /(UP|DOWN|BULL|BEAR)USDT$|^[A-Z0-9]{2,10}[35][LM]USDT$/;

function toNative(symbol) {
  return symbol.replace('/', '');
}

async function getTickers(url) {
  const data = await fetchJson(url, { timeout: 9000 });
  return data?.data ?? [];
}

export default {
  id: 'bitget',
  name: 'Bitget',
  native: {
    spot: Object.keys(SPOT_MAP).map(Number),
    futures: Object.keys(FUT_MAP).map(Number)
  },

  async tickers(market) {
    const url = market === 'spot'
      ? 'https://api.bitget.com/api/v2/spot/market/tickers'
      : 'https://api.bitget.com/api/v2/mix/market/tickers?productType=USDT-FUTURES';
    const list = await getTickers(url);
    const out = [];
    for (const t of list) {
      const sym = t.symbol || '';
      if (!sym.endsWith('USDT') || NOISE.test(sym)) continue;
      const price = num(t.lastPr);
      if (!price) continue;
      const pct = num(t.change24h);
      out.push({
        symbol: sym.slice(0, -4) + '/USDT',
        price,
        change: pct != null ? pct * 100 : 0,
        quoteVol: num(t.usdtVolume) ?? num(t.quoteVolume) ?? 0,
        baseVol: num(t.baseVolume) ?? 0,
        trades: num(t.count24h)
      });
    }
    return out;
  },

  async klines(symbol, market, baseSec, limit, before) {
    const iv = market === 'spot' ? SPOT_MAP[baseSec] : FUT_MAP[baseSec];
    if (!iv) return [];
    const native = toNative(symbol);
    let url;
    if (market === 'spot') {
      const p = new URLSearchParams({ symbol: native, granularity: iv, limit: String(Math.min(limit, 200)) });
      if (before) p.set('endTime', String(before - 1));
      url = `https://api.bitget.com/api/v2/spot/market/candles?${p}`;
    } else {
      const p = new URLSearchParams({
        symbol: native, productType: 'USDT-FUTURES',
        granularity: iv, limit: String(Math.min(limit, 200))
      });
      if (before) p.set('endTime', String(before - 1));
      url = `https://api.bitget.com/api/v2/mix/market/candles?${p}`;
    }
    const data = await fetchJson(url, { timeout: 9000 });
    const list = data?.data ?? [];
    // [ts, open, high, low, close, base volume, USDT volume, quote volume] —
    // объём базовый в k[5], оборот (quote/USDT) в k[6] (офиц. документация Bitget v2)
    return list.map(k => ({
      t: +k[0],
      o: +k[1], h: +k[2], l: +k[3], c: +k[4],
      v: +k[5],
      q: num(k[6]) ?? num(k[7]) ?? (+k[5] * +k[4]),
      tr: num(k[8])
    })).filter(k => Number.isFinite(k.t)).sort((a, b) => a.t - b.t);
  }
};
