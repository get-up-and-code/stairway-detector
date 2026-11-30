import {portfolioIsBusy} from './monitor-conflicts.mjs';
import { createHash } from 'node:crypto';
import { detect, marketTime } from './detector.mjs';
import { backtest } from './backtest.mjs';
import { instruments, isSupportedSymbol } from './symbols.mjs';
import { presetSettings, PresetError } from './settings-presets.mjs';
import { validateRange } from './market-data.mjs';

export function setupKey(setup,bars) {
  return createHash('sha256').update(JSON.stringify([setup.h1,setup.hl1,setup.h2].map(p=>[bars[p.index].date,p.price]))).digest('hex').slice(0,24);
}
export class ForwardStore {
  constructor(db) {
    this.db=db;
    db.exec(`CREATE TABLE IF NOT EXISTS forward_revisions(id INTEGER PRIMARY KEY AUTOINCREMENT,preset_id TEXT NOT NULL,name TEXT NOT NULL,settings_json TEXT NOT NULL,warmup_from TEXT NOT NULL,created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS forward_control(id INTEGER PRIMARY KEY CHECK(id=1),revision_id INTEGER,enabled INTEGER NOT NULL DEFAULT 0,lease_owner TEXT,lease_until TEXT,last_scan TEXT);
      INSERT OR IGNORE INTO forward_control(id,enabled) VALUES(1,0);
      CREATE TABLE IF NOT EXISTS forward_watchlist(symbol TEXT PRIMARY KEY,enabled INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS forward_candles(revision_id INTEGER NOT NULL,symbol TEXT NOT NULL,date TEXT NOT NULL,open REAL NOT NULL,high REAL NOT NULL,low REAL NOT NULL,close REAL NOT NULL,volume REAL NOT NULL,PRIMARY KEY(revision_id,symbol,date));
      CREATE TABLE IF NOT EXISTS forward_progress(revision_id INTEGER NOT NULL,symbol TEXT NOT NULL,baseline_at TEXT NOT NULL,watermark TEXT NOT NULL,snapshot_json TEXT NOT NULL,last_checked TEXT,error TEXT,PRIMARY KEY(revision_id,symbol));
      CREATE TABLE IF NOT EXISTS forward_setups(revision_id INTEGER NOT NULL,symbol TEXT NOT NULL,setup_key TEXT NOT NULL,status TEXT NOT NULL,details_json TEXT NOT NULL,PRIMARY KEY(revision_id,symbol,setup_key));
      CREATE TABLE IF NOT EXISTS forward_events(id INTEGER PRIMARY KEY AUTOINCREMENT,revision_id INTEGER NOT NULL,symbol TEXT NOT NULL,setup_key TEXT NOT NULL,kind TEXT NOT NULL,event_at TEXT NOT NULL,observed_at TEXT NOT NULL,detail TEXT NOT NULL,UNIQUE(revision_id,symbol,setup_key,kind,event_at));
      CREATE TABLE IF NOT EXISTS forward_notifications(id INTEGER PRIMARY KEY AUTOINCREMENT,event_id INTEGER NOT NULL UNIQUE,read INTEGER NOT NULL DEFAULT 0);
      CREATE INDEX IF NOT EXISTS forward_events_recent ON forward_events(id DESC);`);
    const insert=db.prepare('INSERT OR IGNORE INTO forward_watchlist VALUES(?,?)');
    for(const {symbol} of instruments)insert.run(symbol,['TSLA','NVDA','AMD','SPY'].includes(symbol)?1:0);
  }
  revision(id) {
    const row=this.db.prepare('SELECT * FROM forward_revisions WHERE id=?').get(id);
    return row?{id:row.id,presetId:row.preset_id,name:row.name,warmupFrom:row.warmup_from,createdAt:row.created_at,...JSON.parse(row.settings_json)}:null;
  }
  control() {return {...this.db.prepare('SELECT * FROM forward_control WHERE id=1').get()};}
  promote(presetId,warmupFrom,now=new Date()) {
    const row=this.db.prepare('SELECT * FROM settings_presets WHERE id=?').get(presetId);
    if(!row)throw new PresetError('Choose a saved preset to promote.',404);
    const today=marketTime(now.toISOString()).slice(0,10);validateRange('TSLA',warmupFrom,today);
    if(warmupFrom>today)throw new PresetError('Warmup must begin on or before today.');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const control=this.control();
      if(control.lease_until&&control.lease_until>now.toISOString())throw new PresetError('A scan is running. Wait for it to finish before promoting.',409);
      if(control.revision_id)for(const p of this.db.prepare('SELECT snapshot_json FROM forward_progress WHERE revision_id=?').all(control.revision_id))if(JSON.parse(p.snapshot_json).openTrade)throw new PresetError('An open paper position belongs to this version. Keep monitoring it before promoting another version.',409);
      const saved=JSON.parse(row.settings_json),settings=presetSettings(saved.config,saved.execution);
      const result=this.db.prepare('INSERT INTO forward_revisions(preset_id,name,settings_json,warmup_from,created_at) VALUES(?,?,?,?,?)').run(presetId,row.name,JSON.stringify(settings),warmupFrom,now.toISOString());
      const id=Number(result.lastInsertRowid);
      this.db.prepare('UPDATE forward_control SET revision_id=?,enabled=0,last_scan=NULL WHERE id=1').run(id);
      this.db.exec('COMMIT');return this.revision(id);
    }catch(error){this.db.exec('ROLLBACK');throw error;}
  }
  setEnabled(enabled) {
    if(typeof enabled!=='boolean')throw new PresetError('Invalid monitoring state.');
    this.db.exec('BEGIN IMMEDIATE');try{
      if(enabled&&portfolioIsBusy(this.db))throw new PresetError('Pause portfolio monitoring and finish any open portfolio paper position before starting legacy monitoring.',409);
      if(enabled&&!this.control().revision_id)throw new PresetError('Promote a preset before starting monitoring.');
      this.db.prepare('UPDATE forward_control SET enabled=?,last_scan=NULL WHERE id=1').run(enabled?1:0);this.db.exec('COMMIT');
    }catch(e){this.db.exec('ROLLBACK');throw e;}
  }

  watchlist() {return this.db.prepare('SELECT symbol,enabled FROM forward_watchlist ORDER BY rowid').all().map(r=>({...r,enabled:Boolean(r.enabled)}));}
  setWatchlist(symbols) {
    if(!Array.isArray(symbols)||!symbols.length||symbols.length>instruments.length||symbols.some(s=>!isSupportedSymbol(s))||new Set(symbols).size!==symbols.length)throw new PresetError('Select one or more supported watchlist symbols.');
    const control=this.control();
    if(control.lease_until&&control.lease_until>new Date().toISOString())throw new PresetError('A scan is running. Wait before changing the watchlist.',409);
    for(const row of this.db.prepare('SELECT symbol,snapshot_json FROM forward_progress WHERE revision_id=?').all(control.revision_id??-1))if(!symbols.includes(row.symbol)&&JSON.parse(row.snapshot_json).openTrade)throw new PresetError(`Keep ${row.symbol} enabled while its paper position is open.`,409);
    this.db.exec('BEGIN IMMEDIATE');try{const update=this.db.prepare('UPDATE forward_watchlist SET enabled=? WHERE symbol=?');for(const {symbol} of instruments)update.run(symbols.includes(symbol)?1:0,symbol);this.db.exec('COMMIT');}catch(error){this.db.exec('ROLLBACK');throw error;}
  }
  progress(id,symbol) {const p=this.db.prepare('SELECT * FROM forward_progress WHERE revision_id=? AND symbol=?').get(id,symbol);return p?{...p,snapshot:JSON.parse(p.snapshot_json)}:null;}
  event(id,symbol,key,kind,date,now,detail,notify=false) {
    const observedET=marketTime(now),observedWall=Date.parse(`${observedET.replace(' ','T')}:00Z`),knownWall=Date.parse(`${date.replace(' ','T')}:00Z`)+3600000;
    if(kind!=='Baseline'&&observedWall-knownWall>2*3600000)detail=`Recovered after a monitoring gap. ${detail}`;
    const result=this.db.prepare('INSERT OR IGNORE INTO forward_events(revision_id,symbol,setup_key,kind,event_at,observed_at,detail) VALUES(?,?,?,?,?,?,?)').run(id,symbol,key,kind,date,now,detail);
    if(notify&&result.changes)this.db.prepare('INSERT INTO forward_notifications(event_id) VALUES(?)').run(Number(result.lastInsertRowid));
  }
  ingest(revision,symbol,incoming,now=new Date()) {
    if(!incoming.length)throw new PresetError('No completed candles available.');
    const observed=now.toISOString(),nowET=marketTime(observed),wallNow=Date.parse(`${nowET.replace(' ','T')}:00Z`);
    if(incoming.some(b=>Date.parse(`${b.date.replace(' ','T')}:00Z`)+3600000>wallNow))throw new PresetError('Forward scans require completed candles only.');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const stored=this.progress(revision.id,symbol),before=stored?.watermark?stored:null;
      const add=this.db.prepare('INSERT OR IGNORE INTO forward_candles VALUES(?,?,?,?,?,?,?,?)');
      for(const b of incoming)if(!before||b.date>before.watermark)add.run(revision.id,symbol,b.date,b.open,b.high,b.low,b.close,b.volume);
      const bars=this.db.prepare('SELECT date,open,high,low,close,volume FROM forward_candles WHERE revision_id=? AND symbol=? ORDER BY date').all(revision.id,symbol).map(b=>({...b}));
      const result=detect(bars,revision.config),baselineAt=before?.baseline_at??nowET;
      const save=this.db.prepare('INSERT INTO forward_setups VALUES(?,?,?,?,?) ON CONFLICT(revision_id,symbol,setup_key) DO UPDATE SET status=excluded.status,details_json=excluded.details_json');
      function details(setup) {return {entry:setup.entry,stop:setup.stop,armedAt:bars[setup.armedAt].date,h1:{date:bars[setup.h1.index].date,price:setup.h1.price},hl1:{date:bars[setup.hl1.index].date,price:setup.hl1.price},h2:{date:bars[setup.h2.index].date,price:setup.h2.price}};}
      if(!before)for(const setup of result.setups.filter(s=>s.status==='Armed')) {
        const key=setupKey(setup,bars);save.run(revision.id,symbol,key,'Armed',JSON.stringify(details(setup)));
        this.event(revision.id,symbol,key,'Baseline',bars[setup.armedAt].date,observed,'Already armed at first observation; historical alert suppressed.');
      }
      if(before)for(const event of result.events.filter(e=>e.date>before.watermark)) {
        const setup=result.setups.find(s=>s.id===event.setupId),key=setupKey(setup,bars);
        save.run(revision.id,symbol,key,event.kind,JSON.stringify(details(setup)));
        this.event(revision.id,symbol,key,event.kind,event.date,observed,event.detail,['Armed','Triggered'].includes(event.kind));
      }
      const eligible=result.setups.filter(s=>s.resolvedAt!=null&&bars[s.resolvedAt].date>baselineAt);
      const simulation=backtest(bars,{...result,setups:eligible},{...revision.execution,startDate:baselineAt.slice(0,10),endDate:''},revision.config.stopBuffer,revision.config.minHigherLowPct);
      for(const decision of simulation.decisions.filter(d=>d.action!=='Taken')) {
        const setup=result.setups.find(s=>s.id===decision.setupId);
        this.event(revision.id,symbol,setupKey(setup,bars),`Paper ${decision.action.toLowerCase()}`,decision.date,observed,decision.reason);
      }
      for(const trade of simulation.trades) {
        const setup=result.setups.find(s=>s.id===trade.setupId),key=setupKey(setup,bars);
        this.event(revision.id,symbol,key,'Paper entry',trade.entryDate,observed,`Simulated entry $${trade.entryPrice.toFixed(2)}; initial stop $${trade.initialStop.toFixed(2)}.`);
        if(trade.exitDate)this.event(revision.id,symbol,key,'Paper exit',trade.exitDate,observed,`${trade.exitReason}: $${trade.exitPrice.toFixed(2)}, net PnL $${trade.pnl.toFixed(2)}.`);
      }
      const snapshot={stats:simulation.stats,trades:simulation.trades,openTrade:simulation.openTrade,setups:result.setups.length};
      this.db.prepare('INSERT INTO forward_progress VALUES(?,?,?,?,?,?,NULL) ON CONFLICT(revision_id,symbol) DO UPDATE SET baseline_at=excluded.baseline_at,watermark=excluded.watermark,snapshot_json=excluded.snapshot_json,last_checked=excluded.last_checked,error=NULL').run(revision.id,symbol,baselineAt,bars.at(-1).date,JSON.stringify(snapshot),observed);
      this.db.exec('COMMIT');return snapshot;
    }catch(error){this.db.exec('ROLLBACK');throw error;}
  }
  error(id,symbol,message,now=new Date()) {
    const progress=this.progress(id,symbol);
    if(progress)this.db.prepare('UPDATE forward_progress SET error=?,last_checked=? WHERE revision_id=? AND symbol=?').run(message,now.toISOString(),id,symbol);
    else this.db.prepare('INSERT INTO forward_progress VALUES(?,?,?, ?,?,?,?)').run(id,symbol,marketTime(now.toISOString()),'',JSON.stringify({stats:null,trades:[],openTrade:null}),now.toISOString(),message);
  }
  acknowledge(ids) {
    if(!Array.isArray(ids)||ids.length>500||ids.some(id=>!Number.isSafeInteger(id)||id<1))throw new PresetError('Invalid notification identifiers.');
    const update=this.db.prepare('UPDATE forward_notifications SET read=1 WHERE id=?');for(const id of ids)update.run(id);
  }
  snapshot() {
    const control=this.control(),active=control.revision_id?this.revision(control.revision_id):null;
    const progress=this.db.prepare('SELECT * FROM forward_progress WHERE revision_id=? ORDER BY symbol').all(active?.id??-1).map(p=>({symbol:p.symbol,baselineAt:p.baseline_at,watermark:p.watermark,lastChecked:p.last_checked,error:p.error,...JSON.parse(p.snapshot_json)}));
    const events=this.db.prepare('SELECT e.*,r.name AS version_name FROM forward_events e JOIN forward_revisions r ON r.id=e.revision_id ORDER BY e.id DESC LIMIT 300').all().map(e=>({...e,revisionId:e.revision_id,eventAt:e.event_at,observedAt:e.observed_at,setupKey:e.setup_key}));
    const notifications=this.db.prepare('SELECT n.id,n.read,e.kind,e.symbol,e.revision_id AS revisionId,e.event_at AS eventAt,e.observed_at AS observedAt,e.detail FROM forward_notifications n JOIN forward_events e ON e.id=n.event_id ORDER BY n.id DESC LIMIT 200').all().map(n=>({...n,read:Boolean(n.read)}));
    const versions=this.db.prepare('SELECT id,name,created_at AS createdAt FROM forward_revisions ORDER BY id DESC').all();
    const setups=this.db.prepare('SELECT * FROM forward_setups WHERE revision_id=? ORDER BY rowid DESC LIMIT 200').all(active?.id??-1).map(s=>({symbol:s.symbol,key:s.setup_key,status:s.status,...JSON.parse(s.details_json)}));
    return {active,enabled:Boolean(control.enabled),scanning:Boolean(control.lease_until&&control.lease_until>new Date().toISOString()),lastScan:control.last_scan,watchlist:this.watchlist(),progress,events,notifications,versions,setups};
  }
}
