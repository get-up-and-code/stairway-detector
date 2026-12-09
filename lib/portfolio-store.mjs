import {earningsDaysBefore as validateEarningsDays} from './earnings-policy.mjs';
import {legacyIsBusy} from './monitor-conflicts.mjs';
import {randomUUID,createHash} from 'node:crypto';
import {presetSettings,PresetError} from './settings-presets.mjs';
import {isSupportedSymbol} from './symbols.mjs';
import {portfolioPolicy,portfolioBacktest} from './portfolio-engine.mjs';
import {detect,marketTime} from './detector.mjs';
import {validateRange} from './market-data.mjs';
const parse=row=>row?{...row,...JSON.parse(row.definition_json)}:null;
export class PortfolioStore {
 constructor(db){this.db=db;db.exec(`
 CREATE TABLE IF NOT EXISTS portfolio_drafts(id TEXT PRIMARY KEY,name TEXT NOT NULL,definition_json TEXT NOT NULL,updated_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS portfolio_versions(id INTEGER PRIMARY KEY AUTOINCREMENT,draft_id TEXT NOT NULL,name TEXT NOT NULL,definition_json TEXT NOT NULL,hash TEXT NOT NULL,created_at TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS portfolio_runs(id TEXT PRIMARY KEY,version_id INTEGER NOT NULL,warmup_from TEXT NOT NULL,start_date TEXT NOT NULL,end_date TEXT NOT NULL,created_at TEXT NOT NULL,input_json TEXT NOT NULL,result_json TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS portfolio_live(id INTEGER PRIMARY KEY CHECK(id=1),version_id INTEGER,warmup_from TEXT,enabled INTEGER NOT NULL DEFAULT 0,baseline_at TEXT,watermark TEXT,snapshot_json TEXT,lease_owner TEXT,lease_until TEXT,last_scan TEXT,error TEXT);
 INSERT OR IGNORE INTO portfolio_live(id,enabled) VALUES(1,0);
 CREATE TABLE IF NOT EXISTS portfolio_live_candles(version_id INTEGER NOT NULL,symbol TEXT NOT NULL,date TEXT NOT NULL,open REAL NOT NULL,high REAL NOT NULL,low REAL NOT NULL,close REAL NOT NULL,volume REAL NOT NULL,PRIMARY KEY(version_id,symbol,date));
 CREATE TABLE IF NOT EXISTS portfolio_live_events(id INTEGER PRIMARY KEY AUTOINCREMENT,version_id INTEGER NOT NULL,symbol TEXT NOT NULL,identity TEXT NOT NULL,kind TEXT NOT NULL,event_at TEXT NOT NULL,observed_at TEXT NOT NULL,detail TEXT NOT NULL,notify INTEGER NOT NULL DEFAULT 0,read INTEGER NOT NULL DEFAULT 0,UNIQUE(version_id,symbol,identity,kind,event_at));
 `);}
 draft(id){return parse(this.db.prepare('SELECT * FROM portfolio_drafts WHERE id=?').get(id));}
 version(id){return parse(this.db.prepare('SELECT * FROM portfolio_versions WHERE id=?').get(id));}
 control(){const row=this.db.prepare('SELECT * FROM portfolio_live WHERE id=1').get();return {...row,snapshot:row.snapshot_json?JSON.parse(row.snapshot_json):null};}
 prepareDraft({id,name,presetId,symbols,startingCapital,maximumPositions=1,allocationMode='fixed-slots',capitalPerTradePct,riskPerTradePct,entryTiming='trigger',earningsDaysBefore=0,closeSameSectorForEarnings=false,config,execution}){
  try{validateEarningsDays({earningsDaysBefore});}catch(error){throw new PresetError(error.message);}
  if(id!==undefined&&!this.draft(id))throw new PresetError('Portfolio draft no longer exists.',404);
  if(typeof name!=='string'||!name.trim()||name.trim().length>80)throw new PresetError('Use a portfolio name of 1–80 characters.');
  if(!Array.isArray(symbols)||!symbols.length||symbols.some(s=>!isSupportedSymbol(s))||new Set(symbols).size!==symbols.length)throw new PresetError('Select unique supported tickers.');
  if(!Number.isFinite(startingCapital)||startingCapital<1||startingCapital>1e9)throw new PresetError('Use starting capital between $1 and $1 billion.');
  if(!Number.isInteger(maximumPositions)||maximumPositions<1||maximumPositions>20)throw new PresetError('Use 1–20 maximum active trades.');
  if(!['fixed-slots','equal-split'].includes(allocationMode))throw new PresetError('Select fixed slots or equal split on entry.');
  const customSize=allocationMode==='fixed-slots'&&capitalPerTradePct!=null&&capitalPerTradePct!=='';
  if(customSize&&(!Number.isFinite(capitalPerTradePct)||capitalPerTradePct<1||capitalPerTradePct>100))throw new PresetError('Use 1–100% portfolio equity per trade.');
  if(!['trigger','close-confirmation','same-close'].includes(entryTiming))throw new PresetError('Select trigger, same-close or next-open confirmation entry timing.');
  const previous=id?this.draft(id):null;
  const row=this.db.prepare('SELECT * FROM settings_presets WHERE id=?').get(presetId??'');
  if(!row&&!(config&&execution))throw new PresetError('Select a saved strategy preset.',404);
  const saved=row?JSON.parse(row.settings_json):previous;
  const settings=presetSettings(config??saved.config,{...(execution??saved.execution),startingCapital,allocationPct:100});
  const definition={...portfolioPolicy,engineVersion:6,allocationMode,entryTiming,maximumPositions,earningsDaysBefore,...(earningsDaysBefore>0&&closeSameSectorForEarnings===true?{closeSameSectorForEarnings:true}:{}),...settings,symbols:[...symbols].sort(),presetId:presetId??previous?.presetId??null,presetName:row?.name??previous?.presetName??'Custom settings',...(previous?.sourceVersionId?{sourceVersionId:previous.sourceVersionId}:{})};
  if(customSize)definition.capitalPerTradePct=capitalPerTradePct;
  if(allocationMode==='fixed-slots'&&riskPerTradePct!=null&&riskPerTradePct!==''){
   if(!Number.isFinite(riskPerTradePct)||riskPerTradePct<0.01||riskPerTradePct>100)throw new PresetError('Use 0.01–100% portfolio equity for risk per trade.');
   definition.riskPerTradePct=riskPerTradePct;
  }
  return {id:id??null,name:name.trim(),...definition,definition_json:JSON.stringify(definition)};
 }
 saveDraft(body){
  const draft=this.prepareDraft(body),id=draft.id??randomUUID();
  this.db.prepare('INSERT INTO portfolio_drafts VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,definition_json=excluded.definition_json,updated_at=excluded.updated_at').run(id,draft.name,draft.definition_json,new Date().toISOString());
  return this.draft(id);
 }
 copyVersion(versionId){
  const version=this.version(versionId);if(!version)throw new PresetError('Portfolio version not found.',404);
  const id=randomUUID(),definition={...JSON.parse(version.definition_json),sourceVersionId:version.id};
  this.db.prepare('INSERT INTO portfolio_drafts VALUES(?,?,?,?)').run(id,version.name,JSON.stringify(definition),new Date().toISOString());
  return this.draft(id);
 }
 ensureVersion(id){
  const draft=this.draft(id);if(!draft)throw new PresetError('Portfolio draft not found.',404);
  const hash=createHash('sha256').update(draft.definition_json).digest('hex');
  const existing=this.db.prepare('SELECT id FROM portfolio_versions WHERE draft_id=? AND hash=? AND name=? ORDER BY id DESC LIMIT 1').get(id,hash,draft.name);
  return existing?this.version(existing.id):this.freeze(id);
 }
 freeze(id){const d=this.draft(id);if(!d)throw new PresetError('Select a saved portfolio draft.',404);const definition=JSON.parse(d.definition_json),json=JSON.stringify(definition),hash=createHash('sha256').update(json).digest('hex');const result=this.db.prepare('INSERT INTO portfolio_versions(draft_id,name,definition_json,hash,created_at) VALUES(?,?,?,?,?)').run(id,d.name,json,hash,new Date().toISOString());return this.version(Number(result.lastInsertRowid));}
 saveRun(version,warmupFrom,startDate,endDate,datasets,earningsInputs){const result=portfolioBacktest(datasets,version,{startDate,endDate,earningsInputs}),id=randomUUID();this.db.prepare('INSERT INTO portfolio_runs VALUES(?,?,?,?,?,?,?,?)').run(id,version.id,warmupFrom,startDate,endDate,new Date().toISOString(),JSON.stringify(datasets),JSON.stringify(result));return this.run(id);}
 run(id,inputs=false){const row=this.db.prepare('SELECT * FROM portfolio_runs WHERE id=?').get(id);if(!row)return null;return {id:row.id,versionId:row.version_id,warmupFrom:row.warmup_from,startDate:row.start_date,endDate:row.end_date,createdAt:row.created_at,result:JSON.parse(row.result_json),...(inputs?{datasets:JSON.parse(row.input_json),version:this.version(row.version_id)}:{})};}
 assertIdle(now=new Date()){const c=this.control();if(c.lease_until&&c.lease_until>now.toISOString())throw new PresetError('A portfolio scan is running. Wait for it to finish.',409);return c;}
 deploy(versionId,warmupFrom,now=new Date()){
  const v=this.version(versionId);if(!v)throw new PresetError('Select a frozen portfolio version.',404);
  const today=marketTime(now.toISOString()).slice(0,10);validateRange(v.symbols[0],warmupFrom,today);
  this.db.exec('BEGIN IMMEDIATE');try{
   const c=this.assertIdle(now);if(c.snapshot?.openTrade||c.snapshot?.openTrades?.length)throw new PresetError('Keep the deployed version until its open paper position closes.',409);
   if(this.db.prepare("SELECT name FROM sqlite_master WHERE name='forward_control'").get()){
    const old=this.db.prepare('SELECT * FROM forward_control WHERE id=1').get();if(old?.enabled||old?.lease_until>now.toISOString())throw new PresetError('Pause legacy Forward monitoring and wait for its scan before portfolio deployment.',409);
    if(old?.revision_id&&this.db.prepare('SELECT snapshot_json FROM forward_progress WHERE revision_id=?').all(old.revision_id).some(r=>JSON.parse(r.snapshot_json).openTrade))throw new PresetError('A legacy paper position is still open; finish it before portfolio deployment.',409);
   }
   if(this.db.prepare('SELECT version_id FROM portfolio_live_candles WHERE version_id=? LIMIT 1').get(v.id))throw new PresetError('This version already has a Forward history. Resume it if still deployed, or freeze a new version for a fresh deployment.',409);
   this.db.prepare('UPDATE portfolio_live SET version_id=?,warmup_from=?,enabled=0,baseline_at=NULL,watermark=NULL,snapshot_json=NULL,last_scan=NULL,error=NULL WHERE id=1').run(v.id,warmupFrom);
   this.db.exec('COMMIT');
  }catch(e){this.db.exec('ROLLBACK');throw e;}
 }
 setEnabled(enabled){
  if(typeof enabled!=='boolean')throw new PresetError('Invalid monitoring state.');
  this.db.exec('BEGIN IMMEDIATE');try{const c=this.control();if(enabled&&!c.version_id)throw new PresetError('Deploy a frozen portfolio version first.');if(enabled&&legacyIsBusy(this.db))throw new PresetError('Pause legacy monitoring and finish any open legacy position before starting portfolio monitoring.',409);this.db.prepare('UPDATE portfolio_live SET enabled=?,last_scan=NULL WHERE id=1').run(enabled?1:0);this.db.exec('COMMIT');}catch(e){this.db.exec('ROLLBACK');throw e;}
 }
 event(version,symbol,identity,kind,date,now,detail,notify=false){const wall=s=>Date.parse(s.replace(' ','T')+':00Z');if(kind!=='Baseline'&&wall(marketTime(now))-wall(date)>3*3600000)detail='Recovered after a monitoring gap. '+detail;this.db.prepare('INSERT OR IGNORE INTO portfolio_live_events(version_id,symbol,identity,kind,event_at,observed_at,detail,notify) VALUES(?,?,?,?,?,?,?,?)').run(version,symbol,identity,kind,date,now,detail,notify?1:0);}
 ingest(version,datasets,now=new Date(),earningsInputs){
  const nowET=marketTime(now.toISOString()),wall=Date.parse(nowET.replace(' ','T')+':00Z');
  for(const s of version.symbols)if(!datasets[s]?.length||datasets[s].some(b=>Date.parse(b.date.replace(' ','T')+':00Z')+3600000>wall))throw new PresetError('Every portfolio symbol needs completed candles.');
  this.db.exec('BEGIN IMMEDIATE');try{
   const before=this.control();if(before.version_id!==version.id)throw new PresetError('Deployed version changed during scan.',409);
   const add=this.db.prepare('INSERT OR IGNORE INTO portfolio_live_candles VALUES(?,?,?,?,?,?,?,?)');
   for(const symbol of version.symbols)for(const b of datasets[symbol])if(!before.watermark||b.date>before.watermark)add.run(version.id,symbol,b.date,b.open,b.high,b.low,b.close,b.volume);
   const frozen=Object.fromEntries(version.symbols.map(symbol=>[symbol,this.db.prepare('SELECT date,open,high,low,close,volume FROM portfolio_live_candles WHERE version_id=? AND symbol=? ORDER BY date').all(version.id,symbol).map(b=>({...b}))]));
   const common=version.symbols.map(s=>frozen[s].at(-1).date).sort()[0];
   for(const s of version.symbols)frozen[s]=frozen[s].filter(b=>b.date<=common);
   const baselineAt=before.baseline_at??nowET;
   const key=(setup,bars)=>JSON.stringify([setup.h1,setup.hl1,setup.h2].map(p=>[bars[p.index].date,p.price]));
   for(const symbol of version.symbols){const bars=frozen[symbol],d=detect(bars,version.config);
    if(!before.watermark){this.event(version.id,symbol,'baseline','Baseline',common,now.toISOString(),'Portfolio baseline established; historical signals and fills suppressed.');}
    else for(const event of d.events.filter(e=>e.date>before.watermark)){const setup=d.setups.find(s=>s.id===event.setupId);this.event(version.id,symbol,key(setup,bars),event.kind,event.date,now.toISOString(),event.detail,['Armed','Triggered'].includes(event.kind));}
   }
   const result=portfolioBacktest(frozen,version,{startDate:baselineAt.slice(0,10),earningsInputs,eligibleAfter:baselineAt});
   for(const d of result.decisions){const blockers=d.blockingPositions??(d.blockedBy?[d.blockedBy]:[]);const blocked=blockers.length?` Blocked by ${blockers.map(b=>`${b.symbol} trade ${b.tradeId}, entered ${b.entryDate}; ${b.statusAtClose} at candle close`).join('; ')}.`:'';this.event(version.id,d.symbol,`${d.setupId}/${d.code}`,d.action==='Taken'?'Paper entry':`Paper ${d.action.toLowerCase()}`,d.date,now.toISOString(),d.reason+blocked);}
   for(const f of result.fills??[])if(f.reason.startsWith('Equal-split'))this.event(version.id,f.symbol,`fill/${f.id}`,'Paper rebalance',f.date,now.toISOString(),`${f.reason}: ${f.side} ${f.quantity.toFixed(6)} shares at $${f.price.toFixed(2)}; commission $${f.commission.toFixed(2)}, realized PnL $${f.realizedPnl.toFixed(2)}.`);
   for(const t of result.trades.filter(t=>t.exitDate))this.event(version.id,t.symbol,`trade/${t.id}`,'Paper exit',t.exitDate,now.toISOString(),`${t.exitReason}: $${t.exitPrice.toFixed(2)}, net PnL $${t.pnl.toFixed(2)}.`);
   this.db.prepare('UPDATE portfolio_live SET baseline_at=?,watermark=?,snapshot_json=?,error=NULL WHERE id=1').run(baselineAt,common,JSON.stringify(result));this.db.exec('COMMIT');return result;
  }catch(e){this.db.exec('ROLLBACK');throw e;}
 }
 eventChart(id){
  const event=this.db.prepare('SELECT * FROM portfolio_live_events WHERE id=?').get(id);if(!event)throw new PresetError('Forward event not found.',404);
  const version=this.version(event.version_id),bars=this.db.prepare('SELECT date,open,high,low,close,volume FROM portfolio_live_candles WHERE version_id=? AND symbol=? AND date<=? ORDER BY date').all(version.id,event.symbol,event.event_at).map(b=>({...b}));
  const result=detect(bars,version.config);
  const setup=result.setups.find(s=>JSON.stringify([s.h1,s.hl1,s.h2].map(p=>[bars[p.index].date,p.price]))===event.identity);
  return {event,version,bars,result,selected:setup?.id??null};
 }
 deploymentComparison(){
  const live=this.control(),simulation=live.version_id?this.version(live.version_id):null;
  const paper=this.db.prepare("SELECT name FROM sqlite_master WHERE name='alpaca_control'").get()?this.db.prepare('SELECT version_id FROM alpaca_control WHERE id=1').get():null;
  const broker=paper?.version_id?this.version(paper.version_id):null,differences=[];
  const walk=(a,b,path='')=>{for(const key of new Set([...Object.keys(a??{}),...Object.keys(b??{})])){const x=a?.[key],y=b?.[key],name=path?`${path}.${key}`:key;if(x&&y&&typeof x==='object'&&typeof y==='object'&&!Array.isArray(x)&&!Array.isArray(y))walk(x,y,name);else if(JSON.stringify(x)!==JSON.stringify(y))differences.push({field:name,simulation:x??null,broker:y??null});}};
  if(simulation&&broker)walk(JSON.parse(simulation.definition_json),JSON.parse(broker.definition_json));
  return {simulationId:simulation?.id??null,brokerId:broker?.id??null,differences,identicalVersion:!!simulation&&simulation.id===broker?.id};
 }
 acknowledge(ids){if(!Array.isArray(ids)||ids.length>500||ids.some(i=>!Number.isSafeInteger(i)||i<1))throw new PresetError('Invalid notification identities.');const update=this.db.prepare('UPDATE portfolio_live_events SET read=1 WHERE id=?');for(const id of ids)update.run(id);}
 snapshot(runId){const c=this.control();return {activity:this.db.prepare("SELECT * FROM portfolio_live_events WHERE version_id=? AND kind IN ('Armed','Triggered','Cancelled','Canceled','Ambiguous') ORDER BY event_at DESC,id DESC").all(c.version_id??-1),comparison:this.deploymentComparison(),drafts:this.db.prepare('SELECT * FROM portfolio_drafts ORDER BY updated_at DESC').all().map(parse),versions:this.db.prepare('SELECT * FROM portfolio_versions ORDER BY id DESC').all().map(parse),runs:this.db.prepare('SELECT id,version_id AS versionId,start_date AS startDate,end_date AS endDate,created_at AS createdAt FROM portfolio_runs ORDER BY created_at DESC LIMIT 100').all(),run:runId?this.run(runId):null,live:{version:c.version_id?this.version(c.version_id):null,enabled:Boolean(c.enabled),scanning:Boolean(c.lease_until&&c.lease_until>new Date().toISOString()),baselineAt:c.baseline_at,watermark:c.watermark,lastScan:c.last_scan,error:c.error,snapshot:c.snapshot},events:this.db.prepare('SELECT * FROM portfolio_live_events ORDER BY id DESC LIMIT 300').all()};}
}
