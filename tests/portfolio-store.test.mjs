import test from 'node:test';
import assert from 'node:assert/strict';
import {CandleCache} from '../lib/candle-cache.mjs';
import {PresetStore} from '../lib/settings-presets.mjs';
import {PortfolioStore} from '../lib/portfolio-store.mjs';
import {scanPortfolio} from '../lib/portfolio-monitor.mjs';
import {ForwardStore} from '../lib/forward-store.mjs';
import {portfolioBacktest} from '../lib/portfolio-engine.mjs';
import {detect,defaults} from '../lib/detector.mjs';
import {backtestDefaults} from '../lib/backtest.mjs';
import {backtestDemoBars} from '../lib/demo.mjs';
const bars=backtestDemoBars();
const after=count=>new Date(Date.parse(`${bars[count-1].date.replace(' ','T')}:00-04:00`)+65*60000);
function fixture(t,maximumPositions=1,allocationMode='fixed-slots',entryTiming='trigger'){const cache=new CandleCache(':memory:');t.after(()=>cache.close());const presets=new PresetStore(cache.db),preset=presets.save({name:'Baseline',config:defaults,execution:{...backtestDefaults,entrySession:'all'}}),store=new PortfolioStore(cache.db),draft=store.saveDraft({name:'Shared account',presetId:preset.id,symbols:['TSLA','NVDA'],startingCapital:1000,maximumPositions,allocationMode,entryTiming}),version=store.freeze(draft.id);return {cache,presets,preset,store,draft,version};}
test('frozen portfolio survives preset/draft changes and deletes, exact run inputs persist',t=>{
 const {cache,presets,preset,store,draft,version}=fixture(t);
 store.saveDraft({id:draft.id,name:'Changed',presetId:preset.id,symbols:['AMD'],startingCapital:2000});presets.remove(preset.id);
 const reopened=new PortfolioStore(cache.db);assert.deepEqual(reopened.version(version.id).symbols,['NVDA','TSLA']);assert.equal(reopened.version(version.id).execution.startingCapital,1000);
 const run=store.saveRun(version,'2026-10-05','2026-10-05','2026-10-09',{TSLA:bars,NVDA:bars}),saved=reopened.run(run.id,true);
 assert.deepEqual(saved.datasets,{TSLA:bars,NVDA:bars});assert.deepEqual(saved.result,portfolioBacktest(saved.datasets,saved.version,{startDate:saved.startDate,endDate:saved.endDate}));
 assert.equal(saved.version.hash,version.hash);
});
test('portfolio baseline suppresses historic trades and replay uses same engine after activation',t=>{
 const {cache,store,version}=fixture(t);store.deploy(version.id,'2026-10-05',after(80));
 store.ingest(version,{TSLA:bars.slice(0,80),NVDA:bars.slice(0,80)},after(80));assert.equal(store.snapshot().events.filter(e=>e.notify).length,0);assert.equal(store.control().snapshot.trades.length,0);
 store.ingest(version,{TSLA:bars.slice(0,130),NVDA:bars.slice(0,130)},after(130));
 const state=store.control(),datasets={TSLA:bars.slice(0,130),NVDA:bars.slice(0,130)},expected=portfolioBacktest(datasets,version,{startDate:state.baseline_at.slice(0,10),eligibleAfter:state.baseline_at});
 assert.deepEqual(state.snapshot,expected);assert.ok(state.snapshot.decisions.some(d=>d.code==='same-candle-selection'||d.code==='portfolio-position-active'));
 const count=cache.db.prepare('SELECT count(*) n FROM portfolio_live_events').get().n;
 store.ingest(version,datasets,after(130));assert.equal(cache.db.prepare('SELECT count(*) n FROM portfolio_live_events').get().n,count);
 const mutable={TSLA:datasets.TSLA.map((b,i)=>i===5?{...b,high:b.high+100}:b),NVDA:datasets.NVDA};store.ingest(version,mutable,after(130));assert.deepEqual(store.control().snapshot,expected);
 const notify=store.snapshot().events.filter(e=>e.notify);store.acknowledge(notify.map(e=>e.id));assert.ok(store.snapshot().events.filter(e=>e.notify).every(e=>e.read));
});
test('a failed symbol prevents any shared account advancement; lease and pause are honored',async t=>{
 const {cache,store,version}=fixture(t);store.deploy(version.id,'2026-10-05',after(80));
 assert.equal((await scanPortfolio({cache,now:after(80),fetcher:()=>{throw Error('Unexpected fetch');}})).skipped,true);
 const result=await scanPortfolio({cache,now:after(80),force:true,key:'test',fetcher:async()=>new Response('provider failure',{status:503})});assert.ok(result.error);assert.equal(store.control().watermark,null);assert.equal(store.control().snapshot,null);
 cache.db.prepare('UPDATE portfolio_live SET lease_until=? WHERE id=1').run('2099-01-01T00:00:00Z');const busy=await scanPortfolio({cache,now:after(80),force:true});assert.equal(busy.busy,true);assert.throws(()=>store.deploy(version.id,'2026-10-05',after(80)),/scan is running/);
});
test('open paper positions block replacing versions, including when paused',t=>{
 const {store,version,draft}=fixture(t);store.deploy(version.id,'2026-10-05',after(80));
 store.ingest(version,{TSLA:bars.slice(0,80),NVDA:bars.slice(0,80)},after(80));
 let found=false;for(let n=81;n<=bars.length;n++){store.ingest(version,{TSLA:bars.slice(0,n),NVDA:bars.slice(0,n)},after(n));if(store.control().snapshot.openTrade){found=true;break;}}
 assert.equal(found,true);const another=store.freeze(draft.id);assert.throws(()=>store.deploy(another.id,'2026-10-05',after(bars.length)),/open paper position/);
 store.setEnabled(false);assert.throws(()=>store.deploy(another.id,'2026-10-05',after(bars.length)),/open paper position/);
});
test('legacy and portfolio monitors cannot both be enabled; old data is preserved',t=>{
 const {cache,preset,store,version}=fixture(t);const legacy=new ForwardStore(cache.db);legacy.promote(preset.id,'2026-10-05',after(80));legacy.setEnabled(true);
 assert.throws(()=>store.deploy(version.id,'2026-10-05',after(80)),/Pause legacy/);legacy.setEnabled(false);store.deploy(version.id,'2026-10-05',after(80));store.setEnabled(true);assert.throws(()=>legacy.setEnabled(true),/Pause portfolio/);assert.equal(legacy.snapshot().versions.length,1);
});

test('scheduled portfolio scans baseline the whole batch and resume incrementally without duplicate events',async t=>{
 const {cache,store,version}=fixture(t);const firstNow=after(80),laterNow=after(130);
 for(const symbol of version.symbols)cache.save(symbol,'2026-10-05',laterNow.toISOString().slice(0,10),bars.slice(0,80),'2099-01-01',firstNow.toISOString());
 store.deploy(version.id,'2026-10-05',firstNow);store.setEnabled(true);
 const fetcher=()=>{throw Error('Unexpected FMP request');};
 const baseline=await scanPortfolio({cache,now:firstNow,fetcher});assert.equal(baseline.skipped,false);assert.equal(store.control().snapshot.trades.length,0);
 for(const symbol of version.symbols)cache.save(symbol,'2026-10-05',laterNow.toISOString().slice(0,10),bars.slice(0,130),'2099-01-01',laterNow.toISOString());
 const scan=await scanPortfolio({cache,now:laterNow,fetcher});assert.equal(scan.skipped,false);assert.ok(store.control().snapshot.trades.length>0);
 assert.ok(store.snapshot().events.filter(e=>e.notify).length>0);
 assert.equal((await scanPortfolio({cache,now:laterNow,fetcher})).skipped,true);
});

test('slot counts are validated, frozen, exported, and isolated from subsequent draft changes',t=>{
 const {store,preset,draft,version}=fixture(t,3);
 assert.equal(version.engineVersion,6);assert.equal(version.maximumPositions,3);assert.equal(version.allocationMode,'fixed-slots');
 for(const n of [0,21,1.5,'3',null])assert.throws(()=>store.saveDraft({name:'Bad',presetId:preset.id,symbols:['AMD'],startingCapital:1000,maximumPositions:n}),/maximum active/);
 store.saveDraft({id:draft.id,name:draft.name,presetId:preset.id,symbols:draft.symbols,startingCapital:1000,maximumPositions:2});
 assert.equal(store.version(version.id).maximumPositions,3);assert.notEqual(store.freeze(draft.id).hash,version.hash);
 const saved=store.saveRun(version,'2026-10-05','2026-10-05','2026-10-09',{TSLA:bars,NVDA:bars});
 assert.equal(store.run(saved.id,true).version.maximumPositions,3);
});
test('multiple-slot Forward matches historical replay, deduplicates events, and protects all open positions',t=>{
 const {store,version}=fixture(t,3);store.deploy(version.id,'2026-10-05',after(80));
 store.ingest(version,{TSLA:bars.slice(0,80),NVDA:bars.slice(0,80)},after(80));
 let found=false;
 for(let n=81;n<=bars.length;n++){
 const datasets={TSLA:bars.slice(0,n),NVDA:bars.slice(0,n)};store.ingest(version,datasets,after(n));
 const state=store.control();assert.deepEqual(state.snapshot,portfolioBacktest(datasets,version,{startDate:state.baseline_at.slice(0,10),eligibleAfter:state.baseline_at}));
 if(state.snapshot.openTrades.length===2){found=true;const count=store.snapshot().events.length;store.ingest(version,datasets,after(n));assert.equal(store.snapshot().events.length,count);assert.throws(()=>store.deploy(version.id,'2026-10-05',after(n)),/open paper position/);break;}
 }
 assert.ok(found);
});

test('equal-split allocation is validated, frozen and persisted with its complete fill ledger',t=>{
 const {store,preset,draft,version}=fixture(t,3,'equal-split');
 assert.equal(version.engineVersion,6);assert.equal(version.allocationMode,'equal-split');
 for(const allocationMode of ['',null,'other',3])assert.throws(()=>store.saveDraft({name:'Bad allocation',presetId:preset.id,symbols:['AMD'],startingCapital:1000,allocationMode}),/equal split/);
 store.saveDraft({id:draft.id,name:draft.name,presetId:preset.id,symbols:draft.symbols,startingCapital:1000,maximumPositions:3,allocationMode:'fixed-slots'});
 assert.equal(store.version(version.id).allocationMode,'equal-split');assert.notEqual(store.freeze(draft.id).hash,version.hash);
 const run=store.saveRun(version,bars[0].date.slice(0,10),bars[0].date.slice(0,10),bars.at(-1).date.slice(0,10),{TSLA:bars,NVDA:bars});
 const exported=store.run(run.id,true);assert.ok(exported.result.fills.length>0);
 assert.deepEqual(exported.result,portfolioBacktest(exported.datasets,exported.version,{startDate:exported.startDate,endDate:exported.endDate}));
});
test('equal-split Forward journals partial fills once and matches the shared historical engine',t=>{
 const {store,version}=fixture(t,3,'equal-split');store.deploy(version.id,'2026-10-05',after(80));
 store.ingest(version,{TSLA:bars.slice(0,80),NVDA:bars.slice(0,80)},after(80));
 const datasets={TSLA:bars.slice(0,130),NVDA:bars.slice(0,130)};
 store.ingest(version,datasets,after(130));const state=store.control();
 assert.deepEqual(state.snapshot,portfolioBacktest(datasets,version,{startDate:state.baseline_at.slice(0,10),eligibleAfter:state.baseline_at}));
 const events=store.snapshot().events,rebalance=events.filter(e=>e.kind==='Paper rebalance');assert.ok(rebalance.length>0);
 assert.equal(rebalance.length,state.snapshot.fills.filter(f=>f.reason.startsWith('Equal-split')).length);
 store.ingest(version,datasets,after(130));assert.deepEqual(store.snapshot().events,events);
});

test('entry timing is validated, frozen independently of allocation, and replayed identically in Forward',t=>{
 for(const mode of ['fixed-slots','equal-split']){
 const {store,preset,draft,version}=fixture(t,3,mode,'close-confirmation');
 assert.equal(version.entryTiming,'close-confirmation');assert.equal(version.engineVersion,6);
 for(const entryTiming of [null,'',false,'close'])assert.throws(()=>store.saveDraft({name:'Invalid timing',presetId:preset.id,symbols:['AMD'],startingCapital:1000,entryTiming}),/entry timing/);
 store.saveDraft({id:draft.id,name:draft.name,presetId:preset.id,symbols:draft.symbols,startingCapital:1000,maximumPositions:3,allocationMode:mode,entryTiming:'trigger'});
 assert.equal(store.version(version.id).entryTiming,'close-confirmation');assert.notEqual(store.freeze(draft.id).hash,version.hash);
 store.deploy(version.id,'2026-10-05',after(80));store.ingest(version,{TSLA:bars.slice(0,80),NVDA:bars.slice(0,80)},after(80));
 const datasets={TSLA:bars.slice(0,130),NVDA:bars.slice(0,130)};store.ingest(version,datasets,after(130));const c=store.control();
 assert.deepEqual(c.snapshot,portfolioBacktest(datasets,version,{startDate:c.baseline_at.slice(0,10),eligibleAfter:c.baseline_at}));assert.ok(c.snapshot.trades.length>0);assert.ok(c.snapshot.trades.every(t=>t.entryTiming==='next-open'&&t.confirmedAt<t.entryDate));
 const events=store.snapshot().events;store.ingest(version,datasets,after(130));assert.deepEqual(store.snapshot().events,events);
 const saved=store.saveRun(version,bars[0].date.slice(0,10),bars[0].date.slice(0,10),bars.at(-1).date.slice(0,10),{TSLA:bars,NVDA:bars});assert.equal(store.run(saved.id,true).version.entryTiming,'close-confirmation');
 }
});

test('same-close timing persists and Forward reproduces historical execution for both allocation modes',t=>{
 for(const mode of ['fixed-slots','equal-split']){
 const {store,version}=fixture(t,3,mode,'same-close');assert.equal(version.entryTiming,'same-close');assert.equal(version.engineVersion,6);
 store.deploy(version.id,'2026-10-05',after(80));store.ingest(version,{TSLA:bars.slice(0,80),NVDA:bars.slice(0,80)},after(80));
 const datasets={TSLA:bars.slice(0,130),NVDA:bars.slice(0,130)};store.ingest(version,datasets,after(130));const c=store.control();
 assert.deepEqual(c.snapshot,portfolioBacktest(datasets,version,{startDate:c.baseline_at.slice(0,10),eligibleAfter:c.baseline_at}));assert.ok(c.snapshot.trades.length);assert.ok(c.snapshot.trades.every(t=>t.entryTiming==='close'));
 const events=store.snapshot().events;store.ingest(version,datasets,after(130));assert.deepEqual(store.snapshot().events,events);
 }
});


test('deployment comparison identifies capital differences and matching exact versions',t=>{
 const {cache,store,version,draft,preset}=fixture(t);
 store.deploy(version.id,'2026-10-05',after(80));
 cache.db.exec('CREATE TABLE alpaca_control(id INTEGER PRIMARY KEY,version_id INTEGER);');
 cache.db.prepare('INSERT INTO alpaca_control VALUES(1,?)').run(version.id);
 assert.equal(store.deploymentComparison().identicalVersion,true);
 store.saveDraft({id:draft.id,name:'Other capital',presetId:preset.id,symbols:version.symbols,startingCapital:10000});
 const other=store.freeze(draft.id);cache.db.prepare('UPDATE alpaca_control SET version_id=?').run(other.id);
 assert.deepEqual(store.deploymentComparison().differences,[{field:'execution.startingCapital',simulation:1000,broker:10000}]);
});

test('event chart uses frozen event-version candles only through the event, with exact setup identity',t=>{
 const {cache,store,version}=fixture(t);store.deploy(version.id,'2026-10-05',after(80));
 store.ingest(version,{TSLA:bars,NVDA:bars},after(bars.length));
 const detection=detect(bars,version.config),setup=detection.setups[0];assert.ok(setup);
 const date=bars[setup.armedAt].date,identity=JSON.stringify([setup.h1,setup.hl1,setup.h2].map(p=>[bars[p.index].date,p.price]));
 store.event(version.id,'TSLA',identity,'Armed',date,after(bars.length).toISOString(),'Test setup',true);
 const row=cache.db.prepare("SELECT id FROM portfolio_live_events WHERE kind='Armed'").get(),chart=store.eventChart(row.id);
 assert.equal(chart.version.id,version.id);assert.equal(chart.bars.at(-1).date,date);assert.ok(chart.bars.length<bars.length);assert.ok(chart.selected!=null);
 assert.throws(()=>store.eventChart(999999),/not found/);
});

test('setup activity retains lifecycle history beyond the recent journal and scopes to deployed version',t=>{
 const {store,version}=fixture(t);store.deploy(version.id,'2026-10-05',after(80));
 store.event(version.id,'TSLA','stairs','Armed','2026-10-05 10:00',after(80).toISOString(),'Armed',true);
 store.event(version.id,'TSLA','stairs','Cancelled','2026-10-05 11:00',after(80).toISOString(),'Cancelled');
 for(let i=0;i<305;i++)store.event(version.id,'TSLA',`fill/${i}`,'Paper rebalance','2026-10-05 12:00',after(80).toISOString(),'Fill');
 store.event(version.id+1,'AMD','other','Armed','2026-10-05 13:00',after(80).toISOString(),'Other version');
 const snapshot=store.snapshot();assert.equal(snapshot.events.length,300);
 assert.deepEqual(snapshot.activity.map(e=>e.kind),['Cancelled','Armed']);
});


test('editing a version preserves its exact rules after preset changes and deletion',t=>{
 const {store,presets,preset,version}=fixture(t);
 const original=version.definition_json,hash=version.hash;
 presets.save({id:preset.id,name:'Changed preset',config:{...defaults,reversal:5},execution:{...backtestDefaults,slippageBps:100}});
 const copy=store.copyVersion(version.id);
 assert.deepEqual(copy.config,version.config);assert.deepEqual(copy.execution,version.execution);assert.equal(copy.sourceVersionId,version.id);
 presets.remove(preset.id);
 const saved=store.saveDraft({id:copy.id,name:copy.name,presetId:copy.presetId,symbols:copy.symbols,startingCapital:copy.execution.startingCapital,maximumPositions:copy.maximumPositions,allocationMode:copy.allocationMode==='full-cash'?'fixed-slots':copy.allocationMode,entryTiming:copy.entryTiming??'trigger',earningsDaysBefore:2,config:copy.config,execution:copy.execution});
 const first=store.ensureVersion(saved.id),again=store.ensureVersion(saved.id);
 assert.equal(first.id,again.id);assert.deepEqual(first.config,version.config);assert.equal(first.earningsDaysBefore,2);
 assert.equal(store.version(version.id).definition_json,original);assert.equal(store.version(version.id).hash,hash);
 assert.throws(()=>store.copyVersion(99999),e=>e.status===404);
});

test('preparing unsaved backtest settings never persists a draft, version or run',t=>{
 const {store,version}=fixture(t),before=store.snapshot();
 const definition=store.prepareDraft({name:'Unsaved new portfolio',symbols:version.symbols,startingCapital:1700,maximumPositions:2,allocationMode:'fixed-slots',entryTiming:'trigger',earningsDaysBefore:0,config:version.config,execution:version.execution});
 assert.equal(definition.id,null);assert.equal(definition.execution.startingCapital,1700);
 const result=portfolioBacktest({TSLA:bars,NVDA:bars},definition,{startDate:'2026-10-05',endDate:'2026-10-09'});
 assert.ok(result.stats);assert.deepEqual(store.snapshot(),before);
});
