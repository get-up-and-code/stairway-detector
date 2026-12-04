import { stopLocksInProfit } from './profit-gated-stop.mjs';
import { session, isHigherStep } from './detector.mjs';

export const backtestDefaults = {
  startingCapital: 1000, allocationPct: 100, commissionBps: 0, slippageBps: 0,
  limitBuffer: 0.25, entrySession: 'regular', stopMode: 'trailing',
  reentryAtClose: false, overnightAtClose: false,
  startDate: '', endDate: '',
};

export function backtest(bars, detection, options = {}, stopBuffer = 0.1, minHigherLowPct = 0) {
  const config = { ...backtestDefaults, ...options };
  if (config.profitGatedTrailing !== undefined && typeof config.profitGatedTrailing !== 'boolean') throw new Error('Invalid profit-gated trailing setting.');
  if (typeof config.reentryAtClose !== 'boolean' || typeof config.overnightAtClose !== 'boolean') throw new Error('Invalid candle-close entry options.');
  for (const [key, min, max] of [['startingCapital', 1, 1e9], ['allocationPct', 1, 100], ['commissionBps', 0, 1000], ['slippageBps', 0, 1000], ['limitBuffer', 0, 100]]) {
    if (!Number.isFinite(config[key]) || config[key] < min || config[key] > max) throw new Error(`Invalid ${key} setting.`);
  }
  if (!['regular', 'all'].includes(config.entrySession) || !['trailing', 'fixed', 'structure'].includes(config.stopMode) || !Number.isFinite(stopBuffer) || stopBuffer <= 0) throw new Error('Invalid execution settings.');
  if (!Number.isFinite(minHigherLowPct) || minHigherLowPct < 0 || minHigherLowPct > 20) throw new Error('Invalid minimum higher-low distance.');
  for (const key of ['startDate', 'endDate']) {
    const value = config[key];
    if (value && (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value)) throw new Error('Invalid backtest date range.');
  }
  if (config.startDate && config.endDate && config.startDate > config.endDate) throw new Error('Backtest start must be on or before the end.');
  const trades = [], decisions = [], equity = [];
  const byIndex = new Map(), pivotsByConfirmation = new Map(), pending = new Map();
  for (const setup of detection.setups) {
    if (!['Triggered', 'Ambiguous'].includes(setup.status)) continue;
    const group = byIndex.get(setup.resolvedAt) ?? [];
    group.push(setup); byIndex.set(setup.resolvedAt, group);
  }
  for (const pivot of detection.pivots) {
    if (pivot.type !== 'low') continue;
    const group = pivotsByConfirmation.get(pivot.confirmedAt) ?? [];
    group.push(pivot); pivotsByConfirmation.set(pivot.confirmedAt, group);
  }
  const fee = config.commissionBps / 10000, slip = config.slippageBps / 10000;
  let cash = config.startingCapital, position = null, realized = 0, peak = cash, maxDrawdown = 0;
  function record(setup, index, action, reason) {
    decisions.push({ setupId: setup.id, index, date: bars[index].date, action, reason });
  }
  function exit(index, price, reason) {
    const trade = position;
    if (session(bars[index].date) !== 'Regular') trade.flags.push('Extended-hours stop fill assumed');
    const exitPrice = Math.max(0, price * (1 - slip));
    const exitFee = exitPrice * trade.quantity * fee;
    const pnl = (exitPrice - trade.entryPrice) * trade.quantity - trade.entryFee - exitFee;
    Object.assign(trade, { status: 'Closed', exitIndex: index, exitDate: bars[index].date, exitPrice, exitFee, pnl, returnPct: pnl / (trade.entryPrice * trade.quantity + trade.entryFee) * 100, rMultiple: pnl / trade.initialRisk, exitReason: reason });
    cash += exitPrice * trade.quantity - exitFee;
    realized += pnl;
    position = null;
  }
  for (let i = 0; i < bars.length; i++) {
    const bar = bars[i], day = bar.date.slice(0, 10);
    if ((config.startDate && day < config.startDate) || (config.endDate && day > config.endDate)) continue;
    const occupiedAtOpen = Boolean(position);
    if (position && bar.low <= position.currentStop) {
      const structureBreak = config.stopMode === 'structure' && position.currentStop > position.initialStop;
      exit(i, Math.min(bar.open, position.currentStop), structureBreak ? (bar.open < position.currentStop ? 'Gap through structure stop' : 'Structure break') : bar.open < position.currentStop ? 'Gap through stop' : position.currentStop > position.initialStop ? 'Trailing stop' : 'Initial stop');
    }
    const weekday = new Date(`${day}T12:00:00Z`).getUTCDay();
    const regular = session(bar.date) === 'Regular' && weekday !== 0 && weekday !== 6;
    const delayed = [];
    for (const [id, setup] of pending) {
      if (bar.low <= setup.hl1.price) {
        record(setup, i, 'Skipped', 'Overnight catch-up invalidated: HL1 touched before entry'); pending.delete(id);
      } else if (regular) { delayed.push(setup); pending.delete(id); }
    }
    const delayedIds = new Set(delayed.map(s => s.id));
    const candidates = [...delayed, ...(byIndex.get(i) ?? [])].sort((a, b) => Number(delayedIds.has(a.id)) - Number(delayedIds.has(b.id)) || a.armedAt - b.armedAt || a.id - b.id);
    let takenThisBar = false;
    for (const setup of candidates) {
      const catchUp = delayedIds.has(setup.id);
      const reentry = occupiedAtOpen && !position && config.reentryAtClose;
      const atClose = catchUp || reentry;
      if ((occupiedAtOpen && !reentry) || takenThisBar || position) {
        record(setup, i, 'Skipped', occupiedAtOpen ? 'Position active at candle open; no same-candle re-entry' : 'Same-candle collision; oldest armed eligible setup taken');
        continue;
      }
      if (bar.open <= setup.hl1.price) { record(setup, i, 'Skipped', 'HL1 already violated at candle open'); continue; }
      if (!atClose && setup.status === 'Ambiguous' && bar.open < setup.entry && bar.low > setup.stop) {
        record(setup, i, 'Skipped', 'Unknown entry / HL1 ordering without a stop touch; no fill assumed'); continue;
      }
      if (config.entrySession === 'regular' && !regular) {
        if (config.overnightAtClose && bar.low > setup.hl1.price) {
          pending.set(setup.id, setup); record(setup, i, 'Deferred', 'Outside regular hours; waiting for first regular candle close'); continue;
        }
        record(setup, i, 'Skipped', 'Trigger outside regular entry hours; no delayed entry'); continue;
      }
      if (atClose && (bar.close < setup.entry || bar.low <= setup.hl1.price)) {
        record(setup, i, 'Skipped', 'Candle-close entry requires close at/above trigger and intact HL1 throughout candle'); continue;
      }
      const limit = setup.entry + config.limitBuffer;
      const entryPrice = (atClose ? bar.close : Math.max(bar.open, setup.entry)) * (1 + slip);
      if (!atClose && entryPrice > limit + 1e-9) { record(setup, i, 'Unfilled', 'Opening price / entry slippage exceeds stop-limit ceiling; no retracement fill assumed'); continue; }
      const budget = cash * config.allocationPct / 100;
      const quantity = budget / (entryPrice * (1 + fee));
      if (quantity <= 0 || setup.stop >= entryPrice) { record(setup, i, 'Skipped', 'Insufficient cash or invalid initial risk'); continue; }
      const entryFee = entryPrice * quantity * fee;
      position = {
        id: trades.length + 1, setupId: setup.id, status: 'Open', entryIndex: i, entryDate: bar.date,
        entryPrice, quantity, entryFee, initialStop: setup.stop, currentStop: setup.stop,
        initialRisk: (entryPrice - setup.stop) * quantity, higherLows: [{ ...setup.hl1 }],
        stopHistory: [{ index: i, price: setup.stop, reason: 'Initial HL1 stop' }],
        flags: atClose ? [catchUp ? 'Overnight catch-up at regular candle close; market fill assumed' : 'Re-entry at exit candle close; market fill assumed'] : setup.status === 'Ambiguous' && bar.open < setup.entry ? ['Entry / HL1 order unknown; entry-first assumption'] : [],
        entryTiming: atClose ? 'close' : 'trigger',
      };
      for (const pivot of detection.pivots) {
        const last = position.higherLows.at(-1);
        if (pivot.type === 'low' && pivot.confirmedAt < i && pivot.index > last.index && isHigherStep(pivot.price, last.price, minHigherLowPct)) position.higherLows.push({ ...pivot });
      }
      cash -= entryPrice * quantity + entryFee;
      trades.push(position); takenThisBar = true;
      record(setup, i, 'Taken', atClose ? (catchUp ? 'Overnight catch-up at first regular candle close' : 'Re-entry at candle close after prior position exited') : candidates.length > 1 ? 'First eligible trigger while flat; oldest armed breaks same-candle ties' : 'First eligible trigger while flat');
      if (!atClose && bar.low <= position.currentStop) {
        // The open can establish entry before the low. Otherwise assume the
        // stop followed the entry, the adverse ordering for this long trade.
        if (bar.open < setup.entry) position.flags.push('Entry / stop order unknown; adverse same-candle stop assumed');
        exit(i, position.currentStop, 'Entry candle stop');
      }
    }
    if (position && config.stopMode !== 'fixed') {
      for (const pivot of pivotsByConfirmation.get(i) ?? []) {
        const lastLow = position.higherLows.at(-1);
        if (pivot.index > lastLow.index && isHigherStep(pivot.price, lastLow.price, minHigherLowPct)) {
          position.higherLows.push({ ...pivot });
        }
      }
      if (position.higherLows.length >= (config.stopMode === 'structure' ? 1 : 2)) {
        const anchor = position.higherLows.at(config.stopMode === 'structure' ? -1 : -2);
        const nextStop = Math.round((anchor.price - stopBuffer) * 100) / 100;
        if (nextStop > position.currentStop && (!config.profitGatedTrailing || stopLocksInProfit(nextStop, position, fee, slip))) {
          // Confirmations happen at this close; only the next candle can
          // execute the newly raised stop. The stop can never move down.
          position.currentStop = nextStop;
          position.stopHistory.push({ index: i + 1, price: nextStop, reason: config.stopMode === 'structure' ? 'Most recent confirmed higher low · structure break' : 'Second-most-recent confirmed higher low', confirmedAt: i, pivotIndex: anchor.index });
        }
      }
    }
    const unrealized = position ? (bar.close - position.entryPrice) * position.quantity - position.entryFee : 0;
    const value = cash + (position ? position.quantity * bar.close : 0);
    peak = Math.max(peak, value);
    maxDrawdown = Math.max(maxDrawdown, (peak - value) / peak * 100);
    equity.push({ index: i, date: bar.date, value, realized, unrealized });
  }
  const closed = trades.filter(t => t.status === 'Closed');
  const wins = closed.filter(t => t.pnl > 1e-8).length, losses = closed.filter(t => t.pnl < -1e-8).length;
  const grossProfit = closed.reduce((n, t) => n + Math.max(0, t.pnl), 0);
  const grossLoss = closed.reduce((n, t) => n + Math.max(0, -t.pnl), 0);
  if (position && equity.length) {
    position.unrealizedPnl = equity.at(-1).unrealized;
    position.markPrice = bars[equity.at(-1).index].close;
  }
  return {
    config, trades, decisions, equity, openTrade: position,
    stats: { closedTrades: closed.length, wins, losses, breakeven: closed.length - wins - losses, winRate: closed.length ? wins / closed.length * 100 : null,
      realizedPnl: realized, unrealizedPnl: equity.at(-1)?.unrealized ?? 0, endingEquity: equity.at(-1)?.value ?? config.startingCapital,
      totalReturnPct: ((equity.at(-1)?.value ?? config.startingCapital) / config.startingCapital - 1) * 100,
      maxDrawdown, profitFactor: grossLoss ? grossProfit / grossLoss : null, grossProfit, grossLoss,
      skipped: decisions.filter(d => !['Taken', 'Deferred'].includes(d.action)).length, flaggedTrades: trades.filter(t => t.flags.length).length },
  };
}
