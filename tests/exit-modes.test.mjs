import test from 'node:test';
import assert from 'node:assert/strict';
import { backtest } from '../lib/backtest.mjs';

const bars = [[95,99,90,95],[99,102,98,101],[108,110,105,109],[109,113,104,112],[110,112,104,111]].map(([open,high,low,close], index) => ({date:`2026-10-12 ${10+index}:00`,open,high,low,close}));
const setup = {id:1,armedAt:0,resolvedAt:1,status:'Triggered',entry:100,stop:89.9,hl1:{index:0,price:90,type:'low',confirmedAt:0}};
const detection = {setups:[setup],pivots:[{index:2,price:105,type:'low',confirmedAt:3}]};
const run = (stopMode, candles=bars, result=detection, minimum=0) => backtest(candles,result,{stopMode,entrySession:'all'},0.1,minimum);

test('three exit modes distinguish initial, second-most-recent and most-recent HL stops', () => {
  for (const mode of ['fixed','trailing']) {
    const trade = run(mode).trades[0];
    assert.equal(trade.status,'Open');
    assert.equal(trade.currentStop,89.9);
  }
  const trade = run('structure').trades[0];
  assert.equal(trade.exitIndex,4); // A breach on confirmation candle 3 cannot execute the new level.
  assert.equal(trade.exitPrice,104.9);
  assert.equal(trade.exitReason,'Structure break');
  assert.equal(trade.stopHistory[1].index,4);
  assert.equal(trade.stopHistory[1].pivotIndex,2);
});

test('structure stop gaps fill at worse open and consume competing entries that candle', () => {
  const candles = bars.map(b=>({...b}));
  candles[4] = {...candles[4],open:103,low:102};
  const result = {...detection,setups:[setup,{...setup,id:2,resolvedAt:4}]};
  const r = run('structure',candles,result);
  assert.equal(r.trades[0].exitPrice,103);
  assert.equal(r.trades[0].exitReason,'Gap through structure stop');
  assert.equal(r.trades.length,1);
  assert.match(r.decisions[1].reason,/no same-candle re-entry/);
});

test('structure exits respect higher-low qualification and cannot lower the stop', () => {
  assert.equal(run('structure',bars,detection,20).trades[0].status,'Open');
  const result = {...detection,pivots:[...detection.pivots,{index:3,price:100,type:'low',confirmedAt:4}]};
  const candles = bars.map(b=>({...b,low:Math.max(b.low,106),high:Math.max(b.high,108),open:Math.max(b.open,107),close:Math.max(b.close,107)}));
  candles[0]=bars[0]; candles[1]=bars[1]; candles[2]=bars[2];
  const trade = run('structure',candles,result).trades[0];
  assert.equal(trade.currentStop,104.9);
  assert.equal(trade.higherLows.length,2);
});

test('structure exit histories and decisions are causal across replay prefixes', () => {
  const full = run('structure');
  for(let count=2;count<=bars.length;count++) {
    const r = run('structure',bars.slice(0,count));
    assert.deepEqual(r.decisions,full.decisions.filter(d=>d.index<count));
    assert.deepEqual(r.trades[0].stopHistory,full.trades[0].stopHistory.filter(s=>s.confirmedAt==null || s.confirmedAt<count));
    assert.equal(r.trades[0].status,count<=4?'Open':'Closed');
  }
  assert.throws(()=>run('invalid'),/Invalid execution/);
});
