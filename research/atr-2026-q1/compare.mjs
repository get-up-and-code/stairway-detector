import fs from 'node:fs';
import assert from 'node:assert/strict';
import { detect } from '../../lib/detector.mjs';
import { backtest } from '../../lib/backtest.mjs';

const root = new URL('./', import.meta.url);
const symbols = ['AMD', 'TSLA', 'NVDA', 'SPY'];
const data = Object.fromEntries(symbols.map(symbol => [symbol, JSON.parse(fs.readFileSync(new URL(`${symbol.toLowerCase()}.json`, root), 'utf8').replace(/^\uFEFF/, '')).bars]));
const original = JSON.parse(fs.readFileSync(new URL('tsla.json', root), 'utf8').replace(/^\uFEFF/, ''));
const detector = {...original.config, reversalMode:'atr'};
const execution = {...original.backtestOptions};
assert.deepEqual(backtest(data.TSLA,detect(data.TSLA,original.config),execution,detector.stopBuffer,detector.minHigherLowPct).stats,original.backtest.stats,'Local engine must reproduce the actual browser export');
for(const symbol of symbols) assert.deepEqual(data[symbol].map(b=>b.date),data.TSLA.map(b=>b.date),`${symbol} must cover the same candles`);
const periods = [5,10,14,20,28,50,100,200];
const multipliers = [0.5,1,1.5,2,2.5,3,4,5,6,8,10];
const round = n => n == null ? null : Math.round(n*10000)/10000;
function run(symbol, config, options) {
  const detection = detect(data[symbol],config);
  const simulation = backtest(data[symbol],detection,options,config.stopBuffer,config.minHigherLowPct);
  const stats = simulation.stats;
  return {symbol,returnPct:round(stats.totalReturnPct),closedPnl:round(stats.realizedPnl),openPnl:round(stats.unrealizedPnl),closed:stats.closedTrades,wins:stats.wins,losses:stats.losses,winRate:round(stats.winRate),drawdown:round(stats.maxDrawdown),profitFactor:round(stats.profitFactor),setups:detection.setups.length,skipped:stats.skipped,flagged:stats.flaggedTrades,trades:simulation.trades.map(t=>({entry:t.entryDate,exit:t.exitDate??null,entryPrice:t.entryPrice,exitPrice:t.exitPrice??null,pnl:round(t.pnl??t.unrealizedPnl),reason:t.exitReason??'Open',flags:t.flags}))};
}
const rows = [];
for(const peakSource of ['body','wick']) for(const reversalConfirmation of ['wick','close']) for(const atrPeriod of periods) for(const atrMultiplier of multipliers) for(const stopMode of ['trailing','structure','fixed']) {
  const config={...detector,peakSource,reversalConfirmation,atrPeriod,atrMultiplier};
  const results=symbols.map(symbol=>run(symbol,config,{...execution,stopMode}));
  const core=results.slice(0,3);
  rows.push({peakSource,reversalConfirmation,atrPeriod,atrMultiplier,stopMode,minimumReturn:Math.min(...core.map(r=>r.returnPct)),meanReturn:round(core.reduce((n,r)=>n+r.returnPct,0)/3),minimumClosed:Math.min(...core.map(r=>r.closed)),results});
}
rows.sort((a,b)=>b.minimumReturn-a.minimumReturn||b.meanReturn-a.meanReturn);
const baseline=symbols.map(symbol=>run(symbol,{...detector,reversalMode:'percent',reversal:symbol==='TSLA'?3:1.5},{...execution,stopMode:symbol==='NVDA'?'structure':'trailing'}));
const compact = row => ({peakSource:row.peakSource,confirmation:row.reversalConfirmation,period:row.atrPeriod,multiplier:row.atrMultiplier,exit:row.stopMode,min:row.minimumReturn,mean:row.meanReturn,results:row.results.map(({symbol,returnPct,closed,wins,losses,openPnl,drawdown})=>({symbol,returnPct,closed,wins,losses,openPnl,drawdown}))});
const shortlist=rows.filter(r=>r.minimumClosed>=1).slice(0,12);
const manualCandidate=rows.find(r=>r.peakSource==='body'&&r.reversalConfirmation==='wick'&&r.atrPeriod===14&&r.atrMultiplier===1.5&&r.stopMode==='structure');
if(!shortlist.includes(manualCandidate)) shortlist.push(manualCandidate);
const stressed=shortlist.map(row=>({...compact(row),stress:symbols.map(symbol=>run(symbol,{...detector,peakSource:row.peakSource,reversalConfirmation:row.reversalConfirmation,atrPeriod:row.atrPeriod,atrMultiplier:row.atrMultiplier},{...execution,stopMode:row.stopMode,commissionBps:2,slippageBps:5}))}));
const output={period:'2026-01-01 to 2026-03-30',detector,execution,periods,multipliers,configurations:rows.length,baseline,rows,stressed};
fs.writeFileSync(new URL('results.json',root),JSON.stringify(output,null,2));
console.log(JSON.stringify({configurations:rows.length,positiveAll:rows.filter(r=>r.minimumReturn>0).length,baseline:baseline.map(({symbol,returnPct,closed,wins,losses,drawdown})=>({symbol,returnPct,closed,wins,losses,drawdown})),top:rows.slice(0,12).map(compact),stress:stressed.slice(0,5).map(r=>({period:r.period,multiplier:r.multiplier,exit:r.exit,stress:r.stress.map(({symbol,returnPct,closed})=>({symbol,returnPct,closed}))}))},null,2));
