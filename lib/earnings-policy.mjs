// The exchange calendar is supplied with each run; weekends and market holidays
// never count toward the selected lead time.
export function earningsDaysBefore(definition) {
  const days = definition.earningsDaysBefore ?? 0;
  if (!Number.isInteger(days) || days < 0 || days > 5) throw new Error('Choose earnings avoidance Off or 1–5 trading days.');
  return days;
}
export function earningsCalendarEntryBlock(status) {
  return status === 'stale'
    ? 'Scheduled Intrinziq earnings refresh overdue; new entries blocked.'
    : 'Earnings calendar unavailable or incomplete; new entries blocked.';
}
export function earningsGuard(definition, inputs) {
  const days = earningsDaysBefore(definition);
  if (!days) return {blocked: () => null, entryReason: () => null};
  if (!inputs || !Array.isArray(inputs.events) || !Array.isArray(inputs.tradingDays)) throw new Error('Earnings avoidance requires saved earnings and exchange calendar inputs.');
  const sessions = [...new Set(inputs.tradingDays)].sort();
  const windows = new Map(), sectorWindows = new Map();
  const sectors = definition.closeSameSectorForEarnings === true ? inputs.sectors : undefined;
  for (const event of inputs.events) {
    if (event.eventStatus === 'cancelled') continue;
    const previous = sessions.filter(day => day < event.eventDate);
    if (previous.length < days) throw new Error('Exchange calendar does not cover the earnings lead time.');
    const list = windows.get(event.ticker) ?? [];
    const window = {...event, startsOn: previous.at(-days)};
    list.push(window);
    windows.set(event.ticker, list);
    const sector = sectors?.[event.ticker];
    if (sector) {
      const peers = sectorWindows.get(sector) ?? [];
      peers.push(window);
      sectorWindows.set(sector, peers);
    }
  }
  const blocked = (symbol, date) => {
    const day = date.slice(0, 10);
    const active = event => event.startsOn <= day && event.eventDate >= day;
    return windows.get(symbol)?.find(active) ?? sectorWindows.get(sectors?.[symbol])?.find(active) ?? null;
  };
  return {blocked, entryReason: (symbol, date) => {
    if (inputs.status !== 'available' || date.slice(0, 10) < inputs.from || date.slice(0, 10) > inputs.to) return earningsCalendarEntryBlock(inputs.status);
    const event = blocked(symbol, date);
    if (event) {
      const source = event.ticker === symbol ? 'Earnings' : `${event.ticker} earnings (same sector)`;
      return `${source} ${event.eventDate}: ${days}-trading-day avoidance window starts ${event.startsOn}.`;
    }
    return sectors === null ? 'Intrinziq sector data unavailable; new entries blocked.' : null;
  }};
}
