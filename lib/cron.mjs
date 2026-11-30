import {getStorage,withStorage,paperStore} from './storage/runtime.mjs';
import {paperConfigured} from './alpaca-paper.mjs';
import {paperTick} from './paper-execution.mjs';
import {scanPortfolio} from './portfolio-monitor.mjs';
import {loadMarketData} from './market-data.mjs';
import {marketTime} from './detector.mjs';
export const cacheOnlyLoader=async({cache,symbol,from,to})=>({symbol,bars:await cache.read(symbol,from,to)});
export async function runExecution({cache=getStorage(),api,now=new Date()}={}){
  if(cache.db.kind!=='postgres')throw Error('Hosted execution requires Postgres.');
  if(!api&&!paperConfigured())return {skipped:true,reason:'Paper credentials are not configured.'};
  return cache.db.jobLock(4,()=>withStorage(cache,async()=>{
    cache.db.context.getStore().deadline=Date.now()+50000;
    return paperTick({cache,api,now,loader:cacheOnlyLoader});
  }));
}
export async function runHistory({cache=getStorage(),now=new Date(),loader=loadMarketData}={}){
  if(cache.db.kind!=='postgres')throw Error('Hosted history requires Postgres.');
  return cache.db.jobLock(3,()=>withStorage(cache,async()=>{
    const store=paperStore(cache.db),c=await store.control(),v=await store.version();
    const et=marketTime(now.toISOString()),day=new Date(et.slice(0,10)+'T12:00:00Z').getUTCDay();
    if(day===0||day===6||et.slice(11)<'04:00'||et.slice(11)>'21:00')return {skipped:true,reason:'Outside observation hours.'};
    let downloaded=false;
    if(v&&c.account_id&&(c.mode!=='paused'||(await store.trades()).some(t=>t.quantity>1e-6))&&c.history_hour!==now.toISOString().slice(0,13)){
      const datasets={};
      try{
        for(let i=0;i<v.symbols.length;i+=4){
          const results=await Promise.allSettled(v.symbols.slice(i,i+4).map(async symbol=>({symbol,...await loader({cache,symbol,from:c.warmup_from,to:et.slice(0,10),now,key:process.env.FMP_API_KEY})})));
          for(const result of results){if(result.status==='rejected')throw result.reason;datasets[result.value.symbol]=result.value.bars;}
        }
        if((await store.control()).version_id!==v.id)return {skipped:true,reason:'Deployment changed during history refresh.'};
        const common=v.symbols.map(symbol=>datasets[symbol].at(-1)?.date).sort()[0];
        const current=common&&Date.parse(common.replace(' ','T')+':00Z')+3600000>=Date.parse(et.slice(0,13)+':00:00Z');
        await cache.db.prepare('UPDATE alpaca_control SET history_updated=?,history_hour=?,scan_error=NULL WHERE version_id=?').run(now.toISOString(),current?now.toISOString().slice(0,13):null,v.id);
        downloaded=true;
      }catch(e){await cache.db.prepare('UPDATE alpaca_control SET scan_error=? WHERE version_id=?').run(e.status?e.message:'Hourly history refresh failed; execution and stop checks continue.',v.id);return {error:'History refresh failed.'};}
    }
    const simulation=await scanPortfolio({cache,now});
    return {historyRefreshed:downloaded,simulation};
  }));
}
