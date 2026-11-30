import { normalizeBars, marketTime } from './detector.mjs';
import { isSupportedSymbol } from './symbols.mjs';
import { daysBetween, nextDay } from './candle-cache.mjs';

export class MarketDataError extends Error {
  constructor(message, status = 502) { super(message); this.status = status; }
}
export function validateRange(symbol, from, to) {
  if (!isSupportedSymbol(symbol)) throw new MarketDataError('Choose a symbol from the supported watchlist.', 400);
  const valid = value => /^\d{4}-\d{2}-\d{2}$/.test(value ?? '') && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
  if (!valid(from) || !valid(to) || from > to || Date.parse(to) - Date.parse(from) > 5 * 366 * 86400000) throw new MarketDataError('Choose a valid date range of up to five years.', 400);
}
export function missingWindows(from, to, covered, refresh = false) {
  const windows = [];
  for (const day of daysBetween(from, to)) {
    if (!refresh && covered.has(day)) continue;
    const last = windows.at(-1);
    if (last && nextDay(last.to) === day && Date.parse(day) - Date.parse(last.from) < 90 * 86400000) last.to = day;
    else windows.push({ from: day, to: day });
  }
  return windows;
}
const queues = new Map();
export async function loadMarketData({ cache, symbol, from, to, refresh = false, key, fetcher = fetch, now = new Date() }) {
  validateRange(symbol, from, to);
  const previous = queues.get(symbol) ?? Promise.resolve();
  const task = previous.catch(() => {}).then(async () => {
    const nowET = marketTime(now.toISOString()), today = nowET.slice(0, 10);
    if (from > today) throw new MarketDataError('Choose a start date on or before today.', 400);
    const through = to > today ? today : to;
    const windows = missingWindows(from, through, await cache.coverage(symbol, from, through), refresh);
    if (windows.length && !key) throw new MarketDataError('This range needs FMP data. Add FMP_API_KEY to .env.local and restart the server, or load an already cached range.', 503);
    let downloaded = 0;
    for (const window of windows) {
      const url = new URL('https://financialmodelingprep.com/stable/historical-chart/1hour');
      url.search = new URLSearchParams({ symbol, from: window.from, to: window.to, extended: 'true', apikey: key }).toString();
      let response;
      try { response = await fetcher(url, { cache: 'no-store', signal: AbortSignal.timeout(15000) }); }
      catch { throw new MarketDataError('Unable to reach FMP. Completed earlier chunks are saved; retry to resume.'); }
      if (!response.ok) throw new MarketDataError(`FMP returned HTTP ${response.status}. Saved history is retained; check your intraday plan access.`);
      let rows;
      try { rows = await response.json(); } catch { throw new MarketDataError('FMP returned unreadable data. Saved history is retained.'); }
      if (!Array.isArray(rows)) throw new MarketDataError('FMP did not return candle data. Check your API subscription.');
      if (rows.length >= 5000) throw new MarketDataError('FMP record limit reached. This chunk was not cached; try a narrower range.');
      let bars;
      try { bars = rows.length ? normalizeBars(rows, symbol, { minBars: 1 }) : []; }
      catch { throw new MarketDataError('FMP returned invalid candles. This chunk was not cached.'); }
      if (bars.some(bar => bar.date.slice(0, 10) < window.from || bar.date.slice(0, 10) > window.to)) throw new MarketDataError('FMP returned candles outside the requested range. This chunk was not cached.');
      const wallNow = Date.parse(`${nowET.replace(' ', 'T')}:00Z`);
      bars = bars.filter(bar => Date.parse(`${bar.date.replace(' ', 'T')}:00Z`) + 3600000 <= wallNow);
      await cache.save(symbol, window.from, window.to, bars, today, now.toISOString());
      downloaded += bars.length;
    }
    const bars = await cache.read(symbol, from, through);
    if (!bars.length) throw new MarketDataError('No completed candles available in this range. The provider may have no history for it.', 404);
    return { symbol, bars, source: cache.db?.kind==='postgres'?(windows.length?'FMP + saved cache':'Saved candle cache'):(windows.length?'FMP + local cache':'Local candle cache'), fetchedAt: now.toISOString(), truncated: false, cache: { providerRequests: windows.length, downloadedCandles: downloaded, servedCandles: bars.length, refreshed: refresh, through } };
  });
  queues.set(symbol, task);
  try { return await task; } finally { if (queues.get(symbol) === task) queues.delete(symbol); }
}
