import {earningsCalendarEntryBlock,earningsGuard} from './earnings-policy.mjs';
import {loadEarningsInputs} from './storage/earnings-inputs.mjs';
import { withStorage } from "./storage/runtime.mjs";
import { AlpacaPaper, PaperError, freshQuote, quantityString, terminalOrder } from './alpaca-paper.mjs';
import { paperStore as PaperStore } from './storage/runtime.mjs';
import { stopLocksInProfit } from './profit-gated-stop.mjs';
import { detect, isHigherStep, marketTime, session } from './detector.mjs';
import { loadMarketData } from './market-data.mjs';
const signalAgeLimit=store=>store.db.kind==='postgres'?180000:120000;
const batchAgeLimit=store=>store.db.kind==='postgres'?1800000:180000;
import { minuteStopPolicy, minuteCeil, settledMinuteEnd, confirmMinuteStop } from './minute-stops.mjs';
const wall = s => Date.parse(s.replace(' ', 'T') + ':00Z');
const active = o => !terminalOrder(o.status);
const owned = t => t.quantity > 1e-6;
const accountView = a => ({
  id: a.id,
  status: a.status,
  cash: a.cash,
  equity: a.equity,
  trading_blocked: a.trading_blocked
});
function validAccount(a) {
  if (a.status !== 'ACTIVE' || a.trading_blocked || a.account_blocked || a.currency !== 'USD') throw new PaperError('Paper account must be active, unblocked and denominated in USD.', 409);
}
export function managedBook(version, trades, quotes, now) {
  const positions = trades.filter(owned),
    realized = trades.reduce((sum, t) => sum + t.realized, 0);
  const cash = version.execution.startingCapital + realized - positions.reduce((sum, t) => sum + t.quantity * t.basis, 0);
  const marks = new Map(positions.map(t => [t.id, freshQuote(quotes[t.symbol], now)]));
  return {
    cash: Math.max(0, cash),
    equity: cash + positions.reduce((sum, t) => sum + t.quantity * marks.get(t.id).bid, 0),
    positions,
    marks
  };
}
export function allocationPlan(version, trades, quotes, signal, newTrade, brokerCash, now) {
  const book = managedBook(version, trades, quotes, now),
    newQuote = freshQuote(quotes[signal.symbol], now);
  if (!(signal.setup.stop > 0) || !(signal.setup.hl1.price > 0)) throw new PaperError('Invalid positive stop or structural level; no paper entry.', 409);
  if (book.positions.length >= version.maximumPositions || book.positions.some(t => t.symbol === signal.symbol)) throw new PaperError('Portfolio capacity or existing ticker position blocks entry.', 409);
  if (newQuote.bid <= signal.setup.hl1.price || newQuote.ask <= signal.setup.stop) throw new PaperError('Structure invalid at actual submission time.', 409);
  const divisor = version.allocationMode === 'equal-split'
    ? book.positions.length + 1
    : version.capitalPerTradePct == null ? version.maximumPositions : 100 / version.capitalPerTradePct;
  const target = book.equity / divisor * 0.998;
  const risk = version.allocationMode === 'fixed-slots' && version.riskPerTradePct != null
    ? {budget: book.equity * (version.riskPerTradePct / 100), stop: signal.setup.stop}
    : null;
  const sells = [],
    buys = [];
  if (version.allocationMode === 'equal-split') for (const t of book.positions) {
    const quote = book.marks.get(t.id),
      value = t.quantity * quote.bid;
    if (value > target + 1) {
      const quantity = Number(quantityString(t.quantity - target / quote.bid));
      if (quantity > 0) sells.push({
        tradeId: t.id,
        symbol: t.symbol,
        quantity
      });
    } else if (value < target - 1) buys.push({
      tradeId: t.id,
      symbol: t.symbol,
      targetValue: target
    });
  }
  const newTarget = Math.min(target, version.allocationMode === 'fixed-slots' ? book.cash : target);
  buys.push({
    tradeId: newTrade.id,
    symbol: newTrade.symbol,
    targetValue: newTarget,
    ...(risk ? {risk} : {})
  });
  if (!(target >= 1) || !(brokerCash >= 1) && !sells.length) throw new PaperError('Insufficient cash for a new paper allocation.', 409);
  return {
    sells,
    buys,
    referenceEquity: book.equity,
    target,
    referenceClose: signal.referenceClose ?? null
  };
}
export async function connectPaper({
  cache,
  api = new AlpacaPaper(),
  now = new Date()
}) {
  return withStorage(cache, async () => {
    const store = PaperStore(cache.db),
      owner = await store.acquire(now);
    if (!owner) throw new PaperError('Paper worker is busy; retry connection shortly.', 409);
    try {
      const v = await store.version();
      if (!v) throw new PaperError('Deploy a frozen portfolio to paper execution first.');
      if ((await store.trades()).some(owned)) throw new PaperError('Use Reconcile now while positions are open; asset re-verification requires a flat account.', 409);
      const account = await api.account();
      validAccount(account);
      const c = await store.control();
      if (c.account_id && c.account_id !== account.id) throw new PaperError('Credentials point to a different paper account. Existing account binding was retained.', 409);
      if (!c.account_id && ((await api.positions()).length || (await api.orders()).length)) throw new PaperError('Use a dedicated empty paper account, with no positions or open orders.', 409);
      if (Number(account.cash) < v.execution.startingCapital) throw new PaperError('Paper cash is below this portfolio’s starting capital.', 409);
      for (const symbol of v.symbols) {
        await store.renew(owner);
        const asset = await api.asset(symbol);
        if (!asset.tradable || !asset.fractionable || asset.status !== 'active') throw new PaperError(`${symbol} must be active, tradable and fractionable in Alpaca paper.`);
      }
      await cache.db.prepare('UPDATE alpaca_control SET account_id=?,account_json=?,error=NULL WHERE id=1').run(account.id, JSON.stringify(accountView(account)));
      await store.event('Connection', `Verified paper account ${account.id}; ${v.symbols.length} assets; quote feed ${api.feed}.`, now);
      return await store.snapshot();
    } finally {
      await store.release(owner);
    }
  });
}
async function reconcile(store, api, now) {
  const account = await api.account();
  validAccount(account);
  if (account.id !== (await store.control()).account_id) throw new PaperError('Paper account identity changed; no orders will be submitted.', 409);
  const open = await api.orders(),
    remote = new Map(open.map(o => [o.client_order_id, o]));
  for (const order of (await store.orders()).filter(active)) {
    if (order.status === 'planned') continue;
    const broker = remote.get(order.id) ?? (await api.order(order.id));
    if (broker) await store.reconcile(broker, now);else if (order.status === 'sending') throw new PaperError(`Uncertain submission ${order.id}: broker has not confirmed it. Automatic resubmission is blocked; reconcile again.`, 409);else throw new PaperError(`Previously accepted order ${order.id} is missing at Alpaca; reconciliation required.`, 409);
  }
  const known = new Set((await store.orders()).map(o => o.id));
  if (open.some(o => !known.has(o.client_order_id))) throw new PaperError('Foreign open order detected in the dedicated paper account. Entries and allocations halted.', 409);
  const brokerPositions = await api.positions(),
    ours = new Map();
  for (const t of (await store.trades()).filter(owned)) ours.set(t.symbol, (ours.get(t.symbol) || 0) + t.quantity);
  for (const p of brokerPositions) {
    if (p.side !== 'long' || Math.abs(Number(p.qty) - (ours.get(p.symbol) || 0)) > 0.000002) throw new PaperError(`Broker position mismatch for ${p.symbol}; no orders submitted. Manual trades are never silently adopted.`, 409);
    ours.delete(p.symbol);
  }
  if ([...ours.values()].some(q => q > 0.000002)) throw new PaperError('Owned paper positions are missing at the broker; waiting for reconciliation.', 409);
  await store.db.prepare('UPDATE alpaca_control SET account_json=? WHERE id=1').run(JSON.stringify(accountView(account)));
  return account;
}
export async function resolveUncertain({
  cache,
  id,
  api = new AlpacaPaper(),
  now = new Date()
}) {
  return withStorage(cache, async () => {
    const store = PaperStore(cache.db),
      owner = await store.acquire(now);
    if (!owner) throw new PaperError('Paper worker is busy.', 409);
    try {
      if ((await store.control()).mode !== 'paused') throw new PaperError('Pause new entries before resolving an uncertain order.');
      const order = (await store.orders()).find(o => o.id === id);
      if (!order || order.status !== 'sending') throw new PaperError('Select an uncertain sending order.');
      const remote = await api.order(id);
      if (remote) {
        await store.reconcile(remote, now);
        return;
      }
      if (now.getTime() - Date.parse(order.created_at) < 300000) throw new PaperError('Wait five minutes before marking a broker-confirmed absent submission canceled.', 409);
      const account = await api.account();
      validAccount(account);
      if (account.id !== (await store.control()).account_id) throw new PaperError('Wrong paper account.');
      const positions = await api.positions(),
        ours = new Map((await store.trades()).filter(owned).map(t => [t.symbol, t.quantity]));
      for (const p of positions) {
        if (Math.abs(Number(p.qty) - (ours.get(p.symbol) || 0)) > 0.000002) throw new PaperError('Broker positions do not reconcile; absence cannot be confirmed.', 409);
        ours.delete(p.symbol);
      }
      if (ours.size) throw new PaperError('Broker positions do not reconcile.', 409);
      await store.db.prepare("UPDATE alpaca_orders SET status='canceled',updated_at=? WHERE id=? AND status='sending'").run(now.toISOString(), id);
      if (order.batch_id) await store.finishBatch(order.batch_id, 'interrupted');
      await store.event('Operator recovery', `${id}: broker confirms absent after five minutes; canceled locally, never resubmitted.`, now);
    } finally {
      await store.release(owner);
    }
  });
}
async function submit(store, api, order, owner, now) {
  if (order.status !== 'planned') return;
  const mode = (await store.control()).mode;
  if (!['protective-stop', 'risk-exit'].includes(order.purpose) && mode !== 'automate') return;
  await store.renew(owner);
  const existing = await api.order(order.id);
  if (existing) {
    await store.reconcile(existing, now);
    return;
  }
  await store.sending(order.id); // Committed before network I/O. A crash is resolved by this same ID.
  try {
    const broker = await api.submit(order.request);
    await store.reconcile(broker, now);
  } catch (error) {
    if ([400, 403, 422].includes(error.brokerStatus)) {
      const broker = await api.order(order.id);
      if (broker) {
        await store.reconcile(broker, now);
        return;
      }
      await store.db.prepare("UPDATE alpaca_orders SET status='rejected',updated_at=? WHERE id=?").run(now.toISOString(), order.id);
      await store.db.prepare("UPDATE alpaca_control SET mode='paused' WHERE id=1").run();
      await store.event('Order rejected', `${order.id}: HTTP ${error.brokerStatus}. New entries paused; existing positions remain monitored.`, now);
      throw error;
    }
    await store.event('Order uncertainty', `${order.id}: submission may have reached Alpaca. Reconcile by client ID before taking further action.`, now);
    throw error;
  }
}
async function cancelOrders(store, api, orders, owner) {
  if (!orders.length) return true;
  for (const order of orders) {
    await store.renew(owner);
    if (order.status === 'planned') {
      await store.db.prepare("UPDATE alpaca_orders SET status='canceled' WHERE id=? AND status='planned'").run(order.id);
      continue;
    }
    if (['cancel_requested', 'pending_cancel'].includes(order.status)) continue;
    if (!order.broker_id) return false;
    await api.cancel(order.broker_id);
    await store.db.prepare("UPDATE alpaca_orders SET status='cancel_requested' WHERE id=?").run(order.id);
  }
  return false; // A cancel request is not a cancellation confirmation.
}
async function retireNativeStops(store, api, owner) {
  // Broker-native stops bypass minute-close confirmation. Retire owned legacy
  // orders, waiting for reconciliation rather than assuming cancel = canceled.
  return await cancelOrders(store, api, (await store.orders()).filter(o => o.purpose === 'protective-stop' && active(o)), owner);
}
async function confirmStops(store, api, owner, now) {
  let unavailable = false;
  const errors = [];
  const et = marketTime(now.toISOString()),
    day = new Date(et.slice(0, 10) + 'T12:00:00Z').getUTCDay();
  const monitored = day !== 0 && day !== 6 && et.slice(11) >= '04:00' && et.slice(11) < '20:00' && (await api.tradingDay(et.slice(0, 10)));
  for (const t of (await store.trades()).filter(owned)) {
    let detail = JSON.parse((await store.db.prepare('SELECT detail_json FROM alpaca_trades WHERE id=?').get(t.id)).detail_json);
    if (!detail.minuteStop) {
      const startedAt = detail.executionPolicy === minuteStopPolicy.id && detail.firstFillAt ? detail.firstFillAt : now.toISOString();
      const committed = (await store.orders()).some(o => o.trade_id === t.id && o.purpose === 'risk-exit' && o.status !== 'planned' && o.status !== 'canceled' && o.status !== 'rejected');
      if (!committed) await cancelOrders(store, api, (await store.orders()).filter(o => o.trade_id === t.id && o.purpose === 'risk-exit' && o.status === 'planned'), owner);
      detail = {
        ...detail,
        executionPolicy: minuteStopPolicy.id,
        exitTriggered: committed,
        minuteStop: {
          cursor: minuteCeil(startedAt),
          history: [{
            effectiveAt: startedAt,
            price: t.stop
          }]
        }
      };
      await store.db.prepare('UPDATE alpaca_trades SET detail_json=? WHERE id=?').run(JSON.stringify(detail), t.id);
      await store.event('Stop policy', `${t.symbol}: ${minuteStopPolicy.id} from ${startedAt}; completed minute close, 35-second settlement delay; native stops retired. Existing committed exits retained.`, now);
    }
    if (detail.exitTriggered) continue;
    if (!monitored) continue;
    const state = detail.minuteStop,
      target = settledMinuteEnd(now),
      start = state.cursor;
    if (start >= target) continue;
    // Bounded catch-up per tick. No invented bars for minutes without trades.
    const end = Math.min(target, start + 86400000);
    try {
      await store.renew(owner);
      const bars = await api.minuteBars(t.symbol, new Date(start).toISOString(), new Date(end - 1).toISOString());
      const result = confirmMinuteStop(bars, {
        start,
        end,
        now,
        history: state.history
      });
      const stale = end === target && (!result.lastBarAt || Date.parse(result.lastBarAt) < target - 5 * 60000);
      const evidence = result.evidence ? {
        ...result.evidence,
        feed: api.feed ?? 'unknown'
      } : null;
      detail = {
        ...detail,
        exitTriggered: Boolean(evidence),
        ...(evidence ? {
          stopEvidence: evidence
        } : {}),
        minuteStop: {
          ...state,
          cursor: stale && !evidence ? Math.max(start, end - 5 * 60000) : end,
          lastBarAt: result.lastBarAt,
          lastCheckedAt: now.toISOString()
        }
      };
      await store.db.prepare('UPDATE alpaca_trades SET detail_json=? WHERE id=?').run(JSON.stringify(detail), t.id);
      if (evidence) await store.event('Minute stop confirmed', `${t.symbol}: ${evidence.bar.t} close $${evidence.bar.c.toFixed(4)} <= stop $${evidence.stop.toFixed(2)}; ${JSON.stringify(evidence)}`, now);else if (stale) {
        unavailable = true;
        errors.push(`${t.symbol}: missing or stale completed minute candles; stop confirmation unavailable.`);
      } else if (end < target) {
        unavailable = true;
        errors.push(`${t.symbol}: minute candle recovery in progress.`);
      }
    } catch (e) {
      if(e.code==='STAIRWAY_YIELD')throw e;
      unavailable = true;
      errors.push(`${t.symbol}: ${e.status ? e.message : 'Minute candle validation/download failed; stop confirmation unavailable.'}`);
    }
  }
  return {
    unavailable,
    error: errors.join(' ')
  };
}
async function riskExits(store, api, quotes, clock, owner, now) {
  const et = marketTime(now.toISOString()),
    weekday = new Date(et.slice(0, 10) + 'T12:00:00Z').getUTCDay();
  const extended = weekday !== 0 && weekday !== 6 && et.slice(11) >= '04:00' && et.slice(11) < '20:00' && (clock.is_open || (await api.tradingDay(et.slice(0, 10))));
  let risk = false;
  for (const t of (await store.trades()).filter(owned)) {
    if (!t.exitTriggered) continue;
    risk = true;
    if(t.earningsExit&&!clock.is_open)continue;
    let quote;
    try {
      quote = freshQuote(quotes[t.symbol], now);
    } catch {
      continue;
    }
    if ((quote.ask - quote.bid) / ((quote.ask + quote.bid) / 2) > minuteStopPolicy.maximumQuoteSpread) continue;
    const orders = (await store.orders()).filter(o => o.trade_id === t.id && active(o));
    const exit = orders.find(o => o.purpose === 'risk-exit');
    if (exit) {
      if (!terminalOrder(exit.status) && Date.parse(exit.created_at) < now.getTime() - 60000) await cancelOrders(store, api, [exit], owner);
      continue;
    }
    const batch = await store.batch();
    if (batch) {
      await cancelOrders(store, api, (await store.orders()).filter(o => o.batch_id === batch.id && active(o)), owner);
      await store.finishBatch(batch.id, 'interrupted');
    }
    if (!(await cancelOrders(store, api, orders, owner))) continue;
    if (!clock.is_open && !extended) continue;
    const generation = (await store.orders()).filter(o => o.trade_id === t.id && o.purpose === 'risk-exit').length;
    const body = {
      type: clock.is_open ? 'market' : 'limit',
      time_in_force: 'day',
      qty: quantityString(t.quantity),
      ...(!clock.is_open ? {
        extended_hours: true,
        limit_price: Math.max(0.01, Math.floor(quote.bid * 0.995 * 100) / 100).toFixed(2)
      } : {})
    };
    const order = await store.intent({
      key: `risk/${t.id}/${generation}`,
      tradeId: t.id,
      symbol: t.symbol,
      side: 'sell',
      purpose: 'risk-exit',
      body
    }, now);
    await submit(store, api, order, owner, now);
  }
  return risk;
}
async function advanceBatch(store, api, quotes, clock, owner, now) {
  const batch = await store.batch();
  if (!batch) return;
  const all = (await store.orders()).filter(o => o.batch_id === batch.id),
    paused = (await store.control()).mode !== 'automate' || batch.buys.some(leg=>store.earnings?.entryReason(leg.symbol,marketTime(now.toISOString())));
  const signal = await store.signal(batch.signal_id),
    expired = store.db.kind!=='postgres' && signal && wall(marketTime(now.toISOString())) - wall(signal.signal_at) - 3600000 > signalAgeLimit(store);
  if (paused || !clock.is_open || expired || now.getTime() - Date.parse(batch.created_at) > batchAgeLimit(store) || all.some(o => terminalOrder(o.status) && o.status !== 'filled')) {
    if (await cancelOrders(store, api, all.filter(active), owner)) {
      await store.finishBatch(batch.id, 'interrupted');
      await store.event('Allocation interrupted', 'Remaining orders canceled; actual fills retained. Minute-close monitoring continues.', now);
    }
    return;
  }
  const stops = (await store.orders()).filter(o => o.purpose === 'protective-stop' && active(o));
  if (!(await cancelOrders(store, api, stops, owner))) return;
  for (const leg of batch.sells) {
    const order = await store.intent({
      key: `${batch.id}/sell/${leg.tradeId}`,
      batchId: batch.id,
      tradeId: leg.tradeId,
      symbol: leg.symbol,
      side: 'sell',
      purpose: 'rebalance-sell',
      body: {
        qty: quantityString(leg.quantity),
        type: 'market',
        time_in_force: 'day'
      }
    }, now);
    await submit(store, api, order, owner, now);
  }
  const sales = (await store.orders()).filter(o => o.batch_id === batch.id && o.side === 'sell');
  if (sales.some(o => o.status !== 'filled')) return;
  // Sales are reconciled as actual fills before cash is reused. Sequential buys
  // are committed with persistent IDs and reserve the cash used by earlier buys.
  const funding = await api.account();
  validAccount(funding);
  if (funding.id !== (await store.control()).account_id) throw new PaperError('Paper account changed during funding.', 409);
  const managedCash = managedBook(await store.version(), await store.trades(), quotes, now).cash;
  if (batch.sells.length && Number(funding.cash) < managedCash * 0.99) return;
  let available = Math.min(Number(funding.cash), managedCash);
  for (const leg of batch.buys) {
    const key = `${batch.id}/buy/${leg.tradeId}`;
    const previous = (await store.orders()).find(o => o.batch_id === batch.id && o.trade_id === leg.tradeId && o.side === 'buy');
    if (previous) {
      if (previous.status === 'planned') await submit(store, api, previous, owner, now);
      if (previous.status !== 'filled') return;
      continue;
    }
    const trade = (await store.trades()).find(t => t.id === leg.tradeId),
      quote = freshQuote(quotes[leg.symbol], now);
    if (trade.exitTriggered) throw new PaperError('A stop interrupted the allocation; reconcile before proceeding.', 409);
    const riskDollars = leg.risk
      ? quote.ask > leg.risk.stop ? leg.risk.budget / (quote.ask - leg.risk.stop) * quote.ask : 0
      : Infinity;
    const dollars = Math.min(available * 0.998, Math.max(0, leg.targetValue - trade.quantity * quote.bid), riskDollars);
    if (dollars < 1) continue;
    const qty = quantityString(dollars / quote.ask);
    if (Number(qty) <= 0) continue;
    const order = await store.intent({
      key,
      batchId: batch.id,
      tradeId: trade.id,
      symbol: trade.symbol,
      side: 'buy',
      purpose: 'allocation-buy',
      body: {
        qty,
        type: 'market',
        time_in_force: 'day'
      }
    }, now);
    await submit(store, api, order, owner, now);
    available -= Number(qty) * quote.ask;
    if ((await store.orders()).find(o => o.id === order.id).status !== 'filled') return;
  }
  if ((await store.orders()).filter(o => o.batch_id === batch.id).every(o => o.status === 'filled')) {
    await store.finishBatch(batch.id, 'completed');
    await store.event('Allocation complete', `${batch.id}: actual Alpaca fills recorded; minute-close monitoring follows remaining shares.`, now);
  }
}
async function scanSignals({
  cache,
  store,
  now,
  owner,
  loader = loadMarketData
}) {
  const v = await store.version(),
    c = await store.control(),
    et = marketTime(now.toISOString());
  if (c.last_scan && (store.db.kind==='postgres'?c.last_scan.slice(0,16)===now.toISOString().slice(0,16):Date.parse(c.last_scan)>now.getTime()-60000)) return;
  const datasets = {};
  for (const symbol of v.symbols) {
    await store.renew(owner);
    const result = await loader({
      cache,
      symbol,
      from: c.warmup_from,
      to: et.slice(0, 10),
      now,
      key: process.env.FMP_API_KEY
    });
    const add = store.db.prepare('INSERT OR IGNORE INTO alpaca_candles VALUES(?,?,?,?,?,?,?,?)');
    await store.db.exec('BEGIN IMMEDIATE');
    try {
      if(store.db.kind==='postgres')await store.db.bulk('alpaca_candles',result.bars.filter(b=>!c.watermark||b.date>c.watermark).map(b=>({version_id:v.id,symbol,date:b.date,open:b.open,high:b.high,low:b.low,close:b.close,volume:b.volume})));
      else for (const b of result.bars) if (!c.watermark || b.date > c.watermark) await add.run(v.id, symbol, b.date, b.open, b.high, b.low, b.close, b.volume);
      await store.db.exec('COMMIT');
    } catch (e) {
      await store.db.exec('ROLLBACK');
      throw e;
    }
    datasets[symbol] = (await store.db.prepare('SELECT date,open,high,low,close,volume FROM alpaca_candles WHERE version_id=? AND symbol=? ORDER BY date').all(v.id, symbol)).map(b => ({
      ...b
    }));
  }
  const common = v.symbols.map(s => datasets[s].at(-1)?.date).sort()[0];
  if (!common) throw new PaperError('Every symbol requires completed candles.');
  if (!c.baseline) {
    await store.db.prepare('UPDATE alpaca_control SET baseline=?,watermark=?,last_scan=? WHERE id=1').run(et, common, now.toISOString());
    await store.event('Baseline', 'Historical signals suppressed. Future signals use actual broker positions and fills.', now);
    return;
  }
  const candidates = [];
  for (const symbol of v.symbols) {
    const bars = datasets[symbol].filter(b => b.date <= common),
      d = detect(bars, v.config);
    for (const setup of d.setups.filter(s => ['Triggered', 'Ambiguous'].includes(s.status))) {
      let index = setup.resolvedAt;
      if (bars[index].date <= c.baseline) continue;
      if (v.execution.entrySession === 'regular' && session(bars[index].date) !== 'Regular') {
        if (!v.execution.overnightAtClose) continue;
        while (++index < bars.length && session(bars[index].date) !== 'Regular') if (bars[index].low <= setup.hl1.price) break;
        if (index >= bars.length || session(bars[index].date) !== 'Regular' || bars.slice(setup.resolvedAt, index + 1).some(b => b.low <= setup.hl1.price)) continue;
      }
      const b = bars[index];
      if (b.date <= c.watermark || b.close < setup.entry || b.low <= setup.hl1.price) continue;
      const initialHigherLows = [{
        ...setup.hl1,
        date: bars[setup.hl1.index].date
      }];
      for (const p of d.pivots.filter(p => p.type === 'low' && p.index > setup.hl1.index && p.confirmedAt <= index)) if (isHigherStep(p.price, initialHigherLows.at(-1).price, v.config.minHigherLowPct)) initialHigherLows.push({
        ...p,
        date: bars[p.index].date
      });
      candidates.push({
        symbol,
        setup: {
          ...setup,
          hl1: {
            ...setup.hl1,
            date: bars[setup.hl1.index].date
          },
          initialHigherLows
        },
        at: b.date,
        triggerAt: bars[setup.resolvedAt].date,
        referenceClose: b.close,
        armed: bars[setup.armedAt].date
      });
    }
    for (const t of (await store.trades()).filter(t => t.symbol === symbol && owned(t))) {
      const previous = t.higherLows ?? [t.setup.hl1];
      let stop = t.stop;
      const byConfirmation = new Map();
      for (const p of d.pivots.filter(p => p.type === 'low')) {
        const group = byConfirmation.get(p.confirmedAt) || [];
        group.push(p);
        byConfirmation.set(p.confirmedAt, group);
      }
      for (let i = 0; i < bars.length; i++) {
        const b = bars[i];
        if (b.date <= c.watermark) continue;
        if (v.execution.stopMode === 'fixed') continue;
        for (const p of byConfirmation.get(i) ?? []) {
          const last = previous.at(-1),
            lastDate = last.date ?? bars[Math.min(last.index, bars.length - 1)].date;
          if (bars[p.index].date > lastDate && isHigherStep(p.price, last.price, v.config.minHigherLowPct)) previous.push({
            ...p,
            date: bars[p.index].date
          });
        }
        if (previous.length >= (v.execution.stopMode === 'structure' ? 1 : 2)) {
          const anchor = previous.at(v.execution.stopMode === 'structure' ? -1 : -2);
          const candidate = Math.round((anchor.price - v.config.stopBuffer) * 100) / 100;
          if (!v.execution.profitGatedTrailing || stopLocksInProfit(candidate, t)) stop = Math.max(stop, candidate);
        }
      }
      const detail = JSON.parse((await store.db.prepare('SELECT detail_json FROM alpaca_trades WHERE id=?').get(t.id)).detail_json);
      if (stop > t.stop && detail.minuteStop) detail.minuteStop.history.push({
        effectiveAt: now.toISOString(),
        price: stop
      });
      await store.db.prepare('UPDATE alpaca_trades SET stop=?,detail_json=? WHERE id=?').run(stop, JSON.stringify({
        ...detail,
        higherLows: previous,
        lastPivotDate: previous.at(-1).date ?? t.lastPivotDate
      }), t.id);
    }
  }
  candidates.sort((a, b) => a.at.localeCompare(b.at) || a.armed.localeCompare(b.armed) || a.symbol.localeCompare(b.symbol));
  const knownOrders = await store.orders();
  const ids = new Set((await store.trades()).map(t => t.id)),
    fills = (await store.db.prepare('SELECT * FROM alpaca_fills ORDER BY id').all()).filter(f => ids.has(knownOrders.find(o => o.id === f.order_id)?.trade_id));
  for (const candidate of candidates) {
    const age = (wall(et) - wall(candidate.at) - 3600000) / 1000;
    let status = age > signalAgeLimit(store)/1000 ? 'stale' : c.mode === 'automate' ? 'ready' : 'observed',
      detail = age > signalAgeLimit(store)/1000 ? 'Recovered historical signal: never submitted late.' : 'Close confirmed. Actual submission occurs after the close.';
    if (status === 'ready' && !v.execution.reentryAtClose) for (const at of new Set([candidate.triggerAt, candidate.at])) {
      const quantities = new Map();
      for (const f of fills) if (marketTime(f.date) <= at) quantities.set(f.symbol, (quantities.get(f.symbol) || 0) + (f.side === 'buy' ? f.quantity : -f.quantity));
      const positions = [...quantities].filter(([, q]) => q > 1e-6).map(([s]) => s);
      if (positions.length >= v.maximumPositions || positions.includes(candidate.symbol)) {
        status = 'skipped';
        detail = `Positions active at candle open: ${positions.join(', ')}. Close re-entry is disabled.`;
        break;
      }
    }
    const signal = await store.rememberSignal(v, candidate.symbol, candidate.at, candidate.setup, status, detail);
    if (signal.status === 'ready') await store.db.prepare('UPDATE alpaca_signals SET detail_json=? WHERE id=?').run(JSON.stringify({
      setup: signal.setup,
      detail: signal.detail,
      referenceClose: candidate.referenceClose
    }), signal.id);
  }
  await store.db.prepare('UPDATE alpaca_control SET watermark=?,last_scan=? WHERE id=1').run(common, now.toISOString());
}
export async function paperTick({
  cache,
  api,
  now = new Date(),
  loader,
  scan = true,
  earningsLoader = loadEarningsInputs
} = {}) {
  return withStorage(cache, async () => {
    const tickStarted = Date.now(),
      executionNow = () => new Date(now.getTime() + Date.now() - tickStarted);
    const store = PaperStore(cache.db),
      c = await store.control();
    if (!c.version_id || !c.account_id) return {
      skipped: true
    };
    api ??= new AlpacaPaper();
    const owner = await store.acquire(now);
    if (!owner) return {
      busy: true
    };
    try {
      await reconcile(store, api, now);
      const clock = await api.clock(),
        v = await store.version();
      const earningsDate=marketTime(executionNow().toISOString()).slice(0,10);
      const earningsInputs=await earningsLoader({definition:v,from:earningsDate,to:earningsDate,now:executionNow(),live:true,api});
      store.earnings=earningsGuard(v,earningsInputs);
      const pending = await store.batch(),
        signal = pending ? await store.signal(pending.signal_id) : null;
      if (pending && ((await store.control()).mode !== 'automate' || !clock.is_open || store.db.kind!=='postgres' && signal && wall(marketTime(executionNow().toISOString())) - wall(signal.signal_at) - 3600000 > signalAgeLimit(store))) await advanceBatch(store, api, {}, clock, owner, now);
      const protectionRetired = await retireNativeStops(store, api, owner);
      const minuteStatus = await confirmStops(store, api, owner, executionNow());
      // Earnings exits use the existing persistent, reconciled risk-exit path.
      for(const trade of (await store.trades()).filter(owned)){
        const event=store.earnings.blocked(trade.symbol,earningsDate);
        if(!event||trade.exitTriggered)continue;
        const row=await store.db.prepare('SELECT detail_json FROM alpaca_trades WHERE id=?').get(trade.id);
        const detail={...JSON.parse(row.detail_json),exitTriggered:true,earningsExit:{ticker:event.ticker,eventDate:event.eventDate,startsOn:event.startsOn}};
        await store.db.prepare('UPDATE alpaca_trades SET detail_json=? WHERE id=?').run(JSON.stringify(detail),trade.id);
        const source=event.ticker===trade.symbol?'earnings':`${event.ticker} earnings (same sector)`;
        await store.event('Earnings exit',`${trade.symbol}: close owned position for ${source} ${event.eventDate}; avoidance starts ${event.startsOn}.`,executionNow());
      }
      const {
        quotes
      } = await api.quotes([...new Set([...v.symbols, ...(await store.trades()).filter(owned).map(t => t.symbol)])]);
      let risk = (await riskExits(store, api, quotes, clock, owner, executionNow())) || minuteStatus.unavailable || !protectionRetired;
      if (!risk) await advanceBatch(store, api, quotes, clock, owner, executionNow());
      const current = await store.control();
      if (scan && (current.mode !== 'paused' || (await store.trades()).some(owned))) await scanSignals({
        cache,
        store,
        now: executionNow(),
        owner,
        loader
      });
      risk = (await riskExits(store, api, quotes, clock, owner, executionNow())) || risk;
      if (current.mode === 'automate' && clock.is_open && !(await store.batch()) && !risk) {
        for (const row of await store.db.prepare("SELECT * FROM alpaca_signals WHERE status='ready' ORDER BY signal_at,rowid").all()) {
          const signal = {
            ...row,
            ...JSON.parse(row.detail_json)
          };
          const age = (wall(marketTime(executionNow().toISOString())) - wall(signal.signal_at) - 3600000) / 1000;
          if (age > signalAgeLimit(store)/1000) {
            await store.signalStatus(signal.id, 'stale', 'Signal expired before execution; no catch-up order.');
            continue;
          }
          const earningsReason=store.earnings.entryReason(signal.symbol,marketTime(executionNow().toISOString()));
          if(earningsReason){await store.signalStatus(signal.id,'skipped',earningsReason);await store.event('Earnings entry blocked',`${signal.symbol}: ${earningsReason}`,executionNow());continue;}
          if ((await store.orders()).some(o => active(o) && o.purpose !== 'protective-stop')) break;
          try {
            const t = await store.createTrade(signal),
              plan = allocationPlan(v, await store.trades(), quotes, signal, t, Number((await store.control()).account_json ? JSON.parse((await store.control()).account_json).cash : 0), executionNow());
            await store.createBatch(signal, plan, now);
            await advanceBatch(store, api, quotes, clock, owner, executionNow());
            break;
          } catch (e) {
            if (e.status !== 409) throw e;
            await store.signalStatus(signal.id, 'skipped', e.message);
            await store.event('Skipped', `${signal.symbol}: ${e.message}`, now);
          }
        }
      }
      await riskExits(store, api, quotes, clock, owner, executionNow());
      const et = marketTime(now.toISOString());
      if (clock.is_open || et.slice(11) >= '04:00' && et.slice(11) < '20:00' && (await api.tradingDay(et.slice(0, 10)))) for (const t of (await store.trades()).filter(owned)) freshQuote(quotes[t.symbol], executionNow());
      for (const t of (await store.trades()).filter(t => owned(t) && t.exitTriggered)) {
        const quote = freshQuote(quotes[t.symbol], executionNow());
        if ((quote.ask - quote.bid) / ((quote.ask + quote.bid) / 2) > minuteStopPolicy.maximumQuoteSpread) throw new PaperError(`${t.symbol}: minute-confirmed exit awaiting a quote with spread at most 1%.`, 409);
      }
      try {
        const book = managedBook(v, await store.trades(), quotes, executionNow());
        await store.db.prepare('UPDATE alpaca_control SET account_json=? WHERE id=1').run(JSON.stringify({
          ...JSON.parse((await store.control()).account_json),
          strategy_equity: book.equity,
          strategy_cash: book.cash,
          marked_at: now.toISOString()
        }));
      } catch {/* Outside monitored sessions retain the last valuation, never invent a fresh mark. */}
      if (minuteStatus.error) throw new PaperError(minuteStatus.error, 409);
      if(earningsInputs&&earningsInputs.status!=='available')throw new PaperError(`${earningsCalendarEntryBlock(earningsInputs.status)} Existing stop management continues.`,409);
      if(earningsInputs?.sectors===null)throw new PaperError('Intrinziq sector data unavailable; new entries blocked. Existing stop management continues.',409);
      await store.db.prepare('UPDATE alpaca_control SET error=NULL WHERE id=1').run();
      return {
        ok: true
      };
    } catch (e) {
      if(e.code==='STAIRWAY_YIELD')return {yielded:true};
      const message = e.status ? e.message : 'Paper worker failed; reconcile before proceeding.';
      if ((await store.control()).error !== message) await store.event('Error', message, now);
      await store.db.prepare('UPDATE alpaca_control SET error=? WHERE id=1').run(message);
      return {
        error: message
      };
    } finally {
      await store.release(owner);
    }
  });
}
