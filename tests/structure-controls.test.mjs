import test from 'node:test';
import assert from 'node:assert/strict';
import { detect, defaults, isHigherStep } from '../lib/detector.mjs';
import { backtest } from '../lib/backtest.mjs';
import { demoBars, backtestDemoBars } from '../lib/demo.mjs';

test('new width and height filters default to off', () => {
  assert.equal(defaults.minSwingBars, 0);
  assert.equal(defaults.minHigherHighPct, 0);
  assert.equal(defaults.minHigherLowPct, 0);
  const result = detect(demoBars());
  assert.deepEqual(result.pivots.map(p => p.index), [0, 44, 57, 74]);
  assert.equal(result.setups[0].armedAt, 83);
  assert.equal(result.setups[0].entry, 389.6);
  assert.equal(result.setups[0].stop, 367.61);
});
test('minimum width measures adjacent pivot candle indices, not confirmation delay', () => {
  const bars = demoBars();
  assert.deepEqual(detect(bars, { minSwingBars: 12 }), detect(bars));
  const wide = detect(bars, { minSwingBars: 16 });
  assert.deepEqual(wide.pivots, detect(bars).pivots);
  assert.equal(wide.setups.length, 0);
  assert.equal(detect(bars, { minSwingBars: 13 }).setups.length, 1);
  assert.equal(detect(bars, { minSwingBars: 14 }).setups.length, 0);
});
test('HH and HL minimums independently qualify steps without changing raw pivots', () => {
  const bars = demoBars(), original = detect(bars);
  assert.equal(detect(bars, { minHigherHighPct: 1.5 }).setups.length, 1);
  const hh = detect(bars, { minHigherHighPct: 2 });
  assert.equal(hh.setups.length, 0); assert.deepEqual(hh.pivots, original.pivots);
  assert.equal(detect(bars, { minHigherLowPct: 5 }).setups.length, 1);
  const hl = detect(bars, { minHigherLowPct: 6 });
  assert.equal(hl.setups.length, 0); assert.deepEqual(hl.pivots, original.pivots);
});
test('distance is relative to the prior same-type wick and includes the exact threshold', () => {
  assert.equal(isHigherStep(101, 100, 1), true);
  assert.equal(isHigherStep(100.99, 100, 1), false);
  assert.equal(isHigherStep(100, 100, 0), false);
  assert.equal(isHigherStep(99, 100, 0), false);
});
test('width and height settings remain causal through every replay prefix', () => {
  const bars = backtestDemoBars();
  for (const settings of [{ minSwingBars: 3 }, { minSwingBars: 12 }, { minHigherHighPct: 2 }, { minHigherLowPct: 1 }, { minSwingBars: 4, minHigherHighPct: 0.5, minHigherLowPct: 0.5 }]) {
    const full = detect(bars, settings);
    const simulation = backtest(bars, full, {}, defaults.stopBuffer, settings.minHigherLowPct ?? 0);
    for (let n = 5; n <= bars.length; n++) {
      const prefix = bars.slice(0, n), partial = detect(prefix, settings);
      assert.deepEqual(partial.pivots, full.pivots.filter(p => p.confirmedAt < n));
      assert.deepEqual(partial.events, full.events.filter(e => e.index < n));
      assert.deepEqual(backtest(prefix, partial, {}, defaults.stopBuffer, settings.minHigherLowPct ?? 0).equity, simulation.equity.filter(e => e.index < n));
    }
  }
});
test('minimum HL distance also excludes tiny higher lows from trailing-stop advancement', () => {
  const bars = Array.from({ length: 7 }, (_, i) => ({ date: `2026-10-12 ${10 + i}:00`, open: 110, high: 112, low: 105, close: 110 }));
  const setup = { id: 1, status: 'Triggered', armedAt: 0, resolvedAt: 1, entry: 110, stop: 99.9, hl1: { index: 0, price: 100, type: 'low', confirmedAt: 0 } };
  const detection = { setups: [setup], pivots: [{ type: 'low', index: 2, price: 100.5, confirmedAt: 3 }, { type: 'low', index: 4, price: 103, confirmedAt: 5 }] };
  const ordinary = backtest(bars, detection);
  assert.equal(ordinary.openTrade.currentStop, 100.4);
  const filtered = backtest(bars, detection, {}, 0.1, 1);
  assert.deepEqual(filtered.openTrade.higherLows.map(p => p.price), [100, 103]);
  assert.equal(filtered.openTrade.currentStop, 99.9);
});
test('invalid fractional candle spacing and step percentages are rejected', () => {
  for (const settings of [{ minSwingBars: -1 }, { minSwingBars: 1.5 }, { minHigherHighPct: -1 }, { minHigherLowPct: NaN }, { minHigherLowPct: 21 }]) assert.throws(() => detect(demoBars(), settings), /width or step/);
});
