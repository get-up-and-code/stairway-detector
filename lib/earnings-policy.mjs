// The exchange calendar is supplied with each run; weekends and market holidays
// never count toward the selected lead time.
export function earningsDaysBefore(definition) {
  const days = definition.earningsDaysBefore ?? 0;
  if (!Number.isInteger(days) || days < 0 || days > 5) throw new Error('Choose earnings avoidance Off or 1–5 trading days.');
  return days;
}
export function earningsGuard(definition, inputs) {
  const days = earningsDaysBefore(definition);
  if (!days) return {blocked: () => null, entryReason: () => null};
  if (!inputs || !Array.isArray(inputs.events) || !Array.isArray(inputs.tradingDays)) throw new Error('Earnings avoidance requires saved earnings and exchange calendar inputs.');
  const sessions = [...new Set(inputs.tradingDays)].sort(), windows = new Map();
  for (const event of inputs.events) {
    if (event.eventStatus === 'cancelled') continue;
    const previous = sessions.filter(day => day < event.eventDate);
    if (previous.length < days) throw new Error('Exchange calendar does not cover the earnings lead time.');
    const list = windows.get(event.ticker) ?? [];
    list.push({...event, startsOn: previous.at(-days)});
    windows.set(event.ticker, list);
  }
  const blocked = (symbol, date) => (windows.get(symbol) ?? []).find(event => event.startsOn <= date.slice(0, 10) && event.eventDate >= date.slice(0, 10)) ?? null;
  return {blocked, entryReason: (symbol, date) => {
    if (inputs.status !== 'available' || date.slice(0, 10) < inputs.from || date.slice(0, 10) > inputs.to) return 'Earnings calendar unavailable, stale or incomplete; new entries blocked.';
    const event = blocked(symbol, date);
    return event ? `Earnings ${event.eventDate}: ${days}-trading-day avoidance window starts ${event.startsOn}.` : null;
  }};
}
