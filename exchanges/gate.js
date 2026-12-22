import { fetchJson, num } from '../lib/util.js';

const MAP = {
  10: '10s', 60: '1m', 300: '5m', 900: '15m', 1800: '30m', 3600: '1h',
  14400: '4h', 28800: '8h', 86400: '1d', 604800: '1w', 2592000: '1M'
};

function toNative(symbol) {
  return symbol.replace('/', '_');
}

export default {
  id: 'gate',
  name: 'Gate.io',
  native: {
    spot: Object.keys(MAP).map(Number),
    futures: Object.keys(MAP).filter(s => s !== 10).map(Number)
  },

  async tickers(market) {
    const url = market === 'spot'
      ? 'https://api.gateio.ws/api/v4/spot/tickers'
      : 'https://api.gateio.ws/api/v4/futures/usdt/tickers';
    const data = await fetchJson(url, { timeout: 9000 });
    if (!Array.isArray(data)) throw new Error('bad gate payload');
    const out = [];
    for (const t of data) {
      const raw = market === 'spot' ? t.currency_pair : t.contract;
      if (!raw || !raw.endsWith('_USDT')) continue;
      const symbol = raw.replace('_USDT', '/USDT');
      const price = num(t.last);
      if (!price) continue;
      const baseVol = num(t.base_volume) ?? num(t.volume_24h) ?? 0;
      const quoteVol = num(t.quote_volume) ?? num(t.volume_24h_quote) ?? baseVol * price;
      out.push({
        symbol,
        price,
        change: num(t.change_percentage) ?? 0,
        quoteVol,
        baseVol,
        trades: num(t.trades_24h)
      });
    }
    return out;
  },

  async klines(symbol, market, baseSec, limit, before) {
    const iv = MAP[baseSec];
    if (!iv) return [];
    const path = market === 'spot'
      ? `/api/v4/spot/candlesticks?currency_pair=${toNative(symbol)}`
      : `/api/v4/futures/usdt/candlesticks?contract=${toNative(symbol)}`;
    const params = new URLSearchParams({ interval: iv, limit: String(Math.min(limit, 1000)) });
    if (before) params.set('to', String(Math.floor(before / 1000) - 1));
    const data = await fetchJson(`https://api.gateio.ws${path}&${params}`, { timeout: 9000 });
    if (!Array.isArray(data)) return [];
    // Gate v4: [t, quote_vol, close, high, low, open, base_vol, closed] —
    // официальный порядок колонок (не OHLC!); старый сдвиг ломал все свечи Gate.
    // Фьючерсы могут приходить словарём {t,v,c,h,l,o,sum} — парсим оба формата.
    return data.map(k => {
      if (Array.isArray(k)) {
        return {
          t: +k[0] * 1000,
          q: +k[1], c: +k[2], h: +k[3], l: +k[4], o: +k[5],
          v: +k[6],
          tr: null
        };
      }
      if (k && typeof k === 'object' && k.t != null) {
        const c = +k.c;
        return {
          t: (+k.t) * 1000,
          c, h: +k.h, l: +k.l, o: +k.o,
          v: +k.v,
          q: num(k.sum) ?? (+k.v * c),
          tr: null
        };
      }
      return null;
    }).filter(k => k && Number.isFinite(k.t) && Number.isFinite(k.o) && Number.isFinite(k.c))
      .sort((a, b) => a.t - b.t);
  }
};
