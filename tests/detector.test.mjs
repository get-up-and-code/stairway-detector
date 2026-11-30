import test from 'node:test';
import assert from 'node:assert/strict';
import { detect, normalizeBars, parseImport, marketTime } from '../lib/detector.mjs';
import { demoBars } from '../lib/demo.mjs';

const fixture = demoBars();
const append = values => [...fixture, { date: '2026-10-12 16:00', volume: 100, ...values }];
test('arms H1 → HL1 → H2 during the unconfirmed HL2 pullback', () => {
  const result = detect(fixture);
  assert.equal(result.setups.length, 1);
  const setup = result.setups[0];
  assert.equal(setup.status, 'Armed');
  assert.ok(setup.hl1.price > setup.l0.price && setup.h2.price > setup.h1.price);
  assert.ok(setup.entry > setup.h2.price && setup.stop < setup.hl1.price);
  assert.equal(result.pivots.length, 4); // No confirmed HL2 necessary.
});
test('no future pivot or setup leaks into replay', () => {
  const full = detect(fixture);
  for (let length = 5; length <= fixture.length; length++) {
    const partial = detect(fixture.slice(0, length));
    assert.deepEqual(partial.pivots, full.pivots.filter(p => p.confirmedAt < length));
    assert.deepEqual(partial.events, full.events.filter(e => e.index < length));
    for (const s of partial.setups) assert.ok(s.armedAt < length);
  }
  assert.equal(detect(fixture.slice(0, 83)).setups.length, 0);
  assert.equal(detect(fixture.slice(0, 84)).setups[0].status, 'Armed');
});
test('wick violation cancels even when close recovers above HL1', () => {
  const result = detect(append({ open: 375, high: 378, low: 367, close: 376 }));
  assert.equal(result.setups[0].status, 'Cancelled');
});
test('extended hours gap is a touch observation, not assumed fill', () => {
  const result = detect(append({ open: 395, high: 396, low: 393, close: 394 }));
  assert.equal(result.setups[0].status, 'Triggered');
  assert.equal(result.setups[0].triggerPrice, 395);
  assert.match(result.events.at(-1).detail, /Extended.*gap.*not an order fill/);
});
test('same-bar invalidation and trigger is ambiguous', () => {
  const result = detect(append({ open: 375, high: 395, low: 367, close: 380 }));
  assert.equal(result.setups[0].status, 'Ambiguous');
});
test('re-entry is allowed after a cancelled setup when new stairs form', () => {
  const prices = [365, 355, 360, 375, 390, 400, 390, 380, 375, 382, 400, 415, 403, 395];
  const bars = [...fixture];
  for (const [i, close] of prices.entries()) {
    const open = bars.at(-1).close;
    bars.push({ date: `2026-10-${String(13 + Math.floor(i / 10)).padStart(2, '0')} ${String(4 + i % 10).padStart(2, '0')}:00`, open, high: Math.max(open, close) + 0.3, low: Math.min(open, close) - 0.3, close, volume: 100 });
  }
  const result = detect(bars);
  assert.equal(result.setups[0].status, 'Cancelled');
  assert.ok(result.setups.length >= 2);
  assert.equal(result.setups.at(-1).status, 'Armed');
});
test('imports sort, validate OHLC, reject duplicate timestamps and other symbols', () => {
  assert.deepEqual(normalizeBars([...fixture].reverse()), fixture.map(b => ({ ...b, date: b.date.slice(0, 16) })));
  assert.throws(() => normalizeBars([...fixture, fixture[0]]), /Duplicate/);
  assert.throws(() => normalizeBars(fixture.map(b => ({ ...b, symbol: 'AAPL' }))), /TSLA/);
  assert.throws(() => normalizeBars(fixture.map(b => ({ ...b, high: 1 }))), /OHLC/);
  const csv = 'date,open,high,low,close,volume\n' + fixture.map(b => [b.date, b.open, b.high, b.low, b.close, b.volume].join(',')).join('\n');
  assert.equal(parseImport(csv).length, 92);
  assert.equal(parseImport(JSON.stringify({ bars: fixture })).length, 92);
});
test('offset timestamps convert to New York in summer and winter', () => {
  assert.equal(marketTime('2026-10-12T13:30:00Z'), '2026-10-12 09:30');
  assert.equal(marketTime('2026-01-12T14:30:00Z'), '2026-01-12 09:30');
});
