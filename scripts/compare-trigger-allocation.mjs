import {readFileSync,mkdirSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
import {portfolioBacktest} from '../lib/portfolio-engine.mjs';

// Read-only against user exports; writes a separate research report, never the app DB.
const inputs=process.argv.slice(2);
if(!inputs.length)throw Error('Pass complete portfolio-run export paths.');
const rows=[];
for(const input of inputs){
 const run=JSON.parse(readFileSync(input,'utf8'));
 const range={startDate:run.startDate,endDate:run.endDate};
 assert.deepEqual(portfolioBacktest(run.datasets,run.version,range),run.result,'Original frozen run must reproduce exactly.');
 const variants=[
  ['Fixed slots · 3',2,'fixed-slots',3,0,0],
  ['Legacy close equal split · 20',3,'equal-split',20,0,0],
  ['Trigger equal split · 3',4,'equal-split',3,0,0],
  ['Trigger equal split · 20',4,'equal-split',20,0,0],
  ['Trigger equal split · 3 · costs',4,'equal-split',3,2,5],
  ['Trigger equal split · 20 · costs',4,'equal-split',20,2,5]
 ];
 for(const [name,engineVersion,allocationMode,maximumPositions,commissionBps,slippageBps]of variants){
  const definition={...run.version,engineVersion,allocationMode,maximumPositions,execution:{...run.version.execution,commissionBps,slippageBps}};
  const result=portfolioBacktest(run.datasets,definition,range);
  for(const p of result.equity){
   assert.ok(p.cash>=-1e-7,'No borrowed cash');
   assert.ok((p.positionCount??0)<=maximumPositions,'Position capacity');
   assert.ok(Math.abs(p.value-definition.execution.startingCapital-p.realized-p.unrealized)<1e-6,'Equity reconciliation');
  }
  const stats=result.stats;
  rows.push({source:resolve(input),startDate:run.startDate,endDate:run.endDate,name,engineVersion,maximumPositions,commissionBps,slippageBps,stats,averageExposurePct:result.equity.reduce((sum,p)=>sum+p.exposurePct,0)/result.equity.length,maximumHeld:Math.max(0,...result.equity.map(p=>p.positionCount??0))});
 }
}
const out=resolve('research/portfolio-trigger-comparison');mkdirSync(out,{recursive:true});
writeFileSync(resolve(out,'comparison.json'),JSON.stringify({generatedAt:new Date().toISOString(),assumptions:['Same exported candles, strategy and universe within each period.','Trigger equal split uses candle-open rebalance references; same-candle entrants use entry references.','Opening-gap stops precede trigger allocations; non-gap stops follow them.','Costs scenario: 2 bps commission and 5 bps slippage per side.','Comparison variants are research only; saved versions and deployments are unchanged.'],rows},null,2));
const table=['| Period | Variant | Return | Max drawdown | Closed trades |','|---|---|---:|---:|---:|',...rows.map(r=>`| ${r.startDate} → ${r.endDate} | ${r.name} | ${r.stats.totalReturnPct.toFixed(2)}% | ${r.stats.maxDrawdown.toFixed(2)}% | ${r.stats.closedTrades} |`)];
writeFileSync(resolve(out,'comparison.md'),'# Portfolio entry and allocation comparison\n\n'+table.join('\n')+'\n\nOriginal source runs reproduced exactly. These are unoptimized replays using their existing settings and candles. Trigger equal split uses hourly price and event-order approximations; see comparison.json and README.md.\n');
console.log(table.join('\n'));
