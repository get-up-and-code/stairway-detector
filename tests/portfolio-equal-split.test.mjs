import test from 'node:test';
import assert from 'node:assert/strict';
import {portfolioBacktest,portfolioPolicy} from '../lib/portfolio-engine.mjs';
import {defaults} from '../lib/detector.mjs';
import {backtestDefaults} from '../lib/backtest.mjs';
import {backtestDemoBars} from '../lib/demo.mjs';
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,`${a} != ${b}`);
const bar=(i,close=100,low=98,open=99)=>({date:`2026-10-12 ${10+i}:00`,open,high:Math.max(open,close)+2,low,close,volume:100});
const setup=(id,index,stop=89.9)=>({id,armedAt:0,resolvedAt:index,status:'Triggered',entry:100,stop,hl1:{index:0,price:stop+0.1,confirmedAt:0,type:'low'}});
const detection=setups=>({setups,pivots:[]});
const definition=(symbols=['A','B','C'],extra={})=>({...portfolioPolicy,engineVersion:3,allocationMode:'equal-split',maximumPositions:3,symbols,config:defaults,execution:{...backtestDefaults,entrySession:'all',stopMode:'fixed',...extra}});
const run=(datasets,signals,extra={})=>portfolioBacktest(datasets,definition(Object.keys(datasets),extra),{},Object.fromEntries(Object.entries(signals).map(([s,v])=>[s,detection(v)])));

test('profit-gated trailing keeps the initial stop until the candidate covers modeled costs',()=>{
 const bars=[bar(0),bar(1,100),bar(2,104),bar(3,106,102),bar(4,109,105),bar(5,111,108)];
 const signals={A:{setups:[setup(1,1)],pivots:[98,100.2,105,108].map((price,i)=>({type:'low',price,index:i+2,confirmedAt:i+2}))}};
 const version={...definition(['A'],{stopMode:'trailing',commissionBps:10,slippageBps:10}),engineVersion:6,entryTiming:'same-close',earningsDaysBefore:0};
 const baseline=portfolioBacktest({A:bars},version,{},signals);
 const gated=portfolioBacktest({A:bars},{...version,execution:{...version.execution,profitGatedTrailing:true}},{},signals);
 assert.deepEqual(baseline.trades[0].stopHistory.map(s=>s.price),[89.9,97.9,100.1,104.9]);
 assert.deepEqual(gated.trades[0].stopHistory.map(s=>s.price),[89.9,104.9]);
 assert.equal(gated.trades[0].stopHistory.at(-1).index,6);
});

test('equal split invests fully, reduces earlier holdings, and leaves exit proceeds idle',()=>{
 const a=[bar(0),bar(1),bar(2,120),bar(3,120),bar(4,120)],b=[bar(0),bar(1),bar(2),bar(3),bar(4,85,79,80)],c=[bar(0),bar(1),bar(2),bar(3),bar(4)];
 const r=run({A:a,B:b,C:c},{A:[setup(1,1)],B:[setup(1,2)],C:[setup(1,3)]});
 near(r.trades[0].initialQuantity,10);near(r.equity[1].cash,0);
 near(r.trades[0].quantity,10/3);near(r.trades[2].quantity,4);
 near(r.trades[1].pnl,-80);near(r.equity.at(-1).cash,320);
 near(r.stats.realizedPnl,160/3);near(r.stats.unrealizedPnl,200/3);
 near(r.stats.endingEquity,1120);assert.equal(r.stats.closedTrades,1);assert.equal(r.stats.wins,0);
 assert.equal(r.fills.filter(f=>f.reason==='Equal-split allocation reduction').length,3);
 assert.equal(r.trades[0].currentStop,89.9);
});

test('rebalance increases underweight holdings using weighted cost basis and accounts for all final exits',()=>{
 const a=[bar(0),bar(1),bar(2),bar(3,50,49,50),bar(4,9,8,9)],b=[bar(0),bar(1),bar(2),bar(3,200),bar(4,9,8,9)],c=[bar(0),bar(1),bar(2),bar(3),bar(4,9,8,9)];
 const r=run({A:a,B:b,C:c},{A:[setup(1,1,10)],B:[setup(1,2,10)],C:[setup(1,3,10)]});
 assert.ok(r.fills.some(f=>f.tradeId===1&&f.reason==='Equal-split allocation increase'));
 near(r.trades[0].averageEntryPrice,80);near(r.trades[0].entryPrice,100);
 near(r.stats.endingEquity,1000+r.stats.realizedPnl);near(r.stats.unrealizedPnl,0);
 near(r.trades.reduce((sum,t)=>sum+t.pnl,0),r.stats.realizedPnl);
 near(r.fills.reduce((sum,f)=>sum+f.realizedPnl,0),r.stats.realizedPnl);
 assert.equal(r.openTrades.length,0);
});

test('fees and slippage are paid on every fill, equal weights are post-cost, and cash never borrows',()=>{
 const a=[bar(0),bar(1),bar(2),bar(3,80,79,80)],b=[bar(0),bar(1),bar(2),bar(3,80,79,80)];
 const r=run({A:a,B:b},{A:[setup(1,1)],B:[setup(1,2)]},{commissionBps:10,slippageBps:5});
 const buys=r.fills.filter(f=>f.side==='Buy');assert.ok(buys.every(f=>f.price===100.05));
 const reduction=r.fills.find(f=>f.reason==='Equal-split allocation reduction');near(reduction.price,99.95);
 const aRemaining=r.trades[0].initialQuantity-reduction.quantity;near(aRemaining,r.trades[1].initialQuantity);
 assert.ok(r.fills.every(f=>f.commission>0));assert.ok(r.equity.every(e=>e.cash>=-1e-8&&e.exposurePct<=100.000001));
 near(r.stats.endingEquity,1000+r.stats.realizedPnl);assert.equal(r.stats.closedTrades,2);
});

test('entries require close confirmation, bypass stop-limit ceiling, and stops start next candle',()=>{
 const bars=[bar(0),bar(1,110,95),bar(2,80,79,80)];
 const r=run({A:bars},{A:[setup(1,1)]});assert.equal(r.trades[0].entryPrice,110);assert.equal(r.trades[0].entryTiming,'close');assert.equal(r.trades[0].exitDate,bars[2].date);
 const failed=run({A:[bar(0),bar(1,99)]},{A:[setup(1,1)]});assert.equal(failed.fills.length,0);
 const broken=run({A:[bar(0),bar(1,105,88)]},{A:[setup(1,1)]});assert.equal(broken.fills.length,0);
});

test('missing held-ticker closes skip an admission without partially executing a rebalance',()=>{
 const a=[bar(0),bar(1),bar(3)],b=[bar(0),bar(1),bar(2),bar(3)];
 const r=run({A:a,B:b},{A:[setup(1,1)],B:[setup(1,2)]});
 assert.equal(r.trades.length,1);assert.equal(r.fills.length,1);assert.equal(r.decisions.at(-1).code,'rebalance-missing-price');near(r.trades[0].quantity,10);
});

test('same-candle selection respects rank, duplicate ticker blocks, and capacity identifies blockers',()=>{
 const bars=[bar(0),bar(1),bar(2)];
 const v={...definition(),maximumPositions:2};
 const detections={A:detection([setup(1,1),setup(2,2)]),B:detection([setup(1,1)]),C:detection([setup(1,2)])};
 const r=portfolioBacktest({C:bars,B:bars,A:bars},v,{},detections);
 assert.deepEqual(r.trades.map(t=>t.symbol),['A','B']);assert.equal(r.decisions[2].code,'symbol-position-active');
 assert.deepEqual(r.decisions.at(-1).blockingPositions.map(t=>t.symbol),['A','B']);
 near(r.openTrades[0].quantity,5);near(r.openTrades[1].quantity,5);
});

test('exit-candle replacement obeys the frozen close re-entry option',()=>{
 const a=[bar(0),bar(1),bar(2,80,79,80)],b=[bar(0),bar(1),bar(2)];
 for(const reentryAtClose of [false,true]){
 const v={...definition(['A','B'],{reentryAtClose}),maximumPositions:1};
 const r=portfolioBacktest({A:a,B:b},v,{}, {A:detection([setup(1,1)]),B:detection([setup(1,2)])});
 assert.equal(r.trades.length,reentryAtClose?2:1);
 }
});

test('equal split remains causal across exits and optional overnight entries',()=>{
 const bars=backtestDemoBars();
 for(const stopMode of ['fixed','trailing','structure'])for(const overnightAtClose of [false,true]){
 const v=definition(['A','B'],{stopMode,overnightAtClose,reentryAtClose:true,commissionBps:2,slippageBps:5});
 const full=portfolioBacktest({A:bars,B:bars},v);
 for(const n of [40,80,120,160]){
 const partial=portfolioBacktest({A:bars.slice(0,n),B:bars.slice(0,n)},v);
 assert.deepEqual(partial.equity,full.equity.slice(0,n));
 assert.deepEqual(partial.fills,full.fills.filter(f=>f.date<=bars.slice(0,n).at(-1).date));
 near(partial.stats.endingEquity,1000+partial.stats.realizedPnl+partial.stats.unrealizedPnl);
 }
 }
});
