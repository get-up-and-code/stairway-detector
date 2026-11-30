'use client';
import {useCallback,useEffect,useState} from 'react';
import {Button} from '@/components/ui/button';
import AlpacaPaperWorkspace from '@/components/alpaca-paper-workspace';
import PortfolioResults from '@/components/portfolio-results';
import SetupActivity from '@/components/setup-activity';
import PriceChart from '@/components/price-chart';
import {startupRange} from '@/lib/workspace-settings.mjs';

export default function MonitorWorkspace({selection,onOpenPortfolios}) {
  const [section,setSection]=useState('overview'),[data,setData]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const [modelOpen,setModelOpen]=useState(false),[modelVersion,setModelVersion]=useState(''),[confirm,setConfirm]=useState(false);
  const [warmup,setWarmup]=useState(()=>startupRange().from),[chart,setChart]=useState(null),[chartBusy,setChartBusy]=useState(false),[alerts,setAlerts]=useState(false);
  const refresh=useCallback(async()=>{try{const response=await fetch('/api/portfolios');const next=await response.json();if(!response.ok)throw Error(next.error);setData(next);}catch(e){setError(e.message);}},[]);
  useEffect(()=>{Promise.resolve().then(refresh);const timer=setInterval(refresh,15000);return()=>clearInterval(timer);},[refresh]);
  async function action(body){setBusy(true);setError('');try{
    const response=await fetch('/api/portfolios',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),next=await response.json();
    if(!response.ok)throw Error(next.error);setData(next);setConfirm(false);
  }catch(e){setError(e.message);}finally{setBusy(false);}}
  async function openEvent(event){setChartBusy(true);setError('');try{const response=await fetch(`/api/portfolios?event=${event.id}`),next=await response.json();if(!response.ok)throw Error(next.error);setChart(next);}catch(e){setError(e.message);}finally{setChartBusy(false);}}
  // Alerts are opt-in and delivered only for newly observed model events.
  useEffect(()=>{
    if(!alerts||!data)return;
    let latest=Number(localStorage.getItem('stairway-model-alert-id')??0);
    const notifications=data.events.filter(e=>e.notify&&e.id>latest).sort((a,b)=>a.id-b.id);
    for(const event of notifications)new Notification(`${event.symbol} · ${event.kind} · Model`,{body:`${event.event_at} ET — ${event.detail}`,tag:`stairway-model-${event.id}`});
    latest=Math.max(latest,...data.events.map(e=>e.id));localStorage.setItem('stairway-model-alert-id',String(latest));
  },[alerts,data]);
  async function toggleAlerts(){if(alerts){setAlerts(false);return;}if(typeof Notification==='undefined'){setError('Browser notifications are unavailable.');return;}if(await Notification.requestPermission()==='granted'){
    localStorage.setItem('stairway-model-alert-id',String(Math.max(0,...(data?.events??[]).map(e=>e.id))));setAlerts(true);
  }}
  const numberOf=id=>data?.versions.find(version=>version.id===id)?.versionNumber??'—';
  const versions=data?.versions??[];
  const availableVersions=selection?.version&&!versions.some(v=>v.id===selection.version.id)?[selection.version,...versions]:versions;
  const live=data?.live,selectedModel=Number(modelVersion||live?.version?.id||data?.comparison?.brokerId||data?.versions[0]?.id||0);
  return <div className="portfolio-workspace clean-workspace">
    <nav className="monitor-navigation" aria-label="Monitor views">{[['overview','Overview'],['activity','Activity']].map(([key,title])=><button key={key} aria-pressed={section===key} onClick={()=>setSection(key)}>{title}</button>)}</nav>
    <AlpacaPaperWorkspace section={section} versions={availableVersions} selection={selection} onOpenPortfolios={onOpenPortfolios}/>
    {error&&<p className="data-message" role="alert">{error}</p>}
    <details className="panel model-comparison" onToggle={event=>setModelOpen(event.currentTarget.open)}><summary><span>Model comparison</span><span>Optional · modeled fills, separate from the paper account</span></summary>
      {modelOpen&&data&&<div className="model-content"><div className="workspace-heading"><div><h2>Forward model</h2><p>Follows incoming prices with simulated fills. No brokerage orders.</p></div><span className="status-label">{live.enabled?'Tracking':'Paused'} · v{live.version?.versionNumber??'—'}</span></div>
        <p className="subtle-note">Paper: {data.versions.find(v=>v.id===data.comparison?.brokerId)?.name??'No portfolio'} v{numberOf(data.comparison?.brokerId)} · Model: {live.version?.name??'No portfolio'} v{live.version?.versionNumber??'—'}{data.comparison?.identicalVersion?' · Same portfolio rules':' · Different portfolio rules'}. Hourly model fills and minute-close broker stops can produce different results.</p>
        {live.error&&<p className="data-message" role="alert">{live.error}</p>}
        <details className="editor-disclosure"><summary>Model settings</summary><div className="form-grid"><label>Portfolio version<select aria-label="Model portfolio version" value={selectedModel||''} onChange={e=>{setModelVersion(e.target.value);setConfirm(false);}}><option value="">Choose a portfolio</option>{data.versions.map(v=><option key={v.id} value={v.id}>{v.name} · v{v.versionNumber}</option>)}</select></label><label>Warmup from<input type="date" value={warmup} onChange={e=>setWarmup(e.target.value)}/></label></div>
          {confirm?<div className="setup-confirm"><p>Start a fresh model for v{numberOf(selectedModel)}? It starts paused and establishes a new baseline. Earlier journals stay saved. Existing modeled positions must close before replacement.</p><div className="confirmation-actions"><Button disabled={busy} onClick={()=>action({action:'deploy',versionId:selectedModel,warmupFrom:warmup})}>Select for model</Button><Button variant="ghost" onClick={()=>setConfirm(false)}>Cancel</Button></div></div>:<Button variant="outline" disabled={busy||!selectedModel||live.scanning} onClick={()=>setConfirm(true)}>Change model portfolio</Button>}
          <div className="maintenance-actions"><Button disabled={busy||!live.version||live.scanning} onClick={()=>action({action:'monitor',enabled:!live.enabled})}>{live.enabled?'Pause model':'Start model'}</Button><Button variant="outline" disabled={busy||!live.version||live.scanning} onClick={()=>action({action:'scan'})}>Scan now</Button></div>
          <details className="quiet-disclosure"><summary>Rule differences and diagnostics</summary>{data.comparison?.differences.map(d=><p className="subtle-note" key={d.field}>{d.field}: model {JSON.stringify(d.simulation)} · paper account {JSON.stringify(d.broker)}</p>)}<p className="subtle-note">Signals through {live.watermark??'awaiting baseline'} ET. Last scan {live.lastScan??'never'}. Baseline {live.baselineAt??'not established'} ET.</p></details>
        </details>
        <PortfolioResults result={live.snapshot} title="Modeled performance"/>
        <details className="editor-disclosure"><summary>Model setups and alerts</summary><div className="maintenance-actions"><Button variant="outline" onClick={toggleAlerts}>{alerts?'Turn off browser alerts':'Enable browser alerts'}</Button><Button variant="ghost" disabled={busy} onClick={()=>action({action:'acknowledge',ids:data.events.filter(e=>e.notify&&!e.read).map(e=>e.id)})}>Mark read</Button></div><SetupActivity events={data.activity??data.events} onOpen={openEvent} currentOnly/>{chartBusy&&<p role="status">Loading chart…</p>}</details>
        <details className="editor-disclosure"><summary>Model history</summary><a className="text-action" href="/api/portfolios/export">Export model journal</a><SetupActivity events={data.activity??data.events} onOpen={openEvent}/>{data.events.map(event=><div className="forward-event" key={event.id}><b>{event.symbol} · {event.kind} · v{numberOf(event.version_id)}</b><time>{event.event_at} ET</time><p>{event.detail}</p></div>)}</details>
        {chart&&<section aria-label="Model event chart"><div className="panel-heading"><h2>{chart.event.symbol} · {chart.event.kind}</h2><Button variant="ghost" onClick={()=>setChart(null)}>Close chart</Button></div><PriceChart symbol={chart.event.symbol} bars={chart.bars} result={{...chart.result,setups:chart.selected==null?[]:chart.result.setups}} selected={chart.selected} showSwings showExtended focusSetup/></section>}
      </div>}
    </details>
  </div>;
}
