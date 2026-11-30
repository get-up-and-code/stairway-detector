import test from 'node:test';
import assert from 'node:assert/strict';
import { startupRange, settingsSignature } from '../lib/workspace-settings.mjs';
import { defaults } from '../lib/detector.mjs';
import { backtestDefaults } from '../lib/backtest.mjs';

test('startup history uses the market year and yesterday in ET, including UTC date boundaries',()=>{
  assert.deepEqual(startupRange(new Date('2026-10-14T18:00:00Z')),{from:'2026-01-01',to:'2026-10-13'});
  assert.deepEqual(startupRange(new Date('2026-01-01T02:00:00Z')),{from:'2025-01-01',to:'2025-12-30'});
  assert.deepEqual(startupRange(new Date('2026-01-01T18:00:00Z')),{from:'2026-01-01',to:'2026-01-01'});
});
test('preset dirty status ignores evaluation dates but detects signal and execution changes',()=>{
  const base=settingsSignature(defaults,backtestDefaults);
  assert.equal(settingsSignature({...defaults},{...backtestDefaults,startDate:'2024-01-01',endDate:'2024-12-31'}),base);
  assert.notEqual(settingsSignature({...defaults,minSwingBars:2},backtestDefaults),base);
  assert.notEqual(settingsSignature(defaults,{...backtestDefaults,stopMode:'structure'}),base);
});
