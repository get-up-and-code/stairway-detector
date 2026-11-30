import {getPostgres} from './postgres.mjs';

const validDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value ?? '') && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
// Match Intrinziq's snapshot semantics: a newer covering refresh can remove or move an event.
// Looking up only the newest row for a ticker would resurrect withdrawn announcements.
export function selectCalendarSnapshot(refreshes, entries) {
  const ordered = [...refreshes].sort((a,b) => Date.parse(b.observedAt) - Date.parse(a.observedAt) || String(b.id).localeCompare(String(a.id)));
  const selected = new Map();
  for (const event of entries) {
    const governing = ordered.find(refresh => refresh.windowStart <= event.eventDate && refresh.windowEnd >= event.eventDate);
    if (governing?.id !== event.refreshId || event.eventStatus === 'cancelled') continue;
    const key = `${event.ticker}|${event.eventDate}`;
    if (!selected.has(key)) selected.set(key, {...event, observedAt: governing.observedAt, knowledgeMode: 'point_in_time'});
  }
  return [...selected.values()].sort((a,b) => a.eventDate.localeCompare(b.eventDate) || a.ticker.localeCompare(b.ticker));
}
export async function loadSharedEarnings({symbols, from, to, asOf = new Date()}, sql = getPostgres()) {
  const tickers = Array.isArray(symbols) ? [...new Set(symbols.map(s => String(s).trim().toUpperCase()))] : [];
  if (!tickers.length || tickers.length > 100 || tickers.some(s => !/^[A-Z][A-Z0-9.-]{0,15}$/.test(s)) || !validDate(from) || !validDate(to) || from > to || !Number.isFinite(new Date(asOf).getTime())) throw new Error('Invalid earnings-calendar request.');
  const observedAt = new Date(asOf).toISOString();
  const refreshes = await sql.unsafe(`SELECT id, window_start::text AS "windowStart", window_end::text AS "windowEnd", observed_at AS "observedAt"
    FROM public.earnings_calendar_refreshes WHERE status = 'succeeded' AND window_start <= $2::date
    AND window_end >= $1::date AND observed_at <= $3::timestamptz ORDER BY observed_at DESC, id DESC LIMIT 1000`, [from, to, observedAt]);
  if (!refreshes.length) return {status: 'unavailable', events: [], coverage: {from, to, fullCoverage: false}, observedAt: null};
  const entries = await sql.unsafe(`SELECT id, ticker, event_date::text AS "eventDate", event_session AS "eventSession", event_status AS "eventStatus", refresh_id AS "refreshId"
    FROM public.earnings_calendar_entries WHERE refresh_id = ANY($1::uuid[]) AND ticker = ANY($2::text[])
    AND event_date >= $3::date AND event_date <= $4::date`, [refreshes.map(r => r.id), tickers, from, to]);
  // Historical requests can span several successful calendar windows.
  let cursor=from;
  for(const refresh of [...refreshes].sort((a,b)=>a.windowStart.localeCompare(b.windowStart))){
    if(refresh.windowStart>cursor)break;
    if(refresh.windowEnd>=cursor)cursor=new Date(Date.parse(refresh.windowEnd+'T12:00:00Z')+86400000).toISOString().slice(0,10);
    if(cursor>to)break;
  }
  const fullCoverage = cursor>to;
  const stale = Date.parse(observedAt) - new Date(refreshes[0].observedAt).getTime() > 36 * 3600000;
  return {status: stale ? 'stale' : fullCoverage ? 'available' : 'degraded', events: selectCalendarSnapshot(refreshes, entries),
    coverage: {from, to, fullCoverage}, observedAt: refreshes[0].observedAt};
}
