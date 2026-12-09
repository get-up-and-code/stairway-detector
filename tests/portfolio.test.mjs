import test from 'node:test';
import assert from 'node:assert/strict';
import {portfolioBacktest,portfolioPolicy} from '../lib/portfolio-engine.mjs';
import {defaults,detect} from '../lib/detector.mjs';
import {backtest,backtestDefaults} from '../lib/backtest.mjs';
import {backtestDemoBars} from '../lib/demo.mjs';
const def=(symbols=['A','B'],execution={})=>({...portfolioPolicy,symbols,config:defaults,execution:{...backtestDefaults,entrySession:'all',...execution}});
const bar=(i,open=99,high=102,low=98,close=101)=>({date:`2026-10-12 ${10+i}:00`,open,high,low,close,volume:100});
const setup=(id,resolvedAt,extra={})=>({id,armedAt:0,resolvedAt,status:'Triggered',entry:100,stop:89.9,hl1:{index:0,price:90,confirmedAt:0,type:'low'},...extra});
const detection=setups=>({setups,pivots:[]});
test('portfolio chooses earliest armed then alphabetic symbol, independent of input order',()=>{
 const bars=[bar(0),bar(1),bar(2)];const r=portfolioBacktest({B:bars,A:bars},def(['B','A']),{}, {A:detection([setup(1,1)]),B:detection([setup(1,1)])});
 assert.equal(r.trades.length,1);assert.equal(r.trades[0].symbol,'A');assert.equal(r.decisions[1].code,'same-candle-selection');assert.equal(r.decisions[1].blockedBy.symbol,'A');assert.equal(r.stats.endingEquity,1010);
});
test('active account and exit-candle skips identify blocking trade and final status',()=>{
 const a=[bar(0),bar(1),bar(2,95,99,85,90)],b=[bar(0),bar(1),bar(2)];
 const r=portfolioBacktest({A:a,B:b},def(),{},{A:detection([setup(1,1)]),B:detection([setup(1,2)])});
 const d=r.decisions.find(d=>d.symbol==='B');assert.equal(d.code,'portfolio-position-active');assert.deepEqual(d.blockedBy,{tradeId:1,symbol:'A',entryDate:a[1].date,setupId:1,statusAtClose:'Closed'});assert.equal(r.stats.positionBlocked,1);
});
test('unfilled older opportunity does not block the next eligible ticker',()=>{
 const a=[bar(0),bar(1,105,106,104,105)],b=[bar(0),bar(1)];
 const r=portfolioBacktest({A:a,B:b},def(),{},{A:detection([setup(1,1)]),B:detection([setup(1,1)])});
 assert.equal(r.trades[0].symbol,'B');assert.equal(r.decisions[0].action,'Unfilled');
});
test('fees reserve shared cash, gaps use worse open, and no portfolio leverage occurs',()=>{
 const a=[bar(0),bar(1),bar(2,80,85,79,82)],b=[bar(0),bar(1),bar(2)];
 const r=portfolioBacktest({A:a,B:b},def(['A','B'],{commissionBps:10,slippageBps:5,limitBuffer:1}),{},{A:detection([setup(1,1)]),B:detection([setup(1,1)])});
 assert.ok(r.equity.every(e=>e.cash>=-1e-8));assert.ok(Math.abs(r.trades[0].exitPrice-79.96)<1e-8);assert.ok(r.trades[0].intendedAccountRiskPct>10);assert.equal(r.stats.closedTrades,1);
});
test('single-symbol portfolio reproduces existing execution across exits and close-entry options',()=>{
 const bars=backtestDemoBars(),d=detect(bars,defaults);
 for(const stopMode of ['fixed','trailing','structure'])for(const overnightAtClose of [false,true])for(const reentryAtClose of [false,true]){
  const definition=def(['TSLA'],{stopMode,overnightAtClose,reentryAtClose,commissionBps:2,slippageBps:5,limitBuffer:1});
  const old=backtest(bars,d,definition.execution),r=portfolioBacktest({TSLA:bars},definition);
  assert.equal(r.trades.length,old.trades.length);assert.ok(Math.abs(r.stats.endingEquity-old.stats.endingEquity)<1e-7);assert.ok(Math.abs(r.stats.maxDrawdown-old.stats.maxDrawdown)<1e-7);
  assert.deepEqual(r.trades.map(t=>[t.setupId,t.entryDate,t.exitDate,t.exitReason]),old.trades.map(t=>[t.setupId,t.entryDate,t.exitDate,t.exitReason]));
 }
});
test('portfolio replay prefixes cannot see future trades, pivots or equity',()=>{
 const bars=backtestDemoBars(),definition=def(['TSLA','NVDA']),full=portfolioBacktest({TSLA:bars,NVDA:bars},definition);
 for(const count of [40,80,100,120,160]){const part=portfolioBacktest({TSLA:bars.slice(0,count),NVDA:bars.slice(0,count)},definition);assert.deepEqual(part.equity,full.equity.slice(0,count));}
});
test('shared horizon waits for the slowest symbol and reports stale marks',()=>{
 const a=[bar(0),bar(1),bar(2)],b=[bar(0),bar(1)];const r=portfolioBacktest({A:a,B:b},def(),{},{A:detection([]),B:detection([])});assert.equal(r.through,b[1].date);assert.equal(r.equity.length,2);
 assert.throws(()=>portfolioBacktest({A:a},def()),/Missing B/);
 assert.throws(()=>portfolioBacktest({A:a,B:b},{...def(),maximumPositions:2}),/Unsupported/);
});

test('evaluation dates cannot override the frozen portfolio execution settings',()=>{
 const bars=[bar(0),bar(1)];const definition=def(['A']);const detections={A:detection([setup(1,1)])};
 const r=portfolioBacktest({A:bars},definition,{startingCapital:999999,stopMode:'structure',commissionBps:100},detections);
 assert.equal(r.config.startingCapital,1000);assert.equal(r.config.stopMode,'trailing');assert.equal(r.config.commissionBps,0);
});

const slots=(n,symbols=['A','B','C'],execution={})=>({...def(symbols,execution),engineVersion:2,allocationMode:'fixed-slots',maximumPositions:n});
test('fixed-slot entries honor the tighter of planned stop risk and capital',()=>{
 const bars=[bar(0),bar(1),bar(2,100)];
 for(const entryTiming of ['trigger','same-close','close-confirmation']){
  for(const maximumPositions of [1,2]){
   for(const capitalPerTradePct of [10,50]){
    const definition={...slots(maximumPositions,['A']),engineVersion:6,entryTiming,capitalPerTradePct,riskPerTradePct:2};
    const result=portfolioBacktest({A:bars},definition,{},{A:detection([setup(1,1)])});
    assert.equal(result.trades.length,1,entryTiming);
    const trade=result.trades[0];
    const expected=Math.min(1000*capitalPerTradePct/100/trade.entryPrice,20/(trade.entryPrice-trade.initialStop));
    assert.ok(Math.abs(trade.quantity-expected)<1e-8,entryTiming);
   }
  }
 }
});
test('custom fixed-slot sizing targets portfolio equity across entry timings',()=>{
 const bars=[bar(0),bar(1),bar(2,100)];
 for(const entryTiming of ['trigger','same-close','close-confirmation']){
  for(const maximumPositions of [1,2]){
   const definition={...slots(maximumPositions,['A']),engineVersion:6,entryTiming,capitalPerTradePct:12.5};
   const result=portfolioBacktest({A:bars},definition,{},{A:detection([setup(1,1)])});
   assert.equal(result.trades.length,1,entryTiming);
   const trade=result.trades[0];
   assert.ok(Math.abs(trade.entryPrice*trade.quantity-125)<1e-8,entryTiming);
   assert.ok(Math.abs(result.equity.at(-1).cash-875)<1e-8,entryTiming);
  }
 }
});
test('custom per-trade targets can use the remaining cash without borrowing',()=>{
 const bars=[bar(0),bar(1),bar(2)];
 const result=portfolioBacktest({A:bars,B:bars},{...slots(2,['A','B']),capitalPerTradePct:75},{},
  {A:detection([setup(1,1)]),B:detection([setup(1,1)])});
 assert.deepEqual(result.trades.map(trade=>trade.quantity),[7.5,2.5]);
 assert.equal(result.equity.at(-1).cash,0);
});
test('fixed slots admit ranked concurrent trades, keep unused cash, and report all capacity blockers',()=>{
 const bars=[bar(0),bar(1),bar(2)];
 const r=portfolioBacktest({A:bars,B:bars,C:bars},slots(2),{},{A:detection([setup(1,1)]),B:detection([setup(1,1)]),C:detection([setup(1,2)])});
 assert.equal(r.openTrades.length,2);assert.equal(r.trades[0].quantity,5);assert.equal(r.trades[1].quantity,5);
 assert.equal(r.equity[1].cash,0);assert.equal(r.stats.endingEquity,1010);
 assert.deepEqual(r.decisions.at(-1).blockingPositions.map(t=>t.symbol),['A','B']);
 const one=portfolioBacktest({A:bars},slots(3,['A']),{},{A:detection([setup(1,1)])});
 assert.ok(Math.abs(one.equity[1].cash-2000/3)<1e-8);assert.equal(one.openTrades.length,1);
});
test('fixed slots size from opening equity rather than future closes and never resize old trades',()=>{
 const a=[bar(0),bar(1),bar(2,120,200,110,180)],b=[bar(0),bar(1),bar(2)];
 const r=portfolioBacktest({A:a,B:b},slots(3,['A','B']),{},{A:detection([setup(1,1)]),B:detection([setup(1,2)])});
 assert.ok(Math.abs(r.trades[0].quantity-10/3)<1e-8);
 assert.ok(Math.abs(r.trades[1].quantity-(1000+200/3)/3/100)<1e-8);
 assert.ok(r.equity.every(e=>e.cash>=-1e-8));
});
test('fixed slots reserve exit-candle capacity, optionally reuse it at close, and reject duplicate tickers',()=>{
 const a=[bar(0),bar(1),bar(2,95,100,85,99)],b=[bar(0),bar(1),bar(2)],c=b;
 const inputs={A:detection([setup(1,1)]),B:detection([setup(1,1)]),C:detection([setup(1,2)])};
 const normal=portfolioBacktest({A:a,B:b,C:c},slots(2),{},inputs);
 assert.equal(normal.trades.length,2);assert.equal(normal.decisions.at(-1).code,'portfolio-position-active');
 const close=portfolioBacktest({A:a,B:b,C:c},slots(2,['A','B','C'],{reentryAtClose:true}),{},inputs);
 assert.equal(close.trades.length,3);assert.equal(close.trades.at(-1).entryTiming,'close');
 const dup=portfolioBacktest({A:b,B:b},slots(3,['A','B']),{},{A:detection([setup(1,1),setup(2,2)]),B:detection([])});
 assert.equal(dup.trades.length,1);assert.equal(dup.decisions.at(-1).code,'symbol-position-active');
});
test('fixed slots account for fees, simultaneous exits, and each open position PnL independently',()=>{
 const a=[bar(0),bar(1),bar(2,80,85,79,82)],b=[bar(0),bar(1),bar(2,85,86,80,82)];
 const r=portfolioBacktest({A:a,B:b},slots(2,['A','B'],{commissionBps:10,slippageBps:5,limitBuffer:1}),{},{A:detection([setup(1,1)]),B:detection([setup(1,1)])});
 assert.equal(r.openTrades.length,0);assert.equal(r.stats.closedTrades,2);
 assert.ok(Math.abs(r.stats.endingEquity-1000-r.stats.realizedPnl)<1e-8);
 assert.ok(r.equity.every(e=>e.cash>=-1e-8));
});
test('one fixed slot retains the original frozen execution exactly for every close-entry option',()=>{
 const bars=backtestDemoBars();
 for(const stopMode of ['fixed','trailing','structure'])for(const reentryAtClose of [false,true])for(const overnightAtClose of [false,true]){
 const v=def(['A','B'],{stopMode,reentryAtClose,overnightAtClose});
 const old=portfolioBacktest({A:bars,B:bars},v),r=portfolioBacktest({A:bars,B:bars},{...v,engineVersion:2,allocationMode:'fixed-slots'});
 assert.deepEqual(r.trades,old.trades);assert.deepEqual(r.stats,old.stats);assert.deepEqual(r.decisions,old.decisions);
 }
});
test('multiple-slot prefixes reproduce full replay without future pivot or price information',()=>{
 const bars=backtestDemoBars(),v=slots(3,['A','B']);
 const full=portfolioBacktest({A:bars,B:bars},v);
 for(const n of [40,80,120,160])assert.deepEqual(portfolioBacktest({A:bars.slice(0,n),B:bars.slice(0,n)},v).equity,full.equity.slice(0,n));
 assert.throws(()=>portfolioBacktest({A:bars,B:bars},{...v,maximumPositions:1.5}),/Unsupported/);
});

test('slot budgets cap at remaining cash and an empty cash account never borrows for a free slot',()=>{
 const a=[bar(0),bar(1),bar(2,600,610,590,600)],b=[bar(0),bar(1),bar(2)];
 const r=portfolioBacktest({A:a,B:b,C:b},slots(3),{},{A:detection([setup(1,1)]),B:detection([setup(1,2)]),C:detection([setup(1,2)])});
 assert.ok(Math.abs(r.trades[1].quantity-20/3)<1e-8);assert.equal(r.decisions.at(-1).code,'insufficient-cash');
 assert.equal(r.equity.at(-1).cash,0);assert.equal(r.openTrades.length,2);
});
test('normal entries consume available slots before queued exit-candle close re-entries',()=>{
 const falling=[bar(0),bar(1),bar(2,99,102,94,101)],steady=[bar(0),bar(1),bar(2)];
 const v=slots(3,['A','B','C','D'],{reentryAtClose:true});
 const r=portfolioBacktest({A:falling,B:steady,C:steady,D:steady},v,{}, {A:detection([setup(1,1,{stop:95}),setup(2,2)]),B:detection([setup(1,1)]),C:detection([setup(1,2)]),D:detection([setup(1,2)])});
 assert.deepEqual(r.trades.map(t=>t.symbol),['A','B','C','A']);
 assert.equal(r.trades.at(-1).entryTiming,'close');assert.ok(r.decisions.some(d=>d.symbol==='D'&&d.action==='Skipped'));
});
