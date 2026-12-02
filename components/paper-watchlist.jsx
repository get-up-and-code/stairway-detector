'use client';
import {useEffect,useState} from 'react';
import PriceChart from '@/components/price-chart';

export default function PaperWatchlist({control,version,stale}) {
  const [loaded,setLoaded]=useState(null),[manualSelection,setSelection]=useState(null),[chart,setChart]=useState(null);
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
  const scan=loaded?.key===key?loaded.scan:null;
  const displayedScan=scan??(loaded?.scan?.deployment===deployment?loaded.scan:null);
  const hasSetups=Boolean(displayedScan&&!displayedScan.changed&&displayedScan.setups.length);
  const hasSelection=manualSelection?.deployment===deployment;
  const pollQuotes=hasSetups||hasSelection;
  useEffect(()=>{
    if(!pollQuotes)return;
    const abort=new AbortController();
    let timer;
    async function update(){
      try{
        const params=new URLSearchParams({setupQuotes:'1',deployment});
        const response=await fetch(`/api/paper?${params}`,{signal:abort.signal});
        if(!response.ok)throw Error();
        const {quotes}=await response.json();
        if(!abort.signal.aborted)setQuoteState({deployment,quotes,checkedAt:Date.now()});
      }catch{
        if(!abort.signal.aborted)setQuoteState({deployment,quotes:{},checkedAt:Date.now()});
      }finally{
        if(!abort.signal.aborted)timer=setTimeout(update,60000);
      }
    }
    update();
    return ()=>{abort.abort();clearTimeout(timer);};
  },[pollQuotes,deployment]);

  const currentQuotes=quoteState?.deployment===deployment?quoteState:null;
  const isStale=quote=>currentQuotes.checkedAt-Date.parse(quote.at)>120000;
  const ranked=(hasSetups?displayedScan.setups:[]).map(setup=>{
    const quote=currentQuotes?.quotes[setup.symbol];
    const stale=quote?isStale(quote):false;
    const distance=quote?100*(quote.ask-setup.entry)/setup.entry:null;
    return {...setup,quote,stale,distance};
  }).sort((a,b)=>{
    const priority=row=>row.quote?(row.stale?1:0):2;
    return priority(a)-priority(b)||Math.abs(a.distance)-Math.abs(b.distance)||a.symbol.localeCompare(b.symbol)||a.id-b.id;
  });
  const top=ranked[0];
  const selected=hasSelection?manualSelection:top;
  const symbol=selected?.symbol;
  const setupId=selected?.id;
  const armedAt=selected?.armedAt;
  const chartKey=symbol?JSON.stringify([deployment,symbol,setupId,armedAt]):null;
  const quote=currentQuotes?.quotes[symbol];
  const askStale=quote?isStale(quote):false;
  const activeChart=chartKey&&chart?.key===chartKey?chart:null;
  useEffect(()=>{
    if(!chartKey||!through)return;
    const abort=new AbortController();
    const params=new URLSearchParams({watchlist:'1',symbol:symbol,setup:String(setupId),armedAt:armedAt});
    fetch(`/api/paper?${params}`,{signal:abort.signal}).then(response=>{
      if(!response.ok)throw Error();
      return response.json();
    }).then(data=>{
      if(data.changed||data.deployment!==deployment||data.through!==through||!data.chart)throw Error();
      if(!abort.signal.aborted)setChart({key:chartKey,data:data.chart,through});
    }).catch(()=>{
      if(!abort.signal.aborted)setChart(previous=>({...previous?.key===chartKey?previous:{},key:chartKey,error:true}));
    });
    return ()=>abort.abort();
  },[chartKey,symbol,setupId,armedAt,deployment,through]);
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
    {symbol&&<section className="watchlist-chart" aria-label="Paper setup chart">
      <div className="panel-heading"><h2>{symbol} setup</h2>{hasSelection&&<button className="text-action" onClick={()=>setSelection(null)}>Show closest setup</button>}</div>
      <p className="watchlist-chart-meta">
        {quote?<><strong>Alpaca ask ${quote.ask.toFixed(2)}</strong> · <time dateTime={quote.at}>{new Date(quote.at).toLocaleTimeString('en-US',{timeZone:'America/New_York'})} ET</time>{askStale?' · Stale quote':''}</>:currentQuotes?'Latest ask unavailable':'Loading latest ask…'}
        {activeChart?.data&&<> · {activeChart.data.result.setups[0].status} · Hourly through {activeChart.data.bars.at(-1).date} ET</>}
        {activeChart?.error?' · Latest chart unavailable':activeChart?.data&&activeChart.through!==through?' · Updating…':''}
      </p>
      {!activeChart?<p className="empty-text">Loading chart…</p>:activeChart.data?
        <PriceChart key={chartKey} symbol={symbol} bars={activeChart.data.bars} result={activeChart.data.result} selected={setupId} latestAsk={quote?.ask} askStale={askStale} showSwings showExtended focusSetup/>:
        <p className="empty-text">Setup chart unavailable for this scan.</p>}
    </section>}
    {through&&(loaded?.key!==key?<p className="empty-text">Loading setups…</p>:loaded.error||scan?.changed?<p className="empty-text">Setup snapshot unavailable. Refresh to retry.</p>:!ranked.length?<p className="empty-text">No armed setups in the last scan.</p>:
      <div className="table-scroll watchlist-table" tabIndex={0} role="region" aria-label="Armed setups ranked by distance to trigger">
        <table className="trade-table">
          <thead><tr><th>Symbol</th><th>Alpaca ask</th><th>Trigger</th><th>Distance</th><th>Armed (ET)</th></tr></thead>
          <tbody>{ranked.map(setup=>{
            const selectedRow=symbol===setup.symbol&&setupId===setup.id&&armedAt===setup.armedAt;
            return <tr key={`${setup.symbol}/${setup.id}`} className={selectedRow?'watchlist-selected':undefined}>
              <td><button className="text-action" aria-pressed={selectedRow} onClick={()=>setSelection({deployment,symbol:setup.symbol,id:setup.id,armedAt:setup.armedAt})} aria-label={`View ${setup.symbol} setup armed ${setup.armedAt}`}>{setup.symbol}</button></td>
              <td>{setup.quote?`$${setup.quote.ask.toFixed(2)}${setup.stale?' · Stale':''}`:'—'}</td>
              <td>${setup.entry.toFixed(2)}</td>
              <td>{setup.distance===null?'—':setup.distance===0?'At trigger':`${Math.abs(setup.distance).toFixed(2)}% ${setup.distance<0?'below':'above'}`}</td>
              <td>{setup.armedAt}</td>
            </tr>;
          })}</tbody>
        </table>
      </div>)}
  </section>;
}
