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
  lastTick: 0,
  ind: { VOL: true, Trades: true }
};

const EX_ABBR = { binance: 'BN', bybit: 'BB', okx: 'OK', gate: 'GT', kucoin: 'KC', mexc: 'MX', bitget: 'BG', metastock: 'MS' };
const EX_NAME = {}; // заполнится из bootstrap

const $ = s => document.querySelector(s);
const el = {
  modeBadge: $('#modeBadge'), updated: $('#updatedAgo'),
  exToggles: $('#exchangeToggles'), mkToggles: $('#marketToggles'),
  tbody: $('#tbody'), tfRow: $('#tfRow'),
  fSearch: $('#fSearch'), fVol: $('#fVol'), fTrades: $('#fTrades'), fChg: $('#fChg'), fReset: $('#fReset'),
  statCoins: $('#statCoins'), statVol: $('#statVol'), statTrades: $('#statTrades'),
  chSymbol: $('#chSymbol'), chPrice: $('#chPrice'), chChange: $('#chChange'), chSources: $('#chSources'),
  drawTools: $('#drawTools'), toolsHint: $('#toolsHint'),
  hud: $('#chartHud')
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

async function fetchKlines(symbol, intervalId, limit, before) {
  const p = new URLSearchParams({
    symbol, interval: intervalId,
    sources: enabledExList().join(','),
    markets: enabledMkList().join(','),
    limit: String(limit)
  });
  if (before) p.set('before', String(before));
  if (!p.get('sources') || !p.get('markets')) return { candles: [], sources: {}, errors: [] };
  return api('/api/klines?' + p);
}

// ============ Мгновенный график: клиентский кэш + префетч ============
const chartCache = new Map();        // key -> {ts, bars, errors}
const inflightKeys = new Set();
const CHART_CACHE_TTL = 20000;
const CHART_CACHE_MAX = 40;

function chartCacheKey(sym, ivId) {
  return `${sym}|${ivId}|${enabledExList().join(',')}|${enabledMkList().join(',')}`;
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
/** Загрузка стартовых свечей: из кэша мгновенно + фоновая ревалидация */
async function loadInitBars(sym, ivId) {
  const key = chartCacheKey(sym, ivId);
  const hit = cacheFresh(key);
  if (hit) {
    if (!inflightKeys.has(key)) {
      inflightKeys.add(key);
      fetchKlines(sym, ivId, 600).then(r => {
        const bars = (r.candles || []).map(toBar);
        if (bars.length) cachePut(key, { ts: Date.now(), bars, errors: r.errors || [] });
      }).catch(() => {}).finally(() => inflightKeys.delete(key));
    }
    return hit;
  }
  const r = await fetchKlines(sym, ivId, 600);
  const bars = (r.candles || []).map(toBar);
  const entry = { ts: Date.now(), bars, errors: r.errors || [] };
  if (bars.length) cachePut(key, entry);
  return entry;
}
/** Прогрев кэша при наведении на строку — клик по монете открывает график мгновенно */
function prefetchSymbol(sym) {
  if (!sym || !chart) return;
  const key = chartCacheKey(sym, state.interval);
  if (cacheFresh(key) || inflightKeys.has(key)) return;
  inflightKeys.add(key);
  fetchKlines(sym, state.interval, 600).then(r => {
    const bars = (r.candles || []).map(toBar);
    if (bars.length) cachePut(key, { ts: Date.now(), bars, errors: r.errors || [] });
  }).catch(() => {}).finally(() => inflightKeys.delete(key));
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
      <td class="price-cell">${fmtPrice(r.price)}</td>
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
}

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

function buildTfRow() {
  el.tfRow.innerHTML = '';
  for (const iv of state.intervals) {
    const b = document.createElement('button');
    b.className = 'tf-btn' + (iv.id === state.interval ? ' active' : '');
    b.textContent = iv.id;
    b.dataset.iv = iv.id;
    b.title = `Таймфрейм ${iv.id}`;
    b.onclick = () => {
      state.interval = iv.id;
      el.tfRow.querySelectorAll('.tf-btn').forEach(x => x.classList.toggle('active', x.dataset.iv === iv.id));
      if (chart) {
        chart.setPeriod(secToPeriod(iv.sec));
        setHint(`ТФ ${iv.id} — рисуйте лучи, линии и TP уровни`);
      }
    };
    el.tfRow.appendChild(b);
  }
}

// ================= График =================
let chart = null;
let drawingId = null;
let activeTool = 'cursor';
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
    default: return {};
  }
}

function cancelDrawing() {
  if (drawingId && chart) {
    try { chart.removeOverlay({ id: drawingId }); } catch {}
  }
  drawingId = null;
}

function setHint(text) { el.toolsHint.textContent = text; }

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
  return {
    async getBars({ type, period, timestamp, callback }) {
      const sec = periodToSec(period);
      const iv = state.intervals.find(i => i.sec === sec);
      const ivId = iv ? iv.id : '5m';
      if (!state.selected) { callback([], false); return; }
      try {
        if (type === 'init') {
          const entry = await loadInitBars(state.selected, ivId);
          const bars = entry.bars;
          if (entry.errors && entry.errors.length && bars.length === 0) {
            setHint('Нет данных у включённых бирж для этого ТФ');
          } else if (entry.errors && entry.errors.length) {
            const srcs = [...new Set(entry.errors.map(e => e.src))].join(', ');
            setHint(`ТФ ${ivId}: ${srcs} не поддержали — график из остальных источников`);
          }
          callback(bars, { forward: bars.length >= 300, backward: false });
        } else if (type === 'forward') {
          // подгрузка истории (старше timestamp)
          const r = await fetchKlines(state.selected, ivId, 300, timestamp);
          const bars = (r.candles || []).map(toBar);
          callback(bars, bars.length >= 100);
        } else if (type === 'backward') {
          // подгрузка более новых свечей
          const r = await fetchKlines(state.selected, ivId, 200);
          const bars = (r.candles || []).map(toBar).filter(b => b.timestamp > (timestamp || 0));
          callback(bars, false);
        } else {
          callback([], false);
        }
      } catch (e) {
        console.error('getBars', e);
        callback([], false);
      }
    },
    subscribeBar({ period, callback }) {
      if (poll) clearInterval(poll);
      const sec = periodToSec(period);
      const every = sec <= 30 ? 2000 : sec <= 300 ? 3000 : sec <= 3600 ? 6000 : 12000;
      poll = setInterval(async () => {
        if (!state.selected) return;
        try {
          const iv = state.intervals.find(i => i.sec === sec);
          const r = await fetchKlines(state.selected, iv ? iv.id : '5m', 3);
          const last = (r.candles || [])[r.candles.length - 1];
          if (last) callback(toBar(last));
        } catch {}
      }, every);
    },
    unsubscribeBar() {
      if (poll) { clearInterval(poll); poll = null; }
    }
  };
}

function reloadChart() {
  if (!chart || !state.selected) return;
  chart.setPeriod(secToPeriod(state.intervals.find(i => i.id === state.interval)?.sec || 300));
}

// ---------- Выбор монеты ----------
function selectSymbol(sym) {
  if (!chart) return;
  if (state.selected && state.selected !== sym) saveDrawings(state.selected);
  state.selected = sym;
  renderTable();
  updateChartHeader();
  const price = lastKnownPrice();
  try {
    chart.setSymbol({ ticker: sym, pricePrecision: pricePrec(price), volumePrecision: 0 });
  } catch (e) { console.error(e); }
  restoreDrawings(sym);
  setHint('Рисуйте:／ линия · ➚ луч · ─ TP · 🏷 метка TP ·斐 Фибо');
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
  el.chPrice.textContent = fmtPrice(r.price);
  el.chPrice.style.color = up ? 'var(--up)' : 'var(--down)';
  el.chChange.textContent = fmtPct(r.change);
  el.chChange.className = 'ch-change ' + (up ? 'up' : 'down');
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
    const list = chart.getOverlays();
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
    rect: 'Прямоугольник: 2 противоположные углы'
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

// ================= Старт =================
async function boot() {
  try {
    const cfg = await api('/api/bootstrap');
    state.mode = cfg.mode;
    state.exchanges = cfg.exchanges;
    state.markets = cfg.markets;
    state.intervals = cfg.intervals;
    renderModeBadge();
    buildToggles();
    buildTfRow();
    updateSortHeaders();
  } catch (e) {
    console.error('bootstrap', e);
    setHint('Ошибка подключения к серверу');
    return;
  }

  initChart();
  initMetaSettings();
  await refreshTickers();
  updateAgo();

  setInterval(refreshTickers, 10000);
  setInterval(updateAgo, 1000);
  setInterval(async () => {
    try {
      const cfg = await api('/api/bootstrap');
      if (cfg.mode !== state.mode) {
        state.mode = cfg.mode;
        renderModeBadge();
        refreshTickers();
      }
    } catch {}
  }, 30000);
  // периодическое сохранение рисунков
  setInterval(() => saveDrawings(), 5000);
  window.addEventListener('beforeunload', () => saveDrawings());
}

// Отладочный хук: const/let внутри IIFE недоступны снаружи (нужен интеграционному harness)
window.__app = { state, chartCache, renderTable, selectSymbol, prefetchSymbol };

boot();
})();
