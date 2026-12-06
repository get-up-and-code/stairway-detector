import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync, appendFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {backupSqlite, verifyBackup} from '../lib/storage/backup.mjs';
import {storageTables, legacyTables, qualifiedTable} from '../lib/storage/tables.mjs';
import {pausedImportRow, insertBatch, schemaSql, importBackup} from '../lib/storage/migrate.mjs';
import {selectCalendarSnapshot, loadSharedEarnings} from '../lib/storage/earnings.mjs';
import {CandleCache} from '../lib/candle-cache.mjs';
import {PresetStore} from '../lib/settings-presets.mjs';
import {PortfolioStore} from '../lib/portfolio-store.mjs';
import {PaperStore} from '../lib/paper-store.mjs';

function fixture(t) {
  const folder=mkdtempSync(join(tmpdir(),'stairway-storage-'));
  t.after(()=>rmSync(folder,{recursive:true,force:true}));
  const source=join(folder,'source.sqlite');
  const cache=new CandleCache(source);
  new PresetStore(cache.db);new PortfolioStore(cache.db);new PaperStore(cache.db);
  return {folder,source,cache};
}

test('full backup includes committed WAL data, preserves exact strategy hashes and detects tampering',async t=>{
  const {folder,source,cache}=fixture(t);
  const definition=JSON.stringify({engineVersion:6,symbols:['TSLA'],entryTiming:'same-close'});
  const hash=createHash('sha256').update(definition).digest('hex');
  cache.db.prepare('INSERT INTO portfolio_versions(id,draft_id,name,definition_json,hash,created_at) VALUES(54,?,?,?,?,?)').run('draft','Keep this strategy',definition,hash,'2026-11-30');
  // Keep the WAL connection open throughout the backup.
  const manifest=await backupSqlite({source,directory:folder});
  const copy=new DatabaseSync(manifest.backup,{readOnly:true});
  assert.equal(copy.prepare('SELECT definition_json FROM portfolio_versions WHERE id=54').get().definition_json,definition);
  assert.deepEqual(manifest.strategies,[{id:54,hash}]);copy.close();
  await verifyBackup(manifest.backup);
  assert.equal(cache.db.prepare('SELECT count(*) n FROM portfolio_versions').get().n,1);cache.close();
  appendFileSync(manifest.backup,'changed');
  await assert.rejects(verifyBackup(manifest.backup),/checksum/);
});

test('schema and insert builder isolate Stairway writes and parameterize stored payloads',()=>{
  assert.equal(storageTables.length,17);assert.equal(legacyTables.length,8);
  const names=[...schemaSql().matchAll(/CREATE TABLE IF NOT EXISTS public\.(\w+)/g)].map(m=>m[1]);
  assert.deepEqual(names,storageTables.map(t=>t.target));
  assert.ok(names.every(n=>n.startsWith('stairway_')));
  assert.throws(()=>qualifiedTable('auto_trading_orders'),/Unknown/);
  assert.throws(()=>insertBatch('earnings_calendar_entries',[{}]),/Unknown/);
  const malicious="'); DELETE FROM public.auto_trading_orders; --";
  const {query,values}=insertBatch('portfolio_drafts',[{id:'a',name:malicious,definition_json:'{}',updated_at:'today'}]);
  assert.ok(query.startsWith('INSERT INTO public."stairway_portfolio_drafts"'));
  assert.equal(query.includes(malicious),false);assert.equal(values[1],malicious);
});

test('import pauses only copied control state and never changes broker history or source objects',()=>{
  const live={id:1,enabled:1,version_id:54,baseline_at:'baseline',lease_owner:'old',lease_until:'future'};
  const copy=pausedImportRow('portfolio_live',live);
  assert.equal(live.enabled,1);assert.equal(copy.enabled,0);assert.equal(copy.version_id,54);assert.equal(copy.baseline_at,'baseline');assert.equal(copy.lease_owner,null);
  const broker={mode:'automate',watermark:'2026-11-02',heartbeat:'old',lease_until:'future'};
  assert.deepEqual(pausedImportRow('alpaca_control',broker),{...broker,mode:'paused',lease_owner:null,lease_until:null,heartbeat:null});
  const order={id:'stable-client-id',status:'filled',request_json:'{"keep":"exact"}'};
  assert.deepEqual(pausedImportRow('alpaca_orders',order),order);
});

test('import refuses a populated target before issuing any record inserts',async t=>{
  const {folder,source,cache}=fixture(t);cache.close();
  const manifest=await backupSqlite({source,directory:folder});
  const queries=[];const sql={begin:async callback=>callback({unsafe:async query=>{queries.push(query);return /SELECT count/.test(query)?[{count:'1'}]:[];}})};
  await assert.rejects(importBackup(sql,manifest.backup),/not empty/);
  assert.equal(queries.some(q=>/^INSERT INTO/.test(q)),false);
});

test('newer calendar coverage removes withdrawn events rather than resurrecting old rows',()=>{
  const old={id:'old',windowStart:'2026-11-01',windowEnd:'2026-12-31',observedAt:'2026-11-01T00:00:00Z'};
  const latest={...old,id:'new',windowStart:'2026-11-20',observedAt:'2026-11-20T00:00:00Z'};
  const entry={id:'one',ticker:'TSLA',eventDate:'2026-11-25',eventStatus:'estimated',refreshId:'old'};
  assert.deepEqual(selectCalendarSnapshot([old,latest],[entry]),[]);
  const updated={...entry,id:'two',refreshId:'new',eventSession:'after_close'};
  assert.equal(selectCalendarSnapshot([latest,old],[entry,updated])[0].id,'two');
  assert.deepEqual(selectCalendarSnapshot([latest],[{...updated,eventStatus:'cancelled'}]),[]);
  assert.equal(selectCalendarSnapshot([old],[entry])[0].knowledgeMode,'point_in_time');
});

test('shared earnings queries are read-only, bounded by observation time and report missing/stale coverage',async()=>{
  const queries=[];const asOf=new Date('2026-11-30T12:00:00Z');
  const refresh={id:'r',windowStart:'2026-11-01',windowEnd:'2026-12-31',observedAt:'2026-11-01T00:00:00Z'};
  const sql={unsafe:async(query,values)=>{queries.push({query,values});return /FROM public.earnings_calendar_refreshes/.test(query)?[refresh]:[];}};
  const result=await loadSharedEarnings({symbols:['tsla'],from:'2026-11-30',to:'2026-12-10',asOf},sql);
  assert.equal(result.status,'stale');assert.equal(result.coverage.fullCoverage,true);
  assert.ok(queries.every(({query})=>query.trim().startsWith('SELECT')));
  assert.ok(queries[0].query.includes('observed_at <= $3'));assert.equal(queries[0].values[2],asOf.toISOString());
  assert.deepEqual(queries[1].values[1],['TSLA']);
  assert.equal((await loadSharedEarnings({symbols:['TSLA'],from:'2026-11-30',to:'2026-12-10'}, {unsafe:async()=>[]})).status,'unavailable');
  await assert.rejects(loadSharedEarnings({symbols:['TSLA'],from:'2026-02-30',to:'2026-12-10'},sql),/Invalid/);
});

test('earnings freshness follows Intrinziq weekdays and its Central Time grace periods',async()=>{
  const friday='2026-12-04T23:30:31Z';
  const monday='2026-12-07T12:30:30Z';
  const cases=[
    ['2026-12-06T16:00:00Z',friday,'available'],
    ['2026-12-07T12:59:59Z',friday,'available'],
    ['2026-12-07T13:00:00Z',friday,'stale'],
    ['2026-12-07T13:00:00Z',monday,'available'],
    ['2026-12-07T23:59:59Z',monday,'available'],
    ['2026-12-08T00:00:00Z',monday,'stale'],
    ['2026-12-06T16:00:00Z','2026-12-04T12:30:30Z','stale'],
    // The verified weekday schedule also runs on market holidays and follows DST.
    ['2026-05-25T11:59:59Z','2026-05-22T22:30:30Z','available'],
    ['2026-05-25T12:00:00Z','2026-05-22T22:30:30Z','stale'],
  ];
  for(const [asOf,observedAt,status] of cases){
    const from=asOf.slice(0,10);
    const refresh={id:'r',windowStart:observedAt.slice(0,10),windowEnd:'2026-12-31',observedAt};
    const sql={unsafe:async query=>query.includes('FROM public.earnings_calendar_refreshes')?[refresh]:[]};
    assert.equal((await loadSharedEarnings({symbols:['TSLA'],from,to:from,asOf},sql)).status,status,asOf);
  }
});
