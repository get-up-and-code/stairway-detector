import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { detect } from '../lib/detector.mjs';

const bars = JSON.parse(fs.readFileSync(new URL('./fixtures/nvda-july-august.json', import.meta.url)));
const options = { reversal: 1.5, peakSource: 'body', reversalConfirmation: 'wick', entryBuffer: 1.06, stopBuffer: 0.51 };

test('body peaks and wick confirmation recover the manually identified NVDA sequence', () => {
  const setup = detect(bars, options).setups[0];
  assert.equal(bars[setup.h1.index].date, '2026-07-31 05:00');
  assert.equal(setup.h1.price, 198.47);
  assert.equal(bars[setup.hl1.index].date, '2026-07-31 10:00');
  assert.equal(setup.hl1.price, 194.95);
  assert.equal(bars[setup.h2.index].date, '2026-08-03 04:00');
  assert.equal(bars[setup.armedAt].date, '2026-08-03 07:00');
  assert.equal(bars[setup.resolvedAt].date, '2026-08-03 10:00');
  assert.equal(setup.entry, 203.06);
  assert.equal(setup.stop, 194.44);
});

test('optional confirmation remains causal through every replay prefix', () => {
  const full = detect(bars, options);
  for (let count = 1; count <= bars.length; count++) {
    const partial = detect(bars.slice(0, count), options);
    assert.deepEqual(partial.pivots, full.pivots.filter(p => p.confirmedAt < count));
    assert.deepEqual(partial.events, full.events.filter(e => e.index < count));
  }
});

test('defaults retain wick peaks and close confirmation', () => {
  assert.deepEqual(detect(bars, { reversal: 3 }), detect(bars, { reversal: 3, peakSource: 'wick', reversalConfirmation: 'close' }));
  assert.throws(() => detect(bars, { peakSource: 'unknown' }), /Invalid peak/);
});
