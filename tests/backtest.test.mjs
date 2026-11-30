import test from 'node:test';
import assert from 'node:assert/strict';
import { backtest, backtestDefaults } from '../lib/backtest.mjs';
import { detect } from '../lib/detector.mjs';
import { demoBars, backtestDemoBars } from '../lib/demo.mjs';

const bar = (i, open, high, low, close) => ({ date: `2026-10-12 ${String(10 + i).padStart(2, '0')}:00`, open, high, low, close, volume: 100 });
const setup = (id, resolvedAt, extra = {}) => ({ id, armedAt: 0, resolvedAt, status: 'Triggered', entry: 100, stop: 89.9, hl1: { index: 0, price: 90, confirmedAt: 0, type: 'low' }, ...extra });
const run = (bars, setups, options = {}, pivots = []) => backtest(bars, { setups, pivots }, { ...backtestDefaults, entrySession: 'all', ...options });
test('holds an open position, marks unrealized PnL, excludes it from win rate', () => {
  const r = run([bar(0, 95, 99, 94, 95), bar(1, 99, 102, 98, 101), bar(2, 101, 110, 99, 110)], [setup(1, 1)]);
  assert.equal(r.trades.length, 1); assert.equal(r.stats.closedTrades, 0); assert.equal(r.stats.winRate, null);
  assert.equal(r.stats.realizedPnl, 0); assert.ok(Math.abs(r.stats.unrealizedPnl - 100) < 1e-8);
  assert.equal(r.stats.endingEquity, 1100);
});
test('initial stop accounts for fees and both-side slippage', () => {
  const r = run([bar(0, 95, 99, 94, 95), bar(1, 99, 102, 98, 101), bar(2, 95, 96, 88, 90)], [setup(1, 1)], { commissionBps: 10, slippageBps: 10, limitBuffer: 1 });
  const t = r.trades[0];
  assert.equal(t.status, 'Closed'); assert.equal(t.exitReason, 'Initial stop');
  assert.ok(Math.abs(t.entryPrice - 100.1) < 1e-8); assert.ok(Math.abs(t.exitPrice - 89.8101) < 1e-8);
  assert.ok(t.pnl < -100); assert.equal(r.stats.winRate, 0);
  assert.ok(Math.abs(r.stats.endingEquity - (1000 + t.pnl)) < 1e-8);
});
test('stop gaps fill at worse open, not the stop price', () => {
  const r = run([bar(0, 95, 99, 94, 95), bar(1, 99, 102, 98, 101), bar(2, 85, 88, 84, 86)], [setup(1, 1)]);
  assert.equal(r.trades[0].exitPrice, 85); assert.equal(r.trades[0].exitReason, 'Gap through stop');
});
test('gap above the entry ceiling is unfilled even if the low retraces', () => {
  const r = run([bar(0, 95, 99, 94, 95), bar(1, 104, 105, 99, 101), bar(2, 99, 101, 98, 100)], [setup(1, 1)]);
  assert.equal(r.trades.length, 0); assert.equal(r.decisions[0].action, 'Unfilled'); assert.equal(r.stats.endingEquity, 1000);
});
test('skips active-position triggers including the exit candle, then allows later re-entry', () => {
  const bars = [bar(0, 95, 99, 94, 95), bar(1, 99, 102, 98, 101), bar(2, 99, 101, 98, 100), bar(3, 95, 101, 88, 95), bar(4, 99, 102, 98, 101)];
  const r = run(bars, [setup(1, 1), setup(2, 2), setup(3, 3), setup(4, 4)]);
  assert.deepEqual(r.trades.map(t => t.setupId), [1, 4]); assert.equal(r.stats.skipped, 2);
  assert.match(r.decisions.find(d => d.setupId === 3).reason, /no same-candle re-entry/);
});
test('oldest armed eligible setup breaks simultaneous trigger ties', () => {
  const r = run([bar(0, 95, 99, 94, 95), bar(1, 99, 102, 98, 101)], [setup(1, 1, { armedAt: 0 }), setup(2, 1, { armedAt: -1 })]);
  assert.equal(r.trades[0].setupId, 2); assert.equal(r.decisions[1].action, 'Skipped');
});
test('same-candle entry and stop uses adverse ordering and is flagged', () => {
  const r = run([bar(0, 95, 99, 94, 95), bar(1, 99, 102, 88, 101)], [setup(1, 1, { status: 'Ambiguous' })]);
  assert.equal(r.trades[0].status, 'Closed'); assert.ok(r.trades[0].pnl < 0); assert.equal(r.stats.flaggedTrades, 1);
  assert.match(r.trades[0].flags.join(' '), /adverse/);
});
test('HL1 broken at the open invalidates the candidate without an entry', () => {
  const r = run([bar(0, 95, 99, 94, 95), bar(1, 88, 102, 87, 101)], [setup(1, 1, { status: 'Ambiguous' })]);
  assert.equal(r.trades.length, 0); assert.match(r.decisions[0].reason, /HL1/);
});
test('regular-session restriction consumes an extended trigger without delayed entry', () => {
  const bars = [bar(0, 95, 99, 94, 95), { ...bar(1, 99, 102, 98, 101), date: '2026-10-12 08:00' }, bar(2, 99, 102, 98, 101)];
  const r = run(bars, [setup(1, 1)], { entrySession: 'regular' });
  assert.equal(r.trades.length, 0); assert.match(r.decisions[0].reason, /regular entry hours/);
});
test('trailing stop waits for two subsequent HLs, takes effect next candle, exits profitably', () => {
  const bars = [bar(0, 95, 99, 90, 95), bar(1, 99, 102, 98, 101), bar(2, 108, 110, 105, 109), bar(3, 109, 113, 108, 112), bar(4, 113, 115, 112, 114), bar(5, 114, 117, 104, 116), bar(6, 106, 108, 104, 107)];
  const pivots = [{ type: 'low', index: 2, price: 105, confirmedAt: 3 }, { type: 'low', index: 4, price: 112, confirmedAt: 5 }];
  const r = run(bars, [setup(1, 1)], {}, pivots);
  const t = r.trades[0];
  assert.equal(t.stopHistory.length, 2); assert.equal(t.stopHistory[1].index, 6); assert.equal(t.stopHistory[1].price, 104.9);
  assert.equal(t.exitIndex, 6); assert.equal(t.exitReason, 'Trailing stop'); assert.ok(t.pnl > 0); assert.equal(r.stats.winRate, 100);
  assert.equal(run(bars, [setup(1, 1)], { stopMode: 'fixed' }, pivots).trades[0].status, 'Open');
});
test('lower lows never reduce or advance the trailing stop', () => {
  const bars = [bar(0, 95, 99, 90, 95), bar(1, 99, 102, 98, 101), bar(2, 101, 105, 98, 104), bar(3, 104, 110, 103, 109)];
  const r = run(bars, [setup(1, 1)], {}, [{ type: 'low', index: 2, price: 89, confirmedAt: 3 }]);
  assert.equal(r.trades[0].currentStop, 89.9); assert.equal(r.trades[0].higherLows.length, 1);
});
test('range boundaries use earlier structure as warmup and leave open trades marked to market', () => {
  const bars = [bar(0, 95, 99, 94, 95), { ...bar(1, 99, 102, 98, 101), date: '2026-10-13 10:00' }, { ...bar(2, 95, 96, 88, 90), date: '2026-10-14 10:00' }];
  const r = run(bars, [setup(1, 1)], { startDate: '2026-10-13', endDate: '2026-10-13' });
  assert.equal(r.equity.length, 1); assert.equal(r.openTrade.status, 'Open'); assert.equal(r.stats.closedTrades, 0);
  assert.throws(() => run(bars, [], { startDate: '2026-10-14', endDate: '2026-10-13' }), /start/);
});
test('end-to-end backtest respects replay prefixes without future trades or stops', () => {
  const bars = demoBars();
  const r = backtest(bars, detect(bars));
  assert.equal(r.trades.length, 0); // Demo is still waiting for its breakout.
  for (let n = 5; n < bars.length; n++) {
    const prefix = bars.slice(0, n);
    assert.deepEqual(backtest(prefix, detect(prefix)).decisions, r.decisions.filter(d => d.index < n));
  }
});

test('lifecycle demo trails to a profit, skips competing trades, and permits an open re-entry', () => {
  const bars = backtestDemoBars(), detection = detect(bars), r = backtest(bars, detection);
  assert.equal(r.trades.length, 2);
  assert.equal(r.trades[0].exitReason, 'Trailing stop'); assert.ok(r.trades[0].pnl > 0);
  assert.equal(r.trades[1].status, 'Open'); assert.equal(r.stats.winRate, 100);
  assert.equal(r.stats.skipped, 4); assert.ok(detection.setups.length > r.trades.length);
  assert.ok(Math.abs(r.stats.endingEquity - (1000 + r.stats.realizedPnl + r.stats.unrealizedPnl)) < 1e-8);
  for (let n = 5; n <= bars.length; n++) {
    const prefix = bars.slice(0, n), partial = backtest(prefix, detect(prefix));
    assert.deepEqual(partial.decisions, r.decisions.filter(d => d.index < n));
    assert.deepEqual(partial.equity, r.equity.filter(e => e.index < n));
    for (const t of partial.trades) {
      const eventual = r.trades.find(full => full.id === t.id);
      assert.deepEqual(t.stopHistory, eventual.stopHistory.filter(stop => (stop.confirmedAt ?? stop.index) < n));
      if (t.status === 'Closed') assert.ok(t.exitIndex < n);
    }
  }
});
test('ambiguous HL1 touch without a stop touch is skipped without assuming profitable entry', () => {
  const r = run([bar(0, 95, 99, 94, 95), bar(1, 99, 102, 89.95, 101)], [setup(1, 1, { status: 'Ambiguous' })]);
  assert.equal(r.trades.length, 0); assert.match(r.decisions[0].reason, /no fill assumed/);
});
test('entry established at the open resolves HL1 ordering without a false skip or flag', () => {
  const r = run([bar(0, 95, 99, 94, 95), bar(1, 100.05, 102, 89.95, 101)], [setup(1, 1, { status: 'Ambiguous' })]);
  assert.equal(r.trades.length, 1); assert.equal(r.trades[0].status, 'Open');
  assert.equal(r.trades[0].entryPrice, 100.05); assert.equal(r.stats.flaggedTrades, 0);
});
test('allocation reserves cash and fees never borrow from the account', () => {
  const r = run([bar(0, 95, 99, 94, 95), bar(1, 99, 102, 98, 101)], [setup(1, 1)], { allocationPct: 25, commissionBps: 100 });
  const t = r.trades[0];
  assert.ok(Math.abs(t.entryPrice * t.quantity + t.entryFee - 250) < 1e-8);
  assert.ok(Math.abs(r.stats.endingEquity - (750 + 101 * t.quantity)) < 1e-8);
});
test('no-data range returns starting cash and no win rate, and invalid settings fail', () => {
  const r = run([bar(0, 95, 99, 94, 95)], [], { startDate: '2026-10-20' });
  assert.equal(r.equity.length, 0); assert.equal(r.stats.endingEquity, 1000); assert.equal(r.stats.winRate, null);
  assert.throws(() => run([], [], { startingCapital: 0 }), /startingCapital/);
  assert.throws(() => run([], [], { allocationPct: 101 }), /allocationPct/);
});

test('optional exit-candle re-entry fills at close with next-candle stop activation', () => {
  const bars=[bar(0,99,102,98,101),bar(1,95,105,94,103),bar(2,103,104,89,92)];
  const setups=[setup(1,0,{stop:96}),setup(2,1)];
  const r=run(bars,setups,{reentryAtClose:true,slippageBps:10,limitBuffer:1});
  assert.equal(r.trades.length,2);
  assert.ok(Math.abs(r.trades[1].entryPrice-103.103)<1e-8);
  assert.equal(r.trades[1].entryTiming,'close');
  assert.equal(r.trades[1].exitIndex,2);
  assert.equal(run(bars,setups).trades.length,1);
});

test('close re-entry never adds a position while the existing trade remains open', () => {
  const r=run([bar(0,99,102,98,101),bar(1,101,105,98,104)],[setup(1,0),setup(2,1)],{reentryAtClose:true});
  assert.equal(r.trades.length,1);
});

test('overnight catch-up waits for first regular close and bypasses stop-limit ceiling', () => {
  const bars=[{...bar(0,99,102,98,101),date:'2026-10-12 18:00'}, {...bar(1,103,106,102,105),date:'2026-10-13 08:00'}, {...bar(2,106,110,104,109),date:'2026-10-13 10:00'}, {...bar(3,109,110,88,90),date:'2026-10-13 11:00'}];
  const r=run(bars,[setup(1,0)],{entrySession:'regular',overnightAtClose:true});
  assert.equal(r.trades.length,1); assert.equal(r.trades[0].entryIndex,2); assert.equal(r.trades[0].entryPrice,109); assert.equal(r.trades[0].exitIndex,3);
  assert.equal(r.stats.skipped,0); assert.equal(r.decisions[0].action,'Deferred');
  assert.equal(run(bars,[setup(1,0)],{entrySession:'regular'}).trades.length,0);
  const partial=run(bars.slice(0,2),[setup(1,0)],{entrySession:'regular',overnightAtClose:true}); assert.equal(partial.trades.length,0);
});

test('overnight catch-up is cancelled on intervening HL1 touch or failed first regular close', () => {
  const bars=[{...bar(0,99,102,98,101),date:'2026-10-12 18:00'}, {...bar(1,99,103,98,99),date:'2026-10-13 10:00'}, {...bar(2,103,110,102,109),date:'2026-10-13 11:00'}];
  const opts={entrySession:'regular',overnightAtClose:true};
  assert.equal(run(bars,[setup(1,0)],opts).trades.length,0);
  bars[1]={...bars[1],low:90,close:102};
  assert.equal(run(bars,[setup(1,0)],opts).trades.length,0);
});

test('close-entry options reject non-boolean values',()=>{
  assert.throws(()=>run([],[],{overnightAtClose:'true'}),/candle-close/);
});

test('close-entry paths preserve replay prefixes and reject broken re-entry structure',()=>{
  const bars=[bar(0,99,102,98,101),bar(1,95,106,94,104),bar(2,104,110,102,109)];
  const setups=[setup(1,0,{stop:96}),setup(2,1)];
  const opts={reentryAtClose:true};
  const full=run(bars,setups,opts);
  for(let n=1;n<=bars.length;n++){
    const prefix=run(bars.slice(0,n),setups.filter(s=>s.resolvedAt<n),opts);
    assert.deepEqual(prefix.equity,full.equity.slice(0,n));
  }
  const broken=run([bars[0],{...bars[1],low:90}],setups,opts);
  assert.equal(broken.trades.length,1);
});

test('intrabar entries take priority over deferred close entries',()=>{
  const bars=[{...bar(0,99,102,98,101),date:'2026-10-12 18:00'}, {...bar(1,99,105,98,104),date:'2026-10-13 10:00'}];
  const r=run(bars,[setup(1,0),setup(2,1,{armedAt:1})],{entrySession:'regular',overnightAtClose:true});
  assert.equal(r.trades[0].setupId,2); assert.equal(r.trades.length,1);
});
