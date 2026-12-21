// Утилиты сервера: HTTP-запросы с таймаутом, кэш, форматирование

export async function fetchJson(url, { timeout = 8000, headers = {} } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': 'crypto-screener/1.0', Accept: 'application/json', ...headers }
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

export function num(v) {
  const n = typeof v === 'string' ? parseFloat(v) : v;
  return Number.isFinite(n) ? n : null;
}

/** Простой TTL-кэш с дедупликацией запросов */
export class TtlCache {
  constructor(ttlMs) {
    this.ttl = ttlMs;
    this.map = new Map(); // key -> {ts, value, inflight?}
  }
  get(key) {
    const e = this.map.get(key);
    if (e && Date.now() - e.ts < this.ttl) return e.value;
    return undefined;
  }
  set(key, value) {
    this.map.set(key, { ts: Date.now(), value });
  }
  async getOrCompute(key, fn) {
    const hit = this.get(key);
    if (hit !== undefined) return hit;
    const e = this.map.get(key);
    if (e && e.inflight) return e.inflight;
    const inflight = (async () => {
      try {
        const value = await fn();
        this.set(key, value);
        return value;
      } finally {
        const cur = this.map.get(key);
        if (cur) cur.inflight = null;
      }
    })();
    // во время пересчёта сохраняем старое значение (stale-while-revalidate):
    // читатели могут отдать устаревшее, но живое, пока идёт фоновое обновление
    this.map.set(key, { ts: e ? e.ts : 0, value: e ? e.value : undefined, inflight });
    return inflight;
  }
  clear() {
    this.map.clear();
  }
}

/** Проверка доступности бирж при старте (решает live/demo режим) */
export async function probeLive() {
  const probes = [
    'https://api.binance.com/api/v3/time',
    'https://api.bybit.com/v5/market/time',
    'https://www.okx.com/api/v5/public/time'
  ];
  const results = await Promise.allSettled(
    probes.map(u => fetchJson(u, { timeout: 4000 }))
  );
  return results.some(r => r.status === 'fulfilled');
}
