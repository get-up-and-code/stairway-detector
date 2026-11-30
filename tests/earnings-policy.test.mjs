import test from 'node:test';
import assert from 'node:assert/strict';
import {earningsDaysBefore,earningsGuard} from '../lib/earnings-policy.mjs';
import {portfolioBacktest,portfolioPolicy} from '../lib/portfolio-engine.mjs';
import {defaults} from '../lib/detector.mjs';
import {backtestDefaults} from '../lib/backtest.mjs';
import {loadEarningsInputs} from '../lib/storage/earnings-inputs.mjs';
import {loadSharedEarnings} from '../lib/storage/earnings.mjs';
const tradingDays=['2026-11-16','2026-11-17','2026-11-18','2026-11-19','2026-11-20','2026-11-23','2026-11-24','2026-11-25','2026-11-27','2026-11-30','2026-12-01','2026-12-02'];
const event={ticker:'AMD',eventDate:'2026-12-01',eventStatus:'scheduled'};
const inputs={status:'available',from:'2026-11-16',to:'2026-12-02',events:[event],tradingDays,knowledgeMode:'retrospective'};
const bar=(date,open=100)=>({date,open,high:103,low:99,close:102,volume:100});
const setup=(id,resolvedAt)=>({id,armedAt:0,resolvedAt,status:'Triggered',entry:100,stop:89.9,hl1:{index:0,price:90,confirmedAt:0,type:'low'}});
const definition=(allocationMode,entryTiming,days=1)=>({...portfolioPolicy,engineVersion:6,maximumPositions:3,allocationMode,entryTiming,symbols:['AMD'],config:defaults,execution:{...backtestDefaults},earningsDaysBefore:days});
test('1–5 trading days exclude weekends and Thanksgiving; announcement day stays blocked',()=>{
 const expected=['2026-11-30','2026-11-27','2026-11-25','2026-11-24','2026-11-23'];
 for(let days=1;days<=5;days++){
  const guard=earningsGuard({earningsDaysBefore:days},inputs);
  assert.equal(guard.blocked('AMD',expected[days-1]).startsOn,expected[days-1]);
  assert.ok(guard.entryReason('AMD','2026-12-01'));assert.equal(guard.entryReason('AMD','2026-12-02'),null);
  assert.equal(guard.entryReason('NVDA','2026-11-30'),null);
 }
 for(const value of [-1,1.5,6,'1',true])assert.throws(()=>earningsDaysBefore({earningsDaysBefore:value}),/1–5/);
 assert.equal(earningsGuard({},undefined).entryReason('AMD','2026-11-30'),null);
 assert.throws(()=>earningsGuard({earningsDaysBefore:1}),/saved earnings/);
});
test('every current entry timing and allocation closes at the first available regular open and blocks re-entry',()=>{
 const bars=['2026-11-24 10:00','2026-11-24 11:00','2026-11-25 10:00','2026-11-27 10:00','2026-11-30 04:00','2026-11-30 10:00','2026-12-01 10:00','2026-12-02 10:00'].map(date=>bar(date));
 for(const allocation of ['fixed-slots','equal-split'])for(const timing of ['trigger','same-close','close-confirmation']){
  const def=definition(allocation,timing),detections={AMD:{pivots:[],setups:[setup(1,1),setup(2,5),setup(3,6),setup(4,7)]}};
  const result=portfolioBacktest({AMD:bars},def,{earningsInputs:inputs},detections);
  assert.equal(result.trades[0].exitDate,'2026-11-30 10:00');assert.equal(result.trades[0].exitReason,'Earnings avoidance');
  assert.equal(result.trades[0].exitPrice,100);assert.ok(result.decisions.filter(d=>d.code==='earnings-avoidance').length>=2);
  assert.ok(result.trades.every(t=>!t.entryDate.startsWith('2026-11-30')&&!t.entryDate.startsWith('2026-12-01')));
  assert.deepEqual(result.earningsInputs,inputs);assert.ok(result.equity.every(e=>e.cash>=-1e-8));
 }
});
test('next-open confirmation cannot cross into the earnings window',()=>{
 const bars=['2026-11-25 10:00','2026-11-27 15:00','2026-11-30 10:00'].map(date=>bar(date));
 const result=portfolioBacktest({AMD:bars},definition('equal-split','close-confirmation'),{earningsInputs:inputs},{AMD:{pivots:[],setups:[setup(1,1)]}});
 assert.equal(result.trades.length,0);assert.equal(result.pendingEntries.length,0);assert.equal(result.decisions.at(-1).code,'earnings-avoidance');
});
test('historical inputs reject uncovered periods and explicitly label retrospective knowledge',async()=>{
 const base={definition:definition('fixed-slots','trigger'),from:'2026-11-16',to:'2026-12-02',sql:{},calendarLoader:async()=>tradingDays.map(date=>({date}))};
 const calendar={coverage:{fullCoverage:true},events:[event],observedAt:'2026-11-30T12:30:00Z',status:'available'};
 const result=await loadEarningsInputs({...base,earningsLoader:async()=>calendar});
 assert.equal(result.knowledgeMode,'retrospective');assert.deepEqual(result.events,[event]);
 await assert.rejects(loadEarningsInputs({...base,earningsLoader:async()=>({...calendar,coverage:{fullCoverage:false}})}),/does not cover/);
 const unavailable=await loadEarningsInputs({...base,live:true,earningsLoader:async()=>{throw Error('offline');}});
 assert.ok(earningsGuard(base.definition,unavailable).entryReason('AMD','2026-11-30'));
});
test('adjacent shared calendar snapshots cover a multi-month historical request',async()=>{
 const refreshes=[{id:'a',windowStart:'2026-09-01',windowEnd:'2026-10-31',observedAt:'2026-11-30T12:00:00Z'},{id:'b',windowStart:'2026-11-01',windowEnd:'2026-12-31',observedAt:'2026-11-30T12:00:00Z'}];
 const sql={unsafe:async query=>query.includes('FROM public.earnings_calendar_refreshes')?refreshes:[]};
 const result=await loadSharedEarnings({symbols:['AMD'],from:'2026-09-01',to:'2026-12-15',asOf:'2026-11-30T14:00:00Z'},sql);
 assert.equal(result.coverage.fullCoverage,true);assert.equal(result.status,'available');
});
