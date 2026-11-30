import test from 'node:test';
import assert from 'node:assert/strict';
import { instruments, isSupportedSymbol } from '../lib/symbols.mjs';
import { normalizeBars, parseImport, detect } from '../lib/detector.mjs';
import { demoBars } from '../lib/demo.mjs';

test('expanded universe retains the original instruments and rejects unlisted symbols', () => {
  assert.deepEqual(instruments.slice(0,4).map(i => i.symbol), ['TSLA', 'NVDA', 'AMD', 'SPY']);
  assert.equal(instruments.length,34);
  assert.equal(new Set(instruments.map(i=>i.symbol)).size,34);
  assert.equal(isSupportedSymbol('AAPL'), true);
  assert.throws(() => normalizeBars(demoBars(), 'UNLISTED'), /Choose/);
});
test('each supported symbol accepts matching OHLC and uses the same detector', () => {
  const expected = detect(normalizeBars(demoBars()));
  for (const { symbol } of instruments) {
    const bars = normalizeBars(demoBars().map(b => ({ ...b, symbol })), symbol);
    assert.deepEqual(detect(bars), expected);
  }
});
test('row and top-level symbols prevent mixed or mislabeled imports', () => {
  assert.throws(() => normalizeBars(demoBars().map(b => ({ ...b, symbol: 'TSLA' })), 'NVDA'), /match selected NVDA/);
  const nvda = JSON.stringify({ symbol: 'NVDA', bars: demoBars() });
  assert.equal(parseImport(nvda, 'NVDA').length, 92);
  assert.throws(() => parseImport(nvda, 'AMD'), /match selected AMD/);
  assert.throws(() => normalizeBars(demoBars().map((b, i) => ({ ...b, symbol: i ? 'NVDA' : 'AMD' })), 'NVDA'), /match/);
});
test('unlabeled CSV and JSON candles are interpreted as the selected symbol', () => {
  const bars = demoBars();
  const csv = 'date,open,high,low,close,volume\n' + bars.map(b => [b.date, b.open, b.high, b.low, b.close, b.volume].join(',')).join('\n');
  assert.deepEqual(parseImport(csv, 'SPY'), normalizeBars(bars, 'SPY'));
  assert.equal(parseImport(JSON.stringify(bars), 'AMD').length, 92);
});
