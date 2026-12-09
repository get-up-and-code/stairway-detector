import test from 'node:test';
import assert from 'node:assert/strict';
import {CandleCache} from '../lib/candle-cache.mjs';
import {PresetStore} from '../lib/settings-presets.mjs';
import {PortfolioStore} from '../lib/portfolio-store.mjs';
import {PaperStore} from '../lib/paper-store.mjs';
import {AlpacaPaper,freshQuote,PaperError,assertLocalPaperRequest} from '../lib/alpaca-paper.mjs';
import {paperTick,connectPaper,resolveUncertain} from '../lib/paper-execution.mjs';
import {backtestDemoBars} from '../lib/demo.mjs';
import {backupPaperDatabase} from '../lib/paper-worker.mjs';
import {mkdirSync,mkdtempSync,rmSync} from 'node:fs';
import {resolve,sep} from 'node:path';
import {defaults} from '../lib/detector.mjs';
import {backtestDefaults} from '../lib/backtest.mjs';
const now=new Date('2026-10-12T15:01:00Z');
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-5,`${a} != ${b}`);
class Broker {
 constructor(){this.cash=100000;this.book=new Map();this.list=new Map();this.submitted=[];this.partial=false;this.loseResponse=false;this.clockOpen=true;this.cancelImmediate=true;this.pendingCancels=[];this.quoteTime=now.toISOString();this.prices={AMD:100,NVDA:100};}
 account(){return Promise.resolve({id:'paper-test',status:'ACTIVE',currency:'USD',cash:String(this.cash),equity:String(this.cash),trading_blocked:false});}
 positions(){return Promise.resolve([...this.book].filter(([,q])=>q>1e-7).map(([symbol,qty])=>({symbol,qty:String(qty),side:'long'})));}
 orders(){return Promise.resolve([...this.list.values()].filter(o=>!['filled','canceled','expired','rejected'].includes(o.status)).map(o=>({...o})));}
 order(id){return Promise.resolve(this.list.has(id)?{...this.list.get(id)}:null);}
 asset(){return Promise.resolve({tradable:true,fractionable:true,status:'active'});}
 clock(){return Promise.resolve({is_open:this.clockOpen});}
 tradingDay(){return Promise.resolve(true);}
 quotes(symbols){return Promise.resolve({quotes:Object.fromEntries(symbols.map(s=>[s,{bp:this.prices[s],ap:this.prices[s],t:this.quoteTime}]))});}
 minuteBars(symbol,start,end){const bars=[];for(let at=Date.parse(start);at<=Date.parse(end);at+=60000){const price=this.prices[symbol];bars.push({t:new Date(at).toISOString(),o:price,h:price,l:price,c:price,v:100,n:10});}return Promise.resolve(bars);}
 fill(order,fraction=1){const qty=Number(order.qty)*fraction,old=Number(order.filled_qty),delta=qty-old,price=this.prices[order.symbol];this.book.set(order.symbol,(this.book.get(order.symbol)||0)+(order.side==='buy'?delta:-delta));this.cash+=(order.side==='buy'?-1:1)*delta*price;Object.assign(order,{filled_qty:String(qty),filled_avg_price:String(price),filled_at:now.toISOString(),status:fraction===1?'filled':'partially_filled'});}
 submit(body){assert.ok(!this.list.has(body.client_order_id),'Duplicate broker submission');this.submitted.push({...body});const order={...body,id:'broker-'+this.submitted.length,status:'new',filled_qty:'0',filled_avg_price:null};this.list.set(body.client_order_id,order);if(body.type==='market')this.fill(order,this.partial?0.5:1);if(this.loseResponse){this.loseResponse=false;throw Error('network response lost');}return Promise.resolve({...order});}
 cancel(id){const order=[...this.list.values()].find(o=>o.id===id);assert.ok(order);if(this.cancelImmediate)order.status='canceled';else this.pendingCancels.push(order);return Promise.resolve(null);}
}
function fixture(t,mode='equal-split',earningsDaysBefore=0,closeSameSectorForEarnings=false,riskPerTradePct){
 const cache=new CandleCache(':memory:');t.after(()=>cache.close());const presets=new PresetStore(cache.db),preset=presets.save({name:'Paper baseline',config:defaults,execution:backtestDefaults}),portfolios=new PortfolioStore(cache.db);
 const draft=portfolios.saveDraft({name:'Paper',presetId:preset.id,symbols:['AMD','NVDA'],startingCapital:1000,maximumPositions:3,allocationMode:mode,entryTiming:'same-close',earningsDaysBefore,closeSameSectorForEarnings,riskPerTradePct}),version=portfolios.freeze(draft.id),store=new PaperStore(cache.db),api=new Broker();
 store.deploy(version,'2026-10-01');cache.db.prepare("UPDATE alpaca_control SET account_id='paper-test',mode='automate',baseline='2026-10-12 09:00',watermark='2026-10-12 09:00',last_scan=? WHERE id=1").run(now.toISOString());
 const signal=symbol=>store.rememberSignal(version,symbol,'2026-10-12 10:00',{entry:100,stop:90,h1:{index:0,price:95},hl1:{index:1,price:91},h2:{index:2,price:99}},'ready','Test signal');
 const tick=()=>paperTick({cache,api,now});return {cache,store,api,version,signal,tick};
}

test('client is permanently paper-only and never leaks credentials in errors',async()=>{
 const calls=[],api=new AlpacaPaper({env:{ALPACA_PAPER_KEY_ID:'secret-key',ALPACA_PAPER_SECRET_KEY:'secret-secret',APCA_API_BASE_URL:'https://api.alpaca.markets'},fetcher:async(url)=>{calls.push(url);return new Response('{}',{status:403});}});
 await assert.rejects(api.account(),e=>!e.message.includes('secret')&&e.message.includes('403'));assert.ok(calls.every(u=>u.startsWith('https://paper-api.alpaca.markets/')));
 assert.throws(()=>freshQuote({bp:100,ap:101,t:'2020-01-01'},now),/stale/);
});

test('local API origin checks use the external host when Next normalizes its internal URL',()=>{
 const request=origin=>new Request('http://localhost:3013/api/paper',{headers:{host:'127.0.0.1:3013',origin}});
 assert.doesNotThrow(()=>assertLocalPaperRequest(request('http://127.0.0.1:3013'),true));
 assert.throws(()=>assertLocalPaperRequest(request('https://example.com'),true),/Cross-origin/);
 assert.throws(()=>assertLocalPaperRequest(new Request('http://example.com/api/paper')),/local-computer/);
});

test('paper budget, actual fills and protective stops survive repeat ticks without duplicate entries',async t=>{
 const f=fixture(t);f.signal('AMD');assert.deepEqual(await f.tick(),{ok:true});
 const position=f.store.trades()[0];near(position.quantity,9.98);assert.ok(!f.api.submitted.some(o=>o.type==='stop'));assert.ok(f.api.cash>99000);assert.equal(f.store.snapshot().executionPolicy.id,'minute-close-v1');
 const count=f.api.submitted.length;await f.tick();assert.equal(f.api.submitted.length,count);assert.equal(f.store.snapshot().fills.length,1);
 const reopened=new PaperStore(f.cache.db);assert.equal(reopened.trades()[0].quantity,position.quantity);
});

test('lost submission response is recovered by client ID and never resubmitted after restart',async t=>{
 const f=fixture(t);f.signal('AMD');f.api.loseResponse=true;await f.tick();assert.equal(f.api.submitted.length,1);assert.equal(f.store.orders()[0].status,'sending');
 await f.tick();assert.equal(f.api.submitted.filter(o=>o.side==='buy').length,1);assert.ok(f.store.trades()[0].quantity>0);assert.equal(f.store.snapshot().fills.length,1);
});

test('paper orders use the frozen risk percentage and quote-to-stop distance',async t=>{
 const f=fixture(t,'fixed-slots',0,false,2);
 f.api.prices.AMD=110;
 f.signal('AMD');
 assert.deepEqual(await f.tick(),{ok:true});
 assert.equal(f.version.riskPerTradePct,2);
 assert.equal(f.store.trades()[0].quantity,1);
});

test('a truly uncertain order blocks resubmission while an unexpired worker lease prevents overlap',async t=>{
 const f=fixture(t);const signal=f.signal('AMD'),trade=f.store.createTrade(signal);const order=f.store.intent({key:'uncertain',tradeId:trade.id,symbol:'AMD',side:'buy',purpose:'allocation-buy',body:{qty:'1',type:'market',time_in_force:'day'}},now);f.store.sending(order.id);
 const r=await f.tick();assert.match(r.error,/Uncertain submission/);assert.equal(f.api.submitted.length,0);
 const owner=f.store.acquire(now);assert.ok(owner);assert.deepEqual(await f.tick(),{busy:true});f.store.release(owner);
});

test('equal split waits for confirmed stop cancellation and actual funding fills before buying',async t=>{
 const f=fixture(t);f.signal('AMD');await f.tick();const trade=f.store.trades()[0];
 const stop=f.store.intent({key:'legacy-rebalance-stop',tradeId:trade.id,symbol:'AMD',side:'sell',purpose:'protective-stop',body:{type:'stop',qty:String(trade.quantity),stop_price:'90',time_in_force:'day'}},now);f.store.sending(stop.id);f.store.reconcile(await f.api.submit(stop.request),now);
 f.signal('NVDA');f.api.cancelImmediate=false;await f.tick();assert.equal(f.api.submitted.filter(o=>o.symbol==='NVDA').length,0);
 for(const o of f.api.pendingCancels)o.status='canceled';f.api.cancelImmediate=true;f.api.partial=true;await f.tick();
 assert.ok(f.api.submitted.some(o=>o.side==='sell'&&o.type==='market'));assert.equal(f.api.submitted.filter(o=>o.symbol==='NVDA').length,0);
 const sale=[...f.api.list.values()].find(o=>o.side==='sell'&&o.type==='market');f.api.partial=false;f.api.fill(sale,1);await f.tick();
 assert.ok(f.api.submitted.some(o=>o.symbol==='NVDA'&&o.side==='buy'));assert.ok(f.store.trades().find(t=>t.symbol==='NVDA').quantity>4);assert.ok(f.api.cash>=99000);
});

test('partial fills are applied only once, with weighted cost basis and realized sale PnL',t=>{
 const f=fixture(t),s=f.signal('AMD'),trade=f.store.createTrade(s);
 const buy=f.store.intent({key:'buy-fill',tradeId:trade.id,symbol:'AMD',side:'buy',purpose:'allocation-buy',body:{qty:'10'}},now);
 const b={client_order_id:buy.id,id:'b',status:'partially_filled',filled_qty:'4',filled_avg_price:'100'};f.store.reconcile(b,now);f.store.reconcile(b,now);f.store.reconcile({...b,status:'filled',filled_qty:'10',filled_avg_price:'106'},now);
 near(f.store.trades()[0].quantity,10);near(f.store.trades()[0].basis,106);
 const sell=f.store.intent({key:'sale-fill',tradeId:trade.id,symbol:'AMD',side:'sell',purpose:'rebalance-sell',body:{qty:'5'}},now);
 f.store.reconcile({client_order_id:sell.id,id:'s',status:'filled',filled_qty:'5',filled_avg_price:'120'},now);near(f.store.trades()[0].quantity,5);near(f.store.trades()[0].realized,70);assert.equal(f.store.snapshot().fills.length,3);
});

test('higher lows known at confirmation advance the protective level as soon as the first buy fills',t=>{
 const f=fixture(t),signal=f.store.rememberSignal(f.version,'AMD','2026-10-12 10:00',{entry:100,stop:90,hl1:{index:1,price:91},initialHigherLows:[{index:1,price:91},{index:2,price:95},{index:3,price:99}]},'ready','Test');
 const trade=f.store.createTrade(signal),order=f.store.intent({key:'seeded-hls',tradeId:trade.id,symbol:'AMD',side:'buy',purpose:'allocation-buy',body:{qty:'1'}},now);
 f.store.reconcile({client_order_id:order.id,id:'seeded-buy',status:'filled',filled_qty:'1',filled_avg_price:'100'},now);near(f.store.trades()[0].stop,94.9);
});

test('paused and observe modes never open new trades; stale signals are not submitted later',async t=>{
 for(const mode of ['paused','observe']){const f=fixture(t);f.signal('AMD');f.store.mode(mode);await f.tick();assert.equal(f.api.submitted.length,0);}
 const f=fixture(t);f.store.rememberSignal(f.version,'AMD','2026-10-12 08:00',{entry:100,stop:90,hl1:{price:91}},'ready','Old');await f.tick();assert.equal(f.api.submitted.length,0);assert.equal(f.store.snapshot().signals[0].status,'stale');
});

test('stale quotes, manual positions and account changes prevent accidental orders',async t=>{
 const stale=fixture(t);stale.signal('AMD');stale.api.quoteTime='2020-01-01';await stale.tick();assert.equal(stale.api.submitted.length,0);
 const foreign=fixture(t);foreign.signal('AMD');foreign.api.book.set('NVDA',1);assert.match((await foreign.tick()).error,/mismatch/);assert.equal(foreign.api.submitted.length,0);
 const changed=fixture(t);changed.api.account=async()=>({id:'wrong',status:'ACTIVE',currency:'USD',cash:'1000'});assert.match((await changed.tick()).error,/identity/);
});

test('confirmed minute closes manage paused positions with extended-hours limits',async t=>{
 const f=fixture(t);f.signal('AMD');await f.tick();f.store.mode('paused');f.api.clockOpen=false;f.api.prices.AMD=85;
 const time=new Date('2026-10-12T15:03:35Z');f.api.quoteTime=time.toISOString();await paperTick({cache:f.cache,api:f.api,now:time,scan:false});
 const exit=f.api.submitted.find(o=>o.extended_hours);assert.ok(exit);assert.equal(exit.type,'limit');assert.ok(Number(exit.limit_price)<85);assert.equal(f.store.trades()[0].stopEvidence.stop,90);
});

test('an AMD-like low bid cannot latch an exit when minute closes stay above the stop',async t=>{
 const f=fixture(t);f.signal('AMD');await f.tick();f.store.mode('paused');f.api.clockOpen=false;
 const trade=f.store.trades()[0];f.cache.db.prepare('UPDATE alpaca_trades SET stop=? WHERE id=?').run(507.42,trade.id);
 const time=new Date('2026-10-12T15:03:35Z');f.api.prices.AMD=531;
 const quotes=(bp,ap)=>async symbols=>({quotes:Object.fromEntries(symbols.map(s=>[s,{bp,ap,t:time.toISOString()}]))});
 f.api.quotes=quotes(505.69,531);await paperTick({cache:f.cache,api:f.api,now:time,scan:false});
 assert.equal(Boolean(f.store.trades()[0].exitTriggered),false);
 assert.equal(f.api.submitted.filter(o=>o.purpose==='risk-exit'||o.extended_hours).length,0);
 assert.equal(f.api.submitted.some(o=>o.type==='stop'),false);
 f.api.quotes=quotes(505.69,505.70);await paperTick({cache:f.cache,api:f.api,now:time,scan:false});assert.equal(Boolean(f.store.trades()[0].exitTriggered),false);
});

test('a minute wick is ignored and a verified close exits at the current price after recovery',async t=>{
 const f=fixture(t);f.signal('AMD');await f.tick();f.store.mode('paused');
 let time=new Date('2026-10-12T15:03:35Z');f.api.quoteTime=time.toISOString();
 f.api.minuteBars=async()=>[{t:'2026-10-12T15:02:00Z',o:100,h:101,l:85,c:100,v:100,n:5}];
 await paperTick({cache:f.cache,api:f.api,now:time,scan:false});assert.equal(Boolean(f.store.trades()[0].exitTriggered),false);
 time=new Date('2026-10-12T15:04:35Z');f.api.quoteTime=time.toISOString();
 f.api.minuteBars=async()=>[{t:'2026-10-12T15:03:00Z',o:95,h:96,l:85,c:89,v:100,n:5}];
 await paperTick({cache:f.cache,api:f.api,now:time,scan:false});assert.equal(f.store.trades()[0].quantity,0);near(f.store.snapshot().fills[0].price,100);
 assert.ok(f.store.snapshot().events.some(e=>e.kind==='Minute stop confirmed'));
});

test('nonfinite quote prices are never executable',()=>{
 for(const [bp,ap] of [[100,Infinity],[Infinity,Infinity],[100,NaN]])assert.throws(()=>freshQuote({bp,ap,t:now.toISOString()},now),/executable quote/);
});

test('deployments bind to same-close versions and require paused, flat broker state',async t=>{
 const f=fixture(t);assert.throws(()=>f.store.deploy({...f.version,entryTiming:'trigger'},'2026-10-01'),/same-close/);
 f.signal('AMD');await f.tick();f.store.mode('paused');assert.throws(()=>f.store.deploy(f.version,'2026-10-01'),/finish all/);
 const clean=fixture(t);clean.cache.db.prepare('UPDATE alpaca_control SET account_id=NULL WHERE id=1').run();clean.api.book.set('AMD',1);await assert.rejects(connectPaper({cache:clean.cache,api:clean.api,now}),/dedicated empty/);
});

test('baseline and restart scans freeze observed history and never turn recovered signals into orders',async t=>{
 const f=fixture(t),bars=backtestDemoBars();f.store.mode('observe');f.cache.db.prepare('UPDATE alpaca_control SET baseline=NULL,watermark=NULL,last_scan=NULL WHERE id=1').run();
 const after=i=>new Date(Date.parse(bars[i].date.replace(' ','T')+':00-04:00')+61*60000);
 let count=80;const loader=async()=>({bars:bars.slice(0,count)});
 let time=after(79);f.api.quoteTime=time.toISOString();await paperTick({cache:f.cache,api:f.api,now:time,loader});assert.equal(f.store.snapshot().signals.length,0);
 count=95;time=after(94);f.api.quoteTime=time.toISOString();await paperTick({cache:f.cache,api:f.api,now:time,loader});assert.ok(f.store.snapshot().signals.some(s=>s.status==='observed'));assert.equal(f.api.submitted.length,0);
 const frozen=f.cache.db.prepare('SELECT high FROM alpaca_candles WHERE version_id=? AND symbol=? AND date=?').get(f.version.id,'AMD',bars[0].date).high;
 const corrected=async()=>({bars:bars.slice(0,count).map((b,i)=>i===0?{...b,high:b.high+100}:b)});time=new Date(time.getTime()+61000);f.api.quoteTime=time.toISOString();await paperTick({cache:f.cache,api:f.api,now:time,loader:corrected});assert.equal(f.cache.db.prepare('SELECT high FROM alpaca_candles WHERE version_id=? AND symbol=? AND date=?').get(f.version.id,'AMD',bars[0].date).high,frozen);
});

test('recovery ignores hourly wicks and requires a minute close before an exit',async t=>{
 const f=fixture(t);f.signal('AMD');await f.tick();f.store.mode('paused');f.api.clockOpen=false;
 const time=new Date('2026-10-12T22:01:00Z');f.api.quoteTime=time.toISOString();
 const loader=async()=>({bars:[{date:'2026-10-12 16:00',open:100,high:101,low:95,close:100,volume:100},{date:'2026-10-12 17:00',open:100,high:101,low:85,close:100,volume:100}]});
 await paperTick({cache:f.cache,api:f.api,now:time,loader});assert.equal(Boolean(f.store.trades()[0].exitTriggered),false);
 const later=new Date('2026-10-12T22:02:35Z');f.api.quoteTime=later.toISOString();
 f.api.minuteBars=async()=>[{t:'2026-10-12T22:01:00Z',o:95,h:96,l:85,c:89,v:100,n:10}];
 await paperTick({cache:f.cache,api:f.api,now:later,scan:false});
 const exit=f.api.submitted.find(o=>o.extended_hours);assert.ok(exit);assert.equal(exit.limit_price,'99.50');assert.ok(f.store.snapshot().events.some(e=>e.kind==='Minute stop confirmed'));
});

test('confirmed exits wait for usable execution quotes and survive a restart',async t=>{
 const f=fixture(t);f.signal('AMD');await f.tick();f.store.mode('paused');
 const time=new Date('2026-10-12T15:03:35Z');f.api.quoteTime=time.toISOString();
 f.api.minuteBars=async()=>[{t:'2026-10-12T15:02:00Z',o:95,h:96,l:85,c:89,v:100,n:10}];
 const quotes=f.api.quotes.bind(f.api);f.api.quotes=async symbols=>({quotes:Object.fromEntries(symbols.map(s=>[s,{bp:85,ap:100,t:time.toISOString()}]))});
 await paperTick({cache:f.cache,api:f.api,now:time,scan:false});assert.equal(f.store.trades()[0].exitTriggered,true);assert.ok(f.store.trades()[0].quantity>0);
 f.api.quotes=quotes;f.api.minuteBars=async()=>{throw Error('No download needed after confirmation');};await paperTick({cache:f.cache,api:f.api,now:time,scan:false});assert.equal(f.store.trades()[0].quantity,0);
});

test('missing, stale, malformed and failed minute data cannot trigger exits or new allocations',async t=>{
 for(const minuteBars of [async()=>[],async()=>[{t:'2026-10-12T15:02:00Z',c:85}],async()=>{throw new PaperError('Minute data unavailable',502);}]){
  const f=fixture(t);f.signal('AMD');await f.tick();f.signal('NVDA');f.api.prices.AMD=85;f.api.minuteBars=minuteBars;
  const time=new Date('2026-10-12T15:03:35Z');f.api.quoteTime=time.toISOString();const result=await paperTick({cache:f.cache,api:f.api,now:time,scan:false});
  assert.ok(result.error);assert.equal(Boolean(f.store.trades()[0].exitTriggered),false);assert.equal(f.api.submitted.filter(o=>o.side==='sell'||o.symbol==='NVDA').length,0);
 }
});

test('legacy native stops are canceled with reconciliation and unsubmitted quote latches are cleared',async t=>{
 const f=fixture(t);f.signal('AMD');await f.tick();f.store.mode('paused');const trade=f.store.trades()[0];
 const detail={...trade};delete detail.minuteStop;delete detail.executionPolicy;detail.exitTriggered=true;
 f.cache.db.prepare('UPDATE alpaca_trades SET detail_json=? WHERE id=?').run(JSON.stringify(detail),trade.id);
 const order=f.store.intent({key:'legacy-stop',tradeId:trade.id,symbol:'AMD',side:'sell',purpose:'protective-stop',body:{type:'stop',qty:String(trade.quantity),stop_price:'90',time_in_force:'day'}},now);
 f.store.sending(order.id);f.store.reconcile(await f.api.submit(order.request),now);f.api.cancelImmediate=false;
 await f.tick();assert.equal(f.store.orders().find(o=>o.id===order.id).status,'cancel_requested');assert.equal(f.store.trades()[0].exitTriggered,false);
 for(const o of f.api.pendingCancels)o.status='canceled';await f.tick();assert.equal(f.store.orders().find(o=>o.id===order.id).status,'canceled');assert.equal(f.api.submitted.filter(o=>o.type==='stop').length,1);
});

test('operator recovery confirms uncertain submissions absent without ever resubmitting them',async t=>{
 const f=fixture(t),signal=f.signal('AMD'),trade=f.store.createTrade(signal);
 const old=new Date(now.getTime()-6*60000),order=f.store.intent({key:'absent-recovery',tradeId:trade.id,symbol:'AMD',side:'buy',purpose:'allocation-buy',body:{qty:'1',type:'market',time_in_force:'day'}},old);f.store.sending(order.id);
 await assert.rejects(resolveUncertain({cache:f.cache,id:order.id,api:f.api,now}),/Pause new entries/);f.store.mode('paused');await resolveUncertain({cache:f.cache,id:order.id,api:f.api,now});assert.equal(f.store.orders()[0].status,'canceled');assert.equal(f.api.submitted.length,0);
});

test('a consistent disk backup can restart an accepted-but-unacknowledged order without duplicating it',async t=>{
 const f=fixture(t);f.signal('AMD');f.api.loseResponse=true;await f.tick();
 const root=resolve('data');mkdirSync(root,{recursive:true});const directory=mkdtempSync(resolve(root,'paper-recovery-test-')),old=process.env.STAIRWAY_BACKUP_DIR;
 process.env.STAIRWAY_BACKUP_DIR=directory;
 try{
 const path=backupPaperDatabase(f.cache,now);assert.equal(backupPaperDatabase(f.cache,now),path);
 const restored=new CandleCache(path);try{await paperTick({cache:restored,api:f.api,now});const state=new PaperStore(restored.db);assert.ok(state.trades()[0].quantity>0);assert.equal(f.api.submitted.filter(o=>o.side==='buy').length,1);assert.equal(state.snapshot().fills.length,1);}finally{restored.close();}
 }finally{if(old===undefined)delete process.env.STAIRWAY_BACKUP_DIR;else process.env.STAIRWAY_BACKUP_DIR=old;assert.ok(directory.startsWith(root+sep));rmSync(directory,{recursive:true,force:true});}
});

const earningsSessions=['2026-10-02','2026-10-05','2026-10-06','2026-10-07','2026-10-08','2026-10-09','2026-10-12','2026-10-13','2026-10-14'];
const earningsContext=(events=[],status='available')=>({status,from:'2026-10-12',to:'2026-10-14',events,tradingDays:earningsSessions});
const upcomingEarnings={ticker:'AMD',eventDate:'2026-10-13',eventStatus:'scheduled'};
test('earnings window blocks ready signals and unavailable calendars block all new buys',async t=>{
 for(const context of [earningsContext([upcomingEarnings]),earningsContext([],'unavailable')]){
  const f=fixture(t,'equal-split',1);f.signal('AMD');
  await paperTick({cache:f.cache,api:f.api,now,scan:false,earningsLoader:async()=>context});
  assert.equal(f.api.submitted.length,0);assert.equal(f.store.snapshot().signals[0].status,'skipped');
  assert.match(f.store.snapshot().signals[0].reason??f.store.snapshot().signals[0].detail,/Earnings|earnings/);
 }
});
test('earnings exit closes a paused owned position and a lost response never duplicates the sell',async t=>{
 const f=fixture(t,'equal-split',1);f.signal('AMD');
 const tick=context=>paperTick({cache:f.cache,api:f.api,now,scan:false,earningsLoader:async()=>context});
 await tick(earningsContext());assert.ok(f.store.trades()[0].quantity>0);
 f.store.mode('paused');f.api.loseResponse=true;
 await tick(earningsContext([upcomingEarnings]));
 await tick(earningsContext([upcomingEarnings]));
 assert.equal(f.api.submitted.filter(o=>o.side==='sell').length,1);
 assert.equal(f.store.trades()[0].quantity,0);assert.ok(f.store.trades()[0].earningsExit);
});
test('paper execution closes an owned sector peer for earnings on the watchlist',async t=>{
 const f=fixture(t,'equal-split',1,true);f.signal('NVDA');
 const tick=events=>paperTick({cache:f.cache,api:f.api,now,scan:false,
   earningsLoader:async()=>({...earningsContext(events),sectors:{AMD:'technology',NVDA:'technology'}})});
 await tick([]);
 assert.ok(f.store.trades()[0].quantity>0);
 await tick([upcomingEarnings]);
 const trade=f.store.trades()[0];
 assert.equal(trade.symbol,'NVDA');
 assert.equal(trade.quantity,0);
 assert.equal(trade.earningsExit.ticker,'AMD');
});
test('earnings window interrupts an admitted allocation before any remaining buy is sent',async t=>{
 const f=fixture(t,'equal-split',1);f.signal('AMD');f.api.partial=true;
 await paperTick({cache:f.cache,api:f.api,now,scan:false,earningsLoader:async()=>earningsContext()});
 assert.ok(f.store.batch());const buys=f.api.submitted.filter(o=>o.side==='buy').length;
 await paperTick({cache:f.cache,api:f.api,now,scan:false,earningsLoader:async()=>earningsContext([upcomingEarnings])});
 await paperTick({cache:f.cache,api:f.api,now,scan:false,earningsLoader:async()=>earningsContext([upcomingEarnings])});
 assert.equal(f.api.submitted.filter(o=>o.side==='buy').length,buys);
 assert.ok(!f.store.batch());
});
