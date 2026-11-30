'use client';
import { useState } from 'react';
import { ChevronDown, SlidersHorizontal, RotateCcw } from 'lucide-react';
import SettingsPresets from '@/components/settings-presets';
import ReversalControls from '@/components/reversal-controls';
import StructureControls from '@/components/structure-controls';
import { settingsSignature } from '@/lib/workspace-settings.mjs';

export default function WorkspaceSettings({config,execution,setExecution,onChange,onReset,result,onLoad,onSaved,loadedPreset,initialPresets,loading,presetError}) {
  const [open,setOpen]=useState(false);
  const dirty=loadedPreset&&settingsSignature(config,execution)!==settingsSignature(loadedPreset.config,loadedPreset.execution);
  function numeric(key,value) {setExecution(current=>({...current,[key]:value===''?'':Number(value)}));}
  return <section className="panel workspace-settings">
    <button className="workspace-settings-toggle" aria-expanded={open} aria-controls="shared-settings-content" onClick={()=>setOpen(current=>!current)}><span><SlidersHorizontal size={16}/><b>Research settings</b><small>{loading?'Loading saved settings…':loadedPreset?`${loadedPreset.name}${dirty?' · Unsaved changes':''}`:'Default settings'}<em>Shared by Detector and Backtest</em></small></span><span>{open?'Close settings':'Open settings'}<ChevronDown size={16} className={open?'settings-chevron-open':''}/></span></button>
    <div id="shared-settings-content" hidden={!open}>
      {!loading&&<SettingsPresets config={config} execution={execution} onLoad={onLoad} onSaved={onSaved} initialPresets={initialPresets} loading={loading} initialError={presetError}/>}
      <fieldset disabled={loading} className="workspace-settings-fields"><div className="panel-heading"><h2>Detector and backtest assumptions</h2><button className="plain-button" onClick={onReset} aria-label="Reset research settings"><RotateCcw size={15}/></button></div><div className="simulation-fields">
        <ReversalControls config={config} onChange={onChange} result={result} compact/><StructureControls config={config} onChange={onChange} compact/>
        <label>Starting cash ($)<input type="number" min="1" max="1000000000" value={execution.startingCapital} onChange={e=>numeric('startingCapital',e.target.value)}/></label>
        <label>Cash allocation (%)<input type="number" min="1" max="100" value={execution.allocationPct} onChange={e=>numeric('allocationPct',e.target.value)}/></label>
        <label>Entry hours<select value={execution.entrySession} onChange={e=>setExecution(current=>({...current,entrySession:e.target.value}))}><option value="regular">Regular hours</option><option value="all">All sessions</option></select></label>
        <label>Re-entry after exit<select value={String(execution.reentryAtClose ?? false)} onChange={e=>setExecution(current=>({...current,reentryAtClose:e.target.value==='true'}))}><option value="false">Skip exit-candle triggers (default)</option><option value="true">Enter at exit candle close</option></select></label>
        <label>Overnight breakout catch-up<select value={String(execution.overnightAtClose ?? false)} onChange={e=>setExecution(current=>({...current,overnightAtClose:e.target.value==='true'}))}><option value="false">Skip outside entry hours (default)</option><option value="true">First regular candle close</option></select></label>
        <label>Exit mode<select value={execution.stopMode} onChange={e=>setExecution(current=>({...current,stopMode:e.target.value}))}><option value="fixed">Initial stop only</option><option value="trailing">Trailing · second-most-recent HL</option><option value="structure">Structure break · most recent HL</option></select></label>
        <label>Limit above trigger ($)<input type="number" min="0" max="100" step="0.01" value={execution.limitBuffer} onChange={e=>numeric('limitBuffer',e.target.value)}/></label>
        <label>Commission / side (bps)<input type="number" min="0" max="1000" value={execution.commissionBps} onChange={e=>numeric('commissionBps',e.target.value)}/></label>
        <label>Slippage / side (bps)<input type="number" min="0" max="1000" value={execution.slippageBps} onChange={e=>numeric('slippageBps',e.target.value)}/></label>
        <label>Test from<input aria-label="Backtest start date" type="date" value={execution.startDate} onChange={e=>setExecution(current=>({...current,startDate:e.target.value}))}/></label>
        <label>Test through<input aria-label="Backtest end date" type="date" value={execution.endDate} onChange={e=>setExecution(current=>({...current,endDate:e.target.value}))}/></label>
      </div><p className="workspace-settings-note">These are research settings. Loading a preset keeps your symbol, loaded history and test dates. Width qualifies setup legs; the HL step also filters trailing lows. Stops execute in all sessions; new levels apply next candle. Hourly candles cannot resolve touches around the 09:30 open. No take-profit; fees and slippage default to zero.</p></fieldset>
    </div>
    {presetError&&!open&&<p className="data-message" role="alert">{presetError}</p>}
  </section>;
}
