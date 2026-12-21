// Источник данных «MetaStock» — чтение CSV/ASCII-экспорта из папки.
// Поддерживаемые форматы (широко распространённые экспорты MetaStock):
//   - разделитель: ';' ',' или табуляция (определяется автоматически)
//   - колонки (в любом порядке, по заголовку):
//       date | дата, time | время, datetime,
//       open, high, low, close, volume | vol | qty, amount (объём в котировке),
//       trades | count | количество сделок
//   - даты: YYYY-MM-DD, DD.MM.YYYY, DD/MM/YYYY, MM/DD/YYYY, epoch (с/мс)
//   - имя файла = символу: BTCUSDT.csv, BTC-USDT.csv, ETH_USDT.csv, AAPL.csv
// Свечи агрегируются в запрошенный ТФ (только вверх, без усечения).

import { promises as fs } from 'node:fs';
import path from 'node:path';
import { rollupCandles } from './aggregator.js';

let metaDir = null;           // папка с CSV
const fileCache = new Map();  // path -> {mtimeMs, size, rows, nativeDelta}
let dirScan = { ts: 0, files: [] };

export function setMetaDir(dir) {
  metaDir = dir && String(dir).trim() ? String(dir).trim() : null;
  fileCache.clear();
  dirScan = { ts: 0, files: [] };
}
export function getMetaDir() { return metaDir; }

async function listCsvFiles() {
  if (!metaDir) return [];
  const now = Date.now();
  if (now - dirScan.ts < 5000 && dirScan.files.length >= 0) return dirScan.files;
  try {
    const names = await fs.readdir(metaDir);
    const files = names
      .filter(n => /\.(csv|txt|tab)$/i.test(n))
      .map(n => path.join(metaDir, n));
    dirScan = { ts: now, files };
    return files;
  } catch {
    dirScan = { ts: now, files: [] };
    return [];
  }
}

// ---------- Парсинг ----------
function detectDelimiter(line) {
  const counts = { ';': (line.match(/;/g) || []).length, ',': (line.match(/,/g) || []).length, '\t': (line.match(/\t/g) || []).length };
  return Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0] || ',';
}

function normHeader(h) {
  return String(h || '').replace(/["']/g, '').trim().toLowerCase().replace(/[^a-zа-я0-9]/g, '');
}

const HEAD = {
  date: ['date', 'дата', 'tradedate', 'timestamp', 'time', 'datetime', 'период', 'barstarttime'],
  time: ['time', 'время', 'bartime'],
  open: ['open', 'o', 'открытие', 'openprice'],
  high: ['high', 'h', 'максимум', 'highprice', 'max'],
  low: ['low', 'l', 'минимум', 'lowprice', 'min'],
  close: ['close', 'c', 'закрытие', 'closeprice', 'last', 'цена'],
  volume: ['volume', 'vol', 'v', 'qty', 'количество', 'объем', 'объём', 'basevol'],
  amount: ['amount', 'turnover', 'quotevolume', 'value', 'сумма', 'объёмвалют', 'объемвалют'],
  trades: ['trades', 'count', 'tradecount', 'количествосделок', 'сделки', 'числосделок']
};

function matchCol(headers, kinds) {
  for (const k of kinds) {
    const i = headers.findIndex(h => h === k);
    if (i >= 0) return i;
  }
  for (const k of kinds) {
    const i = headers.findIndex(h => h.includes(k) && k.length >= 3);
    if (i >= 0) return i;
  }
  return -1;
}

function parseDateNum(s) {
  if (s == null || s === '') return null;
  const str = String(s).trim().replace(/["']/g, '');
  // epoch
  if (/^\d{10}$/.test(str)) return +str * 1000;
  if (/^\d{13}$/.test(str)) return +str;
  // ISO / YYYY-MM-DD [HH:MM:SS] — трактуем как UTC (биржевые экспорты в UTC;
  // локальный разбор сдвигал метки на таймзону и «уводил» свечи не в тот час)
  let m = str.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) {
    return Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  }
  // DD.MM.YYYY или DD/MM/YYYY [HH:MM:SS]
  m = str.match(/^(\d{1,2})[./](\d{1,2})[./](\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) {
    let d = +m[1], mo = +m[2];
    if (d <= 12 && mo > 12) { const t = d; d = mo; mo = t; }      // MM/DD → поменять
    // если оба ≤12 — считаем DD/MM (типичный экспорт вне США); время берём из time-колонки
    return Date.UTC(+m[3], mo - 1, d, +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  }
  // HH:MM:SS только время — не дата
  return null;
}

function parseTimeStr(s) {
  if (s == null || s === '') return null;
  const m = String(s).trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return null;
  return (+m[1]) * 3600000 + (+m[2]) * 60000 + (+(m[3] || 0)) * 1000;
}

function parseCsv(text) {
  const lines = text.split(/\r?\n/).filter(l => l.trim()).slice(0, 500000);
  if (lines.length < 2) return null;
  const delim = detectDelimiter(lines[0]);
  const rawHeaders = lines[0].split(delim);
  const headers = rawHeaders.map(normHeader);

  const ci = {
    date: matchCol(headers, HEAD.date),
    time: matchCol(headers, HEAD.time),
    open: matchCol(headers, HEAD.open),
    high: matchCol(headers, HEAD.high),
    low: matchCol(headers, HEAD.low),
    close: matchCol(headers, HEAD.close),
    volume: matchCol(headers, HEAD.volume),
    amount: matchCol(headers, HEAD.amount),
    trades: matchCol(headers, HEAD.trades)
  };
  if (ci.close < 0 || (ci.date < 0 && ci.time < 0)) return null;
  // если time попал в date-колонку (есть отдельная date) — уточним
  if (ci.date >= 0 && ci.time >= 0 && ci.date === ci.time) ci.time = -1;

  const num = v => {
    if (v == null) return null;
    const s = String(v).replace(/["'\s]/g, '').replace(',', '.');
    const n = parseFloat(s);
    return Number.isFinite(n) ? n : null;
  };

  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const p = lines[i].split(delim);
    let t = ci.date >= 0 ? parseDateNum(p[ci.date]) : null;
    if (t == null) continue;
    if (ci.time >= 0) {
      const tm = parseTimeStr(p[ci.time]);
      if (tm != null) t = t - (t % 86400000) + tm; // склеить дату и время (локально)
    }
    const c = num(p[ci.close]);
    if (c == null || !(c > 0)) continue;
    // валидация строки: битые колонки не должны отравлять график (NaN/нули)
    let o = ci.open >= 0 ? num(p[ci.open]) : null;
    if (o == null || !(o > 0)) o = c;
    let h = ci.high >= 0 ? num(p[ci.high]) : null;
    if (h == null || !(h > 0)) h = Math.max(o, c);
    let l = ci.low >= 0 ? num(p[ci.low]) : null;
    if (l == null || !(l > 0)) l = Math.min(o, c);
    h = Math.max(h, o, c); // шиль не ниже тела свечи
    l = Math.min(l, o, c); // и не выше
    const v = ci.volume >= 0 ? num(p[ci.volume]) : 0;
    let q;
    if (ci.amount >= 0) q = num(p[ci.amount]);
    if (q == null || !(q > 0)) q = (v || 0) * c;
    const tr = ci.trades >= 0 ? num(p[ci.trades]) : null;
    rows.push({ t, o, h, l, c, v: v || 0, q, tr: tr != null ? Math.round(tr) : null });
  }
  if (rows.length < 2) return null;
  rows.sort((a, b) => a.t - b.t);

  // нативный шаг данных (медиана дельт)
  const deltas = [];
  for (let i = 1; i < Math.min(rows.length, 200); i++) {
    const d = rows[i].t - rows[i - 1].t;
    if (d > 0) deltas.push(d);
  }
  deltas.sort((a, b) => a - b);
  const nativeDelta = deltas.length ? deltas[Math.floor(deltas.length / 2)] : 86400000;
  return { rows, nativeDelta };
}

/** Имя файла → символ */
function fileToSymbol(filename) {
  let base = path.basename(filename).replace(/\.[^.]+$/, '').toUpperCase();
  base = base.replace(/[^A-Z0-9.=/-]/g, '');
  let m = base.match(/^([A-Z0-9]+)[-_\/]?USDT$/);
  if (m) return m[1] + '/USDT';
  m = base.match(/^([A-Z0-9]+)[-_\/]?USD$/);
  if (m) return m[1] + '/USD';
  m = base.match(/^([A-Z0-9]+)[-_\/](USDT|USD|BTC|ETH)$/);
  if (m) return m[1] + '/' + m[2];
  m = base.match(/^([A-Z0-9]+)USDT$/);
  if (m) return m[1] + '/USDT';
  return base;
}

async function loadAll() {
  const files = await listCsvFiles();
  const out = new Map(); // symbol -> {rows, nativeDelta, mtimeMs}
  for (const f of files) {
    try {
      const st = await fs.stat(f);
      const hit = fileCache.get(f);
      if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) {
        out.set(hit.symbol, { rows: hit.rows, nativeDelta: hit.nativeDelta, mtimeMs: st.mtimeMs });
        continue;
      }
      if (st.size > 80 * 1024 * 1024) continue; // слишком большой
      const text = await fs.readFile(f, 'utf8');
      const parsed = parseCsv(text);
      if (!parsed) continue;
      const symbol = fileToSymbol(f);
      fileCache.set(f, { mtimeMs: st.mtimeMs, size: st.size, rows: parsed.rows, nativeDelta: parsed.nativeDelta, symbol });
      out.set(symbol, { rows: parsed.rows, nativeDelta: parsed.nativeDelta, mtimeMs: st.mtimeMs });
    } catch { /* пропускаем нечитаемые */ }
  }
  return out;
}

// ---------- Публичный API ----------
export async function metaAvailable() {
  if (!metaDir) return false;
  try {
    const st = await fs.stat(metaDir);
    return st.isDirectory();
  } catch { return false; }
}

/** Тикеры 24ч по всем символам папки */
export async function metaTickers(nowMs) {
  if (!await metaAvailable()) return [];
  const all = await loadAll();
  const out = [];
  for (const [symbol, { rows }] of all) {
    if (!rows.length) continue;
    const last = rows[rows.length - 1];
    if (nowMs - last.t > 14 * 86400000) continue; // данные старше 2 недель не показываем
    // эталон ~24ч назад (или предыдущая свеча для дневных данных)
    let ref = null;
    for (let i = rows.length - 1; i >= 0; i--) {
      if (rows[i].t <= nowMs - 86400000) { ref = rows[i]; break; }
    }
    if (!ref) ref = rows[0];
    const change = ref.c ? (last.c / ref.c - 1) * 100 : 0;
    let q = 0, tr = 0, trKnown = false;
    for (const r of rows) {
      if (r.t > nowMs - 86400000 && r.t <= nowMs) {
        q += r.q || 0;
        if (r.tr != null) { tr += r.tr; trKnown = true; }
      }
    }
    if (q <= 0) { q = last.q || 0; tr = last.tr ?? 0; trKnown = last.tr != null; }
    out.push({
      symbol,
      price: last.c,
      change: Math.round(change * 100) / 100,
      quoteVol: Math.round(q),
      baseVol: Math.round(q / (last.c || 1)),
      trades: trKnown ? Math.round(tr) : null
    });
  }
  return out;
}

/** Свечи символа под нужный ТФ (только если ТФ ≥ нативного шага файла) */
export async function metaCandles(symbol, intervalSec) {
  if (!await metaAvailable()) return null;
  const all = await loadAll();
  const rec = all.get(symbol);
  if (!rec) return null;
  const intervalMs = intervalSec * 1000;
  if (rec.nativeDelta > intervalMs) return null; // запрошенный ТФ мельче данных — не вставляем
  // ВСЕГДА катим в бакеты ТФ: нативный путь возвращал «сырые» строки —
  // метки не на границе часа создавали ДОПОЛНИТЕЛЬНЫЕ свечи между биржевыми (график «щетинился»)
  return rollupCandles(rec.rows, intervalSec);
}
