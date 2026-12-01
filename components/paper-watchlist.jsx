'use client';
import {useEffect,useState} from 'react';
import PriceChart from '@/components/price-chart';

export default function PaperWatchlist({control,version,stale}) {
  const [loaded,setLoaded]=useState(null),[selection,setSelection]=useState(null),[chart,setChart]=useState(null);
  const {deployment_id:deployment,watermark:through}=control;
  const key=`${deployment}/${through}`;
  useEffect(()=>{
    if(!through)return;
    const abort=new AbortController();
    async function load(){
      try{
        const response=await fetch('/api/paper?watchlist=1',{signal:abort.signal});
        if(!response.ok)throw Error();
        const scan=await response.json();
        if(!abort.signal.aborted)setLoaded({key,scan:{...scan,changed:scan.changed||scan.deployment!==deployment||scan.through!==through}});
      }catch{if(!abort.signal.aborted)setLoaded({key,error:true});}
    }
    load();
    return ()=>abort.abort();
  },[key,through,deployment]);
  useEffect(()=>{
    if(!selection||selection.key!==key)return;
    const abort=new AbortController();
    const params=new URLSearchParams({watchlist:'1',symbol:selection.symbol,setup:String(selection.id)});
    fetch(`/api/paper?${params}`,{signal:abort.signal}).then(response=>{
      if(!response.ok)throw Error();
      return response.json();
    }).then(data=>{if(!abort.signal.aborted)setChart({selection,data:data.deployment===deployment&&data.through===through?data.chart:null});})
      .catch(()=>{if(!abort.signal.aborted)setChart({selection,error:true});});
    return ()=>abort.abort();
  },[selection,key,deployment,through]);
  const scan=loaded?.key===key?loaded.scan:null;
  const activeChart=selection?.key===key&&chart?.selection===selection?chart:null;
  let status='Waiting for the first completed scan';
  if(!version)status='Select a paper portfolio to track setups';
  else if(control.mode==='paused')status='Entries paused. Showing the last scanned setups when available.';
  else if(stale||!control.heartbeat)status='Waiting for the execution worker';
  else if(control.scan_error||control.error)status='Worker needs attention. Setup data may be stale.';
  else if(through)status='Watching for new completed candles';

  return <section className="panel" aria-label="Paper setup watchlist">
    <div className="panel-heading"><h2>Setups to watch</h2><span>{scan&&!scan.changed?`${scan.checked} of ${scan.total} symbols checked`:version?`${version.symbols.length} symbols`:''}</span></div>
    <p>{status}</p>
    <div className="monitor-freshness"><span>Last successful scan <b>{control.last_scan?new Date(control.last_scan).toLocaleString():'Awaiting scan'}</b></span><span>Completed candles through <b>{through?`${through} ET`:'Awaiting baseline'}</b></span></div>
    {through&&(loaded?.key!==key?<p className="empty-text">Loading setups…</p>:loaded.error||scan?.changed?<p className="empty-text">Setup snapshot unavailable. Refresh to retry.</p>:!scan.setups.length?<p className="empty-text">No armed setups in the last scan.</p>:<div className="table-scroll"><table className="trade-table"><thead><tr><th>Symbol</th><th>Stage</th><th>Armed (ET)</th><th>Last close</th><th>Trigger</th></tr></thead><tbody>{scan.setups.map(setup=><tr key={`${setup.symbol}/${setup.id}`}><td><button className="text-action" onClick={()=>setSelection({key,...setup})} aria-label={`View ${setup.symbol} setup armed ${setup.armedAt}`}>{setup.symbol} · View chart</button></td><td>Armed</td><td>{setup.armedAt}</td><td>{setup.close.toFixed(2)}</td><td>{setup.entry.toFixed(2)}</td></tr>)}</tbody></table></div>)}
    {selection?.key===key&&<section aria-label="Paper setup chart"><div className="panel-heading"><h2>{selection.symbol} setup</h2><button className="text-action" onClick={()=>setSelection(null)}>Close chart</button></div>{!activeChart?<p className="empty-text">Loading chart…</p>:activeChart.data?<PriceChart key={`${selection.symbol}/${selection.id}`} symbol={selection.symbol} bars={activeChart.data.bars} result={activeChart.data.result} selected={selection.id} showSwings showExtended focusSetup/>:<p className="empty-text">Setup chart unavailable for this scan.</p>}</section>}
  </section>;
}
