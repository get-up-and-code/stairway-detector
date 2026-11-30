'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, Radio, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { instruments } from '@/lib/symbols.mjs';
import { startupRange } from '@/lib/workspace-settings.mjs';

const money=value=>value==null?'—':`${value<0?'−':''}$${Math.abs(value).toFixed(2)}`;
const labels={reentryAtClose:'Re-entry at exit candle close',overnightAtClose:'Overnight catch-up at first regular close',reversal:'Percentage reversal (inactive in ATR)',reversalMode:'Reversal mode',atrPeriod:'ATR lookback (candles)',atrMultiplier:'ATR multiplier',peakSource:'High peak source',reversalConfirmation:'Reversal confirmation',minSwingBars:'Min swing separation (candles)',minHigherHighPct:'Min higher-high step (%)',minHigherLowPct:'Min higher-low step (%)',entryBuffer:'Entry buffer ($)',stopBuffer:'Stop buffer ($)',startingCapital:'Starting cash ($)',allocationPct:'Cash allocation (%)',commissionBps:'Commission / side (bps)',slippageBps:'Slippage / side (bps)',limitBuffer:'Limit above trigger ($)',entrySession:'Entry hours',stopMode:'Exit mode'};
function displaySetting(key,value) {return ({body:'Candle body',close:'Candle close',atr:'ATR',percent:'Percentage',trailing:'Second-most-recent HL',structure:'Structure break',fixed:'Initial stop only',regular:'Regular hours',all:'All sessions',wick:key==='peakSource'?'Upper wick':'Wick touch'})[value]??String(value);}
export default function ForwardWorkspace() {
  const [data,setData]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[presetId,setPresetId]=useState(''),[warmup,setWarmup]=useState(''),[chosen,setChosen]=useState(null),[promoting,setPromoting]=useState(false),[desktop,setDesktop]=useState(false),[journalSymbol,setJournalSymbol]=useState('all'),[journalVersion,setJournalVersion]=useState('all');
  const seen=useRef(null),desktopRef=useRef(false),refreshing=useRef(false);
  const refresh=useCallback(async()=>{
    if(refreshing.current)return;refreshing.current=true;
    try {
      const response=await fetch('/api/forward');const next=await response.json();if(!response.ok)throw new Error(next.error);
      const newest=Math.max(0,...next.notifications.map(n=>n.id));
      if(seen.current!=null&&desktopRef.current&&typeof Notification!=='undefined'&&Notification.permission==='granted')for(const n of next.notifications.filter(n=>n.id>seen.current&&!n.read).sort((a,b)=>a.id-b.id)) {
        let delivered=0;try{delivered=Number(localStorage.getItem('stairway-forward-delivered')??0);}catch{}
        if(n.id<=delivered)continue;
        new Notification(`${n.symbol} · ${n.kind} · v${n.revisionId}`,{body:`${n.eventAt} ET — ${n.detail}`,tag:`stairway-forward-${n.id}`});
        try{localStorage.setItem('stairway-forward-delivered',String(n.id));}catch{}
      }
      seen.current=newest;setData(next);setError('');
      setPresetId(current=>current||next.presets[0]?.id||'');
    }catch(e){setError(e.message);}finally{refreshing.current=false;}
  },[]);
  useEffect(()=>{
    let active=true;
    Promise.resolve().then(()=>{if(active){
      setWarmup(startupRange().from);
      try{if(typeof Notification!=='undefined'&&Notification.permission==='granted'&&localStorage.getItem('stairway-forward-desktop')==='true'){desktopRef.current=true;setDesktop(true);}}catch{}
      refresh();
    }});
    const timer=setInterval(refresh,10000);
    return()=>{active=false;clearInterval(timer);};
  },[refresh]);
  async function action(body) {
    setBusy(true);setError('');
    try {
      const response=await fetch('/api/forward',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const next=await response.json();if(!response.ok)throw new Error(next.error);
      setData(next);if(body.action==='watchlist')setChosen(null);if(body.action==='promote')setPromoting(false);
      // Scan notifications are delivered by the next polling read, not suppressed here.
    }catch(e){setError(e.message);}finally{setBusy(false);}
  }
  async function enableDesktop() {
    if(typeof Notification==='undefined'){setError('This browser does not support desktop notifications. In-app alerts remain available.');return;}
    if(desktop){desktopRef.current=false;setDesktop(false);try{localStorage.setItem('stairway-forward-desktop','false');}catch{}return;}
    const permission=Notification.permission==='granted'?'granted':await Notification.requestPermission();
    if(permission==='granted'){desktopRef.current=true;setDesktop(true);try{localStorage.setItem('stairway-forward-desktop','true');}catch{}}else setError('Browser notifications are not enabled. In-app alerts remain available.');
  }
  const selected=chosen??data?.watchlist.filter(s=>s.enabled).map(s=>s.symbol)??[];
  const notifications=data?.notifications??[],unread=notifications.filter(n=>!n.read);
  const trades=data?.progress.flatMap(p=>p.trades.map(t=>({...t,symbol:p.symbol})))??[];
  return <div className="forward-workspace">
    <div className="backtest-intro"><div><span className="small-tag">FORWARD · PAPER ONLY</span><h2>A frozen strategy. A growing journal.</h2><p>Research settings and replays cannot change this workspace or emit its alerts.</p></div><Button variant="outline" onClick={refresh} disabled={busy}>Refresh workspace</Button></div>
    {error&&<p className="data-message" role="alert">{error}</p>}
    {!data?<p className="empty-text">Loading the forward workspace…</p>:<>
      <section className="panel forward-version"><div className="panel-heading"><h2><ShieldCheck size={16}/> Forward version</h2><span className="small-tag">{data.enabled?'MONITORING':'PAUSED'}</span></div>
        <div className="forward-version-body"><div><strong>{data.active?`v${data.active.id} · ${data.active.name}`:'No version promoted'}</strong><p>{data.active?`Promoted ${new Date(data.active.createdAt).toLocaleString()}. Warmup from ${data.active.warmupFrom}.`:'Select a saved preset to create the first frozen version.'}</p><p>Promoted versions never change when research presets are edited or deleted. A version with an open paper position must finish before replacement.</p></div>
          <div className="forward-actions"><Button disabled={busy||!data.active||(!data.enabled&&data.scanning)} onClick={()=>action({action:'monitor',enabled:!data.enabled})}>{data.enabled?'Pause monitoring':'Start monitoring'}</Button><Button variant="outline" disabled={busy||!data.active||data.scanning} onClick={()=>action({action:'scan'})}>{data.scanning?'Scanning…':'Scan now'}</Button></div>
        </div>
        <div className="forward-promotion"><label>Saved preset<select aria-label="Preset to promote" value={presetId} disabled={busy} onChange={e=>{setPresetId(e.target.value);setPromoting(false);}}><option value="">Choose a preset</option>{data.presets.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label><label>Warmup from<input aria-label="Forward warmup start date" type="date" value={warmup} onChange={e=>setWarmup(e.target.value)} disabled={busy}/></label><Button variant="outline" disabled={busy||!presetId||!warmup||data.scanning} onClick={()=>setPromoting(true)}>Promote saved preset</Button></div>
        {promoting&&<div className="forward-confirm" role="alert"><p>Create a new frozen version from this saved preset? Monitoring will be paused, and its first scan will establish a fresh baseline without historical alerts.</p><Button disabled={busy} onClick={()=>action({action:'promote',presetId,warmupFrom:warmup})}>Confirm promotion</Button><Button variant="ghost" disabled={busy} onClick={()=>setPromoting(false)}>Cancel</Button></div>}
        {data.active&&<details className="forward-settings"><summary>View frozen settings</summary><dl>{Object.entries(data.active.config).map(([key,value])=><div key={key}><dt>{labels[key]??key}</dt><dd>{displaySetting(key,value)}</dd></div>)}{Object.entries(data.active.execution).map(([key,value])=><div key={key}><dt>{labels[key]??key}</dt><dd>{displaySetting(key,value)}</dd></div>)}</dl></details>}
        <p className="forward-note">The local server checks once per completed hour on weekdays, including extended hours. Keep the server running; scans do not depend on this tab. First scans establish a baseline. Only full candles after baseline are eligible for paper entries. Pause stops fetching; resume catches up on missed candles. Last scan: {data.lastScan?new Date(data.lastScan).toLocaleString():'Not scanned'}.</p>
      </section>
      <section className="panel forward-watchlist"><div className="panel-heading"><h2><Radio size={16}/> Watchlist</h2><span>{selected.length} selected · {instruments.length} available</span></div><div className="watchlist-grid">{instruments.map(i=><label key={i.symbol} title={i.name}><input type="checkbox" disabled={busy||data.scanning} checked={selected.includes(i.symbol)} onChange={e=>setChosen(e.target.checked?[...selected,i.symbol]:selected.filter(s=>s!==i.symbol))}/><b>{i.symbol}</b><small>{i.name}</small></label>)}</div><div className="forward-actions"><Button variant="outline" disabled={busy||data.scanning||!chosen||!selected.length} onClick={()=>action({action:'watchlist',symbols:selected})}>Save watchlist</Button></div><p className="forward-note">New symbols baseline on their first scan. Historical download availability depends on your FMP plan. Each symbol uses a separate paper account, not a shared portfolio.</p></section>
      <section className="panel"><div className="panel-heading"><h2>Symbol status</h2><span className="count-chip">v{data.active?.id??'—'}</span></div><div className="table-scroll"><table className="trade-table"><thead><tr><th>Symbol</th><th>Last completed candle ET</th><th>Latest check</th><th>Paper position</th><th>Closed PnL</th><th>Open PnL</th><th>Health</th></tr></thead><tbody>{data.watchlist.filter(s=>s.enabled).map(s=>{const p=data.progress.find(p=>p.symbol===s.symbol);return <tr key={s.symbol}><td>{s.symbol}</td><td>{p?.watermark||'Awaiting baseline'}</td><td>{p?.lastChecked?new Date(p.lastChecked).toLocaleString():'—'}</td><td>{p?.openTrade?`Open · ${money(p.openTrade.entryPrice)}`:'Flat'}</td><td>{money(p?.stats?.realizedPnl)}</td><td>{money(p?.stats?.unrealizedPnl)}</td><td>{p?.error|| (p?.watermark?'Observed':'Not scanned')}</td></tr>;})}</tbody></table></div></section>
      <section className="panel forward-alerts"><div className="panel-heading"><h2><Bell size={16}/> Setup notifications <span className="count-chip">{unread.length} unread in recent alerts</span></h2><div className="forward-actions"><Button variant="outline" onClick={enableDesktop}>{desktop?'Disable browser alerts':'Enable browser alerts'}</Button><Button variant="ghost" disabled={busy||!unread.length} onClick={()=>action({action:'acknowledge',ids:unread.map(n=>n.id)})}>Mark read</Button></div></div><div className="forward-alert-list">{notifications.slice(0,30).map(n=><div key={n.id} className={n.read?'read-alert':'unread-alert'}><b>{n.symbol} · {n.kind} · v{n.revisionId}</b><span>{n.eventAt} ET</span><p>{n.detail}</p><small>Observed {new Date(n.observedAt).toLocaleString()}</small></div>)}{!notifications.length&&<p className="empty-text">No new setups observed after baseline. Historical research signals never create alerts here.</p>}</div><p className="forward-note">Desktop alerts require permission and an open app page in this browser. Existing alerts are not replayed on reload. The persistent journal catches up while the browser is closed; no email or external delivery is configured.</p></section>
      <section className="panel"><div className="panel-heading"><h2>Observed setups</h2></div><div className="table-scroll"><table className="trade-table"><thead><tr><th>Symbol</th><th>Setup identity</th><th>Status</th><th>Armed ET</th><th>Entry</th><th>Initial stop</th></tr></thead><tbody>{data.setups.map(s=><tr key={`${s.symbol}-${s.key}`}><td>{s.symbol}</td><td>{s.key.slice(0,10)}</td><td>{s.status}</td><td>{s.armedAt}</td><td>{money(s.entry)}</td><td>{money(s.stop)}</td></tr>)}</tbody></table>{!data.setups.length&&<p className="empty-text">No setup observations yet.</p>}</div></section>
      <section className="panel"><div className="panel-heading"><h2>Paper trades · current version</h2></div><div className="table-scroll"><table className="trade-table"><thead><tr><th>Symbol</th><th>Setup</th><th>Entry ET</th><th>Entry</th><th>Stop</th><th>Exit ET</th><th>Status</th><th>Net / open PnL</th><th>Assumptions</th></tr></thead><tbody>{trades.map(t=><tr key={`${t.symbol}-${t.setupId}`}><td>{t.symbol}</td><td>#{t.setupId}</td><td>{t.entryDate}</td><td>{money(t.entryPrice)}</td><td>{money(t.currentStop)}</td><td>{t.exitDate??'—'}</td><td>{t.exitReason??t.status}</td><td className={(t.pnl??t.unrealizedPnl)<0?'pnl-negative':'pnl-positive'}>{money(t.pnl??t.unrealizedPnl)}</td><td>{t.flags.join(' · ')||'—'}</td></tr>)}</tbody></table>{!trades.length&&<p className="empty-text">Paper entries begin on new completed candles after the baseline for each symbol.</p>}</div></section>
      <section className="panel"><div className="panel-heading"><h2>Forward journal · recent events</h2><a className="forward-export" href="/api/forward/export">Export full journal</a><div className="forward-journal-filters"><label>Symbol<select value={journalSymbol} onChange={e=>setJournalSymbol(e.target.value)}><option value="all">All symbols</option>{instruments.map(i=><option key={i.symbol}>{i.symbol}</option>)}</select></label><label>Version<select value={journalVersion} onChange={e=>setJournalVersion(e.target.value)}><option value="all">All versions</option>{data.versions.map(v=><option key={v.id} value={String(v.id)}>v{v.id} · {v.name}</option>)}</select></label></div></div><div className="decision-journal">{data.events.filter(e=>(journalSymbol==='all'||e.symbol===journalSymbol)&&(journalVersion==='all'||String(e.revisionId)===journalVersion)).map(e=><div className="forward-event" key={e.id}><b>{e.symbol} · {e.kind} · v{e.revisionId} · {e.setupKey.slice(0,10)}</b><time>{e.eventAt} ET</time><p>{e.detail}</p><small>Observed {new Date(e.observedAt).toLocaleString()}</small></div>)}{!data.events.length&&<p className="empty-text">Journal events persist in SQLite across app restarts.</p>}</div></section>
    </>}
  </div>;
}



