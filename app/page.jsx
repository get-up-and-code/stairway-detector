'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowDownToLine, ArrowRight, ChevronRight, RotateCcw, Upload, Layers3, Activity, Info, StepForward, Radio, ScanLine } from 'lucide-react';
import { Button } from '@/components/ui/button';
import PriceChart from '@/components/price-chart';
import BacktestView from '@/components/backtest-view';
import PortfolioWorkspace from '@/components/portfolio-workspace';
import BehaviorView from '@/components/behavior-view';
import WorkspaceSettings from '@/components/workspace-settings';
import { startupRange } from '@/lib/workspace-settings.mjs';
import { defaults, detect, parseImport } from '@/lib/detector.mjs';
import { backtest, backtestDefaults } from '@/lib/backtest.mjs';
import { demoBars, backtestDemoBars } from '@/lib/demo.mjs';
import { instruments } from '@/lib/symbols.mjs';
const price = value => value == null ? '—' : `$${value.toFixed(2)}`;
export default function Home() {
  const [symbol, setSymbol] = useState('TSLA');
  const instrument = instruments.find(item => item.symbol === symbol);
  const requestId = useRef(0);
  const [bars, setBars] = useState([]);
  const [source, setSource] = useState('Loading year-to-date history');
  const [cursor, setCursor] = useState(0);
  const [config, setConfig] = useState(defaults);
  const [selected, setSelected] = useState(null);
  const [view, setView] = useState('forward');
  const [backtestOptions, setBacktestOptions] = useState(backtestDefaults);
  const [showSwings, setShowSwings] = useState(true);
  const [showExtended, setShowExtended] = useState(true);
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [initialPresets,setInitialPresets] = useState([]);
  const [settingsLoading,setSettingsLoading] = useState(true);
  const [presetError,setPresetError] = useState('');
  const [loadedPreset,setLoadedPreset] = useState(null);
  const [researchStarted, setResearchStarted] = useState(false);
  const input = useRef(null);
  function openResearch(next = 'portfolio') { setResearchStarted(true); setView(next); }
  useEffect(() => {
    if (!researchStarted) return;
    let active=true;
    const controller=new AbortController();
    const token=++requestId.current;
    async function initialize() {
      const range=startupRange();
      await Promise.resolve();
      if(!active)return;
      setFrom(range.from);setTo(range.to);
      const presetTask=fetch('/api/presets',{signal:controller.signal}).then(async response=>{
        const data=await response.json();if(!response.ok)throw new Error(data.error);
        if(!active)return;
        setInitialPresets(data.presets);
        const first=data.presets[0];
        if(first){setConfig(first.config);setBacktestOptions(current=>({...current,...first.execution}));setLoadedPreset(first);}
      }).catch(error=>{if(active)setPresetError(error.message||'Unable to load saved settings.');}).finally(()=>{if(active)setSettingsLoading(false);});
      const historyTask=fetch(`/api/bars?symbol=TSLA&from=${range.from}&to=${range.to}`,{signal:controller.signal}).then(async response=>{
        const data=await response.json();if(!response.ok)throw new Error(data.error);
        if(!active||token!==requestId.current)return;
        if(data.symbol!=='TSLA'||!data.bars?.length)throw new Error('No completed TSLA candles available.');
        setBars(data.bars);setCursor(data.bars.length);setSource(data.source);
        setMessage(`${data.bars.length} TSLA completed candles loaded for ${range.from} through ${range.to}. ${data.cache.providerRequests===0?'Saved candle cache; no FMP requests.':`${data.cache.providerRequests} FMP request(s) filled missing history.`}`);
      }).catch(error=>{if(active&&token===requestId.current){setSource('No data loaded');setMessage(error.message||'Unable to load year-to-date history.');}}).finally(()=>{if(active&&token===requestId.current)setBusy(false);});
      await Promise.all([presetTask,historyTask]);
    }
    initialize();
    return ()=>{active=false;controller.abort();};
  },[researchStarted]);
  const shown = useMemo(() => bars.slice(0, cursor), [bars, cursor]);
  const result = useMemo(() => detect(shown, config), [shown, config]);
  const simulationResult = useMemo(() => {
    try { return { simulation: backtest(shown, result, backtestOptions, config.stopBuffer, config.minHigherLowPct), error: '' }; }
    catch (error) { return { simulation: null, error: error.message }; }
  }, [shown, result, backtestOptions, config.stopBuffer, config.minHigherLowPct]);
  const setup = result.setups.find(s => s.id === selected) ?? result.setups.at(-1);
  const latest = shown.at(-1);
  function changeStructure(key, value) { setConfig(current => ({ ...current, [key]: value })); setSelected(null); }
  function resetStructure() { setConfig(defaults);setBacktestOptions(current=>({...backtestDefaults,startDate:current.startDate,endDate:current.endDate}));setSelected(null); }
  function applyPreset(preset) {setConfig(preset.config);setBacktestOptions(current=>({...backtestDefaults,...preset.execution,startDate:current.startDate,endDate:current.endDate}));setLoadedPreset(preset);setSelected(null);}
  function load(data, label, asset = symbol) { requestId.current++; setSymbol(asset); setBars(data); setSource(label); setCursor(data.length); setSelected(null); setBusy(false); }
  async function connect(asset = symbol, refresh = false) {
    const token = ++requestId.current;
    setBusy(true); setMessage('');
    try {
      const response = await fetch(`/api/bars?symbol=${asset}&from=${from}&to=${to}`, { method: refresh ? 'POST' : 'GET' });
      const data = await response.json();
      if (token !== requestId.current) return;
      if (!response.ok) throw new Error(data.error);
      if (data.symbol !== asset) throw new Error('Returned candles do not match the selected symbol.');
      if (!data.bars.length) throw new Error('No completed candles available in this range.');
      load(data.bars, data.source, asset);
      setMessage(`${data.bars.length} ${asset} completed candles loaded. ${data.cache.providerRequests === 0 ? 'Loaded entirely from saved history; no FMP requests.' : `${data.cache.providerRequests} FMP request(s); ${data.cache.downloadedCandles} candles saved locally.`}${refresh ? ' Cache refreshed.' : ''}`);
    } catch (error) { if (token === requestId.current) setMessage(error.message || 'Unable to load data.'); }
    finally { if (token === requestId.current) setBusy(false); }
  }
  function changeSymbol(asset) {
    setSymbol(asset); setBars([]); setCursor(0); setSelected(null); setSource('No data loaded');
    connect(asset);
  }
  async function importFile(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    const token = ++requestId.current;
    const asset = symbol;
    setBusy(false);
    try {
      if (file.size > 5 * 1024 * 1024) throw new Error('Import a file smaller than 5 MB.');
      const text = await file.text();
      if (token !== requestId.current) return;
      load(parseImport(text, asset), `Imported · ${file.name}`, asset); setMessage(`Imported candles are assumed to be completed ${asset} 1H bars.`);
    } catch (error) { if (token === requestId.current) setMessage(error.message || 'Unable to import file.'); }
    event.target.value = '';
  }
  function download() {
    const url = URL.createObjectURL(new Blob([JSON.stringify({ symbol, timeframe: '1H', source, config, bars: shown, ...result, backtestOptions, backtest: simulationResult.simulation }, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a'); a.href = url; a.download = `stairway-${symbol.toLowerCase()}-replay.json`; a.click(); URL.revokeObjectURL(url);
  }
  const researchView = view === 'detector' || view === 'backtest';
  return <div className="app-shell">
    <aside className="sidebar"><Link href="/" className="brand"><span className="brand-mark"><span/><span/><span/></span>stairway<span className="brand-dot">.</span></Link><div className="workspace-label">YOUR WORKSPACE</div><nav className="workspace-navigation" aria-label="Sidebar"><button className={`nav-item ${view === 'forward' ? 'active' : ''}`} onClick={() => setView('forward')}><Radio size={18}/> Monitor</button><button className={`nav-item ${view !== 'forward' ? 'active' : ''}`} onClick={() => openResearch()}><Layers3 size={18}/> Research</button></nav><div className="sidebar-note"><div className="version-pill">PAPER TRADING</div><p>Follow the next step.</p><span>Setups, positions and alerts.<br/>Research when you need it.</span></div><div className="sidebar-bottom">Alpaca paper + simulation<small>Account status in Monitor</small></div></aside>
    <main className="main"><header className="topbar"><div>Workspace <ChevronRight size={14}/> <b>{view === 'portfolio' ? 'Portfolio research' : view === 'behavior' ? 'Behavior research' : view === 'forward' ? 'Monitor' : 'Structure detector'}</b></div><span className="topbar-tag">STAIRWAY / V1</span></header>
      <div className="content"><nav className="workspace-switch" aria-label="Workspace"><button id="monitor-nav" aria-pressed={view === 'forward'} onClick={() => setView('forward')}><Radio size={16}/> Monitor</button><button id="research-nav" aria-pressed={view !== 'forward'} onClick={() => openResearch()}><Layers3 size={16}/> Research</button></nav><div className="page-heading"><div><div className="eyebrow">THE STAIRWAY WORKBENCH</div><h1>{view === 'portfolio' ? 'Test the portfolio.' : view === 'behavior' ? 'Find a suitable path.' : view === 'forward' ? 'Your trading day, at a glance.' : 'Find the next step.'}</h1><p>{view === 'portfolio' ? 'One frozen definition. One shared account.' : view === 'behavior' ? 'Measure behavior first. Test the outcome later.' : view === 'forward' ? 'Track your strategy, watch armed setups and manage paper positions.' : 'Read the structure. Arm the breakout. Let price decide.'}</p></div><div className="heading-actions" hidden={!researchView}><label className="symbol-selector">Symbol<select aria-label="Trading symbol" disabled={busy} value={symbol} onChange={e => changeSymbol(e.target.value)}>{instruments.map(item => <option key={item.symbol} value={item.symbol}>{item.symbol}</option>)}</select></label><Button variant="outline" disabled={!shown.length} onClick={download}><ArrowDownToLine size={16}/> Export replay</Button></div></div>
        <div className="data-banner" hidden={!researchView}><div><span className="status-dot"/><b>{source}</b><span className="banner-divider">/</span><span>{source.startsWith('Synthetic') ? 'Illustrative candles · not actual market prices' : !bars.length ? 'Choose a symbol and load candles' : 'Completed hourly candles · all sessions'}</span></div><button onClick={() => { load(demoBars(), 'Synthetic demo', 'TSLA'); setMessage(''); }}><RotateCcw size={13}/> Reset demo</button></div>
        <div hidden={!researchView}><WorkspaceSettings config={config} execution={backtestOptions} setExecution={setBacktestOptions} onChange={changeStructure} onReset={resetStructure} result={result} onLoad={applyPreset} onSaved={setLoadedPreset} loadedPreset={loadedPreset} initialPresets={initialPresets} loading={settingsLoading} presetError={presetError}/></div><div className="view-toolbar" hidden={view === 'forward'}><div className="view-tabs" role="tablist" aria-label="Workbench view"><button id="detector-tab" role="tab" aria-selected={view === 'detector'} aria-controls="detector-view" onClick={() => setView('detector')}><ScanLine size={15}/> Detector</button><button id="backtest-tab" role="tab" aria-selected={view === 'backtest'} aria-controls="backtest-view" onClick={() => setView('backtest')}><Activity size={15}/> Backtest</button><button id="portfolio-tab" role="tab" aria-selected={view === 'portfolio'} aria-controls="portfolio-view" onClick={() => setView('portfolio')}><Layers3 size={15}/> Portfolio</button><button id="behavior-tab" role="tab" aria-selected={view === 'behavior'} aria-controls="behavior-view" onClick={() => setView('behavior')}><Layers3 size={15}/> Behavior</button></div><span>{view === 'forward' ? 'Frozen versions · paper observation' : 'Same structure. Different questions.'}</span></div>
        {researchView && (view === 'detector' ? <div id="detector-view" role="tabpanel" aria-labelledby="detector-tab">
        <section className="metrics"><div><span>INSTRUMENT</span><strong>{symbol} <small>{instrument.name}</small></strong><p>{instrument.exchange} <span>·</span> Long structure</p></div><div><span>LAST CLOSE</span><strong>{price(latest?.close)}</strong><p>{latest ? `${latest.date} ET` : 'No candles loaded'}</p></div><div><span>DETECTOR STATE</span><strong className="state-value"><i className={`status-dot ${setup?.status === 'Cancelled' ? 'red-dot' : ''}`}/>{setup?.status ?? 'Watching'}</strong><p>{setup ? `Setup ${String(setup.id).padStart(2, '0')} · H1 → HL1 → H2` : 'Waiting for qualifying structure'}</p></div><div><span>INITIAL RISK</span><strong>{setup ? `${((setup.entry - setup.stop) / setup.entry * 100).toFixed(2)}%` : '—'}<small>{setup ? price(setup.entry - setup.stop) : ''}</small></strong><p>Entry to initial stop / share</p></div></section>
        <div className="workbench"><section className="panel chart-panel"><div className="panel-heading"><div className="chart-title"><span className="ticker-icon">{symbol.slice(0, 1)}</span><div><h2>{symbol} <span>/ US Dollar</span></h2><p>1 hour <span>·</span> Extended hours included</p></div></div><div className="chart-toggles"><label><input type="checkbox" checked={showSwings} onChange={e => setShowSwings(e.target.checked)}/> Swings</label><label><input type="checkbox" checked={showExtended} onChange={e => setShowExtended(e.target.checked)}/> Sessions</label><span className="timeframe-chip">1H</span></div></div>
          <PriceChart symbol={symbol} bars={shown} result={result} selected={selected} showSwings={showSwings} showExtended={showExtended}/>
          <div className="replay"><div><Activity size={15}/><b>Candle replay</b><span>{cursor} / {bars.length}</span></div><input aria-label="Replay candle" type="range" disabled={!bars.length} min={Math.min(5, bars.length)} max={bars.length} value={cursor} onChange={e => { setCursor(Number(e.target.value)); setSelected(null); }}/><Button variant="ghost" size="sm" disabled={cursor >= bars.length} onClick={() => setCursor(c => Math.min(bars.length, c + 1))}><StepForward size={16}/> Step</Button><Button variant="ghost" size="sm" onClick={() => { setCursor(bars.length); setSelected(null); }}>Latest</Button></div>
        </section><aside className="panel setup-panel"><div className="panel-heading"><h2>Setup anatomy</h2><span className="small-tag">LONG</span></div><div className="anatomy-intro"><span className={`badge ${setup?.status === 'Armed' ? 'badge-green' : ''}`}>{setup?.status ?? 'Watching'}</span><h3>{setup ? 'A stairway takes shape.' : 'Waiting for the stairs.'}</h3><p>{setup?.status === 'Armed' ? 'HL2 is developing. The entry trigger is already armed.' : setup ? 'Inspect the structure and replay when the trigger became observable.' : 'Two rising highs and a confirmed higher low will arm the trigger.'}</p></div><div className="structure-steps">{[['H1', 'First swing high', setup?.h1], ['HL1', 'Confirmed higher low', setup?.hl1], ['H2', 'Higher high', setup?.h2]].map(([label, text, point]) => <div key={label}><span className="step-label">{label}</span><div><b>{text}</b><small>{point ? shown[point.index].date : 'Awaiting confirmation'}</small></div><strong>{price(point?.price)}</strong></div>)}<div><span className="step-label developing">HL2</span><div><b>Developing pullback</b><small>Confirmation not required</small></div><strong>{price(setup?.developingLow)}</strong></div></div><div className="order-levels"><div><span><i className="level-dot amber-bg"/> Entry trigger</span><b>{price(setup?.entry)}</b></div><div><span><i className="level-dot coral-bg"/> Initial stop</span><b>{price(setup?.stop)}</b></div></div><div className="setup-footnote"><Info size={15}/><p>Cancel if price touches or breaks HL1 before entry. Price touches are observations, not executed trades.</p></div></aside></div>
        <div className="detector-journal"><section className="panel"><div className="panel-heading"><h2><Radio size={16}/> Structure journal</h2><span className="count-chip">{result.setups.length} setups</span></div><div className="journal">{!result.events.length && <p className="empty-text">No qualifying pattern yet. Advance replay or adjust swing sensitivity.</p>}{[...result.events].reverse().slice(0, 8).map((event, i) => <button className={`journal-row ${setup?.id === event.setupId ? 'selected' : ''}`} key={`${event.setupId}-${event.index}-${i}`} onClick={() => setSelected(event.setupId)}><span className={`event-dot ${event.kind.toLowerCase()}`}/><div><b>Setup {String(event.setupId).padStart(2, '0')} · {event.kind}</b><p>{event.detail}</p></div><time>{event.date.slice(5)} ET</time><ArrowRight size={14}/></button>)}</div></section>
        </div>
        </div> : <div id="backtest-view" role="tabpanel" aria-labelledby="backtest-tab"><BacktestView symbol={symbol} key={`${symbol}-${source}`} bars={shown} result={result} simulation={simulationResult.simulation} error={simulationResult.error} options={backtestOptions} source={source} selectedSetup={selected} onSelectSetup={setSelected} stopBuffer={config.stopBuffer} onDemo={() => { load(backtestDemoBars(), 'Synthetic simulation demo', 'TSLA'); setBacktestOptions(backtestDefaults); setMessage('Synthetic lifecycle fixture loaded; not actual TSLA prices.'); }}/><div className="replay backtest-replay"><div><Activity size={15}/><b>Candle replay</b><span>{cursor} / {bars.length}</span></div><input aria-label="Backtest replay candle" type="range" disabled={!bars.length} min={Math.min(5, bars.length)} max={bars.length} value={cursor} onChange={e => { setCursor(Number(e.target.value)); setSelected(null); }}/><Button variant="ghost" size="sm" disabled={cursor >= bars.length} onClick={() => setCursor(c => Math.min(bars.length, c + 1))}><StepForward size={16}/> Step</Button><Button variant="ghost" size="sm" onClick={() => setCursor(bars.length)}>Latest</Button></div></div>)}
        {view === 'behavior' && <div id="behavior-view" role="tabpanel" aria-labelledby="behavior-tab"><BehaviorView onInspect={asset=>{setView('backtest');changeSymbol(asset);}}/></div>}<div id={view === 'forward' ? 'forward-view' : 'portfolio-view'} role="tabpanel" aria-labelledby={view === 'forward' ? 'monitor-nav' : 'portfolio-tab'} hidden={view !== 'portfolio' && view !== 'forward'}><PortfolioWorkspace mode={view === 'forward' ? 'forward' : 'research'}/></div><section className="panel data-panel" hidden={!researchView}><div><h2>Bring in the real structure.</h2><p>Load {symbol} from saved history; missing history is fetched from FMP. Up to five years per load.</p></div><div className="data-controls"><label>From<input aria-label="Start date" type="date" value={from} onChange={e => setFrom(e.target.value)}/></label><label>To<input aria-label="End date" type="date" value={to} onChange={e => setTo(e.target.value)}/></label><Button disabled={busy} onClick={() => connect()}>{busy ? 'Loading…' : 'Load history'}<ArrowRight size={15}/></Button><Button variant="outline" disabled={busy} onClick={() => connect(symbol, true)}>Refresh from FMP</Button><Button variant="outline" onClick={() => input.current.click()}><Upload size={15}/> Import</Button><input ref={input} type="file" accept=".json,.csv" hidden onChange={importFile}/></div>{message && <p className="data-message" role="status">{message}</p>}</section>
        <footer><span>STAIRWAY <span className="footer-dot">/</span> A price-structure research tool</span><span>{view === 'forward' ? 'Hourly signals · Minute-close stops · Paper only' : `${symbol} · 1H · No automated execution`}</span></footer>
      </div></main></div>;
}
