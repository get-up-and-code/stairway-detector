import {mkdirSync,existsSync} from 'node:fs';
import {resolve} from 'node:path';
import {getCandleCache,cachePath} from './candle-cache.mjs';
import {paperConfigured} from './alpaca-paper.mjs';
import {paperTick} from './paper-execution.mjs';
import {PaperStore} from './paper-store.mjs';
import {loadMarketData} from './market-data.mjs';
import {marketTime} from './detector.mjs';
export function backupPaperDatabase(cache,now=new Date()){
 const directory=resolve(/*turbopackIgnore: true*/ process.env.STAIRWAY_BACKUP_DIR||resolve(cachePath,'..','backups'));
 mkdirSync(directory,{recursive:true});const path=resolve(directory,`stairway-${now.toISOString().slice(0,10)}.sqlite`);
 if(!existsSync(path))cache.db.exec(`VACUUM INTO '${path.replaceAll("'","''")}'`);
 return path;
}
export function startPaperWorker(){
 if(globalThis.__stairwayPaperTimer)return;
 let running=false,lastBackup='',loading=false,history=null,historyHour='';
 // Provider downloads never hold the execution lease or delay the exit loop.
 const refreshHistory=async()=>{
  if(loading||!paperConfigured())return;
  const cache=getCandleCache(),store=new PaperStore(cache.db),control=store.control(),v=store.version(),now=new Date(),et=marketTime(now.toISOString());
  if(!v||!control.account_id||(control.mode==='paused'&&!store.trades().some(t=>t.quantity>1e-6))||(history?.versionId===v.id&&historyHour===et.slice(0,13)))return;
  loading=true;
  try{const datasets={};
   for(let i=0;i<v.symbols.length;i+=4){const results=await Promise.allSettled(v.symbols.slice(i,i+4).map(async symbol=>({symbol,...await loadMarketData({cache,symbol,from:control.warmup_from,to:et.slice(0,10),now,key:process.env.FMP_API_KEY})})));for(const result of results){if(result.status==='rejected')throw result.reason;datasets[result.value.symbol]=result.value;}}
   if(store.control().version_id!==v.id)return;
   history={versionId:v.id,datasets};
   const common=v.symbols.map(s=>datasets[s].bars.at(-1).date).sort()[0];
   if(Date.parse(common.replace(' ','T')+':00Z')+3600000>=Date.parse(et.slice(0,13)+':00:00Z'))historyHour=et.slice(0,13);
   store.db.prepare('UPDATE alpaca_control SET scan_error=NULL,history_updated=? WHERE id=1').run(now.toISOString());
  }catch(error){store.db.prepare('UPDATE alpaca_control SET scan_error=? WHERE id=1').run(error.status?error.message:'Hourly market-data download failed; entries are waiting. Exit monitoring continues.');}
  finally{loading=false;}
 };
 const tick=async()=>{
  if(running||!paperConfigured())return;running=true;
  try{const cache=getCandleCache(),store=new PaperStore(cache.db),v=store.version();
   await paperTick({cache,scan:history?.versionId===v?.id,loader:async({symbol})=>history.datasets[symbol]});
   const day=new Date().toISOString().slice(0,10);if(lastBackup!==day){backupPaperDatabase(cache);lastBackup=day;}}
  catch{console.error('Alpaca paper worker could not access local state; next check will retry.');}
  finally{running=false;}
 };
 const timer=setInterval(tick,5000);timer.unref();globalThis.__stairwayPaperTimer=timer;
 const first=setTimeout(tick,1000);first.unref();
 const historyTimer=setInterval(()=>{refreshHistory().catch(()=>{});},60000);historyTimer.unref();
 refreshHistory().catch(()=>{});
}
