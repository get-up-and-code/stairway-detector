'use client';
import {useMemo,useRef,useState} from 'react';
import {EquityChart} from '@/components/backtest-view';
const money=n=>n==null?'—':`${n<0?'−':''}$${Math.abs(n).toFixed(2)}`;
const percent=n=>n==null?'—':`${n.toFixed(2)}%`;
const netPnl=trade=>trade.pnl??((trade.realizedPnl??0)+(trade.unrealizedPnl??0));

function tradeDuration(trade, through) {
 const end=trade.exitDate??through;
 const days=(Date.parse(end.slice(0,10))-Date.parse(trade.entryDate.slice(0,10)))/86400000;
 return days===0?'Same day':`${days} calendar ${days===1?'day':'days'}`;
}

function TradeDetails({dialog,trade,through}) {
 const pnl=trade?netPnl(trade):null;
 return <dialog ref={dialog} className="portfolio-trade-dialog" aria-labelledby="portfolio-trade-title">
  <form method="dialog" className="panel-heading"><h2 id="portfolio-trade-title">{trade?`${trade.symbol} · Trade ${trade.id}`:'Trade details'}</h2><button className="text-action" autoFocus>Close</button></form>
  {trade&&<>
   <div className="trade-details">
    <div><span>Status / duration</span><b>{trade.status} · {tradeDuration(trade,through)}</b></div>
    <div><span>Entry · {trade.entryDate} ET</span><b>{money(trade.entryPrice)}</b></div>
    <div><span>{trade.exitDate?`Exit · ${trade.exitDate} ET`:'Last mark'}</span><b>{money(trade.exitPrice??trade.markPrice)}</b></div>
    <div><span>Initial / final stop</span><b>{money(trade.initialStop)} / {money(trade.currentStop)}</b></div>
    <div><span>Initial shares</span><b>{(trade.initialQuantity??trade.quantity).toFixed(4)}</b></div>
    <div><span>Intended account risk</span><b>{percent(trade.intendedAccountRiskPct)}</b></div>
    <div><span>{trade.exitDate?'Net P&L':'Net P&L to date'}</span><b className={pnl<0?'pnl-negative':'pnl-positive'}>{money(pnl)}</b></div>
    {trade.exitReason&&<div><span>Exit reason</span><b>{trade.exitReason}</b></div>}
   </div>
   {!!trade.flags?.length&&<div className="trade-flags"><b>Execution assumptions</b>{trade.flags.map(flag=><p key={flag}>{flag}</p>)}</div>}
  </>}
 </dialog>;
}

export default function PortfolioResults({result,title,showTradeMarkers=false}){
 const [filter,setFilter]=useState('all');
 const [selection,setSelection]=useState(null);
 const dialog=useRef(null);
 const through=result?.equity.at(-1)?.date??result?.through;
 const markers=useMemo(()=>showTradeMarkers&&result?result.trades.map(trade=>{
  const pnl=netPnl(trade);
  return {id:trade.id,date:trade.entryDate,pnl,summary:`${trade.symbol} · ${tradeDuration(trade,through)} · ${money(pnl)}${trade.exitDate?'':' · Open'}`};
 }):[],[result,showTradeMarkers,through]);
 if(!result)return <p className="empty-text">No portfolio candles processed yet.</p>;
 const selectedTrade=selection?.result===result?result.trades.find(trade=>trade.id===selection.id):null;
 function selectTrade(id) {
  setSelection({result,id});
  dialog.current.showModal();
 }
 const s=result.stats;
 return <><TradeDetails dialog={dialog} trade={selectedTrade} through={through}/><section className="panel"><div className="panel-heading"><h2>{title}</h2><span>Shared account · through {result.through} ET</span></div><div className="portfolio-metrics"><div><small>ACCOUNT EQUITY</small><strong>{money(s.endingEquity)}</strong><span>{percent(s.totalReturnPct)} total return</span></div><div><small>REALIZED / UNREALIZED PNL</small><strong>{money(s.realizedPnl)} / {money(s.unrealizedPnl)}</strong><span>{s.closedTrades} closed · {percent(s.winRate)} win rate</span></div><div><small>MAX DRAWDOWN</small><strong>{percent(s.maxDrawdown)}</strong><span>{percent(s.exposureTimePct)} of hourly observations exposed</span></div><div><small>TRADES</small><strong>{s.closedTrades} closed</strong><span>{(result.openTrades??(result.openTrade?[result.openTrade]:[])).length} still open</span></div></div>{result.allocationMode==='equal-split'&&<p className="forward-note">{result.entryTiming==='close-confirmation'?'Close confirmation: entries and equal-weight rebalances fill at the next eligible open; no same-close fills.':result.entryTiming==='same-close'||result.engineVersion===3?'Confirmation and execution use the same candle close, matching the original execution assumption.':'Equal split: trigger entries; rebalance prices approximate simultaneous execution using candle opens (entry reference prices for same-candle entrants). Non-gap stops follow trigger allocations. Optional close exceptions remain enabled only by the frozen settings.'}</p>}{result.earningsInputs&&<p className="forward-note">Earnings avoidance: {result.earningsDaysBefore} trading days. {result.earningsInputs.note} Calendar inputs are saved with this run.</p>}<EquityChart simulation={result} tradeMarkers={markers} onSelectTrade={selectTrade} emptyMessage="Waiting for eligible portfolio candles in this evaluation window."/>{s.staleMarks>0&&<p className="forward-note">{s.staleMarks} observations carried the last available mark for the held ticker. Missing bars can hide price movement; inspect data before relying on this run.</p>}</section>
 <details className="result-detail"><summary>Trades</summary><section className="panel"><div className="panel-heading"><h2>Portfolio trades</h2><span>{(result.openTrades??(result.openTrade?[result.openTrade]:[])).length?`Open: ${(result.openTrades??[result.openTrade]).map(t=>t.symbol).join(', ')}`:'Flat'}</span></div><div className="table-scroll"><table className="trade-table"><thead><tr><th>Trade</th><th>Symbol / setup</th><th>Entry ET</th><th>Entry price / initial → remaining shares</th><th>Initial / current stop</th><th>Intended account risk</th><th>Exit ET</th><th>Status / total net PnL</th><th>Assumptions</th></tr></thead><tbody>{result.trades.map(t=><tr key={t.id}><td>{t.id}</td><td>{t.symbol} · {t.setupId}</td><td>{t.entryDate}{t.entryTiming==='close'?' · close':t.entryTiming==='next-open'?' · next open':''}{t.confirmedAt&&<small><br/>Confirmed {t.confirmedAt}</small>}</td><td>{money(t.entryPrice)} / {(t.initialQuantity??t.quantity).toFixed(4)} → {(t.status==='Closed'?0:t.quantity).toFixed(4)}</td><td>{money(t.initialStop)} / {money(t.currentStop)}</td><td>{percent(t.intendedAccountRiskPct)}</td><td>{t.exitDate??'—'}</td><td>{t.status} · {money(t.pnl??((t.realizedPnl??0)+(t.unrealizedPnl??0)))}</td><td>{t.flags.join('; ')||'—'}</td></tr>)}</tbody></table></div></section></details>
 {result.fills&&<details className="result-detail"><summary>Allocation details</summary><section className="panel"><div className="panel-heading"><h2>Portfolio fills and allocation changes</h2><span>{s.rebalanceFills} rebalance fills</span></div><div className="table-scroll"><table className="trade-table"><thead><tr><th>Date ET</th><th>Trade / ticker</th><th>Side / shares</th><th>Fill price</th><th>Commission</th><th>Realized PnL</th><th>Reason</th></tr></thead><tbody>{result.fills.slice(-300).reverse().map(f=><tr key={f.id}><td>{f.date}</td><td>{f.tradeId} · {f.symbol}</td><td>{f.side} · {f.quantity.toFixed(6)}</td><td>{money(f.price)}</td><td>{money(f.commission)}</td><td>{f.side==='Sell'?money(f.realizedPnl):'—'}</td><td>{f.reason}</td></tr>)}</tbody></table></div><p className="forward-note">Latest 300 fills. Full fill history is retained in exports. Partial sales realize PnL without counting as closed trades. Win rate and profit factor use completed trades, including all their partial fills.</p></section></details>}
 <details className="result-detail"><summary>Decision log</summary><section className="panel"><div className="panel-heading"><h2>Portfolio selection journal</h2><label>Show <select aria-label={`${title} journal filter`} value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">All decisions</option><option value="blocked">Capacity / ticker blocked</option><option value="collisions">Same-candle selection</option><option value="taken">Taken trades</option></select></label></div><div className="decision-journal">{result.decisions.filter(d=>filter==='all'||filter==='blocked'&&['portfolio-position-active','symbol-position-active'].includes(d.code)||filter==='collisions'&&d.code==='same-candle-selection'||filter==='taken'&&d.action==='Taken').slice(-300).reverse().map((d,i)=><div className="forward-event" key={`${d.symbol}-${d.setupId}-${d.date}-${i}`}><b>{d.symbol} · setup {d.setupId} · {d.action}</b><time>{d.date} ET</time><p>{d.reason}</p>{(d.blockingPositions??(d.blockedBy?[d.blockedBy]:[])).map(b=><small key={b.tradeId}>Blocked by {b.symbol} · trade {b.tradeId} · setup {b.setupId} · entered {b.entryDate} ET · {b.statusAtClose} at this candle close<br/></small>)}</div>)}</div><p className="forward-note">Close-confirmed signals waiting for an opening fill appear as Deferred decisions. Latest 300 matching decisions shown. Export retains all decisions, including skipped triggers; skipped trades never contribute hypothetical PnL.</p></section></details></>;
}
