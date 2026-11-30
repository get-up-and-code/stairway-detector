import test,{before,after,beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {randomBytes} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {getPostgres,closePostgres} from '../lib/storage/postgres.mjs';
import {PostgresDatabase,translateQuery} from '../lib/storage/database.mjs';
import {PostgresCache} from '../lib/storage/cache.mjs';
import {withStorage,presetStore,portfolioStore,paperStore} from '../lib/storage/runtime.mjs';
import {storageTables} from '../lib/storage/tables.mjs';
import {schemaSql} from '../lib/storage/migrate.mjs';
import {defaults,marketTime} from '../lib/detector.mjs';
import {backtestDefaults} from '../lib/backtest.mjs';
import {paperTick} from '../lib/paper-execution.mjs';
import {backtestDemoBars} from '../lib/demo.mjs';
createRequire(import.meta.url)('@next/env').loadEnvConfig(process.cwd());
const schema='stairway_test_'+randomBytes(8).toString('hex'),sql=getPostgres();
const cache=new PostgresCache(sql);cache.db=new PostgresDatabase(sql,{schema});
const scoped=q=>q.replaceAll('public.',`"${schema}".`);
before(async()=>{await sql.unsafe(`CREATE SCHEMA "${schema}"`);await sql.unsafe(scoped(schemaSql()));await sql.unsafe(scoped(readFileSync('db/stairway-runtime.sql','utf8')));});
after(async()=>{try{assert.match(schema,/^stairway_test_[a-f0-9]+$/);await sql.unsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);}finally{await closePostgres();}});
beforeEach(async()=>{await sql.unsafe(`TRUNCATE ${storageTables.map(t=>`"${schema}"."${t.target}"`).join(',')} RESTART IDENTITY`);await sql.unsafe(`INSERT INTO "${schema}".stairway_alpaca_control(id) VALUES(1);INSERT INTO "${schema}".stairway_portfolio_live(id) VALUES(1);`);});
async function version(earningsDaysBefore=0){const presets=presetStore(cache.db),saved=await presets.save({name:'Frozen',config:defaults,execution:backtestDefaults}),portfolios=portfolioStore(cache.db);const draft=await portfolios.saveDraft({name:'Test',presetId:saved.id,symbols:['AMD','NVDA'],startingCapital:1000,maximumPositions:3,allocationMode:'equal-split',entryTiming:'same-close',earningsDaysBefore});return portfolios.freeze(draft.id);}
class Broker{
 deferFill=false;quoteTime=null;cash=100000;book=new Map();list=new Map();submitted=[];loseResponse=false;
 async account(){return {id:'test-only-paper',status:'ACTIVE',currency:'USD',cash:String(this.cash),equity:String(this.cash),trading_blocked:false};}
 async positions(){return [...this.book].filter(([,qty])=>qty>1e-6).map(([symbol,qty])=>({symbol,qty:String(qty),side:'long'}));}
 async orders(){return [...this.list.values()].filter(o=>!['filled','canceled'].includes(o.status));}
 async order(id){return this.list.has(id)?{...this.list.get(id)}:null;}
 async clock(){return {is_open:true};}
 async tradingDay(){return true;}
 async quotes(symbols){return {quotes:Object.fromEntries(symbols.map(s=>[s,{bp:100,ap:100,t:this.quoteTime??new Date().toISOString()}]))};}
 async minuteBars(){return [];}
 async cancel(id){const order=[...this.list.values()].find(o=>o.id===id);order.status='canceled';}
 async submit(body){assert.ok(!this.list.has(body.client_order_id));this.submitted.push(body);const qty=Number(body.qty),o={...body,id:'broker-'+this.submitted.length,status:this.deferFill?'new':'filled',filled_qty:this.deferFill?'0':String(qty),filled_avg_price:this.deferFill?null:'100',filled_at:this.quoteTime??new Date().toISOString()};this.list.set(body.client_order_id,o);if(!this.deferFill)this.book.set(body.symbol,(this.book.get(body.symbol)||0)+(body.side==='buy'?qty:-qty));if(!this.deferFill)this.cash+=(body.side==='buy'?-1:1)*qty*100;if(this.loseResponse){this.loseResponse=false;throw Error('Lost response');}return {...o};}
}
test('Postgres preset validation, case-insensitive uniqueness, immutable versions and saved runs',()=>withStorage(cache,async()=>{
 const v=await version(),store=portfolioStore(cache.db),presets=presetStore(cache.db);
 await assert.rejects(presets.save({name:'fRoZeN',config:defaults,execution:backtestDefaults}),e=>e.status===409);
 const before=(await store.version(v.id)).definition_json;
 await presets.save({id:v.presetId,name:'Changed',config:{...defaults,reversal:5},execution:backtestDefaults});
 assert.equal((await store.version(v.id)).definition_json,before);
 const bars=backtestDemoBars(),run=await store.saveRun(v,'2026-10-05','2026-10-05','2026-10-09',{AMD:bars,NVDA:bars});
 const loaded=await store.run(run.id,true);assert.deepEqual(loaded.datasets.AMD,bars);assert.equal(loaded.version.hash,v.hash);
 const snapshot=await store.snapshot();assert.equal(snapshot.runs[0].versionId,v.id);assert.equal(snapshot.versions[0].id,v.id);
}));
test('Postgres cache commits coverage with candles and rollback leaves the original values',()=>withStorage(cache,async()=>{
 const b={date:'2026-10-05 10:00',open:100,high:102,low:99,close:101,volume:5};
 await cache.save('AMD','2026-10-05','2026-10-05',[b],'2026-10-06','now');
 assert.deepEqual(await cache.read('AMD','2026-10-05','2026-10-05'),[b]);assert.ok((await cache.coverage('AMD','2026-10-05','2026-10-05')).has('2026-10-05'));
 await assert.rejects(cache.save('AMD','2026-10-05','2026-10-05',[{...b,close:null}],'2026-10-06','later'));
 assert.equal((await cache.read('AMD','2026-10-05','2026-10-05'))[0].close,101);
}));
test('Postgres portfolio baseline and observed candle replay use the shared simulation engine',()=>withStorage(cache,async()=>{
 const v=await version(),store=portfolioStore(cache.db),bars=backtestDemoBars(),now=new Date('2026-10-20T20:00:00Z');
 await store.deploy(v.id,'2026-10-01',now);await store.ingest(v,{AMD:bars.slice(0,80),NVDA:bars.slice(0,80)},now);
 const state=await store.snapshot();assert.ok(state.live.watermark);assert.equal(state.events.some(e=>e.notify),false);assert.equal(state.live.snapshot.trades.length,0);
}));
test('Postgres broker intents survive a lost response and reconcile fills once',()=>withStorage(cache,async()=>{
 const v=await version(),store=paperStore(cache.db),api=new Broker(),now=new Date();
 await store.deploy(v,'2026-01-01');await cache.db.prepare("UPDATE alpaca_control SET account_id='test-only-paper',mode='automate',baseline='2026-01-01 00:00',watermark='2026-01-01 00:00' WHERE id=1").run();
 const at=marketTime(new Date(now.getTime()-3600000).toISOString());
 await store.rememberSignal(v,'AMD',at,{entry:100,stop:90,h1:{index:0,price:95},hl1:{index:1,price:91},h2:{index:2,price:99}},'ready','Test only');
 api.loseResponse=true;
 assert.ok((await paperTick({cache,api,now,scan:false})).error);
 assert.equal(api.submitted.length,1);assert.equal((await store.orders())[0].status,'sending');
 assert.equal((await paperTick({cache,api,now:new Date(),scan:false})).ok,true);
 assert.equal(api.submitted.length,1);assert.equal((await store.orders())[0].status,'filled');
 const fills=await cache.db.prepare('SELECT * FROM alpaca_fills').all();assert.equal(fills.length,1);
 assert.equal((await paperTick({cache,api,now:new Date(),scan:false})).ok,true);assert.equal((await cache.db.prepare('SELECT * FROM alpaca_fills').all()).length,1);
}));
test('Postgres worker acquisition is exclusive and a replaced owner cannot write',()=>withStorage(cache,async()=>{
 const first=paperStore(cache.db),owner=await first.acquire();assert.ok(owner);
 const otherDb=new PostgresDatabase(sql,{schema});
 await otherDb.session(async()=>{assert.equal(await paperStore(otherDb).acquire(),null);});
 await sql.unsafe(`UPDATE "${schema}".stairway_alpaca_control SET lease_owner='replacement' WHERE id=1`);
 await assert.rejects(first.event('Should not write','stale owner'),/lease lost/);
 await first.release(owner);assert.equal((await first.control()).lease_owner,'replacement');
 assert.equal((await cache.db.prepare('SELECT * FROM alpaca_events').all()).length,0);
}));
test('SQL translation never rewrites literals or allows unprefixed tables',()=>{
 assert.match(translateQuery('INSERT INTO fetched_days VALUES(?,?,?) ON CONFLICT(symbol,day_et) DO UPDATE SET fetched_at=excluded.fetched_at'),/public\."stairway_fetched_days"/);
 assert.equal(translateQuery("SELECT * FROM alpaca_events WHERE detail='candles ? rowid'"),"SELECT * FROM public.\"stairway_alpaca_events\" WHERE detail='candles ? rowid'");
 assert.throws(()=>translateQuery('DELETE FROM auto_trading_orders'),/unowned/);
});

test('hosted allocations survive minute reconciliation delays beyond the admission window',()=>withStorage(cache,async()=>{
 const v=await version(),store=paperStore(cache.db),api=new Broker(),now=new Date();api.deferFill=true;
 await store.deploy(v,'2026-01-01');await cache.db.prepare("UPDATE alpaca_control SET account_id='test-only-paper',mode='automate',baseline='2026-01-01 00:00',watermark='2026-01-01 00:00' WHERE id=1").run();
 await store.rememberSignal(v,'AMD',marketTime(new Date(now.getTime()-3600000).toISOString()),{entry:100,stop:90,h1:{index:0,price:95},hl1:{index:1,price:91},h2:{index:2,price:99}},'ready','Test only');
 assert.equal((await paperTick({cache,api,now,scan:false})).ok,true);assert.equal(api.submitted.length,1);
 const later=new Date(now.getTime()+5*60000);api.quoteTime=later.toISOString();
 assert.equal((await paperTick({cache,api,now:later,scan:false})).ok,true);
 assert.ok(await store.batch());assert.equal((await store.orders())[0].status,'new');assert.equal(api.submitted.length,1);
}));

test('cron job locks stay exclusive through transaction pooling and release afterward',async()=>{
 const other=new PostgresDatabase(sql,{schema});
 const result=await cache.db.jobLock(79,async()=>{
   assert.deepEqual(await other.jobLock(79,async()=>({unexpected:true})),{busy:true});
   await cache.db.prepare('SELECT id FROM alpaca_control WHERE id=1').get();
   return {completed:true};
 });
 assert.deepEqual(result,{completed:true});assert.deepEqual(await other.jobLock(79,async()=>({completed:true})),{completed:true});
});


test('Postgres freezes earnings policy and saved calendar inputs reproduce the exported run',()=>withStorage(cache,async()=>{
 const old=await version(),store=portfolioStore(cache.db);
 const draft=await store.saveDraft({id:old.draft_id,name:'Avoid earnings',presetId:old.presetId,symbols:old.symbols,startingCapital:1000,maximumPositions:3,allocationMode:'equal-split',entryTiming:'same-close',earningsDaysBefore:2});
 const updated=await store.freeze(draft.id);
 assert.equal(updated.earningsDaysBefore,2);assert.equal((await store.version(old.id)).earningsDaysBefore,0);assert.notEqual(updated.hash,old.hash);
 await assert.rejects(store.saveDraft({id:draft.id,name:'Bad',presetId:old.presetId,symbols:old.symbols,startingCapital:1000,earningsDaysBefore:6}),e=>e.status===400);
 const bars=backtestDemoBars(),inputs={status:'available',events:[],tradingDays:['2026-10-01','2026-10-02','2026-10-05','2026-10-06','2026-10-07','2026-10-08','2026-10-09'],from:'2026-10-05',to:'2026-10-09',knowledgeMode:'retrospective'};
 const saved=await store.saveRun(updated,'2026-10-05','2026-10-05','2026-10-09',{AMD:bars,NVDA:bars},inputs);
 const exported=await store.run(saved.id,true);
 assert.deepEqual(exported.result.earningsInputs,inputs);
 const {portfolioBacktest}=await import('../lib/portfolio-engine.mjs');
 assert.deepEqual(exported.result,portfolioBacktest(exported.datasets,exported.version,{startDate:exported.startDate,endDate:exported.endDate,earningsInputs:exported.result.earningsInputs}));
}));


test('Postgres earnings policy reconciles a paused position exit exactly once',()=>withStorage(cache,async()=>{
 const v=await version(1),store=paperStore(cache.db),api=new Broker(),now=new Date();
 await store.deploy(v,'2026-01-01');await cache.db.prepare("UPDATE alpaca_control SET account_id='test-only-paper',mode='automate',baseline='2026-01-01 00:00',watermark='2026-01-01 00:00' WHERE id=1").run();
 await store.rememberSignal(v,'AMD',marketTime(new Date(now.getTime()-3600000).toISOString()),{entry:100,stop:90,h1:{index:0,price:95},hl1:{index:1,price:91},h2:{index:2,price:99}},'ready','Test only');
 const day=marketTime(now.toISOString()).slice(0,10),next=new Date(Date.parse(day+'T12:00:00Z')+86400000).toISOString().slice(0,10);
 let inputs={status:'available',from:day,to:next,events:[],tradingDays:[day,next]};
 const tick=()=>paperTick({cache,api,scan:false,earningsLoader:async()=>inputs});
 assert.equal((await tick()).ok,true);assert.ok((await store.trades())[0].quantity>0);
 await store.mode('paused');inputs={...inputs,events:[{ticker:'AMD',eventDate:next,eventStatus:'scheduled'}]};
 assert.equal((await tick()).ok,true);assert.equal((await store.trades())[0].quantity,0);
 assert.equal((await tick()).ok,true);assert.equal(api.submitted.filter(o=>o.side==='sell').length,1);
 assert.ok((await store.trades())[0].earningsExit);
}));


test('Postgres edit-a-copy preserves frozen rules and reuses an unchanged saved version',()=>withStorage(cache,async()=>{
 const v=await version(),store=portfolioStore(cache.db),presets=presetStore(cache.db);
 await presets.save({id:v.presetId,name:'Changed original',config:{...defaults,reversal:5},execution:{...backtestDefaults,slippageBps:100}});
 const copy=await store.copyVersion(v.id);
 assert.deepEqual(copy.config,v.config);assert.deepEqual(copy.execution,v.execution);
 await presets.remove(v.presetId);
 await cache.db.exec('BEGIN IMMEDIATE');
 const saved=await store.saveDraft({id:copy.id,name:copy.name,presetId:copy.presetId,symbols:copy.symbols,startingCapital:copy.execution.startingCapital,maximumPositions:copy.maximumPositions,allocationMode:copy.allocationMode,entryTiming:copy.entryTiming,earningsDaysBefore:2,config:copy.config,execution:copy.execution});
 const updated=await store.ensureVersion(saved.id);await cache.db.exec('COMMIT');
 assert.equal((await store.ensureVersion(saved.id)).id,updated.id);assert.deepEqual(updated.config,v.config);assert.equal(updated.sourceVersionId,v.id);
 assert.equal((await store.version(v.id)).definition_json,v.definition_json);
}));

test('Postgres preview preparation leaves portfolios, versions and saved runs unchanged',()=>withStorage(cache,async()=>{
 const v=await version(),store=portfolioStore(cache.db),before=await store.snapshot();
 const definition=await store.prepareDraft({name:'Unsaved experiment',symbols:v.symbols,startingCapital:1700,config:v.config,execution:v.execution});
 assert.equal(definition.id,null);assert.equal(definition.execution.startingCapital,1700);
 assert.deepEqual(await store.snapshot(),before);
}));
