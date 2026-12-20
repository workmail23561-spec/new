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
import { rollupCandles, mergeCandleStreams } from './lib/aggregator.js';
import { demo } from './lib/demo.js';
import { adapters, adapterList } from './exchanges/index.js';
import { setMetaDir, getMetaDir, metaAvailable, metaTickers, metaCandles } from './lib/metastock.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const FORCE_DEMO = process.env.DEMO === '1';

const TICKER_TTL = 8000;
const KLINE_TTL_LATEST = 6000;      // свежие свечи обычных ТФ
const KLINE_TTL_FAST = 2500;        // секундные ТФ — почти без кэша
const KLINE_TTL_HISTORY = 600000;   // история (before) не меняется — кэшируем надолго
const BASE_TTL_LATEST = 8000;       // базовые страницы бирж (между ТФ общий базовый интервал)
const BASE_TTL_HISTORY = 300000;
const MIN_QUOTE_VOL = 100000; // не тащим микрокапы с бирж

// ---------- Режим live/demo ----------
let mode = 'demo';
async function refreshMode() {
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
function clearAllCaches() {
  tickerCache.clear();
  klineCache.clear();
  klineFastCache.clear();
  klineHistoryCache.clear();
  baseCacheLatest.clear();
  baseCacheHistory.clear();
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

/** Свечи MetaStock в общий поток (источник metastock, рынок spot) */
async function pushMetaStream({ symbol, intervalSec, sources, markets, streams, used, errors }) {
  if (!sources.includes('metastock') || !markets.includes('spot')) return;
  try {
    const candles = await metaCandles(symbol, intervalSec);
    if (candles && candles.length) {
      streams.push(candles);
      used.metastock = used.metastock || {};
      used.metastock.spot = candles.length;
    }
  } catch (e) {
    errors.push({ src: 'metastock', market: 'spot', error: String(e.message || e) });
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
        ad.tickers(market)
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

async function buildLiveKlines({ symbol, intervalSec, sources, markets, limit, before }) {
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
    const base = await fetchBaseCandles(ad, symbol, market, baseSec, need, before);
    if (!base.length) throw new Error('empty klines');
    const rolled = rollupCandles(base, intervalSec);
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
  await pushMetaStream({ symbol, intervalSec, sources, markets, streams, used, errors });
  let candles = mergeCandleStreams(streams);
  if (candles.length > limit) candles = candles.slice(-limit);
  return { candles, sources: used, errors };
}

async function getKlines(params) {
  const { symbol, interval, sources, markets, limit = 500, before = null } = params;
  const sec = INTERVALS.find(i => i.id === interval)?.sec;
  if (!sec) throw badRequest('неизвестный таймфрейм');
  if (!symbol) throw badRequest('не указан символ');

  const cacheKey = `${symbol}|${interval}|${sources.join(',')}|${markets.join(',')}|${limit}|${before}`;
  // история кэшируется надолго, секундные ТФ — коротко, остальное — умеренно
  const kCache = before ? klineHistoryCache : (sec < 60 ? klineFastCache : klineCache);

  if (mode === 'demo') {
    const hit = kCache.get('demo:' + cacheKey);
    if (hit) return hit;
    const now = Date.now();
    // в режиме before генерируем окно, заканчивающееся строго до запрошенной свечи
    const genRef = before ? before - sec * 1000 : now;
    const need = Math.min(limit + 5, 800);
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
    await pushMetaStream({ symbol, intervalSec: sec, sources, markets, streams, used, errors });
    let candles = mergeCandleStreams(streams);
    if (before) candles = candles.filter(k => k.t < before);
    if (candles.length > limit) candles = candles.slice(-limit);
    const payload = { mode, symbol, interval, candles, sources: used, errors };
    klineCache.set('demo:' + cacheKey, payload);
    return payload;
  }

  const hit = klineCache.get('live:' + cacheKey);
  if (hit) return hit;
  const payload = await klineCache.getOrCompute('live:' + cacheKey, async () => {
    const res = await buildLiveKlines({ symbol, intervalSec: sec, sources, markets, limit, before });
    return { mode, symbol, interval, ...res };
  });
  // история кэшируется дольше
  if (ttlKind === 'history') klineCache.set('live:' + cacheKey, payload);
  return payload;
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
      return sendJson(res, {
        mode,
        exchanges: EXCHANGES,
        markets: MARKETS,
        intervals: INTERVALS,
        now: Date.now()
      });
    }

    if (p === '/api/settings' && req.method === 'GET') {
      return sendJson(res, {
        metastockDir: getMetaDir(),
        metastockReady: await metaAvailable()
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
