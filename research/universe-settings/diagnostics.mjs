import fs from 'node:fs';
import {detect} from '../../lib/detector.mjs';
import {backtest} from '../../lib/backtest.mjs';
const r=JSON.parse(fs.readFileSync('research/universe-settings/results.json')),ds=JSON.parse(fs.readFileSync('data/universe-search-input.json'));
function run(symbol,c,from,to,stress=false){const bars=ds[symbol].filter(b=>b.date.slice(0,10)<=to);const s=backtest(bars,detect(bars,c.config),{...c.execution,startDate:from,endDate:to,...(stress?{commissionBps:2,slippageBps:5}:{})},c.config.stopBuffer,c.config.minHigherLowPct).stats;return {returnPct:s.totalReturnPct,drawdown:s.maxDrawdown,closed:s.closedTrades,winRate:s.winRate,realizedPnl:s.realizedPnl,openPnl:s.unrealizedPnl,skipped:s.skipped};}
const continuous={};for(const symbol of Object.keys(r.symbols)){const c=r.symbols[symbol].candidate;continuous[symbol]={baseline:run(symbol,r.baseline,'2025-01-01','2026-10-13'),candidate:run(symbol,c,'2025-01-01','2026-10-13'),stressed:run(symbol,c,'2025-01-01','2026-10-13',true)};}
const b=r.baseline;
const cases={baseline:b,exitOnly:{...b,execution:{...b.execution,stopMode:'structure'}},filtersOnly:{...b,config:{...b.config,minSwingBars:0,minHigherLowPct:0}},combined:r.symbols.COIN.candidate};
const coinAblation=Object.fromEntries(Object.entries(cases).map(([name,c])=>[name,Object.fromEntries(Object.entries(r.ranges).map(([p,[from,to]])=>[p,run('COIN',c,from,to)]))]));
fs.writeFileSync('research/universe-settings/diagnostics.json',JSON.stringify({continuous,coinAblation},null,2));console.log(JSON.stringify({coinAblation,continuous:continuous.COIN},null,2));
