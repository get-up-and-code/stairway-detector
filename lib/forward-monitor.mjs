import {portfolioIsBusy} from './monitor-conflicts.mjs';
import {PresetError} from './settings-presets.mjs';
import {scanPortfolio} from './portfolio-monitor.mjs';
import { randomUUID } from 'node:crypto';
import { getCandleCache } from './candle-cache.mjs';
import { ForwardStore } from './forward-store.mjs';
import { loadMarketData } from './market-data.mjs';
import { marketTime } from './detector.mjs';

export async function scanForward({cache=getCandleCache(),now=new Date(),fetcher=fetch,key=process.env.FMP_API_KEY,force=false}={}) {
  const store=new ForwardStore(cache.db),state=store.control();
  if(!state.revision_id||(!state.enabled&&!force))return {skipped:true};
  if(!force&&state.last_scan?.slice(0,13)===now.toISOString().slice(0,13))return {skipped:true};
  const owner=randomUUID(),expires=new Date(now.getTime()+10*60*1000).toISOString();
  let acquired;cache.db.exec('BEGIN IMMEDIATE');
  try{if(portfolioIsBusy(cache.db,now))throw new PresetError('A portfolio monitor, scan or open position blocks legacy scanning.',409);acquired=cache.db.prepare('UPDATE forward_control SET lease_owner=?,lease_until=? WHERE id=1 AND (lease_until IS NULL OR lease_until<?)').run(owner,expires,now.toISOString()).changes;cache.db.exec('COMMIT');}catch(e){cache.db.exec('ROLLBACK');throw e;}
  if(!acquired)return {skipped:true,busy:true};
  const revision=store.revision(state.revision_id),today=marketTime(now.toISOString()).slice(0,10),errors=[];
  try {
    for(const {symbol} of store.watchlist().filter(s=>s.enabled)) {
      const current=store.control();
      if(current.lease_owner!==owner||current.revision_id!==revision.id||(!current.enabled&&(!force||state.enabled)))break;
      try {
        const progress=store.progress(revision.id,symbol);
        const from=progress?.watermark?progress.watermark.slice(0,10):revision.warmupFrom;
        const data=await loadMarketData({cache,symbol,from,to:today,now,fetcher,key});
        const latest=store.control();
        if(latest.lease_owner!==owner||latest.revision_id!==revision.id||(!latest.enabled&&(!force||state.enabled)))break;
        store.ingest(revision,symbol,data.bars,now);
      }catch(error){
        const message=error.status?error.message:'Unable to process forward candles; retry this symbol.';
        store.error(revision.id,symbol,message,now);errors.push({symbol,error:message});
      }
      cache.db.prepare('UPDATE forward_control SET lease_until=? WHERE lease_owner=?').run(new Date(Date.now()+10*60*1000).toISOString(),owner);
    }
    cache.db.prepare('UPDATE forward_control SET last_scan=? WHERE lease_owner=?').run(now.toISOString(),owner);
    return {skipped:false,errors};
  }finally{cache.db.prepare('UPDATE forward_control SET lease_owner=NULL,lease_until=NULL WHERE lease_owner=?').run(owner);}
}
export function startForwardWorker() {
  if(globalThis.__stairwayForwardTimer)return;
  const tick=async()=>{
    const now=new Date(),et=marketTime(now.toISOString()),day=new Date(`${et.slice(0,10)}T12:00:00Z`).getUTCDay();
    if(day===0||day===6||et.slice(11)<'04:00'||et.slice(11)>'21:00')return;
    try{await scanForward({now});await scanPortfolio({now});}catch{console.error('Forward monitor could not access local state; next scheduled check will retry.');}
  };
  const timer=setInterval(tick,60000);timer.unref();globalThis.__stairwayForwardTimer=timer;
  const first=setTimeout(tick,1000);first.unref();
}
