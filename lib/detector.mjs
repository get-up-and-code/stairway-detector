import { isSupportedSymbol } from './symbols.mjs';
export const defaults = { reversal: 2, reversalMode: 'percent', atrPeriod: 14, atrMultiplier: 2, peakSource: 'wick', reversalConfirmation: 'close', minSwingBars: 0, minHigherHighPct: 0, minHigherLowPct: 0, entryBuffer: 0.1, stopBuffer: 0.1 };

// Wilder RMA, seeded with the mean of the first period true ranges.
// Every loaded candle participates, including extended hours and overnight gaps.
export function calculateAtr(bars, period) {
  const values = [];
  let sum = 0, previous = null;
  for (let i = 0; i < bars.length; i++) {
    const bar = bars[i];
    const range = i === 0 ? bar.high - bar.low : Math.max(bar.high - bar.low, Math.abs(bar.high - bars[i - 1].close), Math.abs(bar.low - bars[i - 1].close));
    if (i < period) sum += range;
    if (i === period - 1) previous = sum / period;
    else if (i >= period) previous = (previous * (period - 1) + range) / period;
    values.push(previous);
  }
  return values;
}

export function isHigherStep(price, previous, minimumPct = 0) {
  return price > previous && (price - previous) / previous * 100 + 1e-10 >= minimumPct;
}

function legExtreme(bars, from, through, field) {
  let extreme = { index: from, price: field === 'body' ? Math.max(bars[from].open, bars[from].close) : bars[from][field] };
  for (let index = from + 1; index <= through; index++) {
    const price = field === 'body' ? Math.max(bars[index].open, bars[index].close) : bars[index][field];
    if (field === 'low' ? price < extreme.price : price > extreme.price) extreme = { index, price };
  }
  return extreme;
}

// FMP wall-clock timestamps are interpreted in America/New_York, without relying
// on the browser/server timezone. Offset-bearing imports are converted to ET.
export function marketTime(value) {
  const raw = String(value);
  if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2})?$/.test(raw)) return raw.replace('T', ' ').slice(0, 16);
  const date = new Date(raw);
  if (!Number.isFinite(date.getTime())) throw new Error('Invalid candle timestamp.');
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(date).map(p => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
}

export function normalizeBars(rows, symbol = 'TSLA', { minBars = 5 } = {}) {
  if (!isSupportedSymbol(symbol)) throw new Error('Choose a symbol from the supported watchlist.');
  if (!Array.isArray(rows) || rows.length < minBars || rows.length > 50000) throw new Error(`Supply ${minBars}–50,000 hourly OHLC candles.`);
  const bars = rows.map(row => {
    if (row.symbol && row.symbol !== symbol) throw new Error(`Candle symbol does not match selected ${symbol}.`);
    const date = marketTime(row.date ?? row.timestamp ?? row.time);
    const values = ['open', 'high', 'low', 'close'].map(key => Number(row[key]));
    if (values.some(x => !Number.isFinite(x) || x <= 0) || values[1] < Math.max(values[0], values[2], values[3]) || values[2] > Math.min(values[0], values[1], values[3])) throw new Error(`Invalid OHLC values at ${date}.`);
    // Also validate wall-clock date strings rather than accepting impossible dates.
    const [day, clock] = date.split(' ');
    if (!clock || new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) !== day || Number(clock.slice(0, 2)) > 23 || Number(clock.slice(3, 5)) > 59) throw new Error('Invalid candle timestamp.');
    const volume = row.volume == null || row.volume === '' ? 0 : Number(row.volume);
    if (!Number.isFinite(volume) || volume < 0) throw new Error(`Invalid volume at ${date}.`);
    return { date, open: values[0], high: values[1], low: values[2], close: values[3], volume };
  }).sort((a, b) => a.date.localeCompare(b.date));
  if (bars.some((bar, i) => i && bar.date === bars[i - 1].date)) throw new Error('Duplicate candle timestamps.');
  return bars;
}

export function parseImport(text, symbol = 'TSLA') {
  if (text.trim().startsWith('[') || text.trim().startsWith('{')) {
    const data = JSON.parse(text);
    if (data.symbol && data.symbol !== symbol) throw new Error(`File symbol does not match selected ${symbol}.`);
    return normalizeBars(data.bars ?? data, symbol);
  }
  const lines = text.trim().split(/\r?\n/);
  const header = lines.shift().split(',').map(x => x.trim().toLowerCase().replace(/^"|"$/g, ''));
  return normalizeBars(lines.filter(Boolean).map(line => Object.fromEntries(line.split(',').map((x, i) => [header[i], x.trim().replace(/^"|"$/g, '')]))), symbol);
}

export function session(date) {
  const clock = date.slice(11, 16);
  return clock >= '09:30' && clock < '16:00' ? 'Regular' : 'Extended';
}

export function detect(bars, options = defaults) {
  const config = { ...defaults, ...options };
  if (!['percent', 'atr'].includes(config.reversalMode) || !Number.isInteger(config.atrPeriod) || config.atrPeriod < 2 || config.atrPeriod > 200 || !Number.isFinite(config.atrMultiplier) || config.atrMultiplier < 0.1 || config.atrMultiplier > 20) throw new Error('Invalid ATR reversal settings.');
  if (!['wick', 'body'].includes(config.peakSource) || !['close', 'wick'].includes(config.reversalConfirmation)) throw new Error('Invalid peak source or reversal confirmation.');
  if (!Number.isFinite(config.reversal) || config.reversal < 0.1 || config.reversal > 20 || !Number.isFinite(config.entryBuffer) || config.entryBuffer <= 0 || config.entryBuffer > 20 || !Number.isFinite(config.stopBuffer) || config.stopBuffer <= 0 || config.stopBuffer > 20) throw new Error('Invalid detector settings.');
  if (!Number.isInteger(config.minSwingBars) || config.minSwingBars < 0 || config.minSwingBars > 1000 || [config.minHigherHighPct, config.minHigherLowPct].some(value => !Number.isFinite(value) || value < 0 || value > 20)) throw new Error('Invalid swing width or step height settings.');
  const pivots = [], setups = [], events = [];
  const atr = config.reversalMode === 'atr' ? calculateAtr(bars, config.atrPeriod) : null;
  let legAtr = null, lockedAt = null;
  const result = () => config.reversalMode === 'atr' ? { pivots, setups, events, reversalState: { atr: atr.at(-1) ?? null, legAtr, lockedAt, distance: legAtr == null ? null : legAtr * config.atrMultiplier, percent: legAtr == null ? null : legAtr * config.atrMultiplier / extreme.price * 100, direction } } : { pivots, setups, events };
  if (!bars.length) return config.reversalMode === 'atr' ? { pivots, setups, events, reversalState: { atr: null, legAtr: null, lockedAt: null, distance: null, percent: null, direction: 'up' } } : { pivots, setups, events };
  const highField = config.peakSource === 'body' ? 'body' : 'high';
  const peakPrice = bar => highField === 'body' ? Math.max(bar.open, bar.close) : bar.high;
  let direction = 'up', extreme = { index: 0, price: peakPrice(bars[0]) };
  let initialLow = { index: 0, price: bars[0].low };
  const addEvent = (setup, index, kind, detail) => events.push({ setupId: setup.id, index, kind, detail, date: bars[index].date });
  for (let i = 1; i < bars.length; i++) {
    const bar = bars[i];
    if (atr && (legAtr == null || legAtr === 0) && atr[i] != null) { legAtr = atr[i]; lockedAt = i; }
    const distance = atr ? (legAtr == null ? Infinity : legAtr * config.atrMultiplier) : extreme.price * config.reversal / 100;
    const atrReady = !atr || (legAtr > 0 && i > lockedAt);
    for (const setup of setups) {
      if (setup.status !== 'Armed' || i <= setup.armedAt) continue;
      setup.developingLow = Math.min(setup.developingLow, bar.low);
      const broken = bar.low <= setup.hl1.price;
      const touched = bar.high >= setup.entry;
      if (broken && touched) {
        setup.status = 'Ambiguous'; setup.resolvedAt = i;
        addEvent(setup, i, 'Ambiguous', 'Entry and HL1 touched in one candle; intrabar order is unknown.');
      } else if (broken) {
        setup.status = 'Cancelled'; setup.resolvedAt = i;
        addEvent(setup, i, 'Cancelled', 'HL1 wick violated before entry.');
      } else if (touched) {
        setup.status = 'Triggered'; setup.resolvedAt = i;
        setup.triggerPrice = Math.max(bar.open, setup.entry);
        addEvent(setup, i, 'Triggered', `${session(bar.date)} session price touch${bar.open > setup.entry ? ' · gap above trigger' : ''}. This is not an order fill.`);
      }
    }
    let pivot;
    if (direction === 'up') {
      if (peakPrice(bar) > extreme.price) extreme = { index: i, price: peakPrice(bar) };
      if (!pivots.length && bar.low < initialLow.price) initialLow = { index: i, price: bar.low };
      // Both modes wait for a later, completed candle; never confirm on the peak candle.
      const downDistance = atr ? distance : extreme.price * config.reversal / 100;
      if (atrReady && i > extreme.index && (config.reversalConfirmation === 'wick' ? bar.low : bar.close) <= (atr ? extreme.price - downDistance : extreme.price * (1 - config.reversal / 100))) {
        if (!pivots.length) pivots.push({ ...initialLow, type: 'low', confirmedAt: i });
        pivot = { ...extreme, type: 'high', confirmedAt: i };
        // The opposite leg began after the peak, not at this later close.
        // Retain already-observed wicks while waiting for confirmation.
        // Exclude the peak candle itself because its intrabar order is unknown.
        direction = 'down'; extreme = legExtreme(bars, pivot.index + 1, i, 'low');
      }
    } else {
      if (bar.low < extreme.price) extreme = { index: i, price: bar.low };
      const upDistance = atr ? distance : extreme.price * config.reversal / 100;
      if (atrReady && i > extreme.index && (config.reversalConfirmation === 'wick' ? bar.high : bar.close) >= (atr ? extreme.price + upDistance : extreme.price * (1 + config.reversal / 100))) {
        pivot = { ...extreme, type: 'low', confirmedAt: i };
        direction = 'up'; extreme = legExtreme(bars, pivot.index + 1, i, highField);
      }
    }
    if (!pivot) continue;
    if (atr) {
      pivot.reversalDistance = distance;
      pivot.reversalAtr = legAtr;
      // This completed confirmation candle seeds the next leg, never this pivot.
      legAtr = atr[i]; lockedAt = i;
    }
    pivots.push(pivot);
    if (pivot.type !== 'high' || pivots.length < 4) continue;
    const [l0, h1, hl1, h2] = pivots.slice(-4);
    if (l0.index >= h1.index || hl1.price <= l0.price || h2.price <= h1.price || hl1.price >= h1.price) continue;
    // Width qualifies a complete candidate rather than blocking a reversal.
    // Blocking a narrow extreme can deadlock the leg until a new record extreme.
    if ([h1.index - l0.index, hl1.index - h1.index, h2.index - hl1.index].some(width => width < config.minSwingBars)) continue;
    if (!isHigherStep(h2.price, h1.price, config.minHigherHighPct) || !isHigherStep(hl1.price, l0.price, config.minHigherLowPct)) continue;
    // A candidate can already be invalid by the H2 confirmation candle.
    if (bars.slice(h2.index + 1, i + 1).some(x => x.low <= hl1.price)) continue;
    const setup = { id: setups.length + 1, l0, h1, hl1, h2, armedAt: i, status: 'Armed', entry: Math.round((h2.price + config.entryBuffer) * 100) / 100, stop: Math.round((hl1.price - config.stopBuffer) * 100) / 100, developingLow: Math.min(...bars.slice(h2.index + 1, i + 1).map(x => x.low)) };
    setups.push(setup);
    addEvent(setup, i, 'Armed', 'H1 → HL1 → H2 confirmed; HL2 is developing. Trigger becomes observable from the next candle.');
  }
  return result();
}
