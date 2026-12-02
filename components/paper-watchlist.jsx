'use client';
import {useEffect,useState} from 'react';
import PriceChart from '@/components/price-chart';

export default function PaperWatchlist({control,version,stale}) {
  const [loaded,setLoaded]=useState(null),[selection,setSelection]=useState(null),[chart,setChart]=useState(null);
  const [quoteState,setQuoteState]=useState(null);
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
    if(!selection||selection.deployment!==deployment||!through)return;
    const abort=new AbortController();
    const params=new URLSearchParams({watchlist:'1',symbol:selection.symbol,setup:String(selection.id),armedAt:selection.armedAt});
    fetch(`/api/paper?${params}`,{signal:abort.signal}).then(response=>{
      if(!response.ok)throw Error();
      return response.json();
    }).then(data=>{
      if(data.changed||data.deployment!==deployment||data.through!==through||!data.chart)throw Error();
      if(!abort.signal.aborted)setChart({selection,data:data.chart,through});
    }).catch(()=>{
      if(!abort.signal.aborted)setChart(previous=>({...previous?.selection===selection?previous:{},selection,error:true}));
    });
    return ()=>abort.abort();
  },[selection,key,deployment,through]);
  const symbol=selection?.deployment===deployment?selection.symbol:null;
  const quoteKey=`${deployment}/${symbol}`;
  useEffect(()=>{
    if(!symbol)return;
    const abort=new AbortController();
    let timer;
    async function update(){
      try{
        const params=new URLSearchParams({setupQuote:symbol,deployment});
        const response=await fetch(`/api/paper?${params}`,{signal:abort.signal});
        if(!response.ok)throw Error();
        const {quote}=await response.json();
        if(!abort.signal.aborted)setQuoteState({key:quoteKey,quote,checkedAt:Date.now()});
      }catch{
        if(!abort.signal.aborted)setQuoteState({key:quoteKey,quote:null});
      }finally{
        if(!abort.signal.aborted)timer=setTimeout(update,60000);
      }
    }
    update();
    return ()=>{abort.abort();clearTimeout(timer);};
  },[symbol,deployment,quoteKey]);
  const quote=quoteState?.key===quoteKey?quoteState.quote:null;
  const quoteAge=quote?quoteState.checkedAt-Date.parse(quote.at):null;
  const distance=quote?(selection.entry-quote.ask)/selection.entry*100:null;
  const scan=loaded?.key===key?loaded.scan:null;
  const activeChart=symbol&&chart?.selection===selection?chart:null;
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
    {through&&(loaded?.key!==key?<p className="empty-text">Loading setups…</p>:loaded.error||scan?.changed?<p className="empty-text">Setup snapshot unavailable. Refresh to retry.</p>:!scan.setups.length?<p className="empty-text">No armed setups in the last scan.</p>:<div className="table-scroll"><table className="trade-table"><thead><tr><th>Symbol</th><th>Stage</th><th>Armed (ET)</th><th>Last close</th><th>Trigger</th></tr></thead><tbody>{scan.setups.map(setup=><tr key={`${setup.symbol}/${setup.id}`}><td><button className="text-action" onClick={()=>setSelection({deployment,...setup})} aria-label={`View ${setup.symbol} setup armed ${setup.armedAt}`}>{setup.symbol} · View chart</button></td><td>Armed</td><td>{setup.armedAt}</td><td>{setup.close.toFixed(2)}</td><td>{setup.entry.toFixed(2)}</td></tr>)}</tbody></table></div>)}
    {symbol&&<section aria-label="Paper setup chart"><div className="panel-heading"><h2>{selection.symbol} setup</h2><button className="text-action" onClick={()=>setSelection(null)}>Close chart</button></div><p>{quote?<><strong>Alpaca ask {quote.ask.toFixed(2)}</strong> · {new Date(quote.at).toLocaleString('en-US',{timeZone:'America/New_York'})} ET · {quote.feed.toUpperCase()}{quoteAge>120000?' · Stale quote':` · ${Math.abs(distance).toFixed(2)}% ${distance>=0?'below':'above'} trigger`}</>:quoteState?.key===quoteKey?'Latest ask unavailable':'Loading latest ask…'}</p>
      {activeChart?.data&&<p>{activeChart.data.result.setups[0].status} · Hourly chart through {activeChart.data.bars.at(-1).date} ET{activeChart.error?' · Latest chart unavailable':activeChart.through!==through?' · Updating…':''}</p>}
      {!activeChart?<p className="empty-text">Loading chart…</p>:activeChart.data?<PriceChart key={`${selection.symbol}/${selection.id}`} symbol={selection.symbol} bars={activeChart.data.bars} result={activeChart.data.result} selected={selection.id} latestAsk={quote?.ask} askStale={quoteAge > 120000} showSwings showExtended focusSetup/>:<p className="empty-text">Setup chart unavailable for this scan.</p>}</section>}
  </section>;
}
