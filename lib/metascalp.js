// Источник данных «MetaScalp» — запущенный на этом ПК терминал MetaScalp.
// У терминала есть локальное HTTP/WS API: слушатель на 127.0.0.1,
// порт 17845–17855 (ищется перебором GET /ping), REST и WebSocket на одном порту.
// Нужны только чтение рынка: свечи (…/candles), 24ч-статистика (…/ticker-stats)
// и живой поток сделок (WS trade_subscribe). Ордера/позиции не трогаем.
// Если терминал не запущен — источник молча пропускается (негативный кэш
// дискавери), как и MetaStock без папки.

import { rollupCandles } from './aggregator.js';

const PORT_START = 17845;
const PORT_END = 17855;
const DISC_POS_TTL = 30000;   // найденный порт считаем живым 30с
const DISC_NEG_TTL = 10000;   // не найден — не сканируем заново 10с
const CONN_TTL = 10000;       // кэш списка подключений
const FETCH_TIMEOUT = 12000;  // свечи: терминал может ходить на биржу

// Секунды → TimeFrame MetaScalp (S1…D1). W1/H2 API может не знать —
// для таких ТФ берём меньшую базу и агрегируем сами (см. pickBases).
const TF_BY_SEC = {
  1: 'S1', 5: 'S5', 10: 'S10', 15: 'S15', 30: 'S30',
  60: 'M1', 180: 'M3', 300: 'M5', 600: 'M10', 900: 'M15', 1800: 'M30',
  3600: 'H1', 7200: 'H2', 14400: 'H4', 86400: 'D1', 604800: 'W1'
};

// ---------- Дискавери порта ----------

let foundPort = null;
let foundAt = 0;
let negUntil = 0;
let discPromise = null;

async function pingPort(port, timeoutMs = 250) {
  const ctl = new AbortController();
  const tm = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(`http://127.0.0.1:${port}/ping`, { signal: ctl.signal });
    return r.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(tm);
  }
}

export async function msDiscover(force = false) {
  const now = Date.now();
  if (!force && foundPort && now - foundAt < DISC_POS_TTL) return foundPort;
  if (!force && !foundPort && now < negUntil) return null;
  if (discPromise) return discPromise;
  discPromise = (async () => {
    for (let p = PORT_START; p <= PORT_END; p++) {
      if (await pingPort(p)) {
        foundPort = p;
        foundAt = Date.now();
        negUntil = 0;
        return p;
      }
    }
    foundPort = null;
    negUntil = Date.now() + DISC_NEG_TTL;
    return null;
  })().finally(() => { discPromise = null; });
  return discPromise;
}

export async function msAvailable() {
  return (await msDiscover()) != null;
}

function invalidate() {
  foundPort = null;
  foundAt = 0;
  connCache = { at: 0, list: null, promise: null };
}

// ---------- HTTP ----------

async function msFetch(path, timeoutMs = FETCH_TIMEOUT) {
  const port = await msDiscover();
  if (!port) throw new Error('MetaScalp не запущен (нет ответа на 127.0.0.1:17845-17855)');
  const ctl = new AbortController();
  const tm = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(`http://127.0.0.1:${port}${path}`, { signal: ctl.signal });
    if (!r.ok) throw new Error(`MetaScalp HTTP ${r.status}`);
    return await r.json();
  } catch (e) {
    if (e && e.name === 'AbortError') throw new Error('MetaScalp: таймаут запроса');
    invalidate(); // соединение умерло — в следующий раз переоткроем порт заново
    throw e;
  } finally {
    clearTimeout(tm);
  }
}

// Поля в ответах терминала могут быть camelCase или PascalCase — берём оба.
const pick = (o, ...keys) => {
  if (!o) return undefined;
  for (const k of keys) if (o[k] !== undefined) return o[k];
  return undefined;
};

// ---------- Подключения (биржи терминала) ----------

const EX_ALIASES = [
  ['binance', /binance/], ['bybit', /bybit/], ['okx', /okx/],
  ['gate', /gate/], ['kucoin', /kucoin/], ['mexc', /mexc/], ['bitget', /bitget/]
];

function normExchange(c) {
  const raw = String(pick(c, 'exchange', 'Exchange') || '').toLowerCase();
  for (const [id, re] of EX_ALIASES) if (re.test(raw)) return id;
  const byName = String(pick(c, 'name', 'Name') || '').toLowerCase();
  for (const [id, re] of EX_ALIASES) if (re.test(byName)) return id;
  return raw || null;
}

function normMarket(c) {
  const s = `${pick(c, 'market', 'Market') || ''} ${pick(c, 'marketTypeName', 'MarketTypeName') || ''}`.toLowerCase();
  if (/spot/.test(s)) return 'spot';
  if (/perpetual|future|swap|linear|inverse/.test(s)) return 'futures';
  return null; // метка не распознана — подключение годится на любой рынок
}

let connCache = { at: 0, list: null, promise: null };

export async function msConnections(force = false) {
  const now = Date.now();
  if (!force && connCache.list && now - connCache.at < CONN_TTL) return connCache.list;
  if (connCache.promise) return connCache.promise;
  connCache.promise = (async () => {
    const data = await msFetch('/api/connections', 4000);
    const rows = Array.isArray(data) ? data : (pick(data, 'connections', 'Connections') || []);
    const list = (Array.isArray(rows) ? rows : []).map(c => ({
      id: pick(c, 'id', 'Id'),
      name: pick(c, 'name', 'Name') || '',
      exchange: normExchange(c),
      market: normMarket(c)
    })).filter(c => c.id != null);
    connCache = { at: Date.now(), list, promise: null };
    return list;
  })().catch(e => {
    connCache = { at: 0, list: null, promise: null };
    throw e;
  });
  return connCache.promise;
}

/** Подключить под (биржа из sources, рынок): совпадение рынка важнее биржи. */
function pickConnection(conns, sources, market) {
  if (!conns || !conns.length) return null;
  const pref = (sources || []).filter(s => s !== 'metascalp' && s !== 'metastock');
  const score = c => {
    let sc = 0;
    if (market && c.market === market) sc += 100;
    else if (market && c.market == null) sc += 40; // рынок неизвестен — может подойти
    const idx = pref.indexOf(c.exchange);
    if (idx >= 0) sc += 50 - idx;
    return sc;
  };
  return [...conns].sort((a, b) => score(b) - score(a) || a.id - b.id)[0];
}

const toTicker = symbol => String(symbol || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
const num = v => {
  const n = Number(v);
  return Number.isFinite(n) ? n : NaN;
};
function parseTime(v) {
  if (typeof v === 'number' && Number.isFinite(v)) return v > 1e11 ? v : v * 1000;
  const t = Date.parse(String(v));
  return Number.isFinite(t) ? t : NaN;
}

// ---------- Свечи ----------

/** Базы для запроса: самая крупная делимая, затем M1 как универсальный запасной вариант. */
function pickBases(intervalSec) {
  const secs = Object.keys(TF_BY_SEC).map(Number).filter(s => s <= intervalSec && intervalSec % s === 0);
  const best = secs.length ? Math.max(...secs) : null;
  const out = [];
  if (best) out.push(best);
  if (intervalSec % 60 === 0 && best !== 60) out.push(60);
  return out;
}

function normalizeCandles(rows) {
  const out = [];
  for (const rc of rows || []) {
    const t = parseTime(pick(rc, 'time', 'Time'));
    const o = num(pick(rc, 'open', 'Open')), h = num(pick(rc, 'high', 'High'));
    const l = num(pick(rc, 'low', 'Low')), c = num(pick(rc, 'close', 'Close'));
    const v = num(pick(rc, 'volume', 'Volume'));
    if (!Number.isFinite(t) || !(o > 0) || !(h > 0) || !(l > 0) || !(c > 0)) continue;
    out.push({
      t, o, h: Math.max(h, o, c), l: Math.min(l, o, c), c,
      v: Number.isFinite(v) && v > 0 ? v : 0,
      q: Number.isFinite(v) && v > 0 ? v * c : 0,
      tr: null
    });
  }
  out.sort((a, b) => a.t - b.t);
  return out;
}

/**
 * Свечи из запущенного MetaScalp, уже агрегированные в intervalSec.
 * @returns {{candles: Array, conn: Object}}
 */
async function fetchCandlesViaApi(conn, { ticker, intervalSec, limit = 500, before = null }) {
  let lastErr = null;
  for (const baseSec of pickBases(intervalSec)) {
    try {
      const need = Math.min(Math.ceil(limit * intervalSec / baseSec) + 4, 5000);
      let qs = `Ticker=${encodeURIComponent(ticker)}&TimeFrame=${TF_BY_SEC[baseSec]}&Limit=${need}`;
      if (before != null) {
        const to = before - 1;
        const from = to - need * baseSec * 1000;
        qs += `&From=${from}&To=${to}`;
      }
      const data = await msFetch(`/api/connections/${conn.id}/candles?${qs}`);
      const norm = normalizeCandles(pick(data, 'candles', 'Candles'));
      if (!norm.length) {
        const reason = pick(data, 'reason', 'Reason');
        throw new Error(reason ? `MetaScalp candles: ${reason}` : 'MetaScalp candles: пусто');
      }
      return baseSec === intervalSec
        ? norm
        : rollupCandles(norm, intervalSec).map(k => ({
            ...k, h: Math.max(k.h, k.o, k.c), l: Math.min(k.l, k.o, k.c)
          }));
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error('MetaScalp candles: пусто');
}

// Кластерный снапшот — запасной путь для билдов терминала без /candles:
// колонки ≤100, ТФ только S30..D1. Свечу собираем из колонки: high/low —
// крайние уровни с объёмом, close — POC (цена максимального объёма
// bid+ask), open — предыдущий close. Объёмы и диапазон точные, тело
// свечи приближённое — лучше, чем график из одной живой свечи.
const CLUSTER_TF_BY_SEC = {
  30: 'S30', 60: 'M1', 300: 'M5', 600: 'M10', 900: 'M15',
  1800: 'M30', 3600: 'H1', 14400: 'H4', 86400: 'D1'
};

async function fetchCandlesViaCluster(conn, { ticker, intervalSec, limit = 500 }) {
  const secs = Object.keys(CLUSTER_TF_BY_SEC).map(Number)
    .filter(s => s <= intervalSec && intervalSec % s === 0);
  if (!secs.length) throw new Error('MetaScalp cluster: таймфрейм не поддерживается');
  const baseSec = Math.max(...secs);
  const columns = Math.min(100, Math.ceil(limit * intervalSec / baseSec) + 2);
  const qs = `Ticker=${encodeURIComponent(ticker)}&TimeFrame=${CLUSTER_TF_BY_SEC[baseSec]}&Columns=${columns}`;
  const data = await msFetch(`/api/connections/${conn.id}/cluster-snapshot?${qs}`);
  const cols = pick(data, 'Columns', 'columns') || [];
  const raw = [];
  let prevClose = null;
  for (const col of cols) {
    const items = pick(col, 'Items', 'items') || [];
    let hi = -Infinity, lo = Infinity, poc = null, pocVol = -1, vol = 0;
    for (const it of items) {
      const price = num(pick(it, 'Price', 'price'));
      const ask = num(pick(it, 'AskSize', 'askSize')) || 0;
      const bid = num(pick(it, 'BidSize', 'bidSize')) || 0;
      if (!Number.isFinite(price) || price <= 0) continue;
      const v = ask + bid;
      if (v <= 0) continue;
      if (price > hi) hi = price;
      if (price < lo) lo = price;
      if (v > pocVol) { pocVol = v; poc = price; }
      vol += v;
    }
    if (poc == null || !(vol > 0)) continue;
    const t = parseTime(pick(col, 'StartTime', 'startTime'));
    if (!Number.isFinite(t)) continue;
    const open = prevClose != null ? prevClose : poc;
    raw.push({ time: t, open, high: hi, low: lo, close: poc, volume: vol });
    prevClose = poc;
  }
  if (!raw.length) throw new Error('MetaScalp cluster: пусто');
  const norm = normalizeCandles(raw);
  return baseSec === intervalSec
    ? norm
    : rollupCandles(norm, intervalSec).map(k => ({
        ...k, h: Math.max(k.h, k.o, k.c), l: Math.min(k.l, k.o, k.c)
      }));
}

/** Свечи одного подключения: сначала /candles (полная предзагрузка), иначе кластерный снапшот. */
async function fetchCandlesFromConn(conn, opts) {
  try {
    return await fetchCandlesViaApi(conn, opts);
  } catch (apiErr) {
    try {
      return await fetchCandlesViaCluster(conn, opts);
    } catch {
      throw apiErr; // ошибка основного пути информативнее
    }
  }
}

export async function msCandles({ symbol, sources = [], market = null, intervalSec, limit = 500, before = null }) {
  const conns = await msConnections();
  if (!conns.length) throw new Error('MetaScalp: нет активных подключений к биржам');
  const conn = pickConnection(conns, sources, market);
  if (!conn) throw new Error('MetaScalp: нет подключения под этот рынок');
  const ticker = toTicker(symbol);
  if (!ticker) throw new Error('MetaScalp: неверный символ');
  const candles = await fetchCandlesFromConn(conn, { ticker, intervalSec, limit, before });
  return { candles, conn };
}

/**
 * Свечи СО ВСЕХ подключений бирж, настроенных в терминале: каждое подключение,
 * у которого есть этот тикер и подходящий рынок, отдаёт свой поток — графики
 * подгружаются с подключений, которые есть в MetaScalp. Подключения без
 * тикера/рынка пропускаются молча; ошибка — только если не сработало ни одно.
 * @returns {Promise<Array<{conn: Object, candles: Array}>>}
 */
export async function msCandlesAll({ symbol, markets = null, intervalSec, limit = 500, before = null, connIds = null }) {
  const conns = await msConnections();
  if (!conns.length) throw new Error('MetaScalp: нет активных подключений к биржам');
  const ticker = toTicker(symbol);
  if (!ticker) throw new Error('MetaScalp: неверный символ');
  // явный выбор подключения (график отдельной биржи) — фильтр по рынкам не применяем
  const targets = (connIds && connIds.length)
    ? conns.filter(c => connIds.includes(c.id))
    : conns.filter(c => !markets || !c.market || markets.includes(c.market));
  if (!targets.length) throw new Error('MetaScalp: нет подключений под выбранные рынки');
  const results = await Promise.allSettled(
    targets.map(conn => fetchCandlesFromConn(conn, { ticker, intervalSec, limit, before }))
  );
  const out = [];
  let firstErr = null;
  results.forEach((r, i) => {
    if (r.status === 'fulfilled' && r.value.length) out.push({ conn: targets[i], candles: r.value });
    else if (r.status === 'rejected' && !firstErr) firstErr = r.reason;
  });
  if (!out.length) throw firstErr || new Error('MetaScalp candles: пусто');
  return out;
}

// ---------- Тик цены: 24ч-статистика + последняя сделка ----------

export async function msTickerStats(connId, ticker) {
  const data = await msFetch(
    `/api/connections/${connId}/ticker-stats?Ticker=${encodeURIComponent(ticker)}`, 3000);
  const chg = num(pick(data, 'priceChangePercent24h', 'PriceChangePercent24h'));
  const vol = num(pick(data, 'volumeUsdt24h', 'VolumeUsdt24h'));
  return {
    change: Number.isFinite(chg) ? chg : null,
    vol24: Number.isFinite(vol) ? vol : null
  };
}

// Последняя сделка по каждому подключению+тикеру (питает WS-подписка).
const lastTrade = new Map();

export function msLastTradePrice(connId, ticker) {
  const hit = lastTrade.get(`${connId}|${ticker}`);
  return hit && Date.now() - hit.at < 15000 ? hit.price : null;
}

/**
 * Цена для живого графика, когда биржи молчат: сначала кэш WS-сделок,
 * иначе последняя свеча M1 из терминала (+ изменение за 24ч из ticker-stats).
 */
export async function msLastPrice(symbol, sources = [], markets = [], connIds = null) {
  const ticker = toTicker(symbol);
  let conns = [];
  try { conns = await msConnections(); } catch { return null; }
  if (connIds && connIds.length) conns = conns.filter(c => connIds.includes(c.id));
  for (const m of markets) {
    const conn = pickConnection(conns, sources, m);
    const p = conn && msLastTradePrice(conn.id, ticker);
    if (p != null) return { price: p, change: null, ts: Date.now() };
  }
  try {
    const { candles, conn } = await msCandles({
      symbol, sources, market: markets[0] || null, intervalSec: 60, limit: 2
    });
    const last = candles[candles.length - 1];
    if (!last) return null;
    let change = null;
    try { change = (await msTickerStats(conn.id, ticker)).change; } catch {}
    return { price: last.c, change, ts: Date.now() };
  } catch {
    return null;
  }
}

// ---------- WebSocket: живой поток сделок ----------

/**
 * Подписка на сделки терминала (trade_subscribe) для символа.
 * onPrice(price, tsMs) на каждый трейд; автопереподключение при обрыве
 * и при позднем запуске терминала. Возвращает функцию отписки.
 */
export async function msSubscribeTrades({ symbol, sources = [], markets = [], connId = null }, onPrice) {
  const ticker = toTicker(symbol);
  let closed = false;
  let ws = null;
  let retry = null;

  const schedule = () => {
    if (closed || retry) return;
    retry = setTimeout(() => { retry = null; connect(); }, 1500);
    if (retry.unref) retry.unref();
  };

  async function connect() {
    if (closed) return;
    try {
      const port = await msDiscover();
      if (!port || closed) { schedule(); return; }
      let conns = [];
      try { conns = await msConnections(); } catch { schedule(); return; }
      const conn = connId != null
        ? (conns.find(c => c.id === connId) || null)
        : (pickConnection(conns, sources, markets[0] || null) || conns[0]);
      if (!conn || closed) { schedule(); return; }
      if (typeof WebSocket === 'undefined') return;
      const sock = new WebSocket(`ws://127.0.0.1:${port}/`);
      ws = sock;
      sock.onopen = () => {
        try {
          sock.send(JSON.stringify({
            Type: 'trade_subscribe',
            Data: { connectionId: conn.id, ticker }
          }));
        } catch {}
      };
      sock.onmessage = ev => {
        try {
          const m = JSON.parse(ev.data);
          const type = m.Type || m.type;
          if (type !== 'trade_update') return;
          const d = m.Data || m.data || {};
          const trades = d.trades || d.Trades || [];
          for (const tr of trades) {
            const p = num(pick(tr, 'price', 'Price'));
            if (!Number.isFinite(p) || p <= 0) continue;
            const tp = parseTime(pick(tr, 'time', 'Time'));
            lastTrade.set(`${conn.id}|${ticker}`, { price: p, at: Date.now() });
            try { onPrice(p, Number.isFinite(tp) ? tp : Date.now()); } catch {}
          }
        } catch {}
      };
      sock.onerror = () => { try { sock.close(); } catch {} };
      sock.onclose = () => { if (ws === sock) ws = null; invalidate(); schedule(); };
    } catch {
      schedule();
    }
  }

  connect();
  return () => {
    closed = true;
    if (retry) clearTimeout(retry);
    try { ws && ws.close(); } catch {}
    ws = null;
  };
}

// ---------- Состояние для bootstrap ----------

export async function msState() {
  const port = await msDiscover();
  if (!port) return { ready: false, connections: [] };
  try {
    const conns = await msConnections();
    return {
      ready: true,
      connections: conns.map(c => ({ id: c.id, name: c.name, exchange: c.exchange, market: c.market }))
    };
  } catch {
    return { ready: false, connections: [] };
  }
}
