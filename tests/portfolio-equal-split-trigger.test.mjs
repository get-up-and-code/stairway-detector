import test from 'node:test';
import assert from 'node:assert/strict';
import {portfolioBacktest,portfolioPolicy} from '../lib/portfolio-engine.mjs';
import {defaults} from '../lib/detector.mjs';
import {backtestDefaults} from '../lib/backtest.mjs';
import {backtestDemoBars} from '../lib/demo.mjs';
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,`${a} != ${b}`);
const bar=(i,open=99,high=102,low=98,close=101)=>({date:`2026-10-12 ${10+i}:00`,open,high,low,close,volume:100});
const setup=(id,resolvedAt,extra={})=>({id,armedAt:0,resolvedAt,status:'Triggered',entry:100,stop:89.9,hl1:{index:0,price:90,confirmedAt:0,type:'low'},...extra});
const detection=setups=>({setups,pivots:[]});
const def=(symbols=['A','B'],execution={})=>({...portfolioPolicy,engineVersion:4,allocationMode:'equal-split',maximumPositions:3,symbols,config:defaults,execution:{...backtestDefaults,entrySession:'all',...execution}});

test('equal split enters at trigger even if candle closes below it; stop-limit gaps remain unfilled',()=>{
 const bars=[bar(0),bar(1,99,103,95,97)];
 const r=portfolioBacktest({A:bars},def(['A']),{},{A:detection([setup(1,1)])});
 assert.equal(r.trades[0].entryPrice,100);assert.equal(r.trades[0].entryTiming,'trigger');near(r.trades[0].initialQuantity,10);
 const gap=portfolioBacktest({A:[bar(0),bar(1,105,106,104,105)]},def(['A']),{},{A:detection([setup(1,1)])});
 assert.equal(gap.fills.length,0);assert.equal(gap.decisions[0].code,'limit-unfilled');
});

test('trigger rebalance uses held candle opens, never future closes, and leaves stop history intact',()=>{
 const a=[bar(0),bar(1),bar(2,120,200,110,190)],b=[bar(0),bar(1),bar(2)];
 const signals={A:detection([setup(1,1)]),B:detection([setup(1,2)])};
 const r=portfolioBacktest({A:a,B:b},def(),{},signals);
 const sale=r.fills.find(f=>f.reason==='Equal-split allocation reduction');near(sale.price,120);near(sale.quantity,5);near(r.trades[1].initialQuantity,6);
 assert.equal(r.trades[0].currentStop,89.9);
 const changed=portfolioBacktest({A:a.map((v,i)=>i===2?{...v,close:150}:v),B:b},def(),{},signals);
 assert.deepEqual(changed.fills,r.fills);
 const unfilled=portfolioBacktest({A:a,B:[...b.slice(0,2),bar(2,105,106,104,105)]},def(),{},signals);
 assert.equal(unfilled.fills.length,1);near(unfilled.trades[0].quantity,10);assert.equal(unfilled.decisions.at(-1).code,'limit-unfilled');
});

test('trigger entries preserve ambiguous-entry rejection and adverse entry-candle stops',()=>{
 const bars=[bar(0),bar(1,99,102,85,98)];
 const r=portfolioBacktest({A:bars},def(['A']),{},{A:detection([setup(1,1)])});
 assert.equal(r.stats.closedTrades,1);near(r.trades[0].exitPrice,89.9);assert.ok(r.trades[0].flags.includes('Entry / stop order unknown; adverse same-candle stop assumed'));
 const ambiguous=portfolioBacktest({A:[bar(0),bar(1,99,102,89.95,101)]},def(['A']),{},{A:detection([setup(1,1,{status:'Ambiguous'})])});
 assert.equal(ambiguous.fills.length,0);assert.equal(ambiguous.decisions[0].code,'ambiguous-entry');
});

test('non-gap stop proceeds are unavailable to trigger allocations and all fill accounting balances',()=>{
 const a=[bar(0),bar(1),bar(2,100,101,85,95)],b=[bar(0),bar(1),bar(2)];
 const r=portfolioBacktest({A:a,B:b},def(),{},{A:detection([setup(1,1)]),B:detection([setup(1,2)])});
 const sale=r.fills.find(f=>f.reason==='Equal-split allocation reduction');near(sale.quantity,5);near(sale.price,100);
 near(r.trades[1].initialQuantity,5);near(r.trades[0].pnl,-50.5);
 for(const p of r.equity)near(p.value,1000+p.realized+p.unrealized);
 assert.ok(r.trades[0].flags.some(f=>f.includes('trigger rebalances precede non-gap stops')));
});

test('same-candle entrants retain their entry reference price during later allocations',()=>{
 const bars=[bar(0),bar(1,80,110,79,100)];
 const signals={A:detection([setup(1,1,{stop:70,hl1:{index:0,price:71}})]),B:detection([setup(1,1,{stop:70,hl1:{index:0,price:71}})])};
 const r=portfolioBacktest({A:bars,B:bars},def(),{},signals);
 const sale=r.fills.find(f=>f.reason==='Equal-split allocation reduction');near(sale.price,100);near(sale.quantity,5);near(r.stats.endingEquity,1000);
});

test('one-position trigger equal split matches original execution across exits and close options',()=>{
 const bars=backtestDemoBars();
 for(const stopMode of ['fixed','trailing','structure'])for(const overnightAtClose of [false,true])for(const reentryAtClose of [false,true]){
 const v={...def(['A'],{stopMode,overnightAtClose,reentryAtClose,commissionBps:2,slippageBps:5,limitBuffer:1}),maximumPositions:1};
 const r=portfolioBacktest({A:bars},v),old=portfolioBacktest({A:bars},{...v,engineVersion:1,allocationMode:'full-cash'});
 assert.deepEqual(r.trades.map(t=>[t.setupId,t.entryDate,t.exitDate,t.entryPrice,t.exitPrice]),old.trades.map(t=>[t.setupId,t.entryDate,t.exitDate,t.entryPrice,t.exitPrice]));
 near(r.stats.endingEquity,old.stats.endingEquity);
 }
});

test('multiple-position trigger replay stays causal and includes costs on all allocations',()=>{
 const bars=backtestDemoBars(),v=def(['A','B'],{commissionBps:2,slippageBps:5,reentryAtClose:true,overnightAtClose:true});
 const full=portfolioBacktest({A:bars,B:bars},v);
 for(const n of [40,80,120,160]){
 const part=portfolioBacktest({A:bars.slice(0,n),B:bars.slice(0,n)},v);
 assert.deepEqual(part.equity,full.equity.slice(0,n));assert.deepEqual(part.fills,full.fills.filter(f=>f.date<=bars.slice(0,n).at(-1).date));
 near(part.stats.endingEquity,1000+part.stats.realizedPnl+part.stats.unrealizedPnl);assert.ok(part.equity.every(p=>p.cash>=-1e-8));
 }
});
