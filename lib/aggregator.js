// Слияние и агрегация свечей из нескольких источников

/**
 * Скатить свечи базового таймфрейма в целевой (целевой кратен базовому)
 * candles: [{t (ms), o, h, l, c, q, v?, tr?}] — по возрастанию
 */
export function rollupCandles(candles, targetSec) {
  const bucketMs = targetSec * 1000;
  const out = [];
  let cur = null;
  for (const k of candles) {
    const b = Math.floor(k.t / bucketMs) * bucketMs;
    if (!cur || cur.t !== b) {
      if (cur) out.push(cur);
      cur = { t: b, o: k.o, h: k.h, l: k.l, c: k.c, q: k.q || 0, v: k.v || 0 };
      if (k.tr != null) cur.tr = k.tr;
    } else {
      cur.h = Math.max(cur.h, k.h);
      cur.l = Math.min(cur.l, k.l);
      cur.c = k.c;
      cur.q += k.q || 0;
      cur.v += k.v || 0;
      if (k.tr != null) cur.tr = (cur.tr || 0) + k.tr;
    }
  }
  if (cur) out.push(cur);
  return out;
}

/** Слить свечи нескольких источников в один поток (тот же бакет времени) */
export function mergeCandleStreams(streams) {
  const byBucket = new Map();
  for (const s of streams) {
    for (const k of s) {
      let b = byBucket.get(k.t);
      if (!b) {
        b = { t: k.t, o: k.o, h: k.h, l: k.l, c: k.c, q: 0, v: 0, _domQ: -1, _tr: 0, _trN: 0 };
        byBucket.set(k.t, b);
      }
      const q = k.q || 0;
      // OHLC целиком — у самого оборотистого потока бакета. Раньше open брался
      // от первого потока, а close был средневзвешенным по объёму: у
      // неликвидного спота (flat-свечи без объёма) против живого фьючерса
      // open уезжал ниже close на постоянной базе — график становился
      // «только зелёным/красным» вместо реальных цветов.
      if (q > b._domQ) {
        b._domQ = q;
        b.o = k.o;
        b.c = k.c;
      }
      // экстремумы — общие (реальный диапазон всех источников)
      b.h = Math.max(b.h, k.h);
      b.l = Math.min(b.l, k.l);
      b.q += q;
      b.v += k.v || 0;
      if (k.tr != null && Number.isFinite(k.tr)) {
        b._tr += k.tr;
        b._trN++;
        b._trQ = (b._trQ || 0) + q;
      } else {
        b._qnt = (b._qnt || 0) + q; // объём свечи без известного числа сделок
      }
    }
  }
  const out = [...byBucket.values()].sort((a, b) => a.t - b.t);

  // Достроить количество сделок там, где биржи его не отдают:
  // ratio = объём на сделку, посчитанный по свечам с известным tr;
  // затем tr = известная часть + объём без tr / ratio.
  let sumQ = 0, sumTr = 0;
  for (const b of out) {
    if (b._trN > 0) { sumQ += b._trQ || 0; sumTr += b._tr; }
  }
  const qPerTrade = sumTr > 0 ? sumQ / sumTr : 0;

  for (const b of out) {
    let tr = null;
    if (b._trN > 0) {
      tr = b._tr;
      if (qPerTrade > 0 && b._qnt > 0) tr += b._qnt / qPerTrade;
    } else if (qPerTrade > 0 && b.q > 0) {
      tr = b.q / qPerTrade; // ни одна биржа не отдала tr — оцениваем целиком
    }
    delete b._domQ;
    delete b._tr;
    delete b._trN;
    delete b._qnt;
    delete b._trQ;
    if (tr != null && Number.isFinite(tr) && tr > 0) b.tr = Math.round(tr);
    b.q = Math.round(b.q * 100) / 100;
    b.v = Math.round(b.v * 1e6) / 1e6;
  }
  return out;
}

/**
 * Дозаполнить число сделок там, где его нет (Bybit/OKX не отдают tr в свечах,
 * MetaStock-файлы тоже). Ставка «объём на сделку» берётся по убыванию
 * надёжности: из уже известных свечей → из 24-часового числа сделок (тикер)
 * → из типичного чека медианной цены.
 */
export function fillMissingTrades(candles, trades24 = null, nowMs = Date.now()) {
  if (!Array.isArray(candles) || !candles.length) return false;
  let sumQ = 0, sumTr = 0;
  for (const c of candles) {
    if (c.tr > 0) { sumQ += c.q || 0; sumTr += c.tr; }
  }
  let qPer = sumTr > 0 ? sumQ / sumTr : 0;
  const lastT = candles[candles.length - 1].t || nowMs;
  if (!(qPer > 0) && trades24 > 0) {
    let q24 = 0;
    for (const c of candles) if (c.t > lastT - 86400000) q24 += c.q || 0;
    if (q24 > 0) qPer = q24 / trades24;
  }
  if (!(qPer > 0)) {
    const prices = candles.map(c => c.c).filter(x => Number.isFinite(x) && x > 0).sort((a, b) => a - b);
    const price = prices.length ? prices[prices.length >> 1] : 0;
    if (!(price > 0)) return false;
    qPer = Math.min(15000, Math.max(120, price * 0.08)); // как heuristicTicket
  }
  let filled = 0;
  for (const c of candles) {
    if (!(c.tr > 0)) {
      const tr = Math.round((c.q || 0) / qPer);
      if (tr > 0) { c.tr = tr; filled++; }
    }
  }
  return filled > 0;
}
