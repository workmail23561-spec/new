// Единые таймфреймы скринера (секунды)
export const INTERVALS = [
  { id: '1s', sec: 1 },
  { id: '5s', sec: 5 },
  { id: '15s', sec: 15 },
  { id: '30s', sec: 30 },
  { id: '1m', sec: 60 },
  { id: '3m', sec: 180 },
  { id: '5m', sec: 300 },
  { id: '10m', sec: 600 },
  { id: '15m', sec: 900 },
  { id: '30m', sec: 1800 },
  { id: '1h', sec: 3600 },
  { id: '2h', sec: 7200 },
  { id: '4h', sec: 14400 },
  { id: '1d', sec: 86400 },
  { id: '1w', sec: 604800 }
];

export const INTERVAL_BY_SEC = Object.fromEntries(INTERVALS.map(i => [i.sec, i.id]));
export const INTERVAL_BY_ID = Object.fromEntries(INTERVALS.map(i => [i.id, i]));

// Метаданные бирж (metastock — локальный CSV-экспорт MetaStock).
// Источники MetaScalp вида 'metascalp:{connectionId}' в список не входят:
// строятся в UI из подключений запущенного терминала (bootstrap metascalpConns).
export const EXCHANGES = [
  { id: 'binance', name: 'Binance' },
  { id: 'bybit', name: 'Bybit' },
  { id: 'okx', name: 'OKX' },
  { id: 'gate', name: 'Gate.io' },
  { id: 'kucoin', name: 'KuCoin' },
  { id: 'mexc', name: 'MEXC' },
  { id: 'bitget', name: 'Bitget' },
  { id: 'metastock', name: 'MetaStock' }
];

export const MARKETS = [
  { id: 'spot', name: 'Спот' },
  { id: 'futures', name: 'Фьючерсы' }
];

/** Выбрать базовый таймфрейм биржи (делимый на цель, самый крупный) */
export function pickBaseInterval(nativeList, targetSec) {
  const cands = nativeList.filter(b => b <= targetSec && targetSec % b === 0);
  if (!cands.length) return null;
  return Math.max(...cands);
}
