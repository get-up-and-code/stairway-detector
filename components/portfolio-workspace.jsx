'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {ArrowLeft,ArrowRight,Plus} from 'lucide-react';
import {Button} from '@/components/ui/button';
import PortfolioResults from '@/components/portfolio-results';
import ReversalControls from '@/components/reversal-controls';
import StructureControls from '@/components/structure-controls';
import {instruments} from '@/lib/symbols.mjs';
import {startupRange} from '@/lib/workspace-settings.mjs';
import {portfolioForm,portfolioEditSignature,portfolioFamilies} from '@/lib/portfolio-editor.mjs';

export default function PortfolioWorkspace({onUseVersion}) {
  const [data,setData]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const [editing,setEditing]=useState(false),[tab,setTab]=useState('edit');
  const [form,setForm]=useState(()=>portfolioForm()),[savedSignature,setSavedSignature]=useState('');
  const [versionId,setVersionId]=useState(null),[currentRun,setCurrentRun]=useState(null);
  const [search,setSearch]=useState(''),[dateRange,setDateRange]=useState(startupRange);
  const [warmup,setWarmup]=useState(()=>startupRange().from);
  const draftIdentity=useRef('');
  const refresh=useCallback(async(run)=>{
    const response=await fetch(`/api/portfolios${run?`?run=${encodeURIComponent(run)}`:''}`);
    const next=await response.json();if(!response.ok)throw Error(next.error);
    setData(next);if(next.run)setCurrentRun(next.run);return next;
  },[]);
  useEffect(()=>{let active=true;fetch('/api/portfolios').then(async response=>{
    const next=await response.json();if(!response.ok)throw Error(next.error);if(active)setData(next);
  }).catch(e=>{if(active)setError(e.message);});return()=>{active=false;};},[]);
  const signature=portfolioEditSignature(form),dirty=signature!==savedSignature;
  const selectedVersion=data?.versions.find(v=>v.id===versionId);
  const versionMatches=selectedVersion&&portfolioEditSignature(portfolioForm(selectedVersion))===signature;
  function openDraft(draft,version=null){
    const next=portfolioForm(draft,data?.presets[0]);
    setForm(next);setSavedSignature(draft?portfolioEditSignature(next):'');draftIdentity.current=next.id;
    setVersionId(version?.id??null);setCurrentRun(null);setTab('edit');setEditing(true);setError('');setSearch('');
  }
  async function request(body){
    const response=await fetch('/api/portfolios',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    const next=await response.json();if(!response.ok)throw Error(next.error);if(next.versions)setData(next);return next;
  }
  async function editCopy(version){
    setBusy(true);setError('');try{
      const next=await request({action:'copyVersion',versionId:version.id});
      const draft=next.drafts.find(d=>d.id===next.selectedDraftId);openDraft(draft);
    }catch(e){setError(e.message);}finally{setBusy(false);}
  }
  async function save(){
    setBusy(true);setError('');try{
      const next=await request({...form,id:draftIdentity.current||undefined,startingCapital:Number(form.startingCapital),maximumPositions:Number(form.maximumPositions),
        action:'saveVersion'});
      const draft=next.drafts.find(d=>d.id===next.selectedDraftId),nextForm=portfolioForm(draft);
      draftIdentity.current=draft.id;setForm(nextForm);setSavedSignature(portfolioEditSignature(nextForm));setVersionId(next.selectedVersionId);

    }catch(e){setError(e.message);}finally{setBusy(false);}
  }
  async function preview(){
    setBusy(true);setError('');try{
      const next=await request({...form,id:draftIdentity.current||undefined,startingCapital:Number(form.startingCapital),maximumPositions:Number(form.maximumPositions),
        action:'preview',warmupFrom:warmup,startDate:dateRange.from,endDate:dateRange.to});
      setCurrentRun({...next.run,signature});
    }catch(e){setError(e.message);}finally{setBusy(false);}
  }
  const numberOf=id=>data?.versions.find(version=>version.id===id)?.versionNumber??'—';
  function change(key,value){setForm(current=>({...current,[key]:value}));}
  function changeConfig(key,value){setForm(current=>({...current,config:{...current.config,[key]:value}}));}
  function changeExecution(key,value){setForm(current=>({...current,execution:{...current.execution,[key]:value}}));}
  function applyPreset(id){const preset=data.presets.find(p=>p.id===id);if(preset)setForm(current=>({...current,presetId:id,config:{...preset.config},execution:{...current.execution,...preset.execution}}));}
  const valid=form.name.trim()&&form.symbols.length>0;
  const groups=data?portfolioFamilies(data.versions,data.drafts):[];
  const versionsForDraft=groups.find(group=>group.drafts.some(d=>d.id===form.id))?.versions??[];

  const runningId=data?.comparison?.brokerId;
  return <div className="portfolio-workspace clean-workspace">
    {error&&<p className="data-message" role="alert">{error}</p>}
    {!data?<p className="empty-text">Loading portfolios…</p>:!editing?<>
      <div className="workspace-heading"><div><h2>Your portfolios</h2><p>Open a saved portfolio or start with a copy of an existing version.</p></div><Button onClick={()=>openDraft(null)}><Plus size={16}/> New portfolio</Button></div>
      {form.id&&dirty&&<div className="resume-edit"><span>You have unsaved edits to {form.name}.</span><button className="text-action" onClick={()=>setEditing(true)}>Resume editing</button></div>}
      <div className="portfolio-library">{groups.map(group=>{const version=group.latest;return <article className="portfolio-card" key={group.id}>
        <div className="portfolio-card-title"><h3>{version.name}</h3>{group.versions.some(v=>v.id===runningId)&&<span className="status-label">Paper trading uses v{numberOf(runningId)}</span>}</div>
        <p>{version.symbols.length} symbols · v{version.versionNumber} · ${version.execution.startingCapital.toLocaleString()} budget</p>
        <div className="card-action"><Button variant="outline" disabled={busy} onClick={()=>editCopy(version)}>Edit a copy <ArrowRight size={15}/></Button></div>
        <details className="quiet-disclosure"><summary>Version history</summary>{group.versions.map(v=><div className="version-row" key={v.id}><span>v{v.versionNumber} · {new Date(v.created_at).toLocaleDateString()}{v.id===runningId?' · Paper trading':''}</span><button className="text-action" disabled={busy} onClick={()=>editCopy(v)}>Edit a copy</button></div>)}</details>
      </article>;})}</div>
      {data.drafts.length>0&&<details className="panel editor-panel"><summary>Saved drafts</summary>{data.drafts.map(draft=><div className="library-row" key={draft.id}><div><strong>{draft.name}</strong><span>{draft.symbols.length} symbols{draft.sourceVersionId?` · Based on v${numberOf(draft.sourceVersionId)}`:''}</span></div><Button variant="ghost" onClick={()=>openDraft(draft,data.versions.find(v=>v.draft_id===draft.id))}>Open draft <ArrowRight size={15}/></Button></div>)}</details>}
    </>:<>
      <div className="editor-heading"><button className="text-action" disabled={busy} onClick={()=>setEditing(false)}><ArrowLeft size={15}/> All portfolios</button><span className="muted">{dirty?'Unsaved changes':selectedVersion?`Saved as v${numberOf(versionId)}`:'Saved draft'}</span></div>
      <div className="workspace-heading"><div><h2>{form.name||'New portfolio'}</h2><p>{data.drafts.find(d=>d.id===form.id)?.sourceVersionId?`Editing a copy of v${numberOf(data.drafts.find(d=>d.id===form.id).sourceVersionId)}. Your running portfolio is unchanged.`:'Edit settings, then test the portfolio.'}</p></div>
        <Button variant="outline" disabled={busy||!versionMatches} onClick={()=>onUseVersion(selectedVersion,warmup)}>{versionId?`Use v${numberOf(versionId)} for paper trading`:'Use for paper trading'} <ArrowRight size={15}/></Button></div>
      {!versionMatches&&<p className="subtle-note">Save a version before selecting these settings for paper trading.</p>}
      <nav className="monitor-navigation" aria-label="Portfolio views">{[['edit','Settings'],['test','Backtest']].map(([key,title])=><button key={key} aria-pressed={tab===key} onClick={()=>setTab(key)}>{title}</button>)}</nav>
      <div hidden={tab!=='edit'}><section className="panel editor-panel"><fieldset disabled={busy}>
        <div className="form-grid"><label>Portfolio name<input aria-label="Portfolio name" maxLength={80} value={form.name} onChange={e=>change('name',e.target.value)}/></label>
          <label>Budget ($)<input aria-label="Portfolio starting capital" type="number" min="1" value={form.startingCapital} onChange={e=>change('startingCapital',e.target.value===''?'':Number(e.target.value))}/></label>
          <label>Maximum positions<input aria-label="Maximum active trades" type="number" min="1" max="20" value={form.maximumPositions} onChange={e=>change('maximumPositions',e.target.value===''?'':Number(e.target.value))}/></label>
          <div className="earnings-options">
            <label>Avoid earnings<select aria-label="Earnings avoidance trading days" value={form.earningsDaysBefore} onChange={e=>{
              const days=Number(e.target.value);
              setForm(current=>({...current,earningsDaysBefore:days,closeSameSectorForEarnings:days>0&&current.closeSameSectorForEarnings}));
            }}><option value="0">Off</option>{[1,2,3,4,5].map(days=><option key={days} value={days}>{days} trading {days===1?'day':'days'} before</option>)}</select></label>
            <label className="earnings-sector-option"><input type="checkbox" checked={form.closeSameSectorForEarnings} disabled={!form.earningsDaysBefore} onChange={e=>change('closeSameSectorForEarnings',e.target.checked)}/> Close same-sector positions</label>
          </div></div>
        {form.earningsDaysBefore>0&&<p className="subtle-note">Blocks entries and closes positions before earnings. Entries resume the next trading day after the announcement.</p>}
        {form.closeSameSectorForEarnings&&<p className="subtle-note">Watchlist earnings also close open positions in the same Intrinziq sector and block new entries in that sector during the earnings window.</p>}
        <details className="editor-disclosure"><summary><span>Watchlist</span><span>{form.symbols.length} symbols</span></summary><p className="subtle-note ticker-summary">{form.symbols.join(', ')||'No symbols selected'}</p><input aria-label="Find a symbol" placeholder="Find a symbol" value={search} onChange={e=>setSearch(e.target.value)}/><div className="watchlist-grid">{instruments.filter(i=>`${i.symbol} ${i.name}`.toLowerCase().includes(search.toLowerCase())).map(i=><label key={i.symbol}><input type="checkbox" checked={form.symbols.includes(i.symbol)} onChange={e=>change('symbols',e.target.checked?[...form.symbols,i.symbol]:form.symbols.filter(s=>s!==i.symbol))}/><b>{i.symbol}</b><small>{i.name}</small></label>)}</div></details>
        <details className="editor-disclosure"><summary><span>Strategy rules</span><span>{form.config.reversalMode==='atr'?'ATR swings':'Percentage swings'}</span></summary><div className="form-grid"><label>Start from a preset<select aria-label="Portfolio strategy preset" value={form.presetId} onChange={e=>applyPreset(e.target.value)}><option value={data.presets.some(p=>p.id===form.presetId)?'':form.presetId}>Custom / copied settings</option>{data.presets.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label><ReversalControls config={form.config} result={{}} onChange={changeConfig} compact/><StructureControls config={form.config} onChange={changeConfig} compact/></div><p className="subtle-note">Copied settings are preserved. Selecting a preset replaces the rules in this draft.</p></details>
        <details className="editor-disclosure"><summary><span>Execution assumptions</span><span>{form.entryTiming==='same-close'?'Same-close confirmation':form.entryTiming==='close-confirmation'?'Next-open confirmation':'Trigger entries'}</span></summary><div className="form-grid">
          <label>Allocation<select value={form.allocationMode} onChange={e=>change('allocationMode',e.target.value)}><option value="fixed-slots">Fixed slots</option><option value="equal-split">Equal split on entry</option></select></label>
          {form.allocationMode==='fixed-slots'&&<label>Portfolio equity per trade (%)<input type="number" min="1" max="100" step="any" value={form.capitalPerTradePct} onChange={e=>change('capitalPerTradePct',e.target.value===''?'':Number(e.target.value))}/><small>Leave blank to divide equity by maximum positions. Entries are capped by available cash.</small></label>}
          {form.allocationMode==='fixed-slots'&&<label>Risk per trade (% of equity)<input type="number" min="0.01" max="100" step="any" value={form.riskPerTradePct} onChange={e=>change('riskPerTradePct',e.target.value===''?'':Number(e.target.value))}/><small>Optional. Sizes shares using the entry price and initial stop. Fees, gaps and slippage can increase the actual loss.</small></label>}
          <label>Entry timing<select aria-label="Portfolio entry timing" value={form.entryTiming} onChange={e=>change('entryTiming',e.target.value)}><option value="trigger">At trigger</option><option value="same-close">Confirm and fill at same close</option><option value="close-confirmation">Confirm at close, fill at next open</option></select></label>
          <label>Entry hours<select value={form.execution.entrySession} onChange={e=>changeExecution('entrySession',e.target.value)}><option value="regular">Regular hours</option><option value="all">All sessions</option></select></label>
          <label>Exit mode<select value={form.execution.stopMode} onChange={e=>changeExecution('stopMode',e.target.value)}><option value="fixed">Initial stop</option><option value="trailing">Trailing higher low</option><option value="structure">Structure break</option></select></label>
          <label><span><input type="checkbox" checked={form.execution.profitGatedTrailing === true} disabled={form.execution.stopMode === 'fixed'} onChange={e=>changeExecution('profitGatedTrailing',e.target.checked)}/> Raise trailing stop only into profit</span></label>
          {[['limitBuffer','Limit above trigger ($)'],['commissionBps','Commission / side (bps)'],['slippageBps','Slippage / side (bps)']].map(([key,title])=><label key={key}>{title}<input type="number" min="0" step="0.01" value={form.execution[key]} onChange={e=>changeExecution(key,e.target.value===''?'':Number(e.target.value))}/></label>)}
          {[['reentryAtClose','Re-entry after an exit'],['overnightAtClose','Overnight catch-up']].map(([key,title])=><label key={key}>{title}<select value={String(form.execution[key])} onChange={e=>changeExecution(key,e.target.value==='true')}><option value="false">Off</option><option value="true">At an eligible candle close</option></select></label>)}
        </div><p className="subtle-note">Historical tests use hourly prices and modeled fills. Paper trading uses actual broker fills and minute-close stop confirmation.</p></details>
      </fieldset><div className="editor-footer"><span className="muted">Only saving creates a portfolio version.</span><div><Button variant="outline" disabled={busy||!valid||!dirty&&versionMatches} onClick={()=>save()}>{busy?'Working…':'Save new version'}</Button><Button disabled={busy||!valid} onClick={()=>setTab('test')}>Backtest <ArrowRight size={15}/></Button></div></div></section></div>
      <div hidden={tab!=='test'}><section className="panel editor-panel"><div className="workspace-heading"><div><h2>Backtest</h2><p>Test the current settings against historical prices.</p></div></div><fieldset disabled={busy} className="form-grid"><label>From<input aria-label="Portfolio test from" type="date" value={dateRange.from} onChange={e=>{setDateRange(r=>({...r,from:e.target.value}));if(e.target.value<warmup)setWarmup(e.target.value);}}/></label><label>Through<input aria-label="Portfolio test through" type="date" value={dateRange.to} onChange={e=>setDateRange(r=>({...r,to:e.target.value}))}/></label></fieldset><details className="quiet-disclosure"><summary>Advanced test settings</summary><label>Warmup from<input aria-label="Portfolio warmup from" type="date" value={warmup} onChange={e=>setWarmup(e.target.value)}/></label><p className="subtle-note">Earlier candles initialize the strategy. No trades are taken before the test start.</p></details><div className="editor-footer"><span className="muted">Backtests do not save settings or create versions.</span><div><Button variant="outline" disabled={busy||!valid||!dirty&&versionMatches} onClick={()=>save()}>Save new version</Button><Button disabled={busy||!valid} onClick={preview}>{busy?'Running backtest…':'Run backtest'}</Button></div></div></section>
        {currentRun&&<><p className="subtle-note" role="status">{currentRun.preview?'Backtest preview':`Results for v${currentRun.versionNumber??numberOf(currentRun.versionId)}`}{(currentRun.preview?currentRun.signature!==signature:!versionMatches||currentRun.versionId!==versionId)?' · Settings have changed since this test.':''}</p><PortfolioResults result={currentRun.result} title="Backtest results" showTradeMarkers/></>}
        <details className="panel editor-panel"><summary>Saved backtests</summary><div className="saved-tests">{data.runs.filter(run=>versionsForDraft.some(v=>v.id===run.versionId)||run.versionId===versionId).map(run=><div className="version-row" key={run.id}><button className="text-action" disabled={busy} onClick={()=>{setBusy(true);refresh(run.id).catch(e=>setError(e.message)).finally(()=>setBusy(false));}}>v{run.versionNumber??numberOf(run.versionId)} · {run.startDate} to {run.endDate}</button><a className="text-action" href={`/api/portfolios/export?run=${run.id}`}>Export</a></div>)}{!data.runs.some(run=>versionsForDraft.some(v=>v.id===run.versionId)||run.versionId===versionId)&&<p className="subtle-note">No saved tests for this portfolio yet.</p>}</div></details>
      </div>
    </>}
  </div>;
}
