import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { detect } from '../lib/detector.mjs';
import { backtest } from '../lib/backtest.mjs';

test('one-candle separation is identical to Off on all eight frozen stock replays', () => {
  for(const year of [2025,2026]) for(const symbol of ['amd','tsla','nvda','spy']) {
    const r=JSON.parse(fs.readFileSync(new URL(`../research/${year}-baseline/${symbol}.json`,import.meta.url)));
    const base=detect(r.bars,r.config);
    const filtered=detect(r.bars,{...r.config,minSwingBars:1});
    assert.deepEqual(filtered,base,`${symbol} ${year} width=1 must not stall`);
    assert.deepEqual(backtest(r.bars,filtered,r.backtestOptions,r.config.stopBuffer,r.config.minHigherLowPct).stats,r.backtest.stats);
  }
});

test('wider separation filters candidates without starving later pivots or ATR updates', () => {
  const r=JSON.parse(fs.readFileSync(new URL('../research/2026-baseline/tsla.json',import.meta.url)));
  const base=detect(r.bars,r.config);
  for(const minSwingBars of [2,3,4,8,24,48]) {
    const result=detect(r.bars,{...r.config,minSwingBars});
    assert.deepEqual(result.pivots,base.pivots);
    assert.deepEqual(result.reversalState,base.reversalState);
    assert.equal(result.setups.length,base.setups.filter(s=>[s.h1.index-s.l0.index,s.hl1.index-s.h1.index,s.h2.index-s.hl1.index].every(width=>width>=minSwingBars)).length);
  }
});

test('rejecting an early narrow candidate does not prevent later wider setups', () => {
  const rows=[[95,100,90,95],[100,110,96,109],[109,109,95,107],[107,108,97,103],[101,102,98,101],[101,120,101,119],[119,119,111,116],[116,117,113,113.5],[113,114,112,113],[113,114,111.5,113],[113,114,108,109],[109,110,109,110],[110,115,110,114],[114,118,113,117],[117,121,116,119],[119,130,118,129],[129,129,124,125],[125,126,121,122]];
  const bars=rows.map(([open,high,low,close],index)=>({date:`2026-10-12 ${String(4+index).padStart(2,'0')}:00`,open,high,low,close,volume:100}));
  const base=detect(bars,{reversal:5});
  const widths=base.setups.map(s=>Math.min(s.h1.index-s.l0.index,s.hl1.index-s.h1.index,s.h2.index-s.hl1.index));
  const minimum=widths[0]+1;
  assert.ok(widths.some((width,index)=>index>0&&width>=minimum));
  const result=detect(bars,{reversal:5,minSwingBars:minimum});
  assert.deepEqual(result.pivots,base.pivots);
  assert.equal(result.setups.some(s=>s.armedAt===base.setups[0].armedAt),false);
  assert.ok(result.setups.some(s=>s.armedAt>base.setups[0].armedAt));
});
