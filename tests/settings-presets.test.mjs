import test from 'node:test';
import assert from 'node:assert/strict';
import { CandleCache } from '../lib/candle-cache.mjs';
import { PresetStore } from '../lib/settings-presets.mjs';
import { defaults } from '../lib/detector.mjs';
import { backtestDefaults } from '../lib/backtest.mjs';

test('presets save all strategy settings and assumptions but omit evaluation dates', t=>{
  const cache=new CandleCache(':memory:');t.after(()=>cache.close());
  const store=new PresetStore(cache.db);
  const config={...defaults,reversalMode:'atr',minSwingBars:2,atrMultiplier:1,peakSource:'body',reversalConfirmation:'close',minHigherHighPct:0.1,minHigherLowPct:1,entryBuffer:1.06,stopBuffer:0.51};
  const saved=store.save({name:'Frozen ATR',config,execution:{...backtestDefaults,stopMode:'structure',reentryAtClose:true,overnightAtClose:true,startDate:'2024-01-01',endDate:'2024-12-31'}});
  const reopened=new PresetStore(cache.db).list()[0];
  assert.equal(reopened.id,saved.id);assert.deepEqual(reopened.config,config);
  assert.equal(reopened.execution.stopMode,'structure');
  assert.equal(reopened.execution.reentryAtClose,true);assert.equal(reopened.execution.overnightAtClose,true);
  assert.equal('startDate' in reopened.execution,false);assert.equal('endDate' in reopened.execution,false);
  cache.save('AMD','2024-01-02','2024-01-02',[{date:'2024-01-02 10:00',open:100,high:101,low:99,close:100,volume:1}],'2024-01-03','2024-01-03T00:00:00Z');
  store.remove(saved.id);assert.equal(store.list().length,0);assert.equal(cache.read('AMD','2024-01-02','2024-01-02').length,1);
});
test('duplicate names require explicit update; invalid updates preserve saved settings', t=>{
  const cache=new CandleCache(':memory:');t.after(()=>cache.close());const store=new PresetStore(cache.db);
  const payload={name:'Baseline',config:defaults,execution:backtestDefaults};const saved=store.save(payload);
  assert.throws(()=>store.save({...payload,name:'baseline'}),/already exists/);
  assert.throws(()=>store.save({...payload,id:saved.id,config:{...defaults,atrPeriod:0}}),/Invalid ATR/);
  assert.deepEqual(store.list()[0].config,defaults);
  const updated=store.save({...payload,id:saved.id,name:'Updated baseline',config:{...defaults,minSwingBars:2}});
  assert.equal(updated.id,saved.id);assert.equal(updated.createdAt,saved.createdAt);assert.equal(updated.config.minSwingBars,2);assert.equal(store.list().length,1);
  assert.throws(()=>store.save({...payload,id:'missing'}),/no longer exists/);
  assert.throws(()=>store.save({...payload,name:' '}),/preset name/);
  assert.throws(()=>store.save({...payload,execution:{...backtestDefaults,allocationPct:0}}),/allocationPct/);
  assert.throws(()=>store.remove('missing'),/no longer exists/);
});
