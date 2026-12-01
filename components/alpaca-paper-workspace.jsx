'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {Settings2} from 'lucide-react';
import {Button} from '@/components/ui/button';
import Drawer from '@/components/ui/drawer';
import PaperWatchlist from '@/components/paper-watchlist';
import DatabaseStatus from '@/components/database-status';
import {startupRange} from '@/lib/workspace-settings.mjs';
const money=n=>n!=null&&Number.isFinite(Number(n))?`${Number(n)<0?'-':''}$${Math.abs(Number(n)).toFixed(2)}`:'—';
export default function AlpacaPaperWorkspace({section='overview',versions=[],selection,onOpenPortfolios}) {
 const [data,setData]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const [setupOpen,setSetupOpen]=useState(false),[requestedVersion,setRequestedVersion]=useState(''),[mode,setMode]=useState(null),[confirm,setConfirm]=useState(false);
 const [warmup,setWarmup]=useState(()=>startupRange().from);const inflight=useRef(false);
 const refresh=useCallback(async()=>{if(inflight.current)return;inflight.current=true;try{
   const response=await fetch('/api/paper'),next=await response.json();if(!response.ok)throw Error(next.error);setData(next);setError('');
 }catch(e){setError(e.message);}finally{inflight.current=false;}},[]);
 useEffect(()=>{Promise.resolve().then(refresh);const timer=setInterval(refresh,10000);return()=>clearInterval(timer);},[refresh]);
 useEffect(()=>{if(selection){Promise.resolve().then(()=>{setRequestedVersion(String(selection.versionId));setWarmup(selection.warmupFrom);setSetupOpen(true);setConfirm(false);setMode(null);});}},[selection]);
 async function action(body){setBusy(true);setError('');try{
   const response=await fetch('/api/paper',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
   const next=await response.json();if(!response.ok)throw Error(next.error);setData(next);setConfirm(false);if(body.action==='mode')setSetupOpen(false);
 }catch(e){setError(e.message);}finally{setBusy(false);}}
 const c=data?.control,positions=data?.trades.filter(t=>t.quantity>0.000001)??[],stale=data?.heartbeatStale;
 const running=c?.mode==='automate'||c?.mode==='observe';
 const status=!data?'Loading':!data.configured?'Account setup needed':!c?.account_id?'Account not verified':c.error||c.scan_error?'Needs attention':!running?'Entries paused':!c?.heartbeat||stale?'Worker offline':c.mode==='automate'?'Automated paper trading':'Observing signals';
 const versionId=requestedVersion||String(c?.version_id??versions[0]?.id??'');
 const chosen=versions.find(v=>String(v.id)===versionId),sameVersion=String(c?.version_id)===versionId;
 const connected=sameVersion&&Boolean(c?.account_id),nextMode=mode??c?.mode??'paused';
 function openSetup(){setSetupOpen(true);setConfirm(false);setMode(null);}
 return <><section className="panel broker-monitor">
   <div className="panel-heading"><div><h2>{section==='activity'?'Paper trading activity':data?.version?.name??'Paper trading'}</h2><span className="monitor-subtitle">{c?.version_id?`v${data.version?.versionNumber??'—'} · Alpaca paper account`:'No portfolio selected'}</span></div><div className="heading-controls"><span className={`monitor-status ${running&&!stale&&!c?.error?'positive':'muted'}`}><i className="status-dot"/>{status}</span><button className="icon-button" aria-label="Trading settings" onClick={openSetup}><Settings2 size={18}/></button></div></div>
   {error&&!setupOpen&&<p className="data-message" role="alert">{error}</p>}
   {c?.error&&<p className="data-message" role="alert">{c.error}</p>}{c?.scan_error&&<p className="data-message" role="alert">{c.scan_error}</p>}
   {!data?<p className="empty-text">Loading paper account…</p>:<>
     {section==='overview'&&<>
       <div className="portfolio-metrics"><div><small>STRATEGY EQUITY</small><strong>{money(c.account?.strategy_equity)}</strong><span>{money(data.version?.execution.startingCapital)} budget</span></div><div><small>P&amp;L</small><strong>{money(c.account?.strategy_equity==null?null:Number(c.account.strategy_equity)-Number(data.version?.execution.startingCapital))}</strong><span>{money(data.trades.reduce((sum,t)=>sum+t.realized,0))} realized</span></div><div><small>AVAILABLE CASH</small><strong>{money(c.account?.strategy_cash)}</strong><span>{positions.length} open positions</span></div><div><small>WORKER</small><strong className="monitor-worker-status">{!c.heartbeat?'Not started':stale?'Offline':'Responding'}</strong><span>{c.heartbeat?new Date(c.heartbeat).toLocaleString():'Awaiting first run'}</span></div></div>
       {running&&(!c.heartbeat||stale)&&<p className="data-message" role="alert">Worker heartbeat is missing or stale. Stop management requires the scheduled worker to remain online.</p>}
       {data.batch&&<p className="data-message" role="status">An allocation is in progress. Funding sales must fill before purchases.</p>}
       <div className="editor-footer"><span className="muted">{running?'Pausing entries keeps exit management active.':'Choose a trading mode in settings to resume entries.'}</span>{running?<Button disabled={busy} variant="outline" onClick={()=>action({action:'mode',mode:'paused'})}>Pause entries</Button>:<Button variant="outline" onClick={openSetup}>{connected?'Trading settings':'Set up paper trading'}</Button>}</div>
       <div className="panel-heading"><h2>Open positions</h2><span>Broker fills</span></div>
       <div className="table-scroll"><table className="trade-table"><thead><tr><th>Symbol</th><th>Shares</th><th>Average fill</th><th>Stop</th><th>Realized P&amp;L</th></tr></thead><tbody>{positions.map(t=><tr key={t.id}><td>{t.symbol}</td><td>{t.quantity.toFixed(6)}</td><td>{money(t.basis)}</td><td>{money(t.stop)}</td><td>{money(t.realized)}</td></tr>)}</tbody></table></div>
       {!positions.length&&<p className="empty-text">No open positions.</p>}
       <details className="account-details"><summary>Data freshness</summary><p>Signals through {c.watermark??'awaiting baseline'} ET</p><p>History refreshed {c.history_updated??'never'}</p><p>Valuation as of {c.account?.marked_at??'not available'}</p></details>
     </>}
 <div hidden={section!=='activity'}><a className="forward-export monitor-export" href="/api/paper?export=1">Export broker journal</a><details className="forward-settings"><summary>Signals and skip reasons</summary>{data.signals.map(s=><div className="forward-event" key={s.id}><b>{s.symbol} · {s.status}</b><time>{s.signal_at} ET</time><p>{s.detail}</p></div>)}</details><details className="forward-settings"><summary>Orders, fills and system events</summary><div className="table-scroll"><table className="trade-table"><thead><tr><th>Order</th><th>Purpose</th><th>Status</th><th>Filled shares</th><th>Client ID</th></tr></thead><tbody>{data.orders.slice().reverse().map(o=><tr key={o.id}><td>{o.symbol} · {o.side}</td><td>{o.purpose}</td><td>{o.status}{o.status==='sending'&&<Button variant="ghost" disabled={busy||c.mode!=='paused'} onClick={()=>action({action:'resolve',id:o.id})}>Resolve uncertain order</Button>}</td><td>{o.filled_quantity}</td><td>{o.id}</td></tr>)}</tbody></table></div>{data.events.map(e=><div className="forward-event" key={e.id}><b>{e.kind}</b><time>{e.date}</time><p>{e.detail}</p></div>)}</details></div>
   </>}
   <Drawer open={setupOpen} onClose={()=>setSetupOpen(false)} title="Paper trading settings">
     {error&&<p className="data-message" role="alert">{error}</p>}
     {!data?<p>Loading account…</p>:<>
       <p className="subtle-note">Set up the portfolio and account, then choose how it runs.</p>
       <section className="setup-step"><span className="step-number">1</span><div><h3>Portfolio</h3><label>Saved version<select aria-label="Paper portfolio version" disabled={busy} value={versionId} onChange={e=>{setRequestedVersion(e.target.value);setConfirm(false);}}><option value="">Choose a portfolio</option>{versions.map(v=><option key={v.id} value={v.id}>{v.name} · v{v.versionNumber}</option>)}</select></label>
         {chosen&&<p className="subtle-note">{chosen.symbols.length} symbols · {money(chosen.execution.startingCapital)} budget{chosen.earningsDaysBefore?` · Avoid earnings ${chosen.earningsDaysBefore} trading days before`:''}</p>}
         {!sameVersion&&<><p className="subtle-note">Selecting a replacement requires paused entries and no outstanding positions or orders. It starts paused.</p><Button disabled={busy||!chosen||c.mode!=='paused'} variant="outline" onClick={()=>action({action:'deploy',versionId:Number(versionId),warmupFrom:warmup})}>Select this portfolio</Button></>}
         <button className="text-action" onClick={()=>{setSetupOpen(false);onOpenPortfolios();}}>Manage portfolios</button>
       </div></section>
       <section className="setup-step"><span className="step-number">2</span><div><h3>Paper account</h3><p className="subtle-note">{connected?'Account verified for this portfolio.':'Verify the connection and supported assets before starting.'}</p>{!data.configured&&<p className="subtle-note">Add the Alpaca paper credentials in the server environment settings.</p>}
         {!connected&&<Button variant="outline" disabled={busy||!data.configured||!sameVersion||!c.version_id} onClick={()=>action({action:'connect'})}>{busy?'Checking…':'Verify paper account'}</Button>}
       </div></section>
       <section className="setup-step"><span className="step-number">3</span><div><h3>Trading mode</h3><fieldset disabled={busy||!connected} className="mode-options">
         {[['paused','Paused','No new entries. Existing exits remain managed.'],['observe','Observe only','Track signals without opening new positions.'],['automate','Automated paper trading','Place and manage orders in the paper account.']].map(([value,title,note])=><label key={value}><input type="radio" name="paper-mode" checked={nextMode===value} onChange={()=>{setMode(value);setConfirm(false);}}/><span><b>{title}</b><small>{note}</small></span></label>)}
       </fieldset>{confirm?<div className="setup-confirm"><h3>Enable automated paper orders?</h3><p>{data.version?.name} · v{data.version?.versionNumber??'—'}. Entries and exits will use the verified paper account. Stop management requires the scheduled worker and minute data to remain available.</p><div className="confirmation-actions"><Button disabled={busy} onClick={()=>action({action:'mode',mode:'automate'})}>Enable paper trading</Button><Button variant="ghost" disabled={busy} onClick={()=>setConfirm(false)}>Cancel</Button></div></div>:<Button disabled={busy||!connected||nextMode===c.mode} onClick={()=>nextMode==='automate'?setConfirm(true):action({action:'mode',mode:nextMode})}>Apply trading mode</Button>}</div></section>
       <details className="editor-disclosure"><summary>Advanced settings</summary><label>Signal warmup from<input type="date" value={warmup} onChange={e=>setWarmup(e.target.value)}/></label><p className="subtle-note">Applied when selecting a replacement portfolio.</p><div className="maintenance-actions"><Button variant="outline" disabled={busy||!c.account_id} onClick={()=>action({action:'tick'})}>Reconcile now</Button><Button variant="ghost" disabled={busy||!data.configured||!c.version_id} onClick={()=>action({action:'connect'})}>Reverify account</Button><a className="text-action" href="/api/paper?export=1">Export broker journal</a></div>
         <p className="subtle-note">Stops require a completed one-minute close at or below the stop, after a 35-second settlement delay. Quotes and wick touches alone do not trigger an exit. Regular-session exits use market orders; extended-session exits use limits. Historical tests use different, hourly fill assumptions.</p>
         <dl className="connection-summary"><dt>Paper account</dt><dd>{c.account_id??'Not connected'}</dd><dt>Quote feed</dt><dd>{data.feed}</dd></dl><DatabaseStatus/>
       </details>
     </>}
   </Drawer>
 </section>{section==='overview'&&c&&<PaperWatchlist control={c} version={data.version} stale={stale}/>}</>;
}
