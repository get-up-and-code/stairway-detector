import test from 'node:test';
import assert from 'node:assert/strict';
import { detect } from '../lib/detector.mjs';

const candles = rows => rows.map(([open, high, low, close], index) => ({ date: `2026-08-03 ${String(index + 4).padStart(2, '0')}:00`, open, high, low, close, volume: 100 }));
test('a low wick before the high-confirmation candle is preserved for HL1 and stop placement', () => {
  const bars = candles([[95,100,90,95],[100,110,96,109],[109,109,95,107],[107,108,97,103],[101,102,98,101],[101,120,101,119],[119,119,111,116],[116,117,113,113.5]]);
  const result = detect(bars, { reversal: 5 });
  const setup = result.setups[0];
  assert.equal(setup.hl1.index, 2); assert.equal(setup.hl1.price, 95);
  assert.equal(setup.hl1.confirmedAt, 4); assert.equal(setup.stop, 94.9);
  assert.equal(result.pivots.find(p=>p.type==='high').confirmedAt, 3);
});
test('a high wick before the low-confirmation candle is also preserved', () => {
  const bars = candles([[95,100,90,95],[100,110,96,109],[109,109,97,103],[103,103,85,86],[86,96,86,87],[87,93,86,90],[90,93,89,90]]);
  const result = detect(bars, { reversal: 5 });
  assert.equal(result.pivots.at(-1).type, 'high');
  assert.equal(result.pivots.at(-1).index, 4);
  assert.equal(result.pivots.at(-1).price, 96);
  assert.equal(result.pivots.at(-1).confirmedAt, 6);
});
test('confirmation-pending wick recovery uses no future data', () => {
  const bars = candles([[95,100,90,95],[100,110,96,109],[109,109,95,107],[107,108,97,103],[101,102,98,101],[101,120,101,119],[119,119,111,116],[116,117,113,113.5]]);
  const full = detect(bars, { reversal: 5 });
  for(let count=1;count<=bars.length;count++) {
    const partial = detect(bars.slice(0,count), { reversal: 5 });
    assert.deepEqual(partial.pivots, full.pivots.filter(p=>p.confirmedAt<count));
    assert.deepEqual(partial.events, full.events.filter(e=>e.index<count));
  }
});
