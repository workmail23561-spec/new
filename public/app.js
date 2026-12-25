/* Crypto Screener Pro — фронтенд
   Таблица-скринер (фильтры, сортировка, суммирование бирж/рынков)
   + график KLineChart с таймфреймами, индикаторами и рисованием */

(() => {
'use strict';

const kc = window.klinecharts;

// ================= Состояние =================
const state = {
  mode: 'demo',
  exchanges: [],           // [{id,name}] из bootstrap
  markets: [],             // [{id,name}]
  intervals: [],           // [{id,sec}]
  enabledEx: new Set(),    // включённые биржи
  enabledMk: new Set(['spot', 'futures']),
  rawRows: [],             // [{symbol, src}] — как отдал сервер
  filtered: [],            // агрегированные + фильтры + сортировка
  sort: { key: 'volume', dir: 'desc' },
  filters: { search: '', minVol: 0, minTrades: 0, minChg: 0 },
  selected: null,
  interval: '5m',
  chartSrc: 'all',        // биржа-источник графика: 'all' = сумма включённых
  mscalpReady: false,     // запущенный на ПК MetaScalp найден (локальное API)
  mscalpConns: [],        // подключения MetaScalp из bootstrap: [{id,name,exchange,market}]
  tab: 'screener',
  levelsOn: (() => { try { return localStorage.getItem('cs_pro_levels_on') !== '0'; } catch { return true; } })(),
  lv: { ts: 0, items: null, interval: null, timer: null },
  lastTick: 0,
  ind: { VOL: true, Trades: true }
};

const EX_ABBR = { binance: 'BN', bybit: 'BB', okx: 'OK', gate: 'GT', kucoin: 'KC', mexc: 'MX', bitget: 'BG', metastock: 'MS', metascalp: 'MSc' };
const EX_NAME = {}; // заполнится из bootstrap

const $ = s => document.querySelector(s);
const el = {
  modeBadge: $('#modeBadge'), updated: $('#updatedAgo'),
  exToggles: $('#exchangeToggles'), mkToggles: $('#marketToggles'),
  tbody: $('#tbody'), tfRow: $('#tfRow'),
  fSearch: $('#fSearch'), fVol: $('#fVol'), fTrades: $('#fTrades'), fChg: $('#fChg'), fReset: $('#fReset'),
  statCoins: $('#statCoins'), statVol: $('#statVol'), statTrades: $('#statTrades'),
  chSymbol: $('#chSymbol'), chPrice: $('#chPrice'), chChange: $('#chChange'), chSources: $('#chSources'),
  chSrc: $('#chSrc'),
  drawTools: $('#drawTools'), toolsHint: $('#toolsHint'),
  hud: $('#chartHud'),
  layout: $('.layout'), mainTabs: $('#mainTabs'), levelsPanel: $('#levelsPanel'),
  lvBody: $('#lvBody'), lvStatus: $('#lvStatus'), lvTf: $('#lvTf'), lvAuto: $('#lvAuto'), lvRefresh: $('#lvRefresh')
};

// ================= Форматирование =================
const fmtPrice = p => {
  if (p == null || !Number.isFinite(p)) return '—';
  const a = Math.abs(p);
  let dec = 8;
  if (a >= 1000) dec = 2;
  else if (a >= 100) dec = 3;
  else if (a >= 10) dec = 4;
  else if (a >= 1) dec = 5;
  else if (a >= 0.1) dec = 6;
  else if (a >= 0.01) dec = 7;
  return p.toLocaleString('ru-RU', { minimumFractionDigits: dec, maximumFractionDigits: dec });
};
const fmtVol = v => {
  if (!Number.isFinite(v)) return '—';
  if (v >= 1e9) return '$' + (v / 1e9).toFixed(2) + 'B';
  if (v >= 1e6) return '$' + (v / 1e6).toFixed(1) + 'M';
  if (v >= 1e3) return '$' + (v / 1e3).toFixed(1) + 'K';
  return '$' + Math.round(v);
};
const fmtTrades = n => n == null ? '—' : Math.round(n).toLocaleString('ru-RU');
const fmtPct = x => (x >= 0 ? '+' : '') + x.toFixed(2) + '%';
const pricePrec = p => p >= 1000 ? 2 : p >= 100 ? 3 : p >= 10 ? 4 : p >= 1 ? 5 : p >= 0.1 ? 6 : 8;

// ================= API =================
async function api(path) {
  const r = await fetch(path);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}
const enabledExList = () => state.exchanges.filter(e => state.enabledEx.has(e.id)).map(e => e.id);
const enabledMkList = () => state.markets.filter(m => state.enabledMk.has(m.id)).map(m => m.id);

/** Источники графика: выбранная биржа либо сумма включённых */
function chartSrcList() {
  if (state.chartSrc && state.chartSrc !== 'all') return [state.chartSrc];
  const list = enabledExList();
  if (state.metaReady && !list.includes('metastock')) list.push('metastock');
  return list; // MetaScalp в «все биржи» не сливается — только отдельными подключениями ниже
}

async function fetchKlines(symbol, intervalId, limit, before) {
  const p = new URLSearchParams({
    symbol, interval: intervalId,
    sources: chartSrcList().join(','),
    markets: enabledMkList().join(','),
    limit: String(limit)
  });
  if (before) p.set('before', String(before));
  if (!p.get('sources') || !p.get('markets')) return { candles: [], sources: {}, errors: [] };
  return api('/api/klines?' + p);
}

/** Живая цена символа (для мгновенного обновления последней свечи) */
async function fetchTick(symbol) {
  const p = new URLSearchParams({
    symbol,
    sources: chartSrcList().join(','),
    markets: enabledMkList().join(',')
  });
  return api('/api/tick?' + p);
}

// ============ Мгновенный график: клиентский кэш + префетч ============
const chartCache = new Map();        // key -> {ts, bars, errors}
const inflightGets = new Map();      // key -> Promise — один запрос на ключ вместо дублей
const CHART_CACHE_TTL = 20000;
const CHART_CACHE_MAX = 40;

function chartCacheKey(sym, ivId) {
  return `${sym}|${ivId}|${chartSrcList().join(',')}|${enabledMkList().join(',')}`;
}
function cachePut(key, entry) {
  chartCache.delete(key);
  chartCache.set(key, entry);
  while (chartCache.size > CHART_CACHE_MAX) chartCache.delete(chartCache.keys().next().value);
}
function cacheFresh(key) {
  const hit = chartCache.get(key);
  return hit && Date.now() - hit.ts < CHART_CACHE_TTL ? hit : null;
}
/** Единый сетевой запрос свечей на ключ: клик + префетч + ревалидация не дублируют друг друга */
function barsFetch(sym, ivId, limit = 600, before) {
  const key = chartCacheKey(sym, ivId) + '|' + limit + '|' + (before || '');
  const exist = inflightGets.get(key);
  if (exist) return exist;
  const p = fetchKlines(sym, ivId, limit, before).then(r => {
    const bars = (r.candles || []).map(toBar);
    const entry = { ts: Date.now(), bars, errors: r.errors || [] };
    if (bars.length) cachePut(chartCacheKey(sym, ivId), entry);
    return entry;
  }).finally(() => inflightGets.delete(key));
  inflightGets.set(key, p);
  return p;
}
/** Загрузка стартовых свечей: из кэша мгновенно + фоновая ревалидация.
 *  При пустом ответе с ошибкой — одна повторная попытка (500/таймаут/429). */
async function loadInitBars(sym, ivId) {
  const key = chartCacheKey(sym, ivId);
  const hit = cacheFresh(key);
  if (hit) {
    // фоновая ревалидация — тем же общим запросом (без дублей)
    barsFetch(sym, ivId, 600).catch(() => {});
    return hit;
  }
  const attempt = async () => {
    try {
      return await barsFetch(sym, ivId, 600);
    } catch (e) {
      return { ts: 0, bars: [], errors: [{ src: 'network', error: String(e.message || e) }] };
    }
  };
  let entry = await attempt();
  if (!entry.bars.length && entry.errors && entry.errors.length) {
    await new Promise(r => setTimeout(r, 900));
    entry = await attempt();
  }
  return entry;
}
/** Прогрев кэша при наведении на строку — клик по монете открывает график мгновенно */
function prefetchSymbol(sym) {
  if (!sym || !chart) return;
  const key = chartCacheKey(sym, state.interval);
  if (cacheFresh(key) || inflightGets.has(key)) return;
  barsFetch(sym, state.interval, 600).catch(() => {});
}

// ================= Агрегация =================
function aggregate(row) {
  let vol = 0, trades = 0, tradesKnown = false;
  let pW = 0, cW = 0, w = 0, n = 0;
  const srcDetail = [];
  const mkSet = new Set();
  for (const ex of state.exchanges) {
    if (!state.enabledEx.has(ex.id)) continue;
    const byMk = row.src[ex.id];
    if (!byMk) continue;
    let exHas = false;
    for (const mk of state.markets) {
      if (!state.enabledMk.has(mk.id)) continue;
      const t = byMk[mk.id];
      if (!t || !Number.isFinite(t.price)) continue;
      exHas = true; n++;
      mkSet.add(mk.id);
      const wgt = Math.max(t.quoteVol || 0, 1);
      vol += t.quoteVol || 0;
      pW += t.price * wgt;
      cW += (t.change || 0) * wgt;
      w += wgt;
      if (t.trades != null) { trades += t.trades; tradesKnown = true; }
    }
    if (exHas) srcDetail.push({ id: ex.id, markets: [...state.markets.filter(m => state.enabledMk.has(m.id) && byMk[m.id]).map(m => m.id)] });
  }
  if (!n) return null;
  return {
    symbol: row.symbol,
    price: pW / w,
    change: cW / w,
    vol,
    trades: row.trades != null ? row.trades : (tradesKnown ? trades : null),
    tradesApprox: !!row.tradesApprox,
    srcCount: n,
    srcDetail,
    markets: [...mkSet]
  };
}

function applyFiltersSort() {
  const f = state.filters;
  const q = f.search.trim().toUpperCase();
  let list = [];
  for (const row of state.rawRows) {
    const a = aggregate(row);
    if (!a) continue;
    if (q && !a.symbol.toUpperCase().includes(q)) continue;
    if (f.minVol && a.vol < f.minVol * 1e6) continue;
    if (f.minTrades && (a.trades == null || a.trades < f.minTrades)) continue;
    if (f.minChg && Math.abs(a.change) < f.minChg) continue;
    list.push(a);
  }
  const { key, dir } = state.sort;
  const s = dir === 'desc' ? -1 : 1;
  list.sort((x, y) => {
    let r = 0;
    switch (key) {
      case 'symbol': r = x.symbol.localeCompare(y.symbol); break;
      case 'price': r = x.price - y.price; break;
      case 'change': r = Math.abs(x.change) - Math.abs(y.change); break; // по пройденному %, знак неважен
      case 'trades': r = (x.trades ?? -1) - (y.trades ?? -1); break;
      default: r = x.vol - y.vol;
    }
    return r * s;
  });
  state.filtered = list;
}

// ================= Таблица =================
function renderTable() {
  applyFiltersSort();
  const all = state.filtered;
  const MAX_ROWS = 500; // ограничиваем DOM — сортировка по объёму и так даёт топ
  const list = all.length > MAX_ROWS ? all.slice(0, MAX_ROWS) : all;
  const maxVol = list.reduce((m, r) => Math.max(m, r.vol), 0) || 1;

  if (!all.length) {
    let msg;
    if (state.enabledEx.size === 0 || state.enabledMk.size === 0) {
      msg = 'Включите хотя бы одну биржу и один рынок в шапке';
    } else if (state.filters.search || state.filters.minVol || state.filters.minTrades || state.filters.minChg) {
      msg = 'Ничего не найдено — измените фильтры';
    } else {
      msg = 'Нет данных у включённых источников — включите биржи или настройте папку MetaStock (⚙ в шапке)';
    }
    el.tbody.innerHTML = `<tr><td colspan="7" class="empty">${msg}</td></tr>`;
    updateStats(0, 0, 0, 0);
    return;
  }

  const rows = list.map((r, i) => {
    const up = r.change >= 0;
    // «живая» цена: подсветка изменения относительно прошлого кадра
    const prevP = prevPrices.get(r.symbol);
    let flash = '';
    if (prevP != null && Number.isFinite(prevP)) {
      if (r.price > prevP) flash = ' flash-up';
      else if (r.price < prevP) flash = ' flash-down';
    }
    const [base, quote] = r.symbol.split('/');
    const pips = r.srcDetail.map(d => {
      const onlySpot = d.markets.length === 1 && d.markets[0] === 'spot';
      const onlyFut = d.markets.length === 1 && d.markets[0] === 'futures';
      const cls = onlyFut ? ' fut' : (d.markets.length === 2 ? ' mix' : '');
      const names = d.markets.map(m => m === 'spot' ? 'спот' : 'фьючерс').join('+');
      return `<span class="src-pip${cls}" title="${EX_NAME[d.id] || d.id} — ${names}">${EX_ABBR[d.id] || d.id}</span>`;
    }).join('');

    return `<tr data-sym="${r.symbol}" class="${state.selected === r.symbol ? 'selected' : ''}">
      <td class="col-rank">${i + 1}</td>
      <td class="col-sym"><span class="sym-cell">
        <span class="sym-star ${up ? 'up' : 'down'}">${up ? '▲' : '▼'}</span>
        <span class="sym-base">${base}</span><span class="sym-quote">/${quote}</span>
      </span></td>
      <td class="price-cell${flash}">${fmtPrice(r.price)}</td>
      <td class="chg-cell ${up ? 'chg-up' : 'chg-down'}">${fmtPct(r.change)}</td>
      <td class="vol-cell">${fmtVol(r.vol)}<div class="vol-bar" style="width:${Math.max(3, (r.vol / maxVol) * 100)}%"></div></td>
      <td class="trades-cell ${r.trades == null ? 'trades-na' : ''}" ${r.tradesApprox ? 'title="оценка: не все биржи отдают число сделок за сутки"' : ''}>${r.tradesApprox ? '≈' : ''}${fmtTrades(r.trades)}</td>
      <td class="col-src"><span class="src-cell">${pips}</span></td>
    </tr>`;
  });

  // сохраняем позицию скролла — таблица не «прыгает» при обновлении данных
  const scroller = document.querySelector('.table-scroll');
  const prevTop = scroller ? scroller.scrollTop : 0;
  el.tbody.innerHTML = rows.join('');
  if (scroller) scroller.scrollTop = prevTop;

  const totalVol = all.reduce((s, r) => s + r.vol, 0);
  const totalTr = all.reduce((s, r) => s + (r.trades || 0), 0);
  updateStats(all.length, totalVol, totalTr, list.length);
  for (const r of all) prevPrices.set(r.symbol, r.price);
}

/** Прошлые цены — для подсветки изменения в таблице */
const prevPrices = new Map();

function updateStats(coins, vol, trades, shown) {
  el.statCoins.innerHTML = `Монет: <b>${coins}</b>` +
    (shown != null && shown < coins ? ` <span style="opacity:.65">(показано ${shown})</span>` : '');
  el.statVol.innerHTML = `Объём: <b>${fmtVol(vol)}</b>`;
  el.statTrades.innerHTML = `Сделок: <b>${fmtTrades(trades)}</b>`;
}

function updateSortHeaders() {
  document.querySelectorAll('#screener th.sortable').forEach(th => {
    const on = th.dataset.sort === state.sort.key;
    th.classList.toggle('active', on);
    th.querySelector('.arr').textContent = on ? (state.sort.dir === 'desc' ? '▼' : '▲') : '';
  });
}

// ================= Тикеры =================
async function refreshTickers() {
  try {
    const data = await api('/api/tickers');
    state.mode = data.mode;
    state.rawRows = data.rows;
    state.lastTick = Date.now();
    renderModeBadge();
    renderTable();
    if (!state.selected && state.filtered.length) {
      selectSymbol(state.filtered[0].symbol);
    } else if (state.selected) {
      updateChartHeader();
    }
    el.updated.classList.add('pulse');
    setTimeout(() => el.updated.classList.remove('pulse'), 450);
  } catch (e) {
    console.error('tickers', e);
    el.updated.textContent = 'ошибка обновления';
  }
}

function renderModeBadge() {
  const live = state.mode === 'live';
  el.modeBadge.textContent = live ? 'Live' : 'Demo';
  el.modeBadge.className = 'badge ' + (live ? 'badge-live' : 'badge-demo');
  el.modeBadge.title = live
    ? 'Реальные данные бирж в реальном времени'
    : 'Биржи недоступны из этой среды — показаны реалистичные демо-данные. Локально с интернетом включится Live автоматически.';
}

function updateAgo() {
  if (!state.lastTick) return;
  const d = Math.round((Date.now() - state.lastTick) / 1000);
  const t = new Date(state.lastTick);
  const hh = String(t.getHours()).padStart(2, '0');
  const mm = String(t.getMinutes()).padStart(2, '0');
  const ss = String(t.getSeconds()).padStart(2, '0');
  el.updated.textContent = `обновлено ${hh}:${mm}:${ss} (${d} с)`;
}

// ================= Переключатели =================
function buildToggles() {
  el.exToggles.querySelectorAll('.chip').forEach(c => c.remove());
  for (const ex of state.exchanges) {
    EX_NAME[ex.id] = ex.name;
    const c = document.createElement('span');
    c.className = 'chip on';
    c.dataset.ex = ex.id;
    c.innerHTML = `<span class="dot"></span>${ex.name}`;
    c.title = `Показывать/скрывать ${ex.name} — данные суммируются по включённым`;
    c.onclick = () => {
      if (state.enabledEx.has(ex.id)) state.enabledEx.delete(ex.id);
      else state.enabledEx.add(ex.id);
      c.classList.toggle('on', state.enabledEx.has(ex.id));
      renderTable(); updateChartHeader(); reloadChart();
    };
    el.exToggles.appendChild(c);
    state.enabledEx.add(ex.id);
  }

  el.mkToggles.querySelectorAll('.chip').forEach(c => c.remove());
  for (const mk of state.markets) {
    const c = document.createElement('span');
    c.className = 'chip on market';
    c.dataset.mk = mk.id;
    c.innerHTML = `<span class="dot"></span>${mk.name}`;
    c.title = `Суммировать ${mk.name.toLowerCase()}`;
    c.onclick = () => {
      if (state.enabledMk.has(mk.id)) state.enabledMk.delete(mk.id);
      else state.enabledMk.add(mk.id);
      c.classList.toggle('on', state.enabledMk.has(mk.id));
      renderTable(); updateChartHeader(); reloadChart();
    };
    el.mkToggles.appendChild(c);
  }
}

/** Смена ТФ графика (клик по кнопке и горячие клавиши — общий путь) */
function applyTf(ivId) {
  const iv = state.intervals.find(i => i.id === ivId);
  if (!iv || iv.id === state.interval) return;
  state.interval = iv.id;
  el.tfRow.querySelectorAll('.tf-btn').forEach(x => x.classList.toggle('active', x.dataset.iv === iv.id));
  syncLvTf(); // вкладка «Уровни» всегда следует за открытым ТФ графика
  if (chart) {
    chart.setPeriod(secToPeriod(iv.sec));
    setHint(`ТФ ${iv.id} — рисуйте лучи, линии и TP уровни`);
  }
}

function buildTfRow() {
  el.tfRow.innerHTML = '';
  for (const iv of state.intervals) {
    const b = document.createElement('button');
    b.className = 'tf-btn' + (iv.id === state.interval ? ' active' : '');
    b.textContent = iv.id;
    b.dataset.iv = iv.id;
    b.title = `Таймфрейм ${iv.id}`;
    b.onclick = () => applyTf(iv.id);
    el.tfRow.appendChild(b);
  }
}

// ================= График =================
let chart = null;
let drawingId = null;
let activeTool = 'cursor';
let crosshairActive = false;   // курсор над графиком — HUD не трогаем живыми тиками
let liveHeaderPrice = null;    // последняя живая цена в шапке (для смены цвета)
let lastTickAt = 0;            // когда последний раз обновлялась цена в шапке по тику
let barPush = null;            // callback klinecharts для живой последней свечи
let lastBar = null;            // последняя известная свеча открытого графика
const DRAW_KEY = 'cs_pro_drawings_v1';
let drawings = {};
try { drawings = JSON.parse(localStorage.getItem(DRAW_KEY) || '{}'); } catch { drawings = {}; }
let suppressSave = false;

function saveDrawings(sym = state.selected) {
  if (suppressSave || !chart || !sym) return;
  const out = [];
  for (const o of chart.getOverlays()) {
    const need = Math.max(1, (o.totalStep || 2) - 1);
    const pts = o.points || [];
    if (pts.length < need) continue;
    if (pts.some(p => p.timestamp == null || p.value == null)) continue;
    // уровни (авторисунок) не сохраняем как пользовательские рисунки
    if (o.extendData && typeof o.extendData === 'object' && o.extendData.isLevel) continue;
    // линейка — временный инструмент замера, не сохраняем
    if (o.name === 'csRuler') continue;
    out.push({
      name: o.name,
      points: pts.map(p => ({ timestamp: p.timestamp, value: p.value })),
      extendData: typeof o.extendData === 'string' ? o.extendData : undefined
    });
  }
  drawings[sym] = out;
  try { localStorage.setItem(DRAW_KEY, JSON.stringify(drawings)); } catch {}
}

function restoreDrawings(sym) {
  if (!chart) return;
  suppressSave = true;
  try {
    chart.removeOverlay();
    for (const d of (drawings[sym] || [])) {
      chart.createOverlay({
        name: d.name,
        points: d.points,
        extendData: d.extendData,
        styles: toolStyles(d.name),
        onDrawEnd: () => saveDrawings()
      });
    }
  } finally {
    suppressSave = false;
  }
}

function toolStyles(name) {
  switch (name) {
    case 'priceLine': return { line: { color: '#2ebd85', size: 1.6 } };
    case 'simpleTag': return { line: { color: '#f0b90b', style: 'dashed', size: 1.4 }, text: { color: '#f0b90b' } };
    case 'segment':
    case 'rayLine': return { line: { color: '#5b8cff', size: 1.6 }, point: { color: '#5b8cff', borderColor: '#fff' } };
    case 'fibonacciLine': return { line: { color: '#a78bfa', size: 1.3 }, text: { color: '#c4b5fd' } };
    case 'rect': return { rect: { color: 'rgba(41,98,255,.12)', borderSize: 1 }, polygon: { color: 'rgba(41,98,255,.12)', borderColor: '#5b8cff' } };
    case 'csRuler': return { line: { color: '#f0b90b', style: 'dashed', size: 1.5 }, point: { color: '#f0b90b', borderColor: '#fff' } };
    default: return {};
  }
}

function cancelDrawing() {
  if (drawingId && chart) {
    try { chart.removeOverlay({ id: drawingId }); } catch {}
  }
  drawingId = null;
}

let dataHint = false; // показана ли сейчас ошибка загрузки данных (снимается, когда данные пошли)
function setHint(text) { el.toolsHint.textContent = text; }

/** Линейка: инструмент замера — %, цена и время между двумя точками */
let rulerRegistered = false;
function registerRuler() {
  if (rulerRegistered || !kc || !kc.registerOverlay) return;
  rulerRegistered = true;
  kc.registerOverlay({
    name: 'csRuler',
    totalStep: 3,
    needDefaultPointFigure: true,
    needDefaultXAxisFigure: true,
    needDefaultYAxisFigure: true,
    createPointFigures: ({ coordinates, overlay }) => {
      if (!coordinates || coordinates.length < 2) return [];
      const [a, b] = coordinates;
      const pts = (overlay && overlay.points) || [];
      const figs = [{
        type: 'line',
        attrs: { coordinates: [a, b] },
        styles: { color: '#f0b90b', style: 'dashed', size: 1.5 }
      }];
      const v0 = pts[0] && pts[0].value;
      const v1 = pts[1] && pts[1].value;
      if (Number.isFinite(v0) && Number.isFinite(v1) && v0 !== 0) {
        const pct = (v1 - v0) / v0 * 100;
        const d = v1 - v0;
        const t0 = pts[0].timestamp, t1 = pts[1].timestamp;
        let span = '';
        if (t0 && t1) {
          const mins = Math.round(Math.abs(t1 - t0) / 60000);
          span = mins >= 60
            ? ` · ${Math.floor(mins / 60)}ч${mins % 60 ? ' ' + (mins % 60) + 'м' : ''}`
            : ` · ${mins}м`;
        }
        const ad = Math.abs(v1);
        const dp = ad < 1 ? 4 : ad < 100 ? 3 : 2;
        const text = `${pct >= 0 ? '+' : ''}${pct.toFixed(2)}% · ${d >= 0 ? '+' : ''}${d.toFixed(dp)}${span}`;
        figs.push({
          type: 'text',
          attrs: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 - 10, text, align: 'center', baseline: 'bottom' },
          styles: {
            color: pct >= 0 ? '#2ebd85' : '#f6465d',
            size: 12,
            backgroundColor: 'rgba(15,18,24,.92)',
            paddingLeft: 6, paddingRight: 6, paddingTop: 2, paddingBottom: 2,
            borderRadius: 3
          },
          ignoreEvent: true
        });
      }
      return figs;
    }
  });
}

/** Уровень-ЛУЧ: строго от свечи первого касания (пивота) вправо, не бесконечная линия */
let levelRayRegistered = false;
function registerLevelRay() {
  if (levelRayRegistered || !kc || !kc.registerOverlay) return;
  levelRayRegistered = true;
  kc.registerOverlay({
    name: 'csLevelRay',
    totalStep: 2,
    needDefaultPointFigure: true,
    needDefaultXAxisFigure: true,
    needDefaultYAxisFigure: true,
    createPointFigures: ({ coordinates, bounding }) => {
      if (!coordinates || !coordinates.length) return [];
      const a = coordinates[0];
      // от точки касания до правого края панели
      return [{ type: 'line', attrs: { coordinates: [a, { x: bounding.width, y: a.y }] } }];
    }
  });
}

function initChart() {
  // Индикатор «Сделки» — столбиками из поля tr
  kc.registerIndicator({
    name: 'Trades',
    shortName: 'Сделки',
    shouldCheckParamCount: false,
    calcParams: [],
    figures: [{ key: 'trades', title: 'Сделки: ', type: 'bar' }],
    calc: list => list.map(d => ({ trades: Number(d.tr) || 0 }))
  });
  registerRuler();
  registerLevelRay();

  // klinecharts v10: init принимает id БЕЗ '#' либо DOM-элемент
  const chartEl = document.getElementById('chart');
  if (!chartEl) { setHint('Ошибка инициализации графика: контейнер не найден'); return; }

  try {
  chart = kc.init(chartEl, {
    styles: {
      grid: {
        horizontal: { color: '#171d2a' },
        vertical: { color: '#141a26' }
      },
      candle: {
        type: 'candle_solid',
        bar: {
          upColor: '#2ebd85', downColor: '#f6465d', noChangeColor: '#848e9c',
          upBorderColor: '#2ebd85', downBorderColor: '#f6465d', noChangeBorderColor: '#848e9c',
          upWickColor: '#2ebd85', downWickColor: '#f6465d', noChangeWickColor: '#848e9c'
        },
        priceMark: {
          last: { upColor: '#2ebd85', downColor: '#f6465d', noChangeColor: '#848e9c', line: { show: true }, text: { show: true } },
          high: { color: '#6b7280', line: { show: false } },
          low: { color: '#6b7280', line: { show: false } }
        },
        tooltip: {
          showRule: 'always',
          showType: 'standard',
          rect: { backgroundColor: 'rgba(18,22,31,.94)' },
          text: { color: '#9aa3b5', size: 11 }
        }
      },
      indicator: {
        ohlc: { upColor: '#2ebd85', downColor: '#f6465d', noChangeColor: '#848e9c' },
        tooltip: { text: { color: '#9aa3b5', size: 11 } }
      },
      xAxis: { tickText: { color: '#6b7280', size: 11 } },
      yAxis: { tickText: { color: '#6b7280', size: 11 } },
      crosshair: {
        horizontal: { line: { color: '#3b4457', style: 'dashed' }, text: { backgroundColor: '#3b4457', color: '#e6e8ef' } },
        vertical: { line: { color: '#3b4457', style: 'dashed' }, text: { backgroundColor: '#3b4457', color: '#e6e8ef' } }
      },
      overlay: {
        point: { color: '#5b8cff', borderColor: '#fff', borderSize: 1.5, radius: 4, activeColor: '#f0b90b', activeBorderColor: '#fff' },
        line: { color: '#5b8cff', size: 1.5 },
        text: { color: '#e6e8ef', size: 11 }
      }
    }
  });
  } catch (err) {
    console.error('chart init failed:', err);
    setHint('Ошибка инициализации графика: ' + (err && err.message ? err.message : err));
    return;
  }
  if (!chart) { setHint('Ошибка инициализации графика'); return; }

  chart.setDataLoader(makeLoader());

  // Индикаторы
  try { chart.createIndicator('VOL'); } catch {}
  try { chart.createIndicator({ name: 'Trades', pane: { height: 64, minHeight: 36 } }); } catch {
    try { chart.createIndicator('Trades'); } catch {}
  }

  // HUD при наведении
  chart.subscribeAction('onCrosshairChange', cross => {
    const k = cross && cross.kLineData;
    crosshairActive = !!k;
    if (k) renderHud(k);
    else {
      const dl = chart.getDataList();
      if (dl.length) renderHud(dl[dl.length - 1]);
    }
  });

  // период по умолчанию
  const iv = state.intervals.find(i => i.id === state.interval);
  chart.setPeriod(secToPeriod(iv ? iv.sec : 300));

  // перерисовка при изменении размеров окна/панели
  const doResize = () => { try { chart.resize(); } catch {} };
  window.addEventListener('resize', doResize);
  setTimeout(doResize, 400);
}

function renderHud(k) {
  const dec = state.selected ? pricePrec(lastKnownPrice()) : 2;
  const f = v => Number(v).toLocaleString('ru-RU', { maximumFractionDigits: dec, minimumFractionDigits: Math.min(dec, 2) });
  el.hud.querySelector('.hud-sym').textContent = state.selected || '—';
  el.hud.querySelector('.hud-o').textContent = f(k.open);
  el.hud.querySelector('.hud-h').textContent = f(k.high);
  el.hud.querySelector('.hud-l').textContent = f(k.low);
  el.hud.querySelector('.hud-c').textContent = f(k.close);
  el.hud.querySelector('.hud-v').textContent = fmtVol(k.volume || 0);
  el.hud.querySelector('.hud-t').textContent = k.tr != null ? fmtTrades(k.tr) : '—';
  const d = new Date(k.timestamp);
  el.hud.querySelector('.hud-time-val').textContent =
    d.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function lastKnownPrice() {
  const r = state.filtered.find(x => x.symbol === state.selected);
  return r ? r.price : 0;
}

function secToPeriod(sec) {
  if (sec % 604800 === 0) return { type: 'week', span: sec / 604800 };
  if (sec % 86400 === 0) return { type: 'day', span: sec / 86400 };
  if (sec % 3600 === 0) return { type: 'hour', span: sec / 3600 };
  if (sec % 60 === 0) return { type: 'minute', span: sec / 60 };
  return { type: 'second', span: sec };
}
function periodToSec(p) {
  const mult = { second: 1, minute: 60, hour: 3600, day: 86400, week: 604800, month: 2592000, year: 31536000 };
  return (mult[p.type] || 60) * (p.span || 1);
}

function toBar(k) {
  return {
    timestamp: k.t,
    open: k.o, high: k.h, low: k.l, close: k.c,
    volume: k.q || 0,
    turnover: k.q || 0,
    tr: k.tr
  };
}

function makeLoader() {
  let poll = null;
  let loadGen = 0; // поколение загрузки: устаревшие ответы отбрасываются
  return {
    async getBars({ type, period, timestamp, callback }) {
      // новая инициализация = новое поколение (backward — нет: он не должен убивать init)
      if (type === 'init') loadGen++;
      const gen = loadGen;
      const done = (bars, more) => {
        if (gen !== loadGen) { callback([], false); return; } // ответ устарел — не показываем
        callback(bars, more);
      };
      const sec = periodToSec(period);
      const iv = state.intervals.find(i => i.sec === sec);
      const ivId = iv ? iv.id : '5m';
      if (!state.selected) { callback([], false); return; }
      try {
        if (type === 'init') {
          const entry = await loadInitBars(state.selected, ivId);
          const bars = entry.bars;
          // подсказка — только если загрузка всё ещё актуальна (не переключились)
          if (gen === loadGen) {
            if (bars.length && entry.errors && entry.errors.length) {
              const srcs = [...new Set(entry.errors.map(e => e.src))].join(', ');
              setHint(`ТФ ${ivId}: ${srcs} не поддержали — график из остальных источников`);
              dataHint = true;
            } else if (bars.length) {
              if (dataHint) { setHint(''); dataHint = false; } // история загрузилась — ошибку убираем
            } else {
              setHint('Нет данных у включённых бирж для этого ТФ');
              dataHint = true;
            }
          }
          done(bars, { forward: bars.length >= 300, backward: false });
          if (gen === loadGen) drawLevels(); // уровни — только для актуальной загрузки
        } else if (type === 'forward') {
          // подгрузка истории (старше timestamp)
          const r = await fetchKlines(state.selected, ivId, 300, timestamp);
          const bars = (r.candles || []).map(toBar);
          done(bars, bars.length >= 100);
        } else if (type === 'backward') {
          // подгрузка более новых свечей
          const r = await fetchKlines(state.selected, ivId, 200);
          const bars = (r.candles || []).map(toBar).filter(b => b.timestamp > (timestamp || 0));
          done(bars, false);
        } else {
          callback([], false);
        }
      } catch (e) {
        console.error('getBars', e);
        callback([], false);
      }
    },
    subscribeBar({ callback }) {
      if (poll) clearInterval(poll);
      barPush = callback;
      const tickOnce = async () => {
        if (document.hidden) return; // скрытая вкладка — не тратим сеть и CPU
        if (!state.selected) return;
        try {
          // ТФ берём из состояния (а не из замыкания) — всегда актуальный открытый график
          const ivId = state.interval;
          // свечи (обновляются по TTL кэша) + живая цена (тик каждые 1.2с на сервере)
          const [kr, tk] = await Promise.all([
            fetchKlines(state.selected, ivId, 3),
            fetchTick(state.selected).catch(() => null)
          ]);
          const candles = kr.candles || [];
          const last = candles[candles.length - 1];
          let bar = null;
          if (last) {
            bar = toBar(last);
            if (tk && Number.isFinite(tk.price)) {
              bar.close = tk.price;
              bar.high = Math.max(bar.high, tk.price);
              bar.low = Math.min(bar.low, tk.price);
            }
            lastBar = bar;
            callback(bar);
          } else if (lastBar && tk && Number.isFinite(tk.price)) {
            // кэш свечей ещё не обновился — двигаем close от живой цены
            bar = {
              ...lastBar,
              close: tk.price,
              high: Math.max(lastBar.high, tk.price),
              low: Math.min(lastBar.low, tk.price)
            };
            lastBar = bar;
            callback(bar);
          }
          // живая цена в шапке графика и HUD (если курсор не «держит» другую свечу)
          if (bar) {
            if (tk) updateLiveHeader(tk);
            if (!crosshairActive) renderHud(bar);
            if (dataHint) { setHint(''); dataHint = false; }
          }
        } catch {}
      };
      poll = setInterval(tickOnce, 1000); // тик графика — раз в секунду
      tickOnce();
    },
    unsubscribeBar() {
      if (poll) { clearInterval(poll); poll = null; }
    }
  };
}

function reloadChart() {
  if (!chart || !state.selected) return;
  chart.setPeriod(secToPeriod(state.intervals.find(i => i.id === state.interval)?.sec || 300));
  openTickStream(); // источник графика мог смениться — переподключить мгновенный поток
}

// ---------- Чёткие уровни на графике ----------
let levelsToken = 0;

function clearLevelOverlays() {
  if (!chart) return;
  try {
    // реальный klinecharts НЕ понимает предикат в removeOverlay (молча ничего
    // не удаляет → линии копились при каждой перерисовке) — снимаем по id
    for (const o of chart.getOverlays()) {
      if (o && o.extendData && typeof o.extendData === 'object' && o.extendData.isLevel) {
        try { chart.removeOverlay({ id: o.id }); } catch {}
      }
    }
  } catch {}
}

function levelStyles(lv) {
  const strong = lv.touches >= 3;
  const color = lv.type === 'R' ? 'rgba(246,70,93,.95)' : 'rgba(46,189,133,.95)';
  return {
    line: { color, size: strong ? 2 : 1.4, style: strong ? 'solid' : 'dashed' },
    text: { show: false, color, size: 10 }
  };
}

/** Загружает чёткие уровни текущей монеты/ТФ/биржи и рисует горизонтальные линии */
async function drawLevels() {
  if (!chart || !state.selected) return;
  if (!state.levelsOn) { clearLevelOverlays(); return; } // отображение выключено
  const sym = state.selected, iv = state.interval, token = ++levelsToken;
  clearLevelOverlays();
  try {
    const p = new URLSearchParams({
      symbol: sym, interval: iv,
      sources: chartSrcList().join(','),
      markets: enabledMkList().join(',')
    });
    const data = await api('/api/levels?' + p);
    if (token !== levelsToken || state.selected !== sym || !data || !data.ok) return;
    // сбалансированно: по3 сильнейших уровня с каждой стороны (R и S всегда видны)
    const rTop = [...(data.r || [])].sort((a, b) => b.strength - a.strength).slice(0, 3);
    const sTop = [...(data.s || [])].sort((a, b) => b.strength - a.strength).slice(0, 3);
    for (const lv of [...rTop, ...sTop]) {
      if (!Number.isFinite(lv.ts0)) continue; // без точки касания луч не рисуем
      try {
        chart.createOverlay({
          name: 'csLevelRay',
          points: [{ timestamp: lv.ts0, value: lv.price }],
          extendData: { isLevel: true, type: lv.type, price: lv.price, touches: lv.touches, strength: lv.strength },
          styles: levelStyles(lv)
        });
      } catch {}
    }
  } catch { /* уровни — не критично, молча пропускаем */ }
}

// ---------- Выбор монеты ----------
function selectSymbol(sym) {
  if (!chart) return;
  if (state.selected && state.selected !== sym) saveDrawings(state.selected);
  state.selected = sym;
  liveHeaderPrice = null; // новая монета — цвет цены считаем заново
  lastTickAt = 0;
  lastBar = null;         // свеча предыдущей монеты не должна «дотягивать» в новую
  renderTable();
  updateChartHeader();
  // мягкий фейд при смене символа — график не «прыгает»
  const swapArea = document.querySelector('.chart-area');
  if (swapArea) {
    swapArea.classList.remove('swap');
    void swapArea.offsetWidth;
    swapArea.classList.add('swap');
  }
  const price = lastKnownPrice();
  try {
    chart.setSymbol({ ticker: sym, pricePrecision: pricePrec(price), volumePrecision: 0 });
  } catch (e) { console.error(e); }
  restoreDrawings(sym);
  drawLevels(); // уровни новой монеты (после очистки старых)
  setHint('Рисуйте:／ линия · ➚ луч · ─ TP · 🏷 метка TP ·斐 Фибо');
  openTickStream(); // мгновенный поток цены новой монеты
}

/** Живая цена монеты в шапке графика — по тику каждые ~1.5с */
function updateLiveHeader(tk) {
  if (!tk || !Number.isFinite(tk.price) || !state.selected) return;
  const prev = liveHeaderPrice;
  liveHeaderPrice = tk.price;
  lastTickAt = Date.now();
  el.chPrice.textContent = fmtPrice(tk.price);
  if (prev != null && tk.price !== prev) {
    el.chPrice.style.color = tk.price > prev ? 'var(--up)' : 'var(--down)';
  }
  if (Number.isFinite(tk.change)) {
    el.chChange.textContent = fmtPct(tk.change);
    el.chChange.className = 'ch-change ' + (tk.change >= 0 ? 'up' : 'down');
  }
}

/** Обновление последней свечи + шапка + HUD по живой цене (общее для поллинга и SSE) */
function applyLivePrice(tk) {
  if (!tk || !Number.isFinite(tk.price)) return;
  updateLiveHeader(tk);
  if (lastBar && barPush) {
    lastBar = {
      ...lastBar,
      close: tk.price,
      high: Math.max(lastBar.high, tk.price),
      low: Math.min(lastBar.low, tk.price)
    };
    try { barPush(lastBar); } catch {}
    if (!crosshairActive) renderHud(lastBar);
    if (dataHint) { setHint(''); dataHint = false; }
  }
}

// ================= Мгновенный поток цены (SSE) =================
// EventSource: каждое обновление сервера (сделка WebSocket в live / тик в demo)
// падает в открытый график сразу, без ожидания интервала поллинга.
let sse = null, ssePending = null, sseTimer = null, sseLastRender = 0;

function openTickStream() {
  if (typeof EventSource === 'undefined') return;
  if (sse) { try { sse.close(); } catch {} sse = null; }
  if (!state.selected || !chart) return;
  const p = new URLSearchParams({
    symbol: state.selected,
    sources: chartSrcList().join(','),
    markets: enabledMkList().join(',')
  });
  try {
    sse = new EventSource('/api/stream?' + p.toString());
    sse.onmessage = ev => {
      try { onStreamTick(JSON.parse(ev.data)); } catch {}
    };
  } catch { sse = null; }
}

function onStreamTick(tk) {
  if (!tk || !Number.isFinite(tk.price) || !state.selected) return;
  updateLiveHeader(tk); // шапка — сразу (дешёвый DOM)
  ssePending = tk;
  const now = Date.now();
  if (now - sseLastRender >= 100) flushStreamTick(); // троттл бара: 100мс — почти живой поток
  else if (!sseTimer) sseTimer = setTimeout(flushStreamTick, 100 - (now - sseLastRender));
}

function flushStreamTick() {
  sseTimer = null;
  sseLastRender = Date.now();
  const tk = ssePending;
  ssePending = null;
  if (tk) applyLivePrice(tk);
}

function updateChartHeader() {
  const r = state.filtered.find(x => x.symbol === state.selected);
  if (!r) {
    if (state.selected) {
      el.chSymbol.textContent = state.selected;
      el.chPrice.textContent = '—';
      el.chChange.textContent = '—';
    }
    return;
  }
  const up = r.change >= 0;
  el.chSymbol.textContent = r.symbol;
  // если пришёл свежий тик (<3.5с) — цена в шапке уже живая, не перетираем агрегатом таблицы
  if (Date.now() - lastTickAt > 3500) {
    el.chPrice.textContent = fmtPrice(r.price);
    el.chPrice.style.color = up ? 'var(--up)' : 'var(--down)';
    el.chChange.textContent = fmtPct(r.change);
    el.chChange.className = 'ch-change ' + (up ? 'up' : 'down');
  }
  el.chSources.innerHTML = r.srcDetail.map(d => {
    const names = d.markets.map(m => m === 'spot' ? 'Спот' : 'Фьюч').join('+');
    return `<span class="src-pip${d.markets.length === 1 && d.markets[0] === 'futures' ? ' fut' : d.markets.length === 2 ? ' mix' : ''}" title="${EX_NAME[d.id]} — ${names}">${EX_NAME[d.id]}</span>`;
  }).join('');
}

// ================= Инструменты рисования =================
el.drawTools.addEventListener('click', e => {
  const btn = e.target.closest('.tool');
  if (!btn) return;

  if (btn.id === 'toolUndo') {
    if (!chart) return;
    // уровни (авторисунок) не удаляются кнопкой отмены — только пользовательские фигуры
    const list = chart.getOverlays().filter(o => !(o.extendData && typeof o.extendData === 'object' && o.extendData.isLevel));
    if (list.length) {
      chart.removeOverlay({ id: list[list.length - 1].id });
      saveDrawings();
    }
    return;
  }
  if (btn.id === 'toolClear') {
    if (!chart) return;
    suppressSave = true;
    try { chart.removeOverlay(); } finally { suppressSave = false; }
    if (state.selected) {
      delete drawings[state.selected];
      try { localStorage.setItem(DRAW_KEY, JSON.stringify(drawings)); } catch {}
    }
    drawingId = null;
    drawLevels(); // уровни вернутся после очистки пользовательских рисунков
    return;
  }

  if (btn.id === 'toolLevels') {
    // включение/выключение отображения чётких уровней на графике
    state.levelsOn = !state.levelsOn;
    try { localStorage.setItem('cs_pro_levels_on', state.levelsOn ? '1' : '0'); } catch {}
    btn.classList.toggle('active', state.levelsOn);
    if (state.levelsOn) drawLevels(); else clearLevelOverlays();
    setHint(state.levelsOn ? 'Чёткие уровни включены' : 'Уровни скрыты');
    return;
  }

  if (btn.dataset.ind) {
    const name = btn.dataset.ind;
    if (!chart) return;
    if (state.ind[name]) {
      try { chart.removeIndicator({ name }); } catch {}
      state.ind[name] = false;
    } else {
      try {
        if (name === 'Trades') chart.createIndicator({ name, pane: { height: 64, minHeight: 36 } });
        else chart.createIndicator(name);
        state.ind[name] = true;
      } catch (err) { console.error(err); }
    }
    btn.classList.toggle('active', state.ind[name]);
    return;
  }

  const tool = btn.dataset.tool;
  if (!chart || !state.selected) { setHint('Сначала выберите монету в таблице'); return; }

  cancelDrawing();
  el.drawTools.querySelectorAll('[data-tool]').forEach(x => x.classList.toggle('active', x === btn));
  activeTool = tool;
  if (tool === 'cursor') { setHint('Курсор — рисование отменено'); return; }

  drawingId = chart.createOverlay({
    name: tool,
    styles: toolStyles(tool),
    extendData: tool === 'simpleTag' ? 'TP' : undefined,
    onDrawEnd: () => { saveDrawings(); drawingId = null; }
  });
  const hints = {
    segment: 'Линия: кликните 2 точки на графике',
    rayLine: 'Луч: кликните 2 точки (направление вправо)',
    priceLine: 'TP-уровень: кликните по цене на графике',
    simpleTag: 'Метка TP: кликните по цене на графике',
    fibonacciLine: 'Фибоначчи: 2 точки (свинг вверх/вниз)',
    rect: 'Прямоугольник: 2 противоположные углы',
    csRuler: 'Линейка: 2 точки — %, цена и время между ними'
  };
  setHint(hints[tool] || 'Рисуйте на графике');
});

// ================= Фильтры / сортировка =================
let filterTimer = null;
function onFilterInput() {
  clearTimeout(filterTimer);
  filterTimer = setTimeout(() => {
    state.filters.search = el.fSearch.value;
    state.filters.minVol = parseFloat(el.fVol.value) || 0;
    state.filters.minTrades = parseFloat(el.fTrades.value) || 0;
    state.filters.minChg = parseFloat(el.fChg.value) || 0;
    renderTable();
  }, 180);
}
[el.fSearch, el.fVol, el.fTrades, el.fChg].forEach(x => x.addEventListener('input', onFilterInput));
el.fReset.onclick = () => {
  el.fSearch.value = ''; el.fVol.value = 0; el.fTrades.value = 0; el.fChg.value = 0;
  state.filters = { search: '', minVol: 0, minTrades: 0, minChg: 0 };
  renderTable();
};

document.querySelectorAll('#screener th.sortable').forEach(th => {
  th.onclick = () => {
    const key = th.dataset.sort;
    if (state.sort.key === key) {
      state.sort.dir = state.sort.dir === 'desc' ? 'asc' : 'desc';
    } else {
      state.sort.key = key;
      state.sort.dir = key === 'symbol' ? 'asc' : 'desc';
    }
    updateSortHeaders();
    renderTable();
  };
});

el.tbody.addEventListener('click', e => {
  const tr = e.target.closest('tr[data-sym]');
  if (tr) selectSymbol(tr.dataset.sym);
});

// Префетч при наведении: к моменту клика свечи уже в кэше
let prefTimer = null;
el.tbody.addEventListener('mouseover', e => {
  const tr = e.target.closest ? e.target.closest('tr[data-sym]') : null;
  if (!tr || tr.dataset.sym === state.selected) return;
  const sym = tr.dataset.sym;
  clearTimeout(prefTimer);
  prefTimer = setTimeout(() => prefetchSymbol(sym), 120);
});

// ================= MetaStock (папка CSV-экспорта) =================
async function initMetaSettings() {
  const btn = document.getElementById('metaSettings');
  if (!btn) return;
  let current = '';
  try {
    const s = await api('/api/settings');
    current = s.metastockDir || '';
  } catch {}
  const paint = () => {
    btn.classList.toggle('configured', !!current);
    btn.title = current
      ? `MetaStock: ${current} — нажмите, чтобы изменить папку`
      : 'Папка с CSV-экспортом MetaStock — котировки подключаются как источник данных';
  };
  paint();
  btn.onclick = async () => {
    const val = window.prompt(
      'Папка с CSV/ASCII-экспортом MetaStock\n' +
      '(колонки: date, time, open, high, low, close, volume; имя файла = символу, например BTCUSDT.csv):',
      current
    );
    if (val === null) return;
    try {
      const r = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ metastockDir: val.trim() })
      });
      const j = await r.json();
      current = j.metastockDir || '';
      state.metaReady = !!j.metastockReady;
      if (j.metascalpReady != null) state.mscalpReady = !!j.metascalpReady;
      if (Array.isArray(j.metascalpConns)) state.mscalpConns = j.metascalpConns;
      buildChartSrc(); // появилась/пропала опция «График: MetaStock»
      paint();
      await refreshTickers();
      reloadChart();
      if (current && !j.metastockReady) {
        setHint('Папка не найдена или пуста: ' + current);
      } else if (current) {
        setHint('MetaStock подключён: ' + current);
      }
    } catch (e) {
      window.alert('Не удалось сохранить настройку: ' + e);
    }
  };
}

// ================= Вкладка «Уровни» и выбор биржи графика =================
function buildChartSrc() {
  const sel = el.chSrc;
  if (!sel) return;
  // каждое подключение MetaScalp — отдельный график своей биржи, не сумма
  const msOpts = (state.mscalpConns || []).map(c => {
    const mk = c.market === 'spot' ? 'спот' : c.market === 'futures' ? 'фьючерсы' : '';
    return `<option value="metascalp:${c.id}">График: MetaScalp · ${c.name || 'подключение ' + c.id}${mk ? ' (' + mk + ')' : ''}</option>`;
  }).join('');
  sel.innerHTML = '<option value="all">График: все биржи</option>' +
    state.exchanges.map(e => `<option value="${e.id}">График: ${e.name}</option>`).join('') +
    (state.metaReady ? '<option value="metastock">График: MetaStock (локально)</option>' : '') +
    msOpts;
  sel.value = state.chartSrc;
  sel.onchange = () => {
    state.chartSrc = sel.value;
    if (chart) {
      reloadChart(); // мгновенно перезапросить график с новым источником
      if (state.selected) prefetchSymbol(state.selected);
    }
    drawLevels();
    if (state.tab === 'levels') loadLevels(true);
  };
}

function buildTabs() {
  el.mainTabs.addEventListener('click', e => {
    const btn = e.target.closest('.tab-btn');
    if (btn) showTab(btn.dataset.tab);
  });
}

function showTab(tab) {
  state.tab = tab;
  el.mainTabs.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  const levels = tab === 'levels';
  el.layout.hidden = levels;
  el.levelsPanel.hidden = !levels;
  if (levels) {
    loadLevels(false);
  } else if (chart) {
    setTimeout(() => { try { chart.resize(); } catch {} }, 60);
  }
}

/** Отображение ТФ во вкладке «Уровни» — всегда равен открытому ТФ графика */
function syncLvTf() {
  if (el.lvTf) el.lvTf.textContent = state.interval;
}

function buildLvControls() {
  if (!el.lvBody) return;
  syncLvTf();
  el.lvRefresh.onclick = () => loadLevels(true);
  el.lvAuto.onchange = () => {
    if (state.lv.timer) { clearInterval(state.lv.timer); state.lv.timer = null; }
    const sec = Number(el.lvAuto.value) || 0;
    if (sec > 0) state.lv.timer = setInterval(() => loadLevels(true), sec * 1000);
  };
  // клик по строке уровня → вкладка «Скринер» и график этой монеты
  el.lvBody.addEventListener('click', e => {
    const tr = e.target.closest('tr[data-sym]');
    if (!tr) return;
    showTab('screener');
    selectSymbol(tr.dataset.sym);
  });
}

async function loadLevels(force) {
  const now = Date.now();
  if (!force && state.lv.ts && now - state.lv.ts < 30000 && state.lv.interval === state.interval) return;
  state.lv.interval = state.interval;
  if (el.lvStatus) el.lvStatus.textContent = 'Рассчитываем уровни…';
  if (el.lvRefresh) el.lvRefresh.disabled = true;
  try {
    const p = new URLSearchParams({
      interval: state.interval,
      top: '20',
      sources: enabledExList().join(','),
      lsources: chartSrcList().join(','),
      markets: enabledMkList().join(',')
    });
    if (!p.get('sources') || !p.get('lsources')) {
      if (el.lvStatus) el.lvStatus.textContent = 'Включите хотя бы одну биржу';
      return;
    }
    const data = await api('/api/levels/watch?' + p);
    state.lv.ts = Date.now();
    state.lv.items = data.items || [];
    renderLevelsTable();
    if (el.lvStatus) {
      el.lvStatus.textContent =
        `Обновлено ${new Date(state.lv.ts).toLocaleTimeString('ru-RU')} · ${state.lv.items.length} монет · ТФ ${state.interval}`;
    }
  } catch (e) {
    if (el.lvStatus) el.lvStatus.textContent = 'Ошибка: ' + (e.message || e);
  } finally {
    if (el.lvRefresh) el.lvRefresh.disabled = false;
  }
}

function renderLevelsTable() {
  const items = state.lv.items || [];
  if (!items.length) {
    el.lvBody.innerHTML = '<tr><td colspan="9" class="empty">Нет данных — включите биржи и нажмите «Обновить»</td></tr>';
    return;
  }
  const cell = (lv, cls) => lv
    ? `<td class="${cls}">${fmtPrice(lv.price)}<span class="lv-touch" title="касаний: ${lv.touches}, сила: ${lv.strength}">●${lv.touches}</span></td>`
    : '<td class="lv-na">—</td>';
  el.lvBody.innerHTML = items.map((it, i) => {
    const lv = it.levels && it.levels.ok ? it.levels : null;
    const up = it.change >= 0;
    const [base, quote] = it.symbol.split('/');
    const touches = lv ? (lv.top || []).reduce((s, x) => s + x.touches, 0) : null;
    return `<tr data-sym="${it.symbol}">
      <td>${i + 1}</td>
      <td><span class="sym-cell"><span class="sym-star ${up ? 'up' : 'down'}">${up ? '▲' : '▼'}</span><span class="sym-base">${base}</span><span class="sym-quote">/${quote || ''}</span></span></td>
      <td class="price-cell">${fmtPrice(it.price)}</td>
      <td class="chg-cell ${up ? 'chg-up' : 'chg-down'}">${fmtPct(it.change)}</td>
      ${cell(lv && lv.r[1], 'lv-r')}
      ${cell(lv && lv.r[0], 'lv-r lv-r1')}
      ${cell(lv && lv.s[0], 'lv-s lv-s1')}
      ${cell(lv && lv.s[1], 'lv-s')}
      <td class="lv-strength">${touches != null ? touches : '—'}</td>
    </tr>`;
  }).join('');
}

// ================= Старт =================
async function boot() {
  try {
    const cfg = await api('/api/bootstrap');
    state.mode = cfg.mode;
    state.exchanges = cfg.exchanges;
    state.markets = cfg.markets;
    state.intervals = cfg.intervals;
    state.metaReady = !!cfg.metastockReady;
    state.mscalpReady = !!cfg.metascalpReady;
    state.mscalpConns = cfg.metascalpConns || [];
    renderModeBadge();
    buildToggles();
    buildTfRow();
    buildChartSrc();
    buildTabs();
    buildLvControls();
    updateSortHeaders();
    // синхронизация кнопки «Уровни» с сохранённым состоянием
    const tlBtn = document.getElementById('toolLevels');
    if (tlBtn) tlBtn.classList.toggle('active', state.levelsOn);
  } catch (e) {
    console.error('bootstrap', e);
    setHint('Ошибка подключения к серверу');
    return;
  }

  initChart();
  initMetaSettings();
  await refreshTickers();
  updateAgo();

  // Фоновые таймеры: в скрытой вкладке не едим CPU/сеть,
  // при возврате фокуса — мгновенное обновление без ожидания тиков
  let bgTimers = [];
  const startBg = () => {
    if (bgTimers.length) return;
    bgTimers.push(setInterval(refreshTickers, 3000)); // таблица слева — каждые 3 секунды
    bgTimers.push(setInterval(updateAgo, 1000));
    bgTimers.push(setInterval(async () => {
      try {
        const cfg = await api('/api/bootstrap');
        if (cfg.mode !== state.mode) {
          state.mode = cfg.mode;
          renderModeBadge();
          refreshTickers();
        }
        const msConns = cfg.metascalpConns || [];
        if (!!cfg.metascalpReady !== !!state.mscalpReady || msConns.length !== (state.mscalpConns || []).length) {
          state.mscalpReady = !!cfg.metascalpReady;
          state.mscalpConns = msConns;
          // выбранное подключение MetaScalp исчезло (терминал закрыт) — назад к «все биржи»
          if (state.chartSrc && state.chartSrc.startsWith('metascalp:') &&
              !msConns.some(c => 'metascalp:' + c.id === state.chartSrc)) {
            state.chartSrc = 'all';
            if (chart) reloadChart();
          }
          buildChartSrc(); // терминал запустили/закрыли — обновить выбор источника
        }
      } catch {}
    }, 30000));
    bgTimers.push(setInterval(() => saveDrawings(), 5000)); // периодическое сохранение рисунков
  };
  const stopBg = () => { bgTimers.forEach(t => clearInterval(t)); bgTimers = []; };
  startBg();
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { stopBg(); return; }
    startBg();
    refreshTickers(); // мгновенно, не дожидаясь 3-секундного тика
    updateAgo();
    if (state.selected) fetchTick(state.selected).then(t => applyLivePrice(t)).catch(() => {});
  });
  window.addEventListener('beforeunload', () => saveDrawings());
}

// ================= Горячие клавиши =================
function stepSymbol(dir) {
  const list = state.filtered || [];
  if (!list.length || !state.selected) return;
  const i = list.findIndex(r => r.symbol === state.selected);
  const next = list[(i + dir + list.length) % list.length];
  if (next && next.symbol !== state.selected) {
    selectSymbol(next.symbol);
    const row = el.tbody.querySelector(`tr[data-sym="${next.symbol}"]`);
    if (row && row.scrollIntoView) row.scrollIntoView({ block: 'nearest' });
  }
}

function cycleTf(dir) {
  const ids = state.intervals.map(i => i.id);
  const i = ids.indexOf(state.interval);
  const next = ids[(i + dir + ids.length) % ids.length];
  if (next) applyTf(next);
}

function activateTool(tool) {
  const btn = el.drawTools.querySelector(`[data-tool="${tool}"]`);
  if (btn) btn.click();
}

function toggleHotkeysHelp() {
  const m = document.getElementById('hkHelp');
  if (m) m.classList.toggle('hidden');
}

document.addEventListener('keydown', e => {
  const t = e.target;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
  // справка
  if (e.key === '?' || e.code === 'Slash') { e.preventDefault(); toggleHotkeysHelp(); return; }
  const help = document.getElementById('hkHelp');
  const helpOpen = help && !help.classList.contains('hidden');
  if (e.code === 'Escape') {
    if (helpOpen) help.classList.add('hidden');
    else cancelDrawing();
    return;
  }
  if (helpOpen) return;
  // монеты
  if (e.code === 'ArrowLeft') { e.preventDefault(); stepSymbol(-1); return; }
  if (e.code === 'ArrowRight') { e.preventDefault(); stepSymbol(1); return; }
  // таймфреймы
  if (/^Digit[0-9]$/.test(e.code)) {
    const idx = e.code === 'Digit0' ? 9 : Number(e.code.slice(5)) - 1;
    const iv = state.intervals[idx];
    if (iv) applyTf(iv.id);
    return;
  }
  if (e.code === 'Minus' || e.code === 'NumpadSubtract') { cycleTf(-1); return; }
  if (e.code === 'Equal' || e.code === 'NumpadAdd') { cycleTf(1); return; }
  // инструменты и уровни
  if (e.code === 'KeyR') { activateTool('csRuler'); return; }
  if (e.code === 'KeyL') { activateTool('segment'); return; }
  if (e.code === 'KeyT') { activateTool('priceLine'); return; }
  if (e.code === 'KeyU') {
    const b = document.getElementById('toolLevels');
    if (b) b.click();
    return;
  }
});

// ================= Объёмный скан (крупный объём) =================
async function openVolScan() {
  const panel = document.getElementById('volPanel');
  const list = document.getElementById('volList');
  if (!panel || !list) return;
  panel.classList.remove('hidden');
  list.textContent = 'Скан объёма… (часовые свечи: 24ч против предыдущих 24ч)';
  try {
    const j = await api('/api/vols?top=40');
    const items = (j && j.items) || [];
    if (!items.length) {
      list.innerHTML = '<div class="vol-empty">Всплесков не найдено — объём ровный</div>';
      return;
    }
    list.innerHTML = items.map(it => `
      <div class="vol-row" data-sym="${it.symbol}">
        <span class="vol-sym">${it.symbol}</span>
        <span class="vol-ratio">×${Number(it.ratio).toFixed(2)}</span>
        <span class="vol-vol">$${fmtVol(it.vol24)}</span>
        <span class="vol-chg ${it.change >= 0 ? 'up' : 'down'}">${it.change != null ? fmtPct(it.change) : '—'}</span>
      </div>`).join('');
    list.querySelectorAll('.vol-row').forEach(r => {
      r.onclick = () => { panel.classList.add('hidden'); selectSymbol(r.dataset.sym); };
    });
  } catch (e) {
    list.textContent = 'Ошибка скана: ' + (e.message || e);
  }
}
document.getElementById('volScanBtn')?.addEventListener('click', openVolScan);
document.getElementById('volClose')?.addEventListener('click', () => document.getElementById('volPanel')?.classList.add('hidden'));
document.getElementById('hkHelpBtn')?.addEventListener('click', toggleHotkeysHelp);
document.getElementById('hkClose')?.addEventListener('click', () => document.getElementById('hkHelp')?.classList.add('hidden'));
document.getElementById('hkHelp')?.addEventListener('click', e => {
  if (e.target && e.target.id === 'hkHelp') e.currentTarget.classList.add('hidden');
});

// Отладочный хук: const/let внутри IIFE недоступны снаружи (нужен интеграционному harness)
window.__app = {
  state, chartCache, renderTable, selectSymbol, prefetchSymbol,
  drawLevels, loadLevels, showTab, chartSrcList, updateLiveHeader, fmtPrice,
  applyTf, stepSymbol, openVolScan, toggleHotkeysHelp, registerRuler
};

boot();
})();
