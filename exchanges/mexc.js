import { fetchJson, num } from '../lib/util.js';

const SPOT_MAP = {
  60: '1m', 300: '5m', 900: '15m', 1800: '30m', 3600: '1h',
  14400: '4h', 86400: '1d', 604800: '1w', 2592000: '1M'
};
const FUT_MAP = {
  60: '1m', 300: '5m', 900: '15m', 1800: '30m', 3600: '1h',
  14400: '4h', 86400: '1d', 604800: '1w'
};

const NOISE = /(UP|DOWN|BULL|BEAR)USDT$|^[A-Z0-9]{2,10}[35][LM]USDT$/;

function toNative(symbol, market) {
  const [base, quote] = symbol.split('/');
  return market === 'futures' ? `${base}_${quote}` : `${base}${quote}`;
}

export default {
  id: 'mexc',
  name: 'MEXC',
  native: {
    spot: Object.keys(SPOT_MAP).map(Number),
    futures: Object.keys(FUT_MAP).map(Number)
  },

  async tickers(market) {
    if (market === 'spot') {
      const data = await fetchJson('https://api.mexc.com/api/v3/ticker/24hr', { timeout: 9000 });
      if (!Array.isArray(data)) throw new Error('bad mexc payload');
      const out = [];
      for (const t of data) {
        const sym = t.symbol || '';
        if (!sym.endsWith('USDT') || NOISE.test(sym)) continue;
        const price = num(t.lastPrice);
        if (!price) continue;
        // change% считаем из абсолютного изменения — не зависит от единиц API
        const absChg = num(t.priceChange);
        const change = absChg != null && price - absChg !== 0
          ? (absChg / (price - absChg)) * 100
          : (num(t.priceChangePercent) ?? 0);
        out.push({
          symbol: sym.slice(0, -4) + '/USDT',
          price,
          change: Math.round(change * 100) / 100,
          quoteVol: num(t.quoteVolume) ?? 0,
          baseVol: num(t.volume) ?? 0,
          trades: num(t.count)
        });
      }
      return out;
    }
    const data = await fetchJson('https://contract.mexc.com/api/v1/contract/ticker', { timeout: 9000 });
    const list = data?.result ?? [];
    const out = [];
    for (const t of list) {
      const sym = t.symbol || '';
      if (!sym.endsWith('_USDT')) continue;
      const price = num(t.lastPrice);
      if (!price) continue;
      const rate = num(t.changeRate);
      // changeRate на MEXC futures — доля
      const change = rate != null ? (Math.abs(rate) <= 2 ? rate * 100 : rate) : 0;
      out.push({
        symbol: sym.replace('_USDT', '/USDT'),
        price,
        change: Math.round(change * 100) / 100,
        quoteVol: num(t.turnover24h) ?? 0,
        baseVol: num(t.volume24h) ?? 0,
        trades: null
      });
    }
    return out;
  },

  async klines(symbol, market, baseSec, limit, before) {
    if (market === 'spot') {
      const iv = SPOT_MAP[baseSec];
      if (!iv) return [];
      const params = new URLSearchParams({
        symbol: toNative(symbol, market), interval: iv, limit: String(Math.min(limit, 1000))
      });
      if (before) params.set('endTime', String(before - 1));
      const data = await fetchJson(`https://api.mexc.com/api/v3/klines?${params}`, { timeout: 9000 });
      if (!Array.isArray(data)) return [];
      // [openTime, open, high, low, close, volume, closeTime, quoteVolume]
      // k[6] — время закрытия (мс!), оборот quoteVolume — в k[7]
      return data.map(k => ({
        t: +k[0],
        o: +k[1], h: +k[2], l: +k[3], c: +k[4],
        v: +k[5],
        q: num(k[7]) ?? (+k[5] * +k[4]),
        tr: num(k[8])
      })).filter(k => Number.isFinite(k.t));
    }
    const iv = FUT_MAP[baseSec];
    if (!iv) return [];
    const native = toNative(symbol, market);
    const params = new URLSearchParams({ interval: iv });
    const endMs = before ? before - 1 : Date.now();
    const startMs = endMs - baseSec * 1000 * Math.min(limit, 1000);
    params.set('start', String(Math.floor(startMs / 1000)));
    params.set('end', String(Math.floor(endMs / 1000)));
    const data = await fetchJson(
      `https://contract.mexc.com/api/v1/contract/kline/${native}?${params}`, { timeout: 9000 }
    );
    const d = data?.data;
    // Официальный ответ — объект с ПАРАЛЛЕЛЬНЫМИ массивами:
    // {time:[], open:[], close:[], high:[], low:[], vol:[], amount:[]}
    if (d && Array.isArray(d.time)) {
      return d.time.map((t, i) => {
        const c = +d.close[i];
        return {
          t: (+t) * 1000,
          o: +d.open[i], h: +d.high[i], l: +d.low[i], c,
          v: +d.vol[i],
          q: num(d.amount && d.amount[i]) ?? (+d.vol[i] * c),
          tr: null
        };
      }).filter(k => Number.isFinite(k.t) && Number.isFinite(k.o) && Number.isFinite(k.c))
        .sort((a, b) => a.t - b.t);
    }
    // запасной формат — массив строк [t, o, h, l, c, v, ...]
    const list = Array.isArray(d) ? d : [];
    return list.map(k => {
      if (Array.isArray(k)) {
        const c = +k[4];
        return {
          t: +k[0] * 1000,
          o: +k[1], h: +k[2], l: +k[3], c,
          v: +k[5],
          q: num(k[6]) ?? +k[5] * c,
          tr: null
        };
      }
      return null;
    }).filter(k => k && Number.isFinite(k.t)).sort((a, b) => a.t - b.t);
  }
};
