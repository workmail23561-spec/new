// Crypto Screener Pro — сервер агрегации данных бирж
// Отдаёт статику фронтенда + API тикеров и свечей.
// Если биржи недоступны (нет интернета/песочница) — автоматически
// переходит в DEMO-режим с реалистичными синтетическими данными.

import http from 'node:http';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { INTERVALS, EXCHANGES, MARKETS, pickBaseInterval } from './lib/config.js';
import { TtlCache, probeLive } from './lib/util.js';
import { rollupCandles, mergeCandleStreams, fillMissingTrades } from './lib/aggregator.js';
import { demo } from './lib/demo.js';
import { adapters, adapterList } from './exchanges/index.js';
import { setMetaDir, getMetaDir, metaAvailable, metaTickers, metaCandles } from './lib/metastock.js';
import { msAvailable, msCandlesAll, msLastPrice, msSubscribeTrades, msState } from './lib/metascalp.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const FORCE_DEMO = process.env.DEMO === '1';
const FORCE_LIVE = process.env.LIVE === '1'; // тесты: живой путь без доступа к биржам

const TICKER_TTL = 2500;            // таблица опрашивается каждые3с — данные почти в реальном времени
const KLINE_TTL_LATEST = 6000;      // свежие свечи обычных ТФ
const KLINE_TTL_FAST = 2500;        // секундные ТФ — почти без кэша
const KLINE_TTL_HISTORY = 600000;   // история (before) не меняется — кэшируем надолго
const BASE_TTL_LATEST = 8000;       // базовые страницы бирж (между ТФ общий базовый интервал)
const BASE_TTL_HISTORY = 300000;
const TICK_TTL = 1200;              // цена для живого графика — почти реальное время
const LEVELS_TTL = 60000;           // уровни считаются по свечам — кэш на минуту
const MIN_QUOTE_VOL = 100000; // не тащим микрокапы с бирж

// ---------- Режим live/demo ----------
let mode = 'demo';
async function refreshMode() {
  if (FORCE_LIVE) { mode = 'live'; return; }
  if (FORCE_DEMO) { mode = 'demo'; return; }
  try {
    const live = await probeLive();
    const next = live ? 'live' : 'demo';
    if (next !== mode) {
      console.log(`[mode] переключение: ${mode} -> ${next}`);
      clearAllCaches();
      lastGoodTickers = null;
    }
    mode = next;
  } catch {
    mode = 'demo';
  }
}

// ---------- Кэши ----------
const tickerCache = new TtlCache(TICKER_TTL);
const klineCache = new TtlCache(KLINE_TTL_LATEST);
const klineFastCache = new TtlCache(KLINE_TTL_FAST);
const klineHistoryCache = new TtlCache(KLINE_TTL_HISTORY);
const baseCacheLatest = new TtlCache(BASE_TTL_LATEST);
const baseCacheHistory = new TtlCache(BASE_TTL_HISTORY);
const tickCache = new TtlCache(TICK_TTL);
const tickCacheDemo = new TtlCache(450); // демо считается локально — гоним за500мс-циклом SSE
const levelsCache = new TtlCache(LEVELS_TTL);
const volsCache = new TtlCache(60000);   // скан объёмных всплесков — раз в минуту
function clearAllCaches() {
  tickerCache.clear();
  klineCache.clear();
  klineFastCache.clear();
  klineHistoryCache.clear();
  baseCacheLatest.clear();
  baseCacheHistory.clear();
  tickCache.clear();
  levelsCache.clear();
  volsCache.clear();
}
let lastGoodTickers = null; // для живого режима: переживает падения отдельных бирж

// ---------- Настройки (MetaStock и др.) ----------
const SETTINGS_FILE = path.join(__dirname, '.settings.json');
async function loadSettings() {
  try { return JSON.parse(await fs.readFile(SETTINGS_FILE, 'utf8')); } catch { return {}; }
}
async function saveSettings(s) {
  try { await fs.writeFile(SETTINGS_FILE, JSON.stringify(s, null, 2)); } catch (e) { console.error('settings save:', e.message); }
}

/** Добавить данные MetaStock в payload тикеров */
async function mergeMetaTickers(payload) {
  if (!getMetaDir()) return payload;
  try {
    const rows = await metaTickers(Date.now());
    const bySym = new Map(payload.rows.map(r => [r.symbol, r]));
    for (const t of rows) {
      let row = bySym.get(t.symbol);
      if (!row) {
        row = { symbol: t.symbol, src: {} };
        payload.rows.push(row);
        bySym.set(t.symbol, row);
      }
      row.src.metastock = row.src.metastock || {};
      row.src.metastock.spot = normalizeTickerRow(t);
    }
    payload.rows = sortRows(payload.rows);
  } catch (e) {
    payload.metaError = String(e.message || e);
  }
  return payload;
}

/**
 * MetaStock в общий ряд (источник metastock, рынок spot).
 * Биржа — источник истины: meta только ДОЗАПОЛНЯЕТ бакеты, которых нет
 * (дырки/недоступные периоды). Раньше meta шла равноправным потоком, и
 * сдвинутые CSV-метки ломали close против open — график «только зелёный/красный».
 */
async function pushMetaStream({ symbol, intervalSec, sources, markets, candles, before = null, used, errors }) {
  if (!sources.includes('metastock') || !markets.includes('spot')) return;
  try {
    const meta = await metaCandles(symbol, intervalSec);
    if (!meta || !meta.length) return;
    const have = new Set(candles.map(c => c.t));
    let filled = 0;
    for (const mc of meta) {
      if (before != null && mc.t >= before) continue; // не лезем в «будущее» истории
      if (!have.has(mc.t)) {
        candles.push(mc);
        have.add(mc.t);
        filled++;
      }
    }
    if (filled > 0) {
      candles.sort((a, b) => a.t - b.t);
      used.metastock = used.metastock || {};
      used.metastock.spot = filled;
    }
  } catch (e) {
    errors.push({ src: 'metastock', market: 'spot', error: String(e.message || e) });
  }
}

/** Выборка MetaScalp из источников: 'metascalp' = все подключения терминала, 'metascalp:ID' = одно конкретное. */
function metascalpSel(sources) {
  let all = false;
  const ids = [];
  for (const src of sources || []) {
    if (src === 'metascalp') all = true;
    else if (typeof src === 'string' && src.startsWith('metascalp:')) {
      const id = Number(src.slice('metascalp:'.length));
      if (Number.isFinite(id) && !ids.includes(id)) ids.push(id);
    }
  }
  return { all, ids, any: all || ids.length > 0, connIds: all ? null : ids };
}
const hasMetascalp = sources => metascalpSel(sources).any;

/**
 * MetaScalp (запущенный на ПК терминал) в общий ряд — только дозаполнение
 * отсутствующих бакетов (режим demo/страховка): в живом режиме его свечи
 * идут полноценным потоком в buildLiveKlines. Терминал выключен — молча выходим.
 */
async function pushMetascalpStream({ symbol, intervalSec, sources, markets, candles, before = null, limit = 600, used, errors }) {
  const sel = metascalpSel(sources);
  if (!sel.any) return;
  if (!(await msAvailable())) return;
  try {
    // подключения терминала по очереди дозаполняют отсутствующие бакеты
    const all = await msCandlesAll({ symbol, markets, intervalSec, limit, before, connIds: sel.connIds });
    const have = new Set(candles.map(c => c.t));
    let added = 0;
    for (const { conn, candles: mc } of all) {
      let filled = 0;
      for (const c of mc) {
        if (before != null && c.t >= before) continue;
        if (!have.has(c.t)) {
          candles.push(c);
          have.add(c.t);
          filled++;
        }
      }
      if (filled > 0) {
        const mk = conn.market || markets[0] || 'futures';
        used.metascalp = used.metascalp || {};
        used.metascalp[mk] = (used.metascalp[mk] || 0) + filled;
        added += filled;
      }
    }
    if (added > 0) candles.sort((a, b) => a.t - b.t);
  } catch (e) {
    errors.push({ src: 'metascalp', market: markets[0] || 'futures', error: String(e.message || e) });
  }
}

// ---------- Тикеры ----------
function normalizeTickerRow(t) {
  // baseVol не отдаём — клиент его не использует, экономим ~25% трафика
  return {
    price: t.price,
    change: Math.round((t.change || 0) * 100) / 100,
    quoteVol: Math.round(t.quoteVol || 0),
    trades: t.trades != null && Number.isFinite(t.trades) ? Math.round(t.trades) : null
  };
}

// ---------- Оценка числа сделок ----------
// Не все биржи отдают tradeCount в тикерах. Считаем сумму по тем, кто отдаёт,
// а недостающую долю оцениваем по среднему объёму на сделку (помечаем ≈).

// 24-часовое число сделок по символу из последних живых тикеров (сумма
// запрошенных источников/рынков). Bybit и OKX не отдают tr в свечах — по
// этому числу сервер оценивает «Сделки» для графика.
function tickerTrades24(symbol, sources, markets) {
  const data = lastGoodTickers?.data;
  if (!data) return null;
  let sum = 0, any = false;
  for (const src of sources) {
    for (const mk of markets) {
      const m = data[src] && data[src][mk];
      const t = m instanceof Map ? m.get(symbol) : null;
      if (t && t.trades != null) { sum += t.trades; any = true; }
    }
  }
  return any && sum > 0 ? Math.round(sum) : null;
}
function heuristicTicket(price) {
  if (!Number.isFinite(price) || price <= 0) return 500;
  return Math.min(15000, Math.max(120, price * 0.08));
}
function estimateTrades(payload) {
  for (const row of payload.rows) {
    let knownTr = 0, knownVol = 0, unknownVol = 0, totalVol = 0, hasKnown = false;
    let pW = 0, wSum = 0;
    for (const mk of Object.values(row.src)) {
      for (const t of Object.values(mk)) {
        const v = t.quoteVol || 0;
        totalVol += v;
        if (Number.isFinite(t.price) && t.price > 0) {
          pW += t.price * Math.max(v, 1);
          wSum += Math.max(v, 1);
        }
        if (t.trades != null) { knownTr += t.trades; knownVol += v; hasKnown = true; }
        else unknownVol += v;
      }
    }
    if (totalVol <= 0) continue;
    const price = wSum > 0 ? pW / wSum : 0;
    let trades, approx;
    if (hasKnown && knownVol > 0) {
      trades = knownTr;
      if (unknownVol > 0) {
        trades += unknownVol * (knownTr / knownVol);
        approx = true;
      } else approx = false;
    } else {
      trades = totalVol / heuristicTicket(price);
      approx = true;
    }
    row.trades = Math.round(trades);
    row.tradesApprox = approx;
  }
  return payload;
}

async function buildLiveTickers() {
  const jobs = [];
  for (const ad of adapterList) {
    for (const market of ['spot', 'futures']) {
      jobs.push(
        withTimeout(ad.tickers(market), 3000, `${ad.id}/${market}`)
          .then(list => ({ ad: ad.id, market, ok: true, list }))
          .catch(err => ({ ad: ad.id, market, ok: false, error: String(err.message || err) }))
      );
    }
  }
  const results = await Promise.all(jobs);

  const data = {}; // src -> market -> Map(symbol -> ticker)
  const errors = [];
  for (const r of results) {
    if (!r.ok) {
      errors.push({ src: r.ad, market: r.market, error: r.error });
      // подставляем прошлые данные этой биржи, если были
      const prev = lastGoodTickers?.data?.[r.ad]?.[r.market];
      if (prev) {
        data[r.ad] = data[r.ad] || {};
        data[r.ad][r.market] = prev;
      }
      continue;
    }
    const m = new Map();
    for (const t of r.list) {
      if ((t.quoteVol || 0) < MIN_QUOTE_VOL) continue;
      m.set(t.symbol, normalizeTickerRow(t));
    }
    data[r.ad] = data[r.ad] || {};
    data[r.ad][r.market] = m;
  }
  return { data, errors };
}

async function getTickers() {
  if (mode === 'demo') {
    const now = Date.now();
    const maps = demo.tickers(now); // symbol -> src -> market -> t
    const payload = { mode, ts: now, rows: demoRowsToPayload(maps), errors: [] };
    return estimateTrades(await mergeMetaTickers(payload));
  }
  const cached = tickerCache.get('live');
  if (cached) return estimateTrades(await mergeMetaTickers(cached));

  const built = await tickerCache.getOrCompute('live', async () => {
    const { data, errors } = await buildLiveTickers();
    lastGoodTickers = { data, errors };
    const payload = liveRowsToPayload(data, errors);
    return payload;
  });
  return estimateTrades(await mergeMetaTickers(built));
}

function liveRowsToPayload(data, errors) {
  // symbol -> { src -> market -> t }
  const rows = new Map();
  for (const src of Object.keys(data)) {
    for (const market of Object.keys(data[src])) {
      for (const [symbol, t] of data[src][market]) {
        let row = rows.get(symbol);
        if (!row) { row = {}; rows.set(symbol, row); }
        row[src] = row[src] || {};
        row[src][market] = t;
      }
    }
  }
  return {
    mode: 'live',
    ts: Date.now(),
    errors,
    rows: sortRows([...rows.entries()].map(([symbol, src]) => ({ symbol, src })))
  };
}

function demoRowsToPayload(maps) {
  const rows = [];
  for (const [symbol, srcMap] of maps) {
    const src = {};
    for (const [s, mkMap] of Object.entries(srcMap)) {
      src[s] = {};
      for (const [mk, t] of Object.entries(mkMap)) {
        src[s][mk] = normalizeTickerRow(t);
      }
    }
    rows.push({ symbol, src });
  }
  return sortRows(rows);
}

function sortRows(rows) {
  // базовая сортировка по суммарному объёму (сервер отдаёт уже упорядоченно;
  // клиент пересчитывает под свои включённые биржи)
  for (const r of rows) {
    let v = 0;
    for (const mk of Object.values(r.src)) {
      for (const t of Object.values(mk)) v += t.quoteVol || 0;
    }
    r._v = v;
  }
  rows.sort((a, b) => b._v - a._v);
  for (const r of rows) delete r._v;
  return rows;
}

// ---------- Свечи ----------
async function fetchBaseCandlesRaw(adapter, symbol, market, baseSec, need, before) {
  const maxPages = 3;
  const perPage = Math.min(need, 1000);
  let out = [];
  let b = before || null;
  const seen = new Set();
  for (let page = 0; page < maxPages && out.length < need; page++) {
    const list = await adapter.klines(symbol, market, baseSec, perPage, b);
    if (!list || !list.length) break;
    let added = 0;
    for (const k of list) {
      if (seen.has(k.t)) continue;
      seen.add(k.t);
      out.push(k);
      added++;
    }
    if (!added) break;
    const oldest = Math.min(...list.map(k => k.t));
    if (!before && page === 0 && list.length >= perPage && out.length >= need) break;
    if (before === null && page === 0) {
      // первый запрос без before уже вернул самые свежие — для истории больше не листаем
      if (out.length >= need) break;
      // иначе продолжать нечего: без before старше не получить
      break;
    }
    if (b !== null && oldest <= b - 1000 * baseSec * list.length) {
      // защита от отсутствия прогресса
      break;
    }
    b = oldest;
    if (list.length < Math.min(perPage, 100)) break;
  }
  out.sort((a, b2) => a.t - b2.t);
  return out;
}

/** Кэш базовых страниц: переключение ТФ с общим базовым интервалом и повторные
 *  запросы идут из памяти вместо обращения к биржам */
async function fetchBaseCandles(adapter, symbol, market, baseSec, need, before) {
  const key = `${adapter.id}|${market}|${symbol}|${baseSec}|${need}|${before ?? 'latest'}`;
  const cache = before != null ? baseCacheHistory : baseCacheLatest;
  const hit = cache.get(key);
  if (hit) return hit;
  return cache.getOrCompute(key, () => fetchBaseCandlesRaw(adapter, symbol, market, baseSec, need, before));
}

/** Не даёт одной медленной бирже задерживать весь график: через ms — ошибка в её потоке */
function withTimeout(p, ms, label) {
  return Promise.race([
    p,
    new Promise((_, rej) => {
      const t = setTimeout(() => rej(new Error(`${label}: таймаут ${ms}мс`)), ms);
      if (t.unref) t.unref();
    })
  ]);
}

async function buildLiveKlines({ symbol, intervalSec, sources, markets, limit, before, timeoutMs = 15000 }) {
  const streams = [];
  const used = {};
  const errors = [];
  const jobs = [];
  for (const src of sources) {
    const ad = adapters[src];
    if (!ad) continue;
    for (const market of markets) {
      const native = ad.native[market] || [];
      const baseSec = pickBaseInterval(native, intervalSec);
      if (!baseSec) continue; // биржа не поддерживает такой ТФ
      jobs.push({ src, market, ad, baseSec });
    }
  }
  const results = await Promise.allSettled(jobs.map(async ({ src, market, ad, baseSec }) => {
    const need = Math.min(Math.ceil(limit * intervalSec / baseSec) + 4, 3000);
    // таймаут на поток: медленная биржа не должна тормозить открытие графика
    const base = await withTimeout(
      fetchBaseCandles(ad, symbol, market, baseSec, need, before),
      timeoutMs, `${src}/${market}`
    );
    if (!base.length) throw new Error('empty klines');
    // санация: одна битая свеча (NaN/ноль/шиль<тела) красила график одним цветом
    const rolled = rollupCandles(base, intervalSec).filter(k =>
      Number.isFinite(k.o) && Number.isFinite(k.h) && Number.isFinite(k.l) && Number.isFinite(k.c) &&
      k.o > 0 && k.h > 0 && k.l > 0 && k.c > 0 && k.h >= k.l
    ).map(k => ({ ...k, h: Math.max(k.h, k.o, k.c), l: Math.min(k.l, k.o, k.c) }));
    return { src, market, candles: rolled };
  }));
  results.forEach((r, i) => {
    const { src, market } = jobs[i];
    if (r.status === 'fulfilled') {
      streams.push(r.value.candles);
      used[src] = used[src] || {};
      used[src][market] = r.value.candles.length;
    } else {
      errors.push({ src, market, error: String(r.reason?.message || r.reason) });
    }
  });
  // MetaScalp (терминал на этом ПК): свечи со ВСЕХ подключений бирж,
  // настроенных в терминале, — каждое подключение отдаёт свой поток,
  // если у него есть этот тикер/рынок; потоки сливаются в общий ряд.
  const msSel = metascalpSel(sources);
  if (msSel.any && (await msAvailable())) {
    try {
      const all = await withTimeout(
        msCandlesAll({ symbol, markets, intervalSec, limit, before, connIds: msSel.connIds }),
        Math.max(timeoutMs, 8000), 'metascalp'
      );
      for (const { conn, candles: mc } of all) {
        streams.push(mc);
        const mk = conn.market || markets[0] || 'futures';
        used.metascalp = used.metascalp || {};
        used.metascalp[mk] = (used.metascalp[mk] || 0) + mc.length;
      }
    } catch (e) {
      errors.push({ src: 'metascalp', market: markets[0] || 'futures', error: String(e.message || e) });
    }
  }
  let candles = mergeCandleStreams(streams);
  await pushMetaStream({ symbol, intervalSec, sources, markets, candles, before, used, errors });
  if (candles.length > limit) candles = candles.slice(-limit);
  fillMissingTrades(candles, tickerTrades24(symbol, sources, markets));
  return { candles, sources: used, errors };
}

async function getKlines(params) {
  const { symbol, interval, sources, markets, limit = 500, before = null } = params;
  const sec = INTERVALS.find(i => i.id === interval)?.sec;
  if (!sec) throw badRequest('неизвестный таймфрейм');
  if (!symbol) throw badRequest('не указан символ');

  // Один «главный» ключ на символ/ТФ/источники: график (600), живой тик (3)
  // и уровни читают одну запись — история грузится один раз, остальное из кэша.
  // История (before) кэшируется отдельно и надолго; секундные ТФ — в быстром кэше.
  const bucket = before ? 'h:' + before : 'main';
  const fullLimit = before ? limit : Math.max(limit, 600);
  const cacheKey = `${symbol}|${interval}|${sources.join(',')}|${markets.join(',')}|${bucket}`;
  const kCache = before ? klineHistoryCache : (sec < 60 ? klineFastCache : klineCache);

  const compute = async () => {
    if (mode === 'demo') {
      const now = Date.now();
      // в режиме before генерируем окно, заканчивающееся строго до запрошенной свечи
      const genRef = before ? before - sec * 1000 : now;
      const need = Math.min(fullLimit + 5, 800);
      const streams = [];
      const used = {};
      const errors = [];
      const per = demo.klines(symbol, sec, need, genRef);
      for (const src of sources) {
        if (!per[src]) continue;
        for (const market of markets) {
          const arr = per[src][market];
          if (arr && arr.length) {
            streams.push(arr);
            used[src] = used[src] || {};
            used[src][market] = arr.length;
          }
        }
      }
      let candles = mergeCandleStreams(streams);
      await pushMetaStream({ symbol, intervalSec: sec, sources, markets, candles, before, used, errors });
      await pushMetascalpStream({ symbol, intervalSec: sec, sources, markets, candles, before, limit: fullLimit, used, errors });
      if (before) candles = candles.filter(k => k.t < before);
      if (candles.length > fullLimit) candles = candles.slice(-fullLimit);
      fillMissingTrades(candles, tickerTrades24(symbol, sources, markets));
      return { mode, symbol, interval, candles, sources: used, errors };
    }
    const res = await buildLiveKlines({ symbol, intervalSec: sec, sources, markets, limit: fullLimit, before });
    return { mode, symbol, interval, ...res };
  };

  // запросу отдаём только нужный хвост (тик limit=3 не тащит 600 свечей наружу)
  const slice = p => {
    if (!p || !Array.isArray(p.candles) || p.candles.length <= limit) return p;
    return { ...p, candles: p.candles.slice(-limit) };
  };

  const e = kCache.map.get(cacheKey);
  if (e && e.value !== undefined) {
    if (Date.now() - e.ts < kCache.ttl) return slice(e.value); // свежий — сразу
    // устаревший, но живой: отдаём мгновенно, обновляем в фоне (SWR)
    if (!e.inflight) kCache.getOrCompute(cacheKey, compute).catch(() => {});
    return slice(e.value);
  }
  return slice(await kCache.getOrCompute(cacheKey, compute));
}

// ---------- Живая цена одного символа (для обновления последней свечи графика) ----------
async function getTick({ symbol, sources, markets }) {
  const key = `${symbol}|${sources.join(',')}|${markets.join(',')}`;
  const cache = mode === 'demo' ? tickCacheDemo : tickCache;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  return cache.getOrCompute(key, async () => {
    let out = null;
    if (mode === 'demo') {
      const maps = demo.tickers(Date.now());
      const srcMap = maps instanceof Map ? maps.get(symbol) : maps[symbol];
      if (srcMap) {
        let pW = 0, w = 0, cW = 0;
        for (const s of sources) {
          const mk = srcMap[s];
          if (!mk) continue;
          for (const m of markets) {
            const t = mk[m];
            if (!t || !Number.isFinite(t.price)) continue;
            const wt = Math.max(t.quoteVol || 0, 1);
            pW += t.price * wt;
            cW += (t.change || 0) * wt;
            w += wt;
          }
        }
        if (w > 0) out = { price: pW / w, change: cW / w, ts: Date.now() };
      }
    } else {
      // живой режим: одна свеча 1m у выбранных источников — дёшево и почти в реальном времени
      const res = await buildLiveKlines({ symbol, intervalSec: 60, sources, markets, limit: 1, before: null, timeoutMs: 4000 });
      const last = res.candles && res.candles[res.candles.length - 1];
      if (last) out = { price: last.c, change: null, ts: Date.now() };
    }
    // MetaScalp (терминал на ПК) — живой источник тика, когда биржи молчат:
    // последняя сделка из WS-кэша терминала или его последняя свеча
    if ((!out || !Number.isFinite(out.price)) && hasMetascalp(sources)) {
      try {
        const ms = await msLastPrice(symbol, sources, markets, metascalpSel(sources).connIds);
        if (ms && Number.isFinite(ms.price)) {
          out = { price: ms.price, change: ms.change != null ? ms.change : (out ? out.change : null), ts: Date.now() };
        }
      } catch {}
    }
    // MetaStock — локальные котировки: работаем как источник тика, когда биржи молчат
    if ((!out || !Number.isFinite(out.price)) && sources.includes('metastock')) {
      try {
        const c = await metaCandles(symbol, 60);
        if (c && c.length) out = { price: c[c.length - 1].c, change: out ? out.change : null, ts: Date.now() };
      } catch {}
    }
    return out;
  });
}

// ---------- Ключевые уровни (чёткие поддержки/сопротивления) ----------
// Пивоты (локальные экстремумы ±2 свечи) → кластеризация по цене (допуск = 0.6×ATR)
// → «чёткий» уровень = минимум 2 касания. Отдаём ближайшие R1..R4 / S1..S4 и топ по силе.
function computeLevels(candles, priceNow) {
  if (!Array.isArray(candles) || candles.length < 40) return null;
  const n = candles.length;
  let atr = 0;
  const c14 = Math.min(14, n - 1);
  for (let i = n - c14; i < n; i++) atr += Math.max(candles[i].h - candles[i].l, 0);
  atr /= c14;
  const last = candles[n - 1];
  const price = Number.isFinite(priceNow) && priceNow > 0 ? priceNow : last.c;
  if (!Number.isFinite(price) || price <= 0) return null;
  // допуск кластеризации: 0.5×ATR, но не уже 0.1% и не шире 0.5% от цены
  const tol = Math.min(Math.max(atr * 0.5, price * 0.001), price * 0.005);

  const K = 2;
  const freshFrom = Math.floor(n * 0.3); // касание «свежее», если пивот в последних70% окна
  const highs = [], lows = [];
  for (let i = K; i < n - K; i++) {
    let isH = true, isL = true;
    for (let j = i - K; j <= i + K; j++) {
      if (j === i) continue;
      if (candles[j].h >= candles[i].h) isH = false;
      if (candles[j].l <= candles[i].l) isL = false;
      if (!isH && !isL) break;
    }
    if (isH) highs.push({ p: candles[i].h, q: candles[i].q || 0, i });
    if (isL) lows.push({ p: candles[i].l, q: candles[i].q || 0, i });
  }
  if (highs.length + lows.length < 6) return null;

  // Уровень — луч от БЛИЗКИХ пивотов одного типа: R только из хайёв, S только из лоёв
  const clusterize = (arr, type) => {
    arr.sort((a, b) => a.p - b.p);
    const out = [];
    for (const pv of arr) {
      const c = out[out.length - 1];
      if (c && pv.p - c.hi <= tol) {
        c.mem.push(pv);
        c.hi = pv.p;
      } else {
        out.push({ mem: [pv], hi: pv.p, type });
      }
    }
    return out;
  };
  // Целость: с момента старта луча (свои свечи-пивоты не считаем) цена
  // не закрывалась за уровнем (пересечён) и не заходила шильём глубже 0.35×ATR (заколот)
  const intact = l => {
    const isR = l.type === 'R';
    for (let i = l.minI; i < n; i++) {
      if (l.own.has(i)) continue;
      const k = candles[i];
      if (isR) {
        if (k.c > l.price + atr * 0.10) return false; // пересечён закрытием (с запасом на шум)
        if (k.h > l.price + atr * 0.35) return false; // заколот шильем
      } else {
        if (k.c < l.price - atr * 0.10) return false;
        if (k.l < l.price - atr * 0.35) return false;
      }
    }
    return true;
  };

  const graded = [];
  for (const c of [...clusterize(highs, 'R'), ...clusterize(lows, 'S')]) {
    // Якорь — свеча-пивот, от которой стартует луч: цена = её РЕАЛЬНЫЙ хай/лоу
    // (не среднее по кластеру — иначе луч начинался в «случайной точке»).
    // Идём по касаниям во времени и берём ПЕРВУЮ свечу, с которой уровень
    // нетронут: пирсинг/пробои ДО неё луча ещё не касаются.
    const mem = [...c.mem].sort((a, b) => a.i - b.i);
    for (const anchor of mem) {
      // цепочка кластера может «плыть» шире tol — оставляем только пивотов
      // в допуске от якорной цены, иначе касания не соответствуют уровню
      const kept = mem.filter(m => Math.abs(m.p - anchor.p) <= tol);
      if (kept.length < 2) continue;
      let vol = 0, fresh = 0;
      const own = new Set();
      for (const m of kept) {
        vol += m.q;
        if (m.i >= freshFrom) fresh++;
        own.add(m.i);
      }
      if (fresh < 1) continue;
      const l = {
        price: anchor.p, touches: kept.length, fresh, vol,
        type: c.type, minI: anchor.i, lastI: kept[kept.length - 1].i, own
      };
      if (Math.abs(l.price - price) <= atr * 0.3) continue; // слишком близко к цене
      if (!intact(l)) continue;
      graded.push(l);
      break; // первый подходящий якорь кластера
    }
  }

  const levels = graded; // уже прошли чёткость (≥2), свежесть, дистанцию и целость
  if (levels.length < 1) return null; // показываем всё чистое, что есть (хотя бы один уровень)

  const maxQ = Math.max(...levels.map(l => l.vol), 1);
  for (const l of levels) {
    l.ts0 = candles[l.minI].t; // начало луча — свеча первого касания
    l.dist = Math.abs(l.price - price) / price;
    l.strength = Math.round((l.touches + 2 * (l.vol / maxQ)) * 10) / 10;
    l.price = Math.round(l.price * 1e8) / 1e8;
    delete l.vol;
    delete l.lastI;
    delete l.minI;
    delete l.own;
  }
  const r = levels.filter(l => l.type === 'R').sort((a, b) => a.price - b.price); // R1 ближе к цене
  const s = levels.filter(l => l.type === 'S').sort((a, b) => b.price - a.price); // S1 ближе к цене
  const top = [...levels].sort((a, b) => b.strength - a.strength || a.dist - b.dist).slice(0, 8);
  return { price, atr, r: r.slice(0, 4), s: s.slice(0, 4), top, pivots: highs.length + lows.length };
}

async function getLevels({ symbol, interval, sources, markets }) {
  const key = `${symbol}|${interval}|${sources.join(',')}|${markets.join(',')}`;
  const hit = levelsCache.get(key);
  if (hit !== undefined) return hit;
  return levelsCache.getOrCompute(key, async () => {
    // limit600 — тот же ключ кэша, что у инициализации графика: уровни считаются «бесплатно»
    const kl = await getKlines({ symbol, interval, sources, markets, limit: 600, before: null });
    const lv = computeLevels(kl.candles, null);
    if (!lv) return { symbol, interval, ok: false };
    return { symbol, interval, ok: true, ...lv };
  });
}

// ---------- Скан крупного объёма: 24ч против предыдущих 24ч (часовые свечи) ----------
async function volumeSpikes({ top = 40 }) {
  const key = 'v:' + top;
  return volsCache.getOrCompute(key, async () => {
    const tk = await getTickers();
    const rows = (tk.rows || []).map(r => {
      let vol = 0, pW = 0, cW = 0, w = 0;
      for (const src of Object.values(r.src || {})) {
        for (const t of Object.values(src || {})) {
          if (!t) continue;
          vol += t.quoteVol || 0;
          const wt = Math.max(t.quoteVol || 0, 1);
          pW += (t.price || 0) * wt;
          cW += (t.change || 0) * wt;
          w += wt;
        }
      }
      return { symbol: r.symbol, vol, price: w ? pW / w : null, change: w ? cW / w : null };
    }).filter(r => r.vol > 0);
    rows.sort((a, b) => b.vol - a.vol);
    const pick = rows.slice(0, top);
    const items = [];
    let idx = 0;
    const worker = async () => {
      while (idx < pick.length) {
        const r = pick[idx++];
        try {
          const k = await getKlines({ symbol: r.symbol, interval: '1h', sources: ['binance'], markets: ['spot'], limit: 48, before: null });
          const cs = k.candles || [];
          if (cs.length < 24) continue;
          let now = 0, prev = 0;
          for (let i = cs.length - 24; i < cs.length; i++) now += cs[i].q || 0;
          for (let i = Math.max(0, cs.length - 48); i < cs.length - 24; i++) prev += cs[i].q || 0;
          if (prev <= 0) continue;
          const ratio = now / prev;
          if (ratio < 1.05) continue;
          items.push({
            symbol: r.symbol,
            ratio: Math.round(ratio * 100) / 100,
            vol24: Math.round(now),
            price: r.price,
            change: r.change
          });
        } catch {}
      }
    };
    await Promise.all(Array.from({ length: 10 }, worker));
    items.sort((a, b) => b.ratio - a.ratio);
    return { ok: true, items: items.slice(0, 30), ts: Date.now() };
  });
}

// ---------- Мгновенный поток цены открытого графика (SSE) ----------
// Клиент держит EventSource: каждая сделка (WebSocket биржи в live) или
// обновление REST-тика (demo/страховка) уходит в график сразу, без опроса.
const sseStreams = new Map(); // key -> {clients:Set, timer, ws, last}

function sseBroadcast(st, t) {
  st.last = t;
  const line = 'data: ' + JSON.stringify(t) + '\n\n';
  for (const c of st.clients) {
    try { c.write(line); } catch {}
  }
}

async function openPriceStream(req, res, { symbol, sources, markets }) {
  try {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no'
    });
    res.write(':ok\n\n');
  } catch { return; }

  const key = `${symbol}|${sources.join(',')}|${markets.join(',')}`;
  let st = sseStreams.get(key);
  if (!st) {
    st = { clients: new Set(), timer: null, ws: null, last: null };
    sseStreams.set(key, st);
  }
  st.clients.add(res);

  // мгновенный снимок при подключении
  getTick({ symbol, sources, markets })
    .then(t => { if (t && Number.isFinite(t.price)) sseBroadcast(st, t); })
    .catch(() => {});

  if (!st.timer) {
    // фоновый REST-цикл: страховка и основной источник в demo (цена меняется со временем)
    st.timer = setInterval(async () => {
      if (!st.clients.size) return;
      try {
        const t = await getTick({ symbol, sources, markets });
        if (t && Number.isFinite(t.price) &&
            (!st.last || t.price !== st.last.price || t.change !== st.last.change)) {
          sseBroadcast(st, t);
        }
      } catch {}
    }, 500); // короткий цикл: цена и объём близки к «моментально»
    if (st.timer.unref) st.timer.unref();

    // live + Binance: WebSocket сделок — настоящее «моментально» (каждый трейд)
    if (mode === 'live' && sources.includes('binance') && typeof WebSocket !== 'undefined') {
      try {
        const wsSym = symbol.replace(/[^A-Za-z0-9]/g, '').toLowerCase();
        const ws = new WebSocket('wss://stream.binance.com:9443/ws/' + wsSym + '@trade');
        st.ws = ws;
        ws.onmessage = ev => {
          try {
            const m = JSON.parse(ev.data);
            const price = Number(m.p);
            if (!Number.isFinite(price)) return;
            sseBroadcast(st, {
              price,
              change: st.last && Number.isFinite(st.last.change) ? st.last.change : null,
              ts: Date.now()
            });
          } catch {}
        };
        ws.onerror = () => { try { ws.close(); } catch {} };
        ws.onclose = () => { if (st.ws === ws) st.ws = null; };
      } catch {}
    }

    // live + Bybit: WebSocket сделок (publicTrade) — тик цены без REST-опроса;
    // при любой ошибке поток честно деградирует до REST-цикла ниже
    if (mode === 'live' && sources.includes('bybit') && typeof WebSocket !== 'undefined') {
      try {
        const wsSym = symbol.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
        const ws = new WebSocket('wss://stream.bybit.com/v5/public/linear');
        st.ws2 = ws;
        ws.onopen = () => {
          try { ws.send(JSON.stringify({ op: 'subscribe', args: ['publicTrade.' + wsSym] })); } catch {}
        };
        ws.onmessage = ev => {
          try {
            const m = JSON.parse(ev.data);
            if (!m.topic || !Array.isArray(m.data) || !m.data.length) return;
            const price = Number(m.data[0].p);
            if (!Number.isFinite(price)) return;
            sseBroadcast(st, {
              price,
              change: st.last && Number.isFinite(st.last.change) ? st.last.change : null,
              ts: Date.now()
            });
          } catch {}
        };
        const bping = setInterval(() => { try { ws.send(JSON.stringify({ op: 'ping' })); } catch {} }, 20000);
        if (bping.unref) bping.unref();
        ws.onclose = () => {
          try { clearInterval(bping); } catch {}
          if (st.ws2 === ws) st.ws2 = null;
        };
        ws.onerror = () => { try { ws.close(); } catch {} };
      } catch {}
    }

    // MetaScalp (терминал на этом ПК): сделки по WebSocket его локального API —
    // тики через его подключения, без REST-опроса. Только когда источник
    // выбран один («График: MetaScalp») — иначе с Binance/Bybit дубли
    // и в demo REST-цикл перебивал бы поток.
    const msOnly = sources.length === 1 ? metascalpSel(sources) : null;
    if (msOnly && msOnly.any) {
      try {
        st.unsubMs = await msSubscribeTrades(
          { symbol, sources, markets, connId: msOnly.connIds && msOnly.connIds.length ? msOnly.connIds[0] : null },
          (price, ts) => {
          if (!st.clients.size) return;
          sseBroadcast(st, {
            price,
            change: st.last && Number.isFinite(st.last.change) ? st.last.change : null,
            ts: ts || Date.now()
          });
          });
      } catch {}
    }
  }

  const ping = setInterval(() => { try { res.write(':ping\n\n'); } catch {} }, 15000);
  if (ping.unref) ping.unref();

  req.on('close', () => {
    clearInterval(ping);
    st.clients.delete(res);
    if (!st.clients.size) {
      clearInterval(st.timer);
      st.timer = null;
      if (st.ws) { try { st.ws.close(); } catch {} st.ws = null; }
      if (st.ws2) { try { st.ws2.close(); } catch {} st.ws2 = null; }
      if (st.unsubMs) { try { st.unsubMs(); } catch {} st.unsubMs = null; }
      sseStreams.delete(key);
    }
  });
}

/** Агрегация цены/изменения/объёма строки тикера по выбранным источникам (как в таблице) */
function aggRow(row, sources, markets) {
  let pW = 0, w = 0, cW = 0, vol = 0;
  for (const s of sources) {
    const mk = row.src && row.src[s];
    if (!mk) continue;
    for (const m of markets) {
      const t = mk[m];
      if (!t || !Number.isFinite(t.price)) continue;
      const wt = Math.max(t.quoteVol || 0, 1);
      pW += t.price * wt;
      cW += (t.change || 0) * wt;
      w += wt;
      vol += t.quoteVol || 0;
    }
  }
  return w > 0 ? { price: pW / w, change: cW / w, vol } : null;
}

/** Уровни для топ-N монет по объёму (вкладка «Уровни») */
async function levelsWatch({ interval, top, sources, markets, lsources }) {
  const tickers = await getTickers();
  const scored = [];
  for (const row of tickers.rows) {
    const agg = aggRow(row, sources, markets);
    if (agg) scored.push({ symbol: row.symbol, ...agg });
  }
  scored.sort((a, b) => b.vol - a.vol);
  const picked = scored.slice(0, top);

  const items = new Array(picked.length);
  let idx = 0;
  async function worker() {
    while (idx < picked.length) {
      const i = idx++;
      const it = picked[i];
      try {
        const lv = await getLevels({ symbol: it.symbol, interval, sources: lsources, markets });
        items[i] = { ...it, levels: lv };
      } catch (e) {
        items[i] = { ...it, levels: null, error: String(e.message || e) };
      }
    }
  }
  const nWorkers = Math.min(6, picked.length);
  await Promise.all(Array.from({ length: nWorkers }, () => worker()));
  return { interval, ts: Date.now(), lsources, items };
}

// ---------- HTTP ----------
class BadRequest extends Error {}
function badRequest(msg) { return new BadRequest(msg); }

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.map': 'application/json',
  '.woff2': 'font/woff2'
};

async function serveStatic(req, res, urlPath) {
  let rel = decodeURIComponent(urlPath.split('?')[0]);
  if (rel === '/') rel = '/index.html';
  const full = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!full.startsWith(PUBLIC_DIR)) {
    res.writeHead(403); res.end('Forbidden'); return;
  }
  try {
    const data = await fs.readFile(full);
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(full).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache'
    });
    res.end(data);
  } catch {
    res.writeHead(404); res.end('Not found');
  }
}

function readBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', c => {
      data += c;
      if (data.length > limit) { reject(new Error('too large')); req.destroy(); }
    });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

function sendJson(res, obj, status = 200) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*'
  });
  res.end(body);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const p = url.pathname;

    if (p === '/api/bootstrap') {
      const ms = await msState();
      return sendJson(res, {
        mode,
        exchanges: EXCHANGES,
        markets: MARKETS,
        intervals: INTERVALS,
        metastockReady: await metaAvailable(),
        metascalpReady: ms.ready,
        metascalpConns: ms.connections,
        now: Date.now()
      });
    }

    if (p === '/api/settings' && req.method === 'GET') {
      return sendJson(res, {
        metastockDir: getMetaDir(),
        metastockReady: await metaAvailable(),
        metascalpReady: await msAvailable(),
        metascalpConns: (await msState()).connections
      });
    }
    if (p === '/api/settings' && (req.method === 'POST' || req.method === 'PUT')) {
      const raw = await readBody(req);
      let parsed = {};
      try { parsed = JSON.parse(raw || '{}'); } catch {}
      setMetaDir(parsed.metastockDir || null);
      await saveSettings({ metastockDir: getMetaDir() });
      clearAllCaches();
      return sendJson(res, {
        ok: true,
        metastockDir: getMetaDir(),
        metastockReady: await metaAvailable()
      });
    }

    if (p === '/api/tickers') {
      const data = await getTickers();
      return sendJson(res, data);
    }

    if (p === '/api/klines') {
      const q = url.searchParams;
      const payload = await getKlines({
        symbol: q.get('symbol'),
        interval: q.get('interval') || '5m',
        sources: (q.get('sources') || 'binance,bybit,okx,gate,kucoin,mexc,bitget').split(',').filter(Boolean),
        markets: (q.get('markets') || 'spot,futures').split(',').filter(Boolean),
        limit: Math.min(Math.max(parseInt(q.get('limit') || '500', 10) || 500, 10), 800),
        before: q.get('before') ? Number(q.get('before')) : null
      });
      return sendJson(res, payload);
    }

    if (p === '/api/tick') {
      const q = url.searchParams;
      const symbol = q.get('symbol');
      if (!symbol) throw badRequest('не указан символ');
      const out = await getTick({
        symbol,
        sources: (q.get('sources') || 'binance').split(',').filter(Boolean),
        markets: (q.get('markets') || 'spot,futures').split(',').filter(Boolean)
      });
      return sendJson(res, out || { price: null, ts: Date.now() });
    }

    if (p === '/api/levels') {
      const q = url.searchParams;
      const symbol = q.get('symbol');
      if (!symbol) throw badRequest('не указан символ');
      const out = await getLevels({
        symbol,
        interval: q.get('interval') || '5m',
        sources: (q.get('sources') || 'binance').split(',').filter(Boolean),
        markets: (q.get('markets') || 'spot,futures').split(',').filter(Boolean)
      });
      return sendJson(res, out);
    }

    if (p === '/api/levels/watch') {
      const q = url.searchParams;
      const sources = (q.get('sources') || 'binance,bybit,okx,gate,kucoin,mexc,bitget').split(',').filter(Boolean);
      const lsources = (q.get('lsources') || sources[0]).split(',').filter(Boolean);
      const out = await levelsWatch({
        interval: q.get('interval') || '5m',
        top: Math.min(Math.max(parseInt(q.get('top') || '20', 10) || 20, 5), 30),
        sources,
        markets: (q.get('markets') || 'spot,futures').split(',').filter(Boolean),
        lsources
      });
      return sendJson(res, out);
    }

    if (p === '/api/vols') {
      const q = url.searchParams;
      const top = Math.min(Math.max(parseInt(q.get('top') || '40', 10) || 40, 5), 80);
      return sendJson(res, await volumeSpikes({ top }));
    }

    if (p === '/api/stream') {
      const q = url.searchParams;
      const symbol = q.get('symbol');
      if (!symbol) throw badRequest('не указан символ');
      return await openPriceStream(req, res, {
        symbol,
        sources: (q.get('sources') || 'binance').split(',').filter(Boolean),
        markets: (q.get('markets') || 'spot,futures').split(',').filter(Boolean)
      });
    }

    if (p === '/api/health') {
      return sendJson(res, { ok: true, mode });
    }

    if (req.method === 'GET' || req.method === 'HEAD') {
      return await serveStatic(req, res, p);
    }
    res.writeHead(405); res.end();
  } catch (err) {
    if (err instanceof BadRequest) return sendJson(res, { error: err.message }, 400);
    console.error('[err]', err);
    sendJson(res, { error: String(err.message || err) }, 500);
  }
});

// ---------- Запуск ----------
export async function startServer({ port = PORT, host = HOST } = {}) {
  const settings = await loadSettings();
  if (settings.metastockDir) setMetaDir(settings.metastockDir);
  await refreshMode();
  setInterval(refreshMode, 120_000).unref();
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      const actualPort = server.address().port;
      console.log('Crypto Screener Pro');
      console.log(`  режим: ${mode === 'demo' ? 'DEMO (биржи недоступны)' : 'LIVE (реальные данные)'}`);
      console.log(`  http://localhost:${actualPort}`);
      resolve({ server, port: actualPort });
    });
  });
}

// Запуск при прямом вызове `node server.js` (не при импорте из Electron)
const invokedDirectly = process.argv[1]
  && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  startServer().catch(err => {
    console.error('Не удалось запустить сервер:', err);
    process.exit(1);
  });
}
