import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CandleCache } from '../lib/candle-cache.mjs';
import { loadMarketData, missingWindows, validateRange } from '../lib/market-data.mjs';

const bar = (day, hour = '10:00', close = 101) => ({date:`${day} ${hour}`,open:100,high:Math.max(102,close),low:99,close,volume:10});
const now = new Date('2026-10-14T18:30:00Z');
function harness(t, fetcher) {
  const cache = new CandleCache(':memory:'); t.after(()=>cache.close());
  return {cache,run:(options={})=>loadMarketData({cache,symbol:'AMD',from:'2026-01-01',to:'2026-01-05',key:'test-key',now,fetcher,...options})};
}
test('downloaded history persists and subsequent offline load makes no FMP requests', async () => {
  const dir=mkdtempSync(join(tmpdir(),'stairway-cache-')),path=join(dir,'candles.sqlite');
  let cache=new CandleCache(path),calls=0;
  try {
    const fetcher=async()=>{calls++;return Response.json([bar('2026-01-02')]);};
    await loadMarketData({cache,symbol:'AMD',from:'2026-01-01',to:'2026-01-05',key:'test',now,fetcher});
    cache.close();cache=new CandleCache(path);
    const r=await loadMarketData({cache,symbol:'AMD',from:'2026-01-01',to:'2026-01-05',now,fetcher});
    assert.equal(calls,1);assert.equal(r.cache.providerRequests,0);assert.equal(r.bars.length,1);
    assert.equal(cache.coverage('AMD','2026-01-01','2026-01-05').size,5);
    assert.equal(cache.read('TSLA','2026-01-01','2026-01-05').length,0);
  } finally {
    cache.close();
    for(const suffix of ['','-wal','-shm']) if(existsSync(path+suffix)) unlinkSync(path+suffix);
    rmdirSync(dir);
  }
});
test('overlapping ranges fetch only missing days and return sorted unique candles', async t=>{
  const calls=[];
  const {run}=harness(t,async url=>{calls.push([url.searchParams.get('from'),url.searchParams.get('to')]);return Response.json([bar(url.searchParams.get('from'))]);});
  await run();const r=await run({from:'2026-01-03',to:'2026-01-07'});
  assert.deepEqual(calls,[['2026-01-01','2026-01-05'],['2026-01-06','2026-01-07']]);
  assert.equal(r.bars[0].date,'2026-01-06 10:00');
});
test('long missing history is chunked into at most 90 calendar days',()=>{
  const windows=missingWindows('2026-01-01','2026-12-31',new Set());
  assert.equal(windows.length,5);
  assert.equal(windows[0].to,'2026-03-31');
  assert.equal(windows.at(-1).to,'2026-12-31');
  for(const w of windows) assert.ok(Date.parse(w.to)-Date.parse(w.from)<=89*86400000);
  assert.doesNotThrow(()=>validateRange('AMD','2022-01-01','2026-03-30'));
  assert.throws(()=>validateRange('AMD','2026-02-30','2026-03-30'),/valid date/);
});
test('explicit refresh replaces corrected candles without duplicates; failure preserves cached data',async t=>{
  let mode=0;
  const {cache,run}=harness(t,async()=> mode===2?Response.json({}, {status:503}):Response.json([bar('2026-01-02','10:00',mode?103:101)]));
  await run();mode=1;const r=await run({refresh:true});
  assert.equal(r.bars.length,1);assert.equal(r.bars[0].close,103);
  mode=2;await assert.rejects(run({refresh:true}),/HTTP 503/);
  assert.equal(cache.read('AMD','2026-01-01','2026-01-05')[0].close,103);
});
test('provider errors and truncated or invalid results never mark a chunk covered',async t=>{
  for(const rows of [{error:'plan'},[bar('2026-01-02','10:00',0)],Array(5000).fill(bar('2026-01-02')),[bar('2025-12-31')]]) {
    const {cache,run}=harness(t,async()=>Response.json(rows));
    await assert.rejects(run());assert.equal(cache.coverage('AMD','2026-01-01','2026-01-05').size,0);
  }
});
test('empty historical days are cached rather than retried forever',async t=>{
  let calls=0;const {run}=harness(t,async()=>{calls++;return Response.json([]);});
  await assert.rejects(run(),/No completed/);
  await assert.rejects(run({key:undefined}),/No completed/);
  assert.equal(calls,1);
});
test('today remains refreshable and incomplete candles are excluded',async t=>{
  let calls=0;const {cache,run}=harness(t,async()=>{calls++;return Response.json([bar('2026-10-14','13:00'),bar('2026-10-14','14:00')]);});
  const r=await run({from:'2026-10-14',to:'2026-10-16'});
  assert.equal(r.bars.length,1);assert.equal(r.cache.through,'2026-10-14');
  assert.equal(cache.coverage('AMD','2026-10-14','2026-10-16').size,0);
  await run({from:'2026-10-14',to:'2026-10-14'});assert.equal(calls,2);
});
test('a failed later chunk leaves earlier downloads available and retries resume',async t=>{
  let calls=0;const {run,cache}=harness(t,async url=>{calls++;if(calls===2)throw new Error('network');return Response.json([bar(url.searchParams.get('from'))]);});
  await assert.rejects(run({to:'2026-06-30'}),/retry to resume/);
  assert.equal(cache.coverage('AMD','2026-01-01','2026-03-31').size,90);
  const r=await run({to:'2026-06-30'});assert.equal(r.cache.providerRequests,2);assert.equal(calls,4);
});
test('concurrent overlapping requests recheck coverage and download once',async t=>{
  let calls=0;const {run}=harness(t,async()=>{calls++;return Response.json([bar('2026-01-02')]);});
  const results=await Promise.all([run(),run()]);assert.equal(calls,1);
  assert.deepEqual(results.map(r=>r.cache.providerRequests),[1,0]);
});
