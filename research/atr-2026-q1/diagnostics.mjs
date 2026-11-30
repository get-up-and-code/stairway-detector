import fs from 'node:fs';
import { detect } from '../../lib/detector.mjs';
import { backtest } from '../../lib/backtest.mjs';
const root = new URL('./',import.meta.url);
const load = name => JSON.parse(fs.readFileSync(new URL(name,root),'utf8').replace(/^\uFEFF/,''));
const d = load('results.json');
const output = [];
for(const symbol of ['AMD','TSLA','NVDA','SPY']) {
  const bars = load(`${symbol.toLowerCase()}.json`).bars;
  const cfg = {...d.detector,atrPeriod:14,atrMultiplier:1,reversalConfirmation:'close'};
  const det = detect(bars,cfg);
  const bt = backtest(bars,det,{...d.execution,stopMode:'trailing'},cfg.stopBuffer);
  const reasons = {};
  for(const x of bt.decisions) reasons[x.reason] = (reasons[x.reason]??0)+1;
  output.push({symbol,priceChange:(bars.at(-1).close/bars[0].open-1)*100,setups:det.setups.length,statuses:det.setups.reduce((m,s)=>(m[s.status]=(m[s.status]??0)+1,m),{}),reasons,trades:bt.trades,skipped:bt.decisions.filter(x=>x.action!=='Taken')});
}
const mixed = d.rows.filter(r=>r.stopMode==='trailing'&&r.peakSource==='body'&&r.reversalConfirmation==='wick').map(r=>{
  const nv = d.rows.find(n=>n.atrPeriod===r.atrPeriod&&n.atrMultiplier===r.atrMultiplier&&n.stopMode==='structure'&&n.peakSource===r.peakSource&&n.reversalConfirmation===r.reversalConfirmation);
  return {period:r.atrPeriod,multiplier:r.atrMultiplier,returns:[r.results[0].returnPct,r.results[1].returnPct,nv.results[2].returnPct]};
});
const stress = d.stressed.find(r=>r.period===14&&r.multiplier===1&&r.exit==='trailing'&&r.peakSource==='body'&&r.confirmation==='close');
const summary = {output,mixedPositiveAll:mixed.filter(x=>x.returns.every(v=>v>0)).length,stress};
fs.writeFileSync(new URL('diagnostics.json',root),JSON.stringify(summary,null,2));
console.log(JSON.stringify({output:output.map(r=>({...r,trades:r.trades.map(t=>({entry:t.entryDate,exit:t.exitDate,pnl:t.pnl,reason:t.exitReason,flags:t.flags}))})),mixedPositiveAll:summary.mixedPositiveAll,stress:stress?.stress.map(s=>({symbol:s.symbol,returnPct:s.returnPct,closed:s.closed}))},null,2));
