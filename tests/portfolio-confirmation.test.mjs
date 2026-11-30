import test from 'node:test';
import assert from 'node:assert/strict';
import {portfolioBacktest,portfolioPolicy} from '../lib/portfolio-engine.mjs';
import {defaults} from '../lib/detector.mjs';
import {backtestDefaults} from '../lib/backtest.mjs';
import {backtestDemoBars} from '../lib/demo.mjs';
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,`${a} != ${b}`);
const bar=(hour,open=100,high=112,low=98,close=105)=>({date:`2026-10-12 ${String(hour).padStart(2,'0')}:00`,open,high,low,close,volume:100});
const setup=(id,resolvedAt)=>({id,armedAt:0,resolvedAt,status:'Triggered',entry:100,stop:89.9,hl1:{index:0,price:90,confirmedAt:0,type:'low'}});
const detection=setups=>({setups,pivots:[]});
const def=(allocationMode='fixed-slots',extra={})=>({...portfolioPolicy,engineVersion:5,entryTiming:'close-confirmation',allocationMode,maximumPositions:3,symbols:['A','B'],config:defaults,execution:{...backtestDefaults,entrySession:'all',...extra}});

test('both allocations confirm at close and fill at the next actual open, including a gap above the old ceiling',()=>{
 const bars=[bar(10),bar(11),bar(12,110,115,109,114)];
 for(const mode of ['fixed-slots','equal-split']){
 const v={...def(mode),symbols:['A']};const r=portfolioBacktest({A:bars},v,{}, {A:detection([setup(1,1)])});
 assert.equal(r.trades[0].entryDate,bars[2].date);assert.equal(r.trades[0].entryPrice,110);assert.equal(r.trades[0].confirmedAt,bars[1].date);assert.equal(r.trades[0].entryTiming,'next-open');
 near(r.trades[0].initialQuantity,(mode==='fixed-slots'?1000/3:1000)/110);
 const part=portfolioBacktest({A:bars.slice(0,2)},v,{}, {A:detection([setup(1,1)])});assert.equal(part.trades.length,0);assert.equal(part.pendingEntries.length,1);assert.equal(part.decisions[0].code,'close-confirmed');
 }
});

test('failed confirmation and invalid next open cancel without fills or allocation changes',()=>{
 for(const mode of ['fixed-slots','equal-split'])for(const [close,low,nextOpen]of [[99,98,105],[105,89,105],[105,98,99],[105,98,85]]){
 const bars=[bar(10),bar(11,100,112,low,close),bar(12,nextOpen,112,Math.min(80,nextOpen),105)];
 const r=portfolioBacktest({A:bars},{...def(mode),symbols:['A']},{},{A:detection([setup(1,1)])});assert.equal(r.fills.length,0);assert.equal(r.pendingEntries.length,0);
 }
});

test('regular-hours waiting cancels on intervening structure violation and never fills outside eligible hours',()=>{
 for(const broken of [false,true]){
 const bars=[bar(14),bar(15),bar(16,103,106,broken?89:98,104),{...bar(10,108,112,107,110),date:'2026-10-13 10:00'}];
 const r=portfolioBacktest({A:bars},{...def('equal-split',{entrySession:'regular'}),symbols:['A']},{},{A:detection([setup(1,1)])});
 assert.equal(r.trades.length,broken?0:1);if(!broken)assert.equal(r.trades[0].entryDate,bars[3].date);
 }
});

test('next-open stops activate on the fill candle, fees balance, and confirmation quantities never borrow',()=>{
 for(const mode of ['fixed-slots','equal-split']){
 const bars=[bar(10),bar(11),bar(12,100,110,85,105)];
 const r=portfolioBacktest({A:bars},{...def(mode,{commissionBps:2,slippageBps:5}),symbols:['A']},{},{A:detection([setup(1,1)])});
 assert.equal(r.stats.closedTrades,1);near(r.trades[0].exitPrice,89.9*0.9995);assert.equal(r.trades[0].exitDate,bars[2].date);
 near(r.stats.endingEquity,1000+r.stats.realizedPnl);assert.ok(r.equity.every(p=>p.cash>=-1e-8));
 }
});

test('same-open ranking and capacity work identically for both allocation modes',()=>{
 const bars=[bar(10),bar(11),bar(12)];
 for(const mode of ['fixed-slots','equal-split']){
 const v={...def(mode),symbols:['C','B','A'],maximumPositions:2};
 const r=portfolioBacktest({C:bars,B:bars,A:bars},v,{},Object.fromEntries(['C','B','A'].map(s=>[s,detection([setup(1,1)])])));
 assert.deepEqual(r.trades.map(t=>t.symbol),['A','B']);assert.equal(r.decisions.at(-1).code,'same-candle-selection');assert.equal(r.decisions.at(-1).blockingPositions.length,2);
 }
});

test('explicit trigger timing preserves all earlier trigger engine results',()=>{
 const bars=backtestDemoBars();
 for(const mode of ['fixed-slots','equal-split']){
 const v={...def(mode),entryTiming:'trigger'},legacy={...v,engineVersion:mode==='fixed-slots'?2:4};
 const a=portfolioBacktest({A:bars,B:bars},v),b=portfolioBacktest({A:bars,B:bars},legacy);
 assert.deepEqual(a.stats,b.stats);assert.deepEqual(a.trades,b.trades);assert.deepEqual(a.decisions,b.decisions);
 }
 assert.throws(()=>portfolioBacktest({A:bars,B:bars},{...def(),entryTiming:'invalid'}),/entry timing/);
});

test('overnight and exit-candle exceptions confirm first, then wait for the following open',()=>{
 const overnight=[bar(7),bar(8),bar(9),bar(10),bar(11,108,112,107,110)];
 for(const enabled of [false,true]){
 const v={...def('equal-split',{entrySession:'regular',overnightAtClose:enabled}),symbols:['A']};
 const r=portfolioBacktest({A:overnight},v,{}, {A:detection([setup(1,1)])});
 assert.equal(r.trades.length,enabled?1:0);if(enabled){assert.equal(r.trades[0].confirmedAt,overnight[3].date);assert.equal(r.trades[0].entryDate,overnight[4].date);}
 }
 const a=[bar(10),bar(11),bar(12),bar(13,100,110,85,95),bar(14)],b=[bar(10),bar(11),bar(12),bar(13),bar(14)];
 for(const enabled of [false,true]){
 const v={...def('fixed-slots',{reentryAtClose:enabled}),maximumPositions:1};
 const r=portfolioBacktest({A:a,B:b},v,{}, {A:detection([setup(1,1)]),B:detection([setup(1,3)])});
 assert.equal(r.trades.length,enabled?2:1);if(enabled){assert.equal(r.trades[1].confirmedAt,b[3].date);assert.equal(r.trades[1].entryDate,b[4].date);}
 }
});

test('confirmation replay prefixes are causal for both allocations and all exit modes',()=>{
 const bars=backtestDemoBars();
 for(const mode of ['fixed-slots','equal-split'])for(const stopMode of ['fixed','trailing','structure']){
 const v=def(mode,{stopMode,commissionBps:2,slippageBps:5,overnightAtClose:true,reentryAtClose:true}),full=portfolioBacktest({A:bars,B:bars},v);
 for(const n of [40,80,120,160]){
 const part=portfolioBacktest({A:bars.slice(0,n),B:bars.slice(0,n)},v);assert.deepEqual(part.equity,full.equity.slice(0,n));assert.deepEqual(part.fills,full.fills.filter(f=>f.date<=bars.slice(0,n).at(-1).date));
 near(part.stats.endingEquity,1000+part.stats.realizedPnl+part.stats.unrealizedPnl);
 }
 }
});

test('explicit same-close mode restores original equal-split results exactly and supports fixed slots',()=>{
 const bars=backtestDemoBars();
 const v={...def('equal-split'),engineVersion:6,entryTiming:'same-close'};
 const original=portfolioBacktest({A:bars,B:bars},{...v,engineVersion:3});
 const restored=portfolioBacktest({A:bars,B:bars},v);
 assert.deepEqual(restored.stats,original.stats);assert.deepEqual(restored.trades,original.trades);assert.deepEqual(restored.fills,original.fills);assert.deepEqual(restored.decisions,original.decisions);
 for(const mode of ['fixed-slots','equal-split']){
 const data=[bar(10),bar(11,100,112,98,105)];
 const r=portfolioBacktest({A:data},{...v,symbols:['A'],allocationMode:mode},{},{A:detection([setup(1,1)])});
 assert.equal(r.trades[0].entryDate,data[1].date);assert.equal(r.trades[0].entryPrice,105);assert.equal(r.trades[0].entryTiming,'close');
 near(r.trades[0].initialQuantity,(mode==='fixed-slots'?1000/3:1000)/105);
 for(const n of [40,80,120]){const definition={...v,allocationMode:mode};const full=portfolioBacktest({A:bars,B:bars},definition),part=portfolioBacktest({A:bars.slice(0,n),B:bars.slice(0,n)},definition);assert.deepEqual(part.equity,full.equity.slice(0,n));}
 }
});
