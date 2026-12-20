import { fetchJson, num } from '../lib/util.js';

const MAP = {
  60: '1m', 180: '3m', 300: '5m', 900: '15m', 1800: '30m', 3600: '1H',
  7200: '2H', 14400: '4H', 21600: '6H', 43200: '12H', 86400: '1D',
  172800: '2D', 604800: '1W', 2592000: '1M'
};

function toNative(symbol, market) {
  const [base, quote] = symbol.split('/');
  return market === 'futures' ? `${base}-${quote}-SWAP` : `${base}-${quote}`;
}

async function getTickers(instType) {
  const data = await fetchJson(
    `https://www.okx.com/api/v5/market/tickers?instType=${instType}`, { timeout: 9000 }
  );
  return data?.data ?? [];
}

export default {
  id: 'okx',
  name: 'OKX',
  native: {
    spot: Object.keys(MAP).map(Number),
    futures: Object.keys(MAP).map(Number)
  },

  async tickers(market) {
    const list = await getTickers(market === 'spot' ? 'SPOT' : 'SWAP');
    const out = [];
    for (const t of list) {
      const inst = t.instId || '';
      if (market === 'futures' && !inst.endsWith('-USDT-SWAP')) continue;
      const symbol = market === 'futures'
        ? inst.replace('-USDT-SWAP', '/USDT')
        : (inst.endsWith('-USDT') ? inst.replace('-USDT', '/USDT') : null);
      if (!symbol) continue;
      const price = num(t.last);
      if (!price) continue;
      const open = num(t.open24h);
      const change = open ? (price / open - 1) * 100 : 0;
      const baseVol = num(t.vol24h) ?? 0;
      let quoteVol;
      if (market === 'spot') {
        quoteVol = num(t.volCcy24h) ?? baseVol * price;
      } else {
        // для SWAP volCcy24h — в базовой валюте
        quoteVol = (num(t.volCcy24h) ?? baseVol) * price;
      }
      out.push({
        symbol,
        price,
        change: Math.round(change * 100) / 100,
        quoteVol,
        baseVol,
        trades: null // OKX не отдаёт число сделок в тикерах
      });
    }
    return out;
  },

  async klines(symbol, market, baseSec, limit, before) {
    const bar = MAP[baseSec];
    if (!bar) return [];
    const out = [];
    let after = before ? String(before - 1) : null;
    let need = Math.min(limit, 300);
    let pages = 0;
    while (need > 0 && pages < 4) {
      const params = new URLSearchParams({
        instId: toNative(symbol, market),
        bar,
        limit: String(Math.min(need, 100))
      });
      if (after) params.set('after', after);
      const data = await fetchJson(`https://www.okx.com/api/v5/market/candles?${params}`, { timeout: 9000 });
      const list = data?.data ?? [];
      if (!list.length) break;
      for (const k of list) {
        out.push({
          t: +k[0],
          o: +k[1], h: +k[2], l: +k[3], c: +k[4],
          v: +k[5],
          q: num(k[7]) ?? (+k[5] * +k[4]),
          tr: null
        });
      }
      need -= list.length;
      pages++;
      const oldest = Math.min(...list.map(k => +k[0]));
      if (after && +after <= oldest) break;
      after = String(oldest);
      if (list.length < Math.min(need + list.length, 100)) break;
    }
    out.sort((a, b) => a.t - b.t);
    return out.filter(k => Number.isFinite(k.t));
  }
};
