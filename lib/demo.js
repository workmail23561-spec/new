// Демо-движок: реалистичные синтетические данные рынка.
// Используется автоматически, когда биржи недоступны из песочницы.
// Все значения детерминированы (функция времени), поэтому свечи
// стабильны между запросами и корректно скатываются в старшие ТФ.

function hashStr(s) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function rnd(seed) { // mulberry32
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---- Вселенная монет ----
// [символ, базовая цена, суммарный дневной объём $ (все биржи+рынки ≈ ×10.7), типичный чек $]
const UNIVERSE = [
  ['BTC/USDT', 97500, 9.3e9, 9500], ['ETH/USDT', 3380, 4.2e9, 3800],
  ['SOL/USDT', 214, 1.4e9, 1400], ['BNB/USDT', 695, 500e6, 2200],
  ['XRP/USDT', 2.42, 1.3e9, 950], ['DOGE/USDT', 0.385, 800e6, 420],
  ['ADA/USDT', 0.94, 300e6, 550], ['AVAX/USDT', 38.5, 220e6, 700],
  ['LINK/USDT', 22.8, 260e6, 800], ['TON/USDT', 5.4, 145e6, 750],
  ['TRX/USDT', 0.246, 180e6, 600], ['DOT/USDT', 6.8, 100e6, 500],
  ['MATIC/USDT', 0.52, 90e6, 450], ['LTC/USDT', 108, 170e6, 1200],
  ['BCH/USDT', 452, 125e6, 1500], ['NEAR/USDT', 5.6, 105e6, 550],
  ['ATOM/USDT', 6.4, 68e6, 520], ['UNI/USDT', 13.2, 95e6, 650],
  ['ETC/USDT', 28.5, 75e6, 600], ['XLM/USDT', 0.42, 82e6, 400],
  ['FIL/USDT', 5.2, 65e6, 550], ['APT/USDT', 9.6, 80e6, 600],
  ['ARB/USDT', 0.82, 95e6, 420], ['OP/USDT', 1.85, 70e6, 450],
  ['INJ/USDT', 24.5, 84e6, 650], ['SUI/USDT', 4.15, 210e6, 500],
  ['SEI/USDT', 0.48, 58e6, 380], ['TIA/USDT', 6.1, 63e6, 550],
  ['RNDR/USDT', 7.9, 72e6, 600], ['PEPE/USDT', 0.0000212, 450e6, 180],
  ['SHIB/USDT', 0.0000238, 200e6, 200], ['WIF/USDT', 2.85, 175e6, 250],
  ['BONK/USDT', 0.0000345, 90e6, 150], ['JUP/USDT', 1.12, 56e6, 300],
  ['RUNE/USDT', 4.6, 45e6, 480], ['GRT/USDT', 0.21, 38e6, 300],
  ['ALGO/USDT', 0.34, 33e6, 320], ['VET/USDT', 0.048, 30e6, 250],
  ['ICP/USDT', 10.4, 50e6, 550], ['HBAR/USDT', 0.27, 80e6, 280],
  ['SAND/USDT', 0.51, 35e6, 350], ['MANA/USDT', 0.44, 28e6, 330],
  ['AAVE/USDT', 328, 120e6, 1600], ['MKR/USDT', 1650, 42e6, 2400],
  ['LDO/USDT', 1.75, 38e6, 550], ['CRV/USDT', 0.86, 54e6, 400],
  ['DYDX/USDT', 1.42, 33e6, 430], ['STX/USDT', 1.95, 40e6, 480],
  ['IMX/USDT', 1.28, 30e6, 380], ['KAS/USDT', 0.13, 26e6, 260],
  ['ORDI/USDT', 38.5, 61e6, 700], ['WLD/USDT', 2.35, 112e6, 400],
  ['FET/USDT', 1.35, 52e6, 350], ['RENDER/USDT', 7.9, 45e6, 550],
  ['GALA/USDT', 0.037, 22e6, 200], ['CHZ/USDT', 0.092, 21e6, 220],
  ['ENA/USDT', 0.92, 92e6, 320], ['JTO/USDT', 3.1, 35e6, 450],
  ['PYTH/USDT', 0.38, 28e6, 280], ['BLUR/USDT', 0.29, 21e6, 240]
];

const SRC_IDS = ['binance', 'bybit', 'okx', 'gate', 'kucoin', 'mexc', 'bitget'];
// Доля биржи в объёме и смещение цены (константы + медленная осцилляция)
const SRC_PARAMS = {};
{
  const shares = { binance: 1.35, bybit: 1.0, okx: 0.75, gate: 0.5, kucoin: 0.42, mexc: 0.6, bitget: 0.55 };
  for (const s of SRC_IDS) {
    const r = rnd(hashStr('src:' + s));
    SRC_PARAMS[s] = {
      share: shares[s] * (0.85 + r() * 0.3),
      bias: (r() - 0.5) * 0.0009,        // ±0.045% базовое смещение цены
      biasAmp: 0.0004 + r() * 0.0004,     // амплитуда медленного дрейфа
      biasPhase: r() * Math.PI * 2,
      volSeed: hashStr('vol:' + s)
    };
  }
}

const MKT = { spot: 0.62, futures: 1.45 }; // фьючерс обычно оборотнее

const symParams = new Map();
function getSymParams(symbol) {
  let p = symParams.get(symbol);
  if (p) return p;
  const row = UNIVERSE.find(u => u[0] === symbol);
  if (!row) return null;
  const [, base, dayVol, ticket] = row;
  const r = rnd(hashStr('sym:' + symbol));
  p = {
    base, dayVol, ticket,
    a1: 0.03 + r() * 0.06,    p1: 5400 + r() * 14000,   // тренд часы-дни
    a2: 0.01 + r() * 0.025,   p2: 700 + r() * 2400,     // средние волны
    a3: 0.003 + r() * 0.007,  p3: 90 + r() * 420,        // микро-волны
    a4: 0.04 + r() * 0.07,    p4: 172800 + r() * 518400, // медленный тренд 2–8 дней
    ph1: r() * Math.PI * 2, ph2: r() * Math.PI * 2,
    ph3: r() * Math.PI * 2, ph4: r() * Math.PI * 2,
    actPhase: r() * Math.PI * 2
  };
  symParams.set(symbol, p);
  return p;
}

/** Непрерывная «истинная» цена монеты в момент t (секунды) */
function priceAt(p, t) {
  const v =
    p.a1 * Math.sin(t / p.p1 + p.ph1) +
    p.a2 * Math.sin(t / p.p2 + p.ph2) +
    p.a3 * Math.sin(t / p.p3 + p.ph3) +
    p.a4 * Math.sin(t / p.p4 + p.ph4);
  return p.base * Math.exp(v);
}

/** Цена конкретной биржи/рынка в момент t */
function srcPrice(symbol, src, market, t) {
  const p = getSymParams(symbol);
  if (!p) return null;
  const sp = SRC_PARAMS[src];
  const mktAdj = market === 'futures' ? 1.0002 : 0.9998;
  const mktPh = market === 'futures' ? 1.7 : 0;
  const slowBias = sp.bias + sp.biasAmp * Math.sin(t / 36000 + sp.biasPhase + mktPh);
  const jitter = 0.00015 * Math.sin(t / 37 + sp.biasPhase * 3 + (hashStr(symbol) % 100));
  return priceAt(p, t) * (1 + slowBias + jitter) * mktAdj;
}

/** Активность рынка (множитель объёма) в момент t */
function activity(p, t) {
  const daily = 0.55 + 0.45 * Math.sin((t / 86400) * Math.PI * 2 + p.actPhase);
  const burst = 0.35 * Math.sin(t / 5400 + p.ph2) + 0.25 * Math.sin(t / 1700 + p.ph3);
  return Math.max(0.15, daily + burst + 0.15);
}

/** Свечи для (символ, биржа, рынок) на целевом ТФ — детерминированно по t */
function genCandles(symbol, src, market, intervalSec, count, nowSec) {
  const p = getSymParams(symbol);
  if (!p) return [];
  const sp = SRC_PARAMS[src];
  const mktShare = MKT[market] ?? 1;
  const endBucket = Math.floor(nowSec / intervalSec) * intervalSec;
  const out = [];
  const volScale = (p.dayVol * mktShare * sp.share) / 86400; // $/сек
  const wickScale = Math.sqrt(intervalSec / 60) * 0.0016;

  for (let i = count - 1; i >= 0; i--) {
    const s = endBucket - i * intervalSec;
    const r = rnd(hashStr(`${symbol}|${src}|${market}|${s}`));
    const o = srcPrice(symbol, src, market, s);
    const c = srcPrice(symbol, src, market, s + intervalSec);
    const wUp = (wickScale * (0.3 + r() * 1.6));
    const wDn = (wickScale * (0.3 + r() * 1.6));
    const h = Math.max(o, c) * (1 + wUp);
    const l = Math.min(o, c) * (1 - wDn);
    const act = activity(p, s + intervalSec / 2);
    const q = volScale * intervalSec * act * (0.75 + r() * 0.5);
    const v = q / ((o + c) / 2);
    const tr = q / (p.ticket * (0.6 + r() * 0.9));
    out.push({
      t: s * 1000,
      o: +o.toPrecision(8), h: +h.toPrecision(8),
      l: +l.toPrecision(8), c: +c.toPrecision(8),
      q: Math.round(q), v: Math.round(v * 1000) / 1000,
      tr: Math.max(1, Math.round(tr))
    });
  }
  return out;
}

/** 24-часовые тикеры по всем источникам */
function genTickers(nowSec) {
  const rows = new Map();
  for (const [symbol] of UNIVERSE) {
    const p = getSymParams(symbol);
    const srcMap = {};
    for (const src of SRC_IDS) {
      const sp = SRC_PARAMS[src];
      const mk = {};
      for (const market of ['spot', 'futures']) {
        const price = srcPrice(symbol, src, market, nowSec);
        const price24a = srcPrice(symbol, src, market, nowSec - 86400);
        const change = (price / price24a - 1) * 100;
        // объём за 24ч — интеграл той же функции активности, что и в свечах
        let actSum = 0;
        for (let i = 0; i < 24; i++) actSum += activity(p, nowSec - i * 3600);
        const act24 = actSum / 24;
        const quoteVol = p.dayVol * (MKT[market]) * sp.share * act24 * (0.92 + 0.16 * rnd(hashStr(symbol + src + market))());
        const trades = Math.round(quoteVol / (p.ticket * 1.4));
        mk[market] = {
          price: +price.toPrecision(8),
          change: Math.round(change * 100) / 100,
          quoteVol: Math.round(quoteVol),
          baseVol: Math.round(quoteVol / price),
          trades
        };
      }
      srcMap[src] = mk;
    }
    rows.set(symbol, srcMap);
  }
  return rows;
}

export const demo = {
  tickers(nowMs) {
    // дробные секунды: цена меняется на каждом тике, а не раз в секунду —
    // поток SSE обновляется за весь свой интервал (500мс), а не раз в 1с
    return genTickers(nowMs / 1000);
  },
  klines(symbol, intervalSec, count, nowMs) {
    const nowSec = Math.floor(nowMs / 1000);
    const srcMap = {};
    for (const src of SRC_IDS) {
      srcMap[src] = {};
      for (const market of ['spot', 'futures']) {
        srcMap[src][market] = genCandles(symbol, src, market, intervalSec, count, nowSec);
      }
    }
    return srcMap;
  },
  universe: () => UNIVERSE.map(u => u[0])
};
