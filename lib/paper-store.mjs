import { stopLocksInProfit } from './profit-gated-stop.mjs';
import {createHash,randomUUID} from 'node:crypto';
import {PaperError,terminalOrder} from './alpaca-paper.mjs';
import {minuteStopPolicy} from './minute-stops.mjs';
const parse=row=>row?{...row,...(row.detail_json?JSON.parse(row.detail_json):{})}:null;
export class PaperStore {
 constructor(db){this.db=db;db.exec(`
 CREATE TABLE IF NOT EXISTS alpaca_control(id INTEGER PRIMARY KEY CHECK(id=1),version_id INTEGER,deployment_id TEXT,warmup_from TEXT,mode TEXT NOT NULL DEFAULT 'paused',account_id TEXT,baseline TEXT,watermark TEXT,lease_owner TEXT,lease_until TEXT,heartbeat TEXT,last_scan TEXT,error TEXT,scan_error TEXT,history_updated TEXT,account_json TEXT);
 INSERT OR IGNORE INTO alpaca_control(id) VALUES(1);
 CREATE TABLE IF NOT EXISTS alpaca_signals(id TEXT PRIMARY KEY,version_id INTEGER NOT NULL,symbol TEXT NOT NULL,signal_at TEXT NOT NULL,status TEXT NOT NULL,detail_json TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS alpaca_trades(id TEXT PRIMARY KEY,signal_id TEXT UNIQUE,deployment_id TEXT NOT NULL,symbol TEXT NOT NULL,quantity REAL NOT NULL DEFAULT 0,basis REAL NOT NULL DEFAULT 0,realized REAL NOT NULL DEFAULT 0,stop REAL NOT NULL,detail_json TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS alpaca_batches(id TEXT PRIMARY KEY,signal_id TEXT NOT NULL,status TEXT NOT NULL,created_at TEXT NOT NULL,detail_json TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS alpaca_orders(id TEXT PRIMARY KEY,batch_id TEXT,trade_id TEXT NOT NULL,symbol TEXT NOT NULL,side TEXT NOT NULL,purpose TEXT NOT NULL,status TEXT NOT NULL,broker_id TEXT,filled_quantity REAL NOT NULL DEFAULT 0,filled_value REAL NOT NULL DEFAULT 0,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,request_json TEXT NOT NULL,response_json TEXT);
 CREATE TABLE IF NOT EXISTS alpaca_fills(id INTEGER PRIMARY KEY AUTOINCREMENT,order_id TEXT NOT NULL,cumulative_quantity REAL NOT NULL,date TEXT NOT NULL,symbol TEXT NOT NULL,side TEXT NOT NULL,quantity REAL NOT NULL,price REAL NOT NULL,realized REAL NOT NULL,UNIQUE(order_id,cumulative_quantity));
 CREATE TABLE IF NOT EXISTS alpaca_candles(version_id INTEGER NOT NULL,symbol TEXT NOT NULL,date TEXT NOT NULL,open REAL NOT NULL,high REAL NOT NULL,low REAL NOT NULL,close REAL NOT NULL,volume REAL NOT NULL,PRIMARY KEY(version_id,symbol,date));
 CREATE TABLE IF NOT EXISTS alpaca_events(id INTEGER PRIMARY KEY AUTOINCREMENT,date TEXT NOT NULL,kind TEXT NOT NULL,detail TEXT NOT NULL);
 `);
  for(const column of ['deployment_id','scan_error','history_updated'])if(!db.prepare('PRAGMA table_info(alpaca_control)').all().some(c=>c.name===column))db.exec(`ALTER TABLE alpaca_control ADD COLUMN ${column} TEXT`);
  if(!db.prepare('PRAGMA table_info(alpaca_trades)').all().some(c=>c.name==='deployment_id'))db.exec('ALTER TABLE alpaca_trades ADD COLUMN deployment_id TEXT');
  const control=this.control();if(control.version_id&&!control.deployment_id){const id=randomUUID();db.prepare('UPDATE alpaca_control SET deployment_id=? WHERE id=1').run(id);db.prepare('UPDATE alpaca_trades SET deployment_id=? WHERE deployment_id IS NULL').run(id);}
 }
 control(){return this.db.prepare('SELECT * FROM alpaca_control WHERE id=1').get();}
 event(kind,detail,now=new Date()){this.db.prepare('INSERT INTO alpaca_events(date,kind,detail) VALUES(?,?,?)').run(now.toISOString(),kind,detail);}
 version(){const id=this.control().version_id;if(!id)return null;const row=this.db.prepare('SELECT * FROM portfolio_versions WHERE id=?').get(id);return row?{...row,...JSON.parse(row.definition_json)}:null;}
 trades(){return this.db.prepare('SELECT * FROM alpaca_trades WHERE deployment_id=? ORDER BY rowid').all(this.control().deployment_id??'').map(parse);}
 orders(){return this.db.prepare('SELECT * FROM alpaca_orders ORDER BY rowid').all().map(row=>({...row,request:JSON.parse(row.request_json)}));}
 batch(){return parse(this.db.prepare("SELECT * FROM alpaca_batches WHERE status='active' ORDER BY rowid LIMIT 1").get());}
 signal(id){return parse(this.db.prepare('SELECT * FROM alpaca_signals WHERE id=?').get(id));}
 deploy(version,warmupFrom){
  if(version.entryTiming!=='same-close'&&version.engineVersion!==3)throw new PaperError('Alpaca V1 supports same-close confirmation portfolios. Freeze one with that entry timing.');
  if(version.execution.entrySession!=='regular')throw new PaperError('Alpaca V1 supports regular-hours entries with optional overnight catch-up.');
  if(!['fixed-slots','equal-split'].includes(version.allocationMode))throw new PaperError('Unsupported paper allocation mode.');
  this.db.exec('BEGIN IMMEDIATE');try{
   const c=this.control();if(this.batch()||c.mode!=='paused'||(c.lease_until&&c.lease_until>new Date().toISOString())||this.trades().some(t=>t.quantity>1e-6)||this.orders().some(o=>!terminalOrder(o.status)))throw new PaperError('Pause paper execution and finish all owned positions and orders before replacing its version.',409);
   this.db.prepare('UPDATE alpaca_control SET version_id=?,deployment_id=?,warmup_from=?,baseline=NULL,watermark=NULL,last_scan=NULL,error=NULL WHERE id=1').run(version.id,randomUUID(),warmupFrom);
   this.db.prepare("UPDATE alpaca_signals SET status='stale' WHERE status='ready'").run();
   this.event('Deployment',`Frozen portfolio v${version.id}; paused; next scan establishes a baseline.`);this.db.exec('COMMIT');
  }catch(e){this.db.exec('ROLLBACK');throw e;}
 }
 mode(mode){if(!['paused','observe','automate'].includes(mode))throw new PaperError('Invalid paper mode.');const c=this.control();if(!c.version_id)throw new PaperError('Deploy a paper portfolio first.');if(mode==='automate'&&!c.account_id)throw new PaperError('Connect and verify a dedicated Alpaca paper account first.');this.db.prepare('UPDATE alpaca_control SET mode=?,error=NULL WHERE id=1').run(mode);if(mode!=='automate')this.db.prepare("UPDATE alpaca_signals SET status='observed' WHERE status='ready'").run();this.event('Mode',`${mode}. Pausing entries never disables management of owned positions.`);}
 acquire(now=new Date()) {
  const prior=this.control(),pid=Number(prior.lease_owner?.split('-')[0]);
  if(Number.isInteger(pid)&&pid>0&&pid!==process.pid){try{process.kill(pid,0);}catch(e){if(e.code==='ESRCH'){this.db.prepare('UPDATE alpaca_control SET lease_owner=NULL,lease_until=NULL WHERE lease_owner=?').run(prior.lease_owner);this.event('Restart recovery','Previous local worker process is gone; broker reconciliation will run before new orders.',now);}}}
  const owner=process.pid+'-'+randomUUID(),expires=new Date(now.getTime()+10*60000).toISOString();const changed=this.db.prepare('UPDATE alpaca_control SET lease_owner=?,lease_until=?,heartbeat=? WHERE id=1 AND (lease_until IS NULL OR lease_until<?)').run(owner,expires,now.toISOString(),now.toISOString()).changes;return changed?owner:null;
 }
 renew(owner){const changed=this.db.prepare('UPDATE alpaca_control SET lease_until=?,heartbeat=? WHERE lease_owner=?').run(new Date(Date.now()+10*60000).toISOString(),new Date().toISOString(),owner).changes;if(!changed)throw new PaperError('Paper worker lease lost.',409);}
 release(owner){this.db.prepare('UPDATE alpaca_control SET lease_owner=NULL,lease_until=NULL WHERE lease_owner=?').run(owner);}
 rememberSignal(version,symbol,at,setup,status,detail){const key=createHash('sha256').update(JSON.stringify([this.control().deployment_id,version.id,symbol,at,setup.h1,setup.hl1,setup.h2])).digest('hex');const inserted=this.db.prepare('INSERT OR IGNORE INTO alpaca_signals VALUES(?,?,?,?,?,?)').run(key,version.id,symbol,at,status,JSON.stringify({setup,detail}));if(inserted.changes)this.event('Signal',`${symbol} · ${at} ET · ${status}: ${detail}`);return this.signal(key);}
 signalStatus(id,status,detail){const s=this.signal(id);this.db.prepare('UPDATE alpaca_signals SET status=?,detail_json=? WHERE id=?').run(status,JSON.stringify({setup:s.setup,detail}),id);}
 createTrade(signal){const id='pt-'+signal.id.slice(0,24);this.db.prepare('INSERT OR IGNORE INTO alpaca_trades(id,signal_id,deployment_id,symbol,stop,detail_json) VALUES(?,?,?,?,?,?)').run(id,signal.id,this.control().deployment_id,signal.symbol,signal.setup.stop,JSON.stringify({executionPolicy:minuteStopPolicy.id,setup:signal.setup,higherLows:signal.setup.initialHigherLows??[signal.setup.hl1],entryReference:signal.setup.entry,referenceClose:signal.referenceClose??null,signalAt:signal.signal_at,initialStop:signal.setup.stop}));return this.trades().find(t=>t.id===id);}
 createBatch(signal,plan,now=new Date()){const id='pb-'+signal.id.slice(0,24);this.db.prepare('INSERT OR IGNORE INTO alpaca_batches VALUES(?,?,?,?,?)').run(id,signal.id,'active',now.toISOString(),JSON.stringify(plan));this.signalStatus(signal.id,'executing','Persistent allocation batch created.');return this.batch();}
 finishBatch(id,status){this.db.prepare('UPDATE alpaca_batches SET status=? WHERE id=?').run(status,id);const b=this.db.prepare('SELECT signal_id FROM alpaca_batches WHERE id=?').get(id);if(b)this.signalStatus(b.signal_id,status,status==='completed'?'Broker allocation completed.':'Allocation interrupted; actual fills retained and stops restored.');}
 intent({key,batchId=null,tradeId,symbol,side,purpose,body},now=new Date()){
  const id='swp-'+createHash('sha256').update(key).digest('hex').slice(0,32);
  this.db.prepare('INSERT OR IGNORE INTO alpaca_orders(id,batch_id,trade_id,symbol,side,purpose,status,created_at,updated_at,request_json) VALUES(?,?,?,?,?,?,?,?,?,?)').run(id,batchId,tradeId,symbol,side,purpose,'planned',now.toISOString(),now.toISOString(),JSON.stringify({...body,symbol,side,client_order_id:id}));return this.orders().find(o=>o.id===id);
 }
 sending(id){this.db.prepare("UPDATE alpaca_orders SET status='sending',updated_at=? WHERE id=? AND status='planned'").run(new Date().toISOString(),id);}
 reconcile(order,now=new Date()){
  this.db.exec('BEGIN IMMEDIATE');try{
   const local=this.db.prepare('SELECT * FROM alpaca_orders WHERE id=?').get(order.client_order_id);if(!local)throw new PaperError('Unowned broker order cannot be applied.');
   const qty=Number(order.filled_qty||0),value=qty*Number(order.filled_avg_price||0),delta=qty-local.filled_quantity;
   if(!Number.isFinite(qty)||!Number.isFinite(value)||delta< -1e-7||value<local.filled_value-1e-5||(delta<=1e-8&&Math.abs(value-local.filled_value)>0.01))throw new PaperError('Broker fill totals changed unexpectedly; reconciliation required.',409);
   if(delta>1e-8){
    const t=this.db.prepare('SELECT * FROM alpaca_trades WHERE id=?').get(local.trade_id);if(!t)throw new PaperError('Missing owned trade for broker fill.');
    const price=(value-local.filled_value)/delta;if(!(price>0))throw new PaperError('Invalid broker fill price.');
    if(local.side==='sell'&&delta>t.quantity+1e-6)throw new PaperError('Broker sale exceeds the owned quantity; entries halted.',409);
    const realized=local.side==='sell'?(price-t.basis)*delta:0,newQuantity=local.side==='buy'?t.quantity+delta:Math.max(0,t.quantity-delta),basis=local.side==='buy'?(t.quantity*t.basis+delta*price)/newQuantity:t.basis;
    this.db.prepare('UPDATE alpaca_trades SET quantity=?,basis=?,realized=realized+? WHERE id=?').run(newQuantity,basis,realized,t.id);
    const detail=JSON.parse(t.detail_json);if(local.side==='buy'&&!detail.firstFillAt)this.db.prepare('UPDATE alpaca_trades SET detail_json=? WHERE id=?').run(JSON.stringify({...detail,firstFillAt:order.filled_at||now.toISOString()}),t.id);
    const version=this.version(),lows=detail.higherLows??[];
    if(local.side==='buy'&&version.execution.stopMode!=='fixed'&&lows.length>=(version.execution.stopMode==='structure'?1:2)){
     const anchor=lows.at(version.execution.stopMode==='structure'?-1:-2),candidate=Math.round((anchor.price-version.config.stopBuffer)*100)/100;
     const stop=(!version.execution.profitGatedTrailing || stopLocksInProfit(candidate,{basis,quantity:newQuantity})) ? Math.max(t.stop,candidate) : t.stop;this.db.prepare('UPDATE alpaca_trades SET stop=? WHERE id=?').run(stop,t.id);
     if(stop>t.stop&&detail.minuteStop){detail.minuteStop.history.push({effectiveAt:now.toISOString(),price:stop});this.db.prepare('UPDATE alpaca_trades SET detail_json=? WHERE id=?').run(JSON.stringify(detail),t.id);}
    }
    this.db.prepare('INSERT INTO alpaca_fills(order_id,cumulative_quantity,date,symbol,side,quantity,price,realized) VALUES(?,?,?,?,?,?,?,?)').run(local.id,qty,order.filled_at||now.toISOString(),local.symbol,local.side,delta,price,realized);
    this.event('Fill',`${local.symbol}: ${local.side} ${delta.toFixed(6)} @ $${price.toFixed(4)}; ${local.purpose}; realized $${realized.toFixed(2)}.`,now);
   }
   this.db.prepare('UPDATE alpaca_orders SET status=?,broker_id=?,filled_quantity=?,filled_value=?,updated_at=?,response_json=? WHERE id=?').run(local.status==='cancel_requested'&&!terminalOrder(order.status)?'cancel_requested':order.status,order.id,qty,value,now.toISOString(),JSON.stringify(order),local.id);
   this.db.exec('COMMIT');
  }catch(e){this.db.exec('ROLLBACK');throw e;}
 }
 snapshot(){const c=this.control();return {executionPolicy:minuteStopPolicy,backtestComparable:false,control:{...c,account_json:undefined,account:c.account_json?JSON.parse(c.account_json):null},version:this.version(),trades:this.trades(),orders:this.orders().slice(-150),batch:this.batch(),signals:this.db.prepare('SELECT * FROM alpaca_signals ORDER BY rowid DESC LIMIT 100').all().map(parse),fills:this.db.prepare('SELECT * FROM alpaca_fills ORDER BY id DESC LIMIT 200').all(),events:this.db.prepare('SELECT * FROM alpaca_events ORDER BY id DESC LIMIT 150').all()};}
}
