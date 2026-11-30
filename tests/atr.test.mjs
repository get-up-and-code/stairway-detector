import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { calculateAtr, detect } from '../lib/detector.mjs';
import { backtest } from '../lib/backtest.mjs';

const candles = rows => rows.map(([open,high,low,close], i) => ({date:`2026-10-12 ${String(4+i).padStart(2,'0')}:00`,open,high,low,close}));
const bars = candles([[100,102,98,100],[100,110,99,109],[109,110,104,109],[109,109,103,104],[104,105,102,103],[103,104,101,102],[102,110,102,109]]);
const config = { reversalMode:'atr', atrPeriod:2, atrMultiplier:1 };

test('Wilder ATR seeds with mean true range, includes gaps and uses RMA thereafter', () => {
  const values = calculateAtr(candles([[100,102,98,100],[110,112,109,111],[111,113,110,112]]),2);
  assert.deepEqual(values,[null,8,5.5]);
});

test('ATR warms up, locks distance through the leg and refreshes only after confirmation', () => {
  assert.equal(detect(bars.slice(0,1),config).reversalState.distance,null);
  const seeded = detect(bars.slice(0,2),config);
  assert.equal(seeded.pivots.length,0);
  assert.equal(seeded.reversalState.distance,7.5);
  const waiting = detect(bars.slice(0,5),config);
  assert.equal(waiting.pivots.length,0);
  assert.equal(waiting.reversalState.distance,7.5);
  assert.equal(waiting.reversalState.atr,4.6875);
  const confirmed = detect(bars.slice(0,6),config);
  const peak = confirmed.pivots.find(p=>p.type==='high');
  assert.equal(peak.confirmedAt,5);
  assert.equal(peak.reversalDistance,7.5);
  assert.equal(confirmed.reversalState.lockedAt,5);
  assert.equal(confirmed.reversalState.distance,3.84375);
});

test('ATR pivots and backtest execution remain causal through all replay prefixes', () => {
  const fixture = JSON.parse(fs.readFileSync(new URL('./fixtures/nvda-july-august.json',import.meta.url)));
  const settings = {...config,atrPeriod:14,atrMultiplier:2,peakSource:'body',reversalConfirmation:'wick'};
  const full = detect(fixture,settings);
  assert.ok(full.pivots.length>4);
  const simulation = backtest(fixture,full,{entrySession:'all',stopMode:'structure'});
  for(let count=1;count<=fixture.length;count++) {
    const prefix=fixture.slice(0,count), partial=detect(prefix,settings);
    assert.deepEqual(partial.pivots,full.pivots.filter(p=>p.confirmedAt<count));
    assert.deepEqual(partial.events,full.events.filter(e=>e.index<count));
    assert.deepEqual(backtest(prefix,partial,{entrySession:'all',stopMode:'structure'}).decisions,simulation.decisions.filter(d=>d.index<count));
  }
});

test('percentage results ignore ATR tuning and remain the default', () => {
  assert.deepEqual(detect(bars),detect(bars,{reversalMode:'percent',atrPeriod:50,atrMultiplier:8}));
  for(const invalid of [{reversalMode:'unknown'},{atrPeriod:1},{atrPeriod:2.5},{atrMultiplier:0},{atrMultiplier:NaN}]) assert.throws(()=>detect(bars,invalid),/Invalid ATR/);
});

test('flat candles cannot confirm zero-distance ATR reversals', () => {
  const flat=candles(Array.from({length:6},()=>[100,100,100,100]));
  assert.equal(detect(flat,config).pivots.length,0);
  assert.equal(detect([],config).reversalState.distance,null);
});
