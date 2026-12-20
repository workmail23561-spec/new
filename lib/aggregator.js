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
        b = { t: k.t, o: k.o, h: k.h, l: k.l, c: k.c, q: 0, v: 0, _w: 0, _tr: 0, _trN: 0 };
        byBucket.set(k.t, b);
      }
      // OHLC: открытая — первая, закрытая — последняя (потоки уже отсортированы),
      // экстремумы — общие, close — средневзвешенный по объёму
      b.h = Math.max(b.h, k.h);
      b.l = Math.min(b.l, k.l);
      const q = k.q || 0;
      b._w += q;
      b.c = b._w > 0 ? (b.c * (b._w - q) + k.c * q) / b._w : k.c;
      b.q += q;
      b.v += k.v || 0;
      if (k.tr != null) {
        b._tr += k.tr;
        b._trN++;
      }
    }
  }
  const out = [...byBucket.values()].sort((a, b) => a.t - b.t);
  for (const b of out) {
    delete b._w;
    if (b._trN > 0) b.tr = Math.round(b._tr);
    delete b._tr;
    delete b._trN;
    b.q = Math.round(b.q * 100) / 100;
    b.v = Math.round(b.v * 1e6) / 1e6;
  }
  return out;
}
