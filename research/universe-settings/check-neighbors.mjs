import fs from 'node:fs';
import {detect} from '../../lib/detector.mjs';
import {backtest} from '../../lib/backtest.mjs';
const r=JSON.parse(fs.readFileSync('research/universe-settings/results.json'));
const ds=JSON.parse(fs.readFileSync('data/universe-search-input.json'));
const diagnostics={};
for(const [symbol,row]of Object.entries(r.symbols)){
 const base=row.candidate;
 const neighbors=[{label:'ATR lower',config:{...base.config,atrMultiplier:base.config.atrMultiplier===.75?.5:base.config.atrMultiplier-.25}},{label:'ATR higher',config:{...base.config,atrMultiplier:base.config.atrMultiplier+.25}},{label:'Width adjacent',config:{...base.config,minSwingBars:base.config.minSwingBars===0?2:base.config.minSwingBars-2}},{label:'HL adjacent',config:{...base.config,minHigherLowPct:base.config.minHigherLowPct===0?.5:base.config.minHigherLowPct-.5}}];
 diagnostics[symbol]=neighbors.map(n=>({label:n.label,config:n.config,periods:Object.fromEntries(Object.entries(r.ranges).map(([period,[startDate,endDate]])=>{const bars=ds[symbol].filter(b=>b.date.slice(0,10)<=endDate);const d=detect(bars,n.config);const x=backtest(bars,d,{...base.execution,startDate,endDate,commissionBps:2,slippageBps:5},n.config.stopBuffer,n.config.minHigherLowPct);return [period,{returnPct:x.stats.totalReturnPct,closed:x.stats.closedTrades,drawdown:x.stats.maxDrawdown}];}))}));
}
fs.writeFileSync('research/universe-settings/neighbors.json',JSON.stringify(diagnostics,null,2));
for(const s of ['COIN','AAPL','MU','SMH'])console.log(JSON.stringify({symbol:s,neighbors:diagnostics[s].map(n=>({change:n.label,returns:Object.values(n.periods).map(p=>p.returnPct)})),trades:r.symbols[s].holdout.trades.map(t=>({entry:t.entryDate,exit:t.exitDate,pnl:t.pnl,open:t.unrealizedPnl,reason:t.exitReason}))}));
