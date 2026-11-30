import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {detect} from '../../lib/detector.mjs';
import {backtest,backtestDefaults} from '../../lib/backtest.mjs';
import {instruments} from '../../lib/symbols.mjs';
const db=new DatabaseSync('data/candles.sqlite',{readOnly:true});
const saved=JSON.parse(db.prepare('SELECT settings_json FROM settings_presets ORDER BY name').get().settings_json);
const baseConfig=saved.config,baseExecution={...backtestDefaults,...saved.execution,reentryAtClose:false,overnightAtClose:false};
const symbols=instruments.map(i=>i.symbol);
const ranges={train:['2025-01-01','2025-12-31'],validation:['2026-01-01','2026-06-30'],holdout:['2026-07-01','2026-10-13']};
const candidates=[];
for(const atrMultiplier of [.75,1,1.5,2,2.5,3])for(const minSwingBars of [0,2,4])for(const minHigherLowPct of [0,1,2])for(const stopMode of ['trailing','structure','fixed'])for(const [reentryAtClose,overnightAtClose] of [[false,false],[true,false],[false,true],[true,true]]){
 const config={...baseConfig,atrMultiplier,minSwingBars,minHigherLowPct};
 const execution={...baseExecution,stopMode,reentryAtClose,overnightAtClose};
 candidates.push({id:candidates.length,config,execution});
}
const datasets={},coverage={};
for(const symbol of symbols){const bars=db.prepare('SELECT date_et AS date,open,high,low,close,volume FROM candles WHERE symbol=? AND date_et>=? AND date_et<? ORDER BY date_et').all(symbol,'2025-01-01','2026-10-14').map(b=>({...b}));
 datasets[symbol]=bars;coverage[symbol]={bars:bars.length,first:bars[0]?.date,last:bars.at(-1)?.date,sha256:createHash('sha256').update(JSON.stringify(bars)).digest('hex')};
 if(!bars.some(b=>b.date.startsWith('2025-01'))||!bars.some(b=>b.date.startsWith('2026-10')))throw Error(`${symbol}: incomplete year coverage`);
}
db.close();fs.writeFileSync('data/universe-search-input.json',JSON.stringify(datasets));
const detectionCache=new Map(),statsCache=new Map();
const compact=s=>({returnPct:s.totalReturnPct,realizedPnl:s.realizedPnl,openPnl:s.unrealizedPnl,closed:s.closedTrades,winRate:s.winRate,drawdown:s.maxDrawdown,profitFactor:s.profitFactor,flagged:s.flaggedTrades,skipped:s.skipped});
function evaluate(symbol,candidate,period,stress=false,details=false){
 const key=`${symbol}/${candidate.id}/${period}/${stress}`;
 if(!details&&statsCache.has(key))return statsCache.get(key);
 const [from,to]=ranges[period],bars=datasets[symbol].filter(b=>b.date.slice(0,10)<=to);
 const dk=`${symbol}/${candidate.config.atrMultiplier}/${candidate.config.minSwingBars}/${candidate.config.minHigherLowPct}/${to}`;
 let detection=detectionCache.get(dk);if(!detection){detection=detect(bars,candidate.config);detectionCache.set(dk,detection);}
 const execution={...candidate.execution,startDate:from,endDate:to,...(stress?{commissionBps:2,slippageBps:5}:{})};
 const simulation=backtest(bars,detection,execution,candidate.config.stopBuffer,candidate.config.minHigherLowPct);
 const result=compact(simulation.stats);statsCache.set(key,result);
 return details?{...result,trades:simulation.trades,decisions:simulation.decisions}:result;
}
const complexity=c=>Number(c.execution.reentryAtClose)+Number(c.execution.overnightAtClose);
const trainScore=(s,c)=>s.closed<8?-10000+s.closed:s.returnPct-.75*s.drawdown-.5*complexity(c);
const pairScore=(t,v,c)=>v.closed<3?-10000+v.closed:Math.min(t.returnPct/2,v.returnPct)-.4*Math.max(t.drawdown,v.drawdown)+.1*(t.returnPct/2+v.returnPct)-.5*complexity(c);
const perSymbol={},trainingRows={};
for(const symbol of symbols){
 const rows=candidates.map(c=>({id:c.id,train:evaluate(symbol,c,'train')}));trainingRows[symbol]=rows;
 rows.sort((a,b)=>trainScore(b.train,candidates[b.id])-trainScore(a.train,candidates[a.id]));
 const shortlist=rows.filter(r=>r.train.closed>=8).slice(0,20).map(r=>({...r,validation:evaluate(symbol,candidates[r.id],'validation')}));
 shortlist.sort((a,b)=>pairScore(b.train,b.validation,candidates[b.id])-pairScore(a.train,a.validation,candidates[a.id]));
 const best=shortlist[0];perSymbol[symbol]={candidate:candidates[best.id],train:best.train,validation:best.validation,shortlist};
 console.log(JSON.stringify({symbol,selected:best.id,train:best.train.returnPct,validation:best.validation.returnPct,closed:[best.train.closed,best.validation.closed]}));
 for(const k of detectionCache.keys())if(k.startsWith(symbol+'/'))detectionCache.delete(k);
}
const median=values=>[...values].sort((a,b)=>a-b)[Math.floor(values.length/2)];
const added=symbols.slice(4);
let shared=candidates.map(c=>{const scores=added.map(s=>trainScore(trainingRows[s].find(r=>r.id===c.id).train,c));return {id:c.id,trainScore:median(scores)+.25*Math.min(...scores)};}).sort((a,b)=>b.trainScore-a.trainScore).slice(0,20);
for(const row of shared){const c=candidates[row.id];row.score=median(added.map(s=>pairScore(trainingRows[s].find(r=>r.id===row.id).train,evaluate(s,c,'validation'),c)));}
shared.sort((a,b)=>b.score-a.score);const sharedCandidate=candidates[shared[0].id];
const baseline={id:'baseline',config:baseConfig,execution:baseExecution};
const final={createdAt:new Date().toISOString(),ranges,method:{candidateCount:candidates.length,trainingShortlist:20,minimumClosed:{train:8,validation:3},selection:'Train: return - .75 drawdown. Validation: worst half-year-equivalent return - .4 worst drawdown + .1 sum returns; .5 point penalty per close-entry option. Shared training penalizes worst symbol, validation uses median. Holdout not used to select.',fees:'Primary 0; sensitivity 2bps commission and 5bps slippage per side',fixed:'ATR14, body highs, close confirmation, HH .1%, entry $1.06, stop $.51, regular entries, limit $.25, $1000 account, 100% allocation'},coverage,baseline,sharedCandidate,sharedShortlist:shared,symbols:{}};
for(const symbol of symbols){const c=perSymbol[symbol].candidate;final.symbols[symbol]={...perSymbol[symbol],baseline:Object.fromEntries(Object.keys(ranges).map(p=>[p,evaluate(symbol,baseline,p)])),shared:Object.fromEntries(Object.keys(ranges).map(p=>[p,evaluate(symbol,sharedCandidate,p)])),holdout:evaluate(symbol,c,'holdout',false,true),stress:Object.fromEntries(Object.keys(ranges).map(p=>[p,evaluate(symbol,c,p,true)]))};
 console.log(JSON.stringify({symbol,holdout:final.symbols[symbol].holdout.returnPct,baselineHoldout:final.symbols[symbol].baseline.holdout.returnPct}));}
fs.writeFileSync('research/universe-settings/results.json',JSON.stringify(final,null,2));
fs.writeFileSync('research/universe-settings/candidate-presets.json',JSON.stringify(added.map(symbol=>({name:`${symbol} research candidate — 2025 train`,...perSymbol[symbol].candidate})),null,2));
console.log('DONE');
