import test from 'node:test';
import assert from 'node:assert/strict';
import { CandleCache } from '../lib/candle-cache.mjs';
import { PresetStore } from '../lib/settings-presets.mjs';
import { ForwardStore } from '../lib/forward-store.mjs';
import { scanForward } from '../lib/forward-monitor.mjs';
import { defaults, detect } from '../lib/detector.mjs';
import { backtestDefaults } from '../lib/backtest.mjs';
import { backtestDemoBars } from '../lib/demo.mjs';

const bars=backtestDemoBars();
const after=count=>new Date(Date.parse(`${bars[count-1].date.replace(' ','T')}:00-04:00`)+65*60000);
function fixture(t) {
  const cache=new CandleCache(':memory:');t.after(()=>cache.close());
  const presets=new PresetStore(cache.db),preset=presets.save({name:'Test',config:defaults,execution:backtestDefaults});
  const store=new ForwardStore(cache.db),revision=store.promote(preset.id,'2026-10-05',after(80));
  return {cache,presets,preset,store,revision};
}
test('promotion freezes settings independently of preset edits and deletion',t=>{
  const {store,presets,preset,revision}=fixture(t);
  presets.save({...preset,config:{...defaults,reversal:5}});
  presets.remove(preset.id);
  assert.deepEqual(store.revision(revision.id).config,defaults);
  assert.equal(store.snapshot().enabled,false);
  assert.equal(store.snapshot().watchlist.filter(s=>s.enabled).length,4);
});
test('first observation suppresses historical alerts and later events are journaled once',t=>{
  const {cache,store,revision}=fixture(t);
  store.ingest(revision,'TSLA',bars.slice(0,80),after(80));
  assert.equal(store.snapshot().notifications.length,0);
  store.ingest(revision,'TSLA',bars.slice(0,92),after(92));
  assert.equal(store.snapshot().notifications.length,1);
  assert.equal(store.snapshot().notifications[0].kind,'Armed');
  const before=store.snapshot().events.length;
  const reopened=new ForwardStore(cache.db);
  reopened.ingest(revision,'TSLA',bars.slice(0,92),after(92));
  assert.equal(reopened.snapshot().events.length,before);
  assert.equal(reopened.snapshot().notifications.length,1);
  reopened.acknowledge([reopened.snapshot().notifications[0].id]);
  assert.equal(reopened.snapshot().notifications[0].read,true);
});
test('already armed setups baseline without a historical alert, then follow new triggers',t=>{
  const {store,revision}=fixture(t);
  store.ingest(revision,'TSLA',bars.slice(0,92),after(92));
  assert.equal(store.snapshot().notifications.length,0);
  assert.equal(store.snapshot().events[0].kind,'Baseline');
  store.ingest(revision,'TSLA',bars.slice(0,95),after(95));
  assert.equal(store.snapshot().notifications.length,1);
  assert.equal(store.snapshot().notifications[0].kind,'Triggered');
  assert.equal(store.snapshot().progress[0].trades.length,1);
});
test('paper trades persist through entry, trailing and exit; open positions protect their revision',t=>{
  const {store,preset,revision}=fixture(t);
  store.ingest(revision,'TSLA',bars.slice(0,80),after(80));
  store.ingest(revision,'TSLA',bars.slice(0,95),after(95));
  assert.ok(store.snapshot().progress[0].openTrade);
  assert.throws(()=>store.promote(preset.id,'2026-10-05',after(95)),/open paper/);
  assert.throws(()=>store.setWatchlist(['AMD']),/Keep TSLA/);
  store.ingest(revision,'TSLA',bars,after(bars.length));
  const snapshot=store.snapshot();
  assert.equal(snapshot.progress[0].trades[0].status,'Closed');
  assert.ok(snapshot.progress[0].trades[0].pnl>0);
  assert.ok(snapshot.events.some(e=>e.kind==='Paper exit'));
  assert.ok(snapshot.events.every(e=>e.revisionId===revision.id));
});
test('research refreshes cannot rewrite observed forward candles or replay notifications',t=>{
  const {store,revision}=fixture(t);
  store.ingest(revision,'TSLA',bars.slice(0,92),after(92));
  const mutated=bars.slice(0,92).map(b=>({...b,open:100,high:101,low:99,close:100}));
  store.ingest(revision,'TSLA',mutated,after(92));
  assert.equal(store.snapshot().setups[0].entry,389.6);
  assert.equal(store.snapshot().notifications.length,0);
});
test('a failed baseline retries as a fresh baseline and never emits old history',t=>{
  const {store,revision}=fixture(t);
  store.error(revision.id,'TSLA','Network error',after(80));
  store.ingest(revision,'TSLA',bars.slice(0,95),after(95));
  assert.equal(store.snapshot().notifications.length,0);
  assert.equal(store.snapshot().progress[0].trades.length,0);
  assert.equal(store.snapshot().progress[0].error,null);
});
test('future candles fail without advancing watermark; research detector calls emit no forward state',t=>{
  const {store,revision}=fixture(t);
  detect(bars,defaults);assert.equal(store.snapshot().events.length,0);
  assert.throws(()=>store.ingest(revision,'TSLA',bars.slice(0,95),after(80)),/completed candles/);
  assert.equal(store.snapshot().progress.length,0);
  assert.throws(()=>store.setWatchlist([]),/Select/);
  assert.throws(()=>store.setWatchlist(['UNKNOWN']),/Select/);
});
test('monitor respects paused state, leases, one scan per hour and isolates symbol fetch failures',async t=>{
  const {cache,store}=fixture(t);store.setWatchlist(['TSLA','AMD']);
  let calls=0;
  const fetcher=async url=>{calls++;return url.searchParams.get('symbol')==='AMD'?Response.json({error:'plan'},{status:403}):Response.json(bars.slice(0,80));};
  assert.equal((await scanForward({cache,now:after(80),fetcher,key:'test'})).skipped,true);assert.equal(calls,0);
  store.setEnabled(true);
  cache.db.prepare('UPDATE forward_control SET lease_owner=?,lease_until=? WHERE id=1').run('another-worker',new Date(after(80).getTime()+60000).toISOString());
  assert.equal((await scanForward({cache,now:after(80),fetcher,key:'test'})).busy,true);
  assert.equal(calls,0);
  cache.db.prepare('UPDATE forward_control SET lease_owner=NULL,lease_until=NULL WHERE id=1').run();
  const r=await scanForward({cache,now:after(80),fetcher,key:'test'});
  assert.equal(r.errors.length,1);
  assert.equal(store.snapshot().progress.find(p=>p.symbol==='TSLA').watermark,bars[79].date);
  assert.ok(store.snapshot().progress.find(p=>p.symbol==='AMD').error.includes('403'));
  assert.equal(store.control().lease_owner,null);
  assert.equal((await scanForward({cache,now:after(80),fetcher,key:'test'})).skipped,true);
});
