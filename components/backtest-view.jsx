'use client';
import { useState } from 'react';
import { ArrowRight, FlaskConical } from 'lucide-react';
import { Button } from '@/components/ui/button';
import PriceChart from '@/components/price-chart';




const money = n => n == null ? '—' : `${n < 0 ? '−' : ''}$${Math.abs(n).toFixed(2)}`;
const signed = n => `${n > 0 ? '+' : ''}${money(n)}`;

export function EquityChart({ simulation, tradeMarkers = [], onSelectTrade, emptyMessage = 'No candles in this backtest range at the current replay position.' }) {
  const [hover,setHover]=useState(null);
  const [activeMarker,setActiveMarker]=useState(null);
  const points = simulation.equity;
  if (!points.length) return <p className="empty-text">{emptyMessage}</p>;
  let min = simulation.config.startingCapital, max = min;
  for (const {value} of points) {
    min = Math.min(min, value);
    max = Math.max(max, value);
  }
  const pad = Math.max(1, (max - min) * 0.15);
  const y = v => 22 + (max + pad - v) / (max - min + pad * 2) * 150;
  const x = i => 28 + i / Math.max(1, points.length - 1) * 840;
  const active=hover?.points===points?hover.index:null;
  const point=active==null?null:points[active];
  const marker = activeMarker?.markers === tradeMarkers ? activeMarker : null;
  const dateIndices = tradeMarkers.length ? new Map(points.map((p,i)=>[p.date,i])) : null;
  const markersByIndex = new Map();
  for (const trade of tradeMarkers) {
    const index = dateIndices.get(trade.date);
    if (index === undefined) continue;
    const group = markersByIndex.get(index) ?? [];
    group.push(trade);
    markersByIndex.set(index,group);
  }
  const totalPct=point&&simulation.config.startingCapital>0?(point.value/simulation.config.startingCapital-1)*100:null;
  function select(index){setHover({points,index:Math.max(0,Math.min(points.length-1,index))});}
  function move(event){
    const matrix=event.currentTarget.getScreenCTM();if(!matrix)return;
    const location=new DOMPoint(event.clientX,event.clientY).matrixTransform(matrix.inverse());
    select(Math.round((location.x-28)/840*Math.max(1,points.length-1)));
  }
  function navigate(event){
    if(!['ArrowLeft','ArrowRight','Home','End','Escape'].includes(event.key))return;
    event.preventDefault();
    if(event.key==='Escape'){setHover(null);return;}
    select(event.key==='Home'?0:event.key==='End'?points.length-1:(active??0)+(event.key==='ArrowLeft'?-1:1));
  }
  return <div className="equity-chart"><svg viewBox="0 0 970 210" role={tradeMarkers.length?'group':'img'} tabIndex={0}
    aria-label="Account equity curve. Hover or use left and right arrow keys to inspect date and total P&L percentage."
    onKeyDown={navigate} onFocus={event=>{if(event.target===event.currentTarget)select(points.length-1);}} onBlur={()=>setHover(null)} onPointerLeave={()=>setHover(null)}>

    <line x1="28" x2="868" y1={y(simulation.config.startingCapital)} y2={y(simulation.config.startingCapital)} stroke="var(--line-strong)" strokeDasharray="4 4"/>
    {[min, (min + max) / 2, max].filter((v, i, a) => a.indexOf(v) === i).map(v => <g key={v}><line x1="28" x2="868" y1={y(v)} y2={y(v)} stroke="var(--chart-grid)"/><text x="885" y={y(v) + 4} className="axis">{money(v)}</text></g>)}
    <polyline points={points.map((p, i) => `${x(i)},${y(p.value)}`).join(' ')} fill="none" stroke="var(--positive)" strokeWidth="2.5"/>
    {points.length === 1 && <circle cx={x(0)} cy={y(points[0].value)} r="3" fill="var(--positive)"/>}
    {point&&<g pointerEvents="none"><line x1={x(active)} x2={x(active)} y1="22" y2="172" stroke="var(--muted)" strokeDasharray="3 4"/><circle cx={x(active)} cy={y(point.value)} r="4" fill="var(--positive)" stroke="var(--surface)" strokeWidth="2"/></g>}
    <rect x="28" y="10" width="840" height="168" fill="transparent" onPointerMove={move} onPointerDown={move}/>
    {[...markersByIndex].flatMap(([index,group])=>group.map((trade,i)=>{
      const cx=x(index), cy=y(points[index].value)+(i===0?0:Math.ceil(i/2)*13*(i%2?-1:1));
      const show=()=>setActiveMarker({markers:tradeMarkers,trade,cx});
      return <circle key={trade.id} className="equity-trade-marker" cx={cx} cy={cy} r="5"
        fill={trade.pnl<0?'var(--negative)':trade.pnl>0?'var(--positive)':'var(--muted)'}
        role="button" tabIndex={0} aria-label={trade.summary}
        onPointerEnter={show} onPointerLeave={()=>setActiveMarker(null)} onFocus={show} onBlur={()=>setActiveMarker(null)}
        onClick={()=>onSelectTrade(trade.id)} onKeyDown={event=>{
          if(event.key==='Enter'||event.key===' '){event.preventDefault();onSelectTrade(trade.id);}
          if(event.key==='Escape')setActiveMarker(null);
          event.stopPropagation();
        }}/>;
    }))}
    <text x="28" y="199" className="axis">{points[0].date}</text><text x="868" y="199" textAnchor="end" className="axis">{points.at(-1).date} ET</text>
  </svg>{marker?<div className="equity-tooltip" role="tooltip" style={{left:`clamp(100px, ${marker.cx/970*100}%, calc(100% - 100px))`}}>
    <span>{marker.trade.summary}</span>
  </div>:point&&<div className="equity-tooltip" role="tooltip" style={{left:`clamp(100px, ${x(active)/970*100}%, calc(100% - 100px))`}}>
    <span>{point.date} ET</span><strong className={totalPct<0?'pnl-negative':'pnl-positive'}>Total P&amp;L: {totalPct==null?'—':`${totalPct>0?'+':''}${totalPct.toFixed(2)}%`}</strong>
  </div>}</div>;
}

export default function BacktestView({ symbol, bars, result, simulation, options, error, source, onDemo, selectedSetup, onSelectSetup, stopBuffer }) {
  const [selectedTrade, setSelectedTrade] = useState(null);
  const [journalFilter, setJournalFilter] = useState('all');
  const trade = selectedTrade == null ? simulation?.openTrade ?? simulation?.trades.at(-1) : simulation?.trades.find(t => t.setupId === selectedTrade);
  const selectedDecision = simulation?.decisions.find(d => d.setupId === selectedTrade);
  const stats = simulation?.stats;
  function choose(t) { setSelectedTrade(t.setupId); onSelectSetup(t.setupId); }
  return <div className="backtest-view">
    <div className="backtest-intro"><div><span className="small-tag">SINGLE POSITION</span><h2>Single-symbol simulation</h2><p>An experiment on the loaded chart. Portfolio tests are in Portfolios.</p></div><Button variant="outline" onClick={onDemo}><FlaskConical size={15}/> Load demo</Button></div>
    {error && <div className="data-message" role="alert">{error}</div>}
    {simulation && <>
      <section className="metrics backtest-metrics"><div><span>CLOSED-TRADE PNL</span><strong className={stats.realizedPnl < 0 ? 'pnl-negative' : 'pnl-positive'}>{signed(stats.realizedPnl)}</strong><p>{stats.closedTrades} closed · {stats.wins} wins / {stats.losses} losses / {stats.breakeven} flat</p></div><div><span>WIN RATE</span><strong>{stats.winRate == null ? '—' : `${stats.winRate.toFixed(1)}%`}</strong><p>Closed trades only · after costs</p></div><div><span>OPEN-TRADE PNL</span><strong className={stats.unrealizedPnl < 0 ? 'pnl-negative' : 'pnl-positive'}>{signed(stats.unrealizedPnl)}</strong><p>{simulation.openTrade ? `Setup ${simulation.openTrade.setupId} · marked at last close` : 'No position open'}</p></div><div><span>ACCOUNT EQUITY</span><strong>{money(stats.endingEquity)}<small>{stats.totalReturnPct.toFixed(2)}%</small></strong><p>{stats.maxDrawdown.toFixed(2)}% max close-to-close drawdown</p></div></section>
      <section className="panel"><div className="panel-heading"><h2>Account equity</h2><div className="equity-tags"><span>{stats.skipped} skipped / unfilled</span><span>{stats.flaggedTrades} flagged trades</span><span>Profit factor {stats.profitFactor == null ? stats.grossProfit > 0 ? '∞' : '—' : stats.profitFactor.toFixed(2)}</span></div></div><EquityChart simulation={simulation}/></section>
      <div className="backtest-chart-grid"><section className="panel"><div className="panel-heading"><h2>{trade ? `Trade ${trade.id} · Setup ${trade.setupId}` : selectedDecision ? `Setup ${selectedDecision.setupId}` : 'Trade chart'} <span className="count-chip">{trade?.status ?? selectedDecision?.action ?? 'No trades'}</span></h2><span className="small-tag">{source}</span></div><PriceChart symbol={symbol} bars={bars} result={result} selected={trade?.setupId ?? selectedSetup} showSwings showExtended trade={trade}/></section><aside className="panel trade-inspector"><div className="panel-heading"><h2>Trade lifecycle</h2></div>{trade ? <><div className="trade-details"><div><span>Entry · {trade.entryDate} ET</span><b>{money(trade.entryPrice)}</b></div><div><span>Shares · fractional</span><b>{trade.quantity.toFixed(5)}</b></div><div><span>Initial stop</span><b>{money(trade.initialStop)}</b></div><div><span>{trade.status === 'Open' ? 'Current stop' : 'Stop at exit'}</span><b>{money(trade.currentStop)}</b></div><div><span>{trade.status === 'Closed' ? `Exit · ${trade.exitDate} ET` : 'Last close'}</span><b>{money(trade.exitPrice ?? trade.markPrice)}</b></div><div><span>{trade.status === 'Closed' ? trade.exitReason : 'Unrealized PnL'}</span><b className={(trade.pnl ?? trade.unrealizedPnl) < 0 ? 'pnl-negative' : 'pnl-positive'}>{signed(trade.pnl ?? trade.unrealizedPnl)}</b></div><div><span>Closed-trade R multiple</span><b>{trade.rMultiple == null ? '—' : `${trade.rMultiple.toFixed(2)}R`}</b></div></div><div className="stop-journal">{trade.stopHistory.map((stop, i) => <p key={i}><b>{money(stop.price)}</b><span>{stop.reason}<small>{bars[stop.index]?.date ?? 'Next candle'} ET</small></span></p>)}</div>{trade.flags.length > 0 && <div className="trade-flags"><b>Execution assumptions flagged</b>{trade.flags.map(flag => <p key={flag}>{flag}</p>)}</div>}</> : <p className="empty-text">{selectedDecision ? `${selectedDecision.action}: ${selectedDecision.reason}` : 'No eligible breakout has filled. Load the simulation demo to inspect a full trade lifecycle.'}</p>}</aside></div>
      <section className="panel trade-table-panel"><div className="panel-heading"><h2>Trade ledger</h2><span className="count-chip">{simulation.trades.length} taken</span></div><div className="table-scroll"><table className="trade-table"><thead><tr><th>Trade / setup</th><th>Entry ET</th><th>Entry</th><th>Exit ET</th><th>Exit / mark</th><th>Status</th><th>Net PnL</th><th>Return</th><th>R</th></tr></thead><tbody>{simulation.trades.map(t => <tr key={t.id} className={trade?.id === t.id ? 'selected-trade' : ''}><td><button onClick={() => choose(t)}>#{t.id} / #{t.setupId} <ArrowRight size={12}/></button>{t.flags.length > 0 && <span className="flag-label">FLAGGED</span>}</td><td>{t.entryDate}</td><td>{money(t.entryPrice)}</td><td>{t.exitDate ?? '—'}</td><td>{money(t.exitPrice ?? t.markPrice)}</td><td>{t.status === 'Open' ? 'Open' : t.exitReason}</td><td className={(t.pnl ?? t.unrealizedPnl) < 0 ? 'pnl-negative' : 'pnl-positive'}>{signed(t.pnl ?? t.unrealizedPnl)}</td><td>{t.returnPct == null ? 'Unrealized' : `${t.returnPct.toFixed(2)}%`}</td><td>{t.rMultiple == null ? '—' : `${t.rMultiple.toFixed(2)}R`}</td></tr>)}</tbody></table>{!simulation.trades.length && <p className="empty-text">No trades taken in this range. Armed setups remain visible in the Detector tab.</p>}</div></section>
      <section className="panel decision-panel"><div className="panel-heading"><h2>Selection journal</h2><label>Show <select aria-label="Selection journal filter" value={journalFilter} onChange={e => setJournalFilter(e.target.value)}><option value="all">All decisions</option><option value="skipped">Skipped / unfilled</option><option value="taken">Taken trades</option></select></label></div><div className="decision-journal">{simulation.decisions.filter(d => journalFilter === 'all' || (journalFilter === 'taken' ? d.action === 'Taken' : d.action !== 'Taken')).map((decision, i) => <button key={`${decision.setupId}-${i}`} className="journal-row" onClick={() => { const t = simulation.trades.find(t => t.setupId === decision.setupId); if (t) choose(t); else { setSelectedTrade(decision.setupId); onSelectSetup(decision.setupId); } }}><span className={`event-dot ${decision.action === 'Taken' ? 'triggered' : 'cancelled'}`}/><div><b>Setup {decision.setupId} · {decision.action}</b><p>{decision.reason}</p></div><time>{decision.date} ET</time></button>)}{!simulation.decisions.length && <p className="empty-text">No trigger decisions yet.</p>}</div></section>
      <p className="execution-disclaimer">Simulated stop-limit entries: opening gaps above the ceiling are unfilled, without later retracement fills. Stops use a stop-market approximation and gap to the worse open. Entry / HL1 ambiguity without a stop touch is skipped; an entry / stop candle uses the adverse ordering and is flagged. Optional close entries use the candle close plus costs, bypass the stop-limit ceiling, and activate stops next candle. Re-entry requires the prior position to exit; overnight catch-up requires an intact HL1 and a close at/above trigger on the first regular candle. Open trades are never forced closed at the range end.</p>
    </>}
    <p className="backtest-rule">{options.stopMode === 'fixed' ? 'Initial HL1 stop stays fixed.' : `${options.stopMode === 'structure' ? 'Structure break: most recent' : 'Trailing: second-most-recent'} qualifying confirmed higher low − ${money(stopBuffer)}. Wick touch exits; levels apply next candle and only rise.`}</p>
  </div>;
}





