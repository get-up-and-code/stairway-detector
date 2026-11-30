import fs from 'node:fs';
import assert from 'node:assert/strict';
import { detect } from '../../lib/detector.mjs';
import { backtest } from '../../lib/backtest.mjs';

const root = new URL('./',import.meta.url);
const previous = JSON.parse(fs.readFileSync(new URL('../2026-baseline/summary.json',root)));
const replays = ['AMD','TSLA','NVDA','SPY'].map(symbol=>JSON.parse(fs.readFileSync(new URL(`${symbol.toLowerCase()}.json`,root),'utf8').replace(/^\uFEFF/,'')));
const results=[];
for(const replay of replays) {
  assert.deepEqual(replay.config,previous.config,`${replay.symbol} detector settings must remain frozen`);
  assert.deepEqual(replay.backtestOptions,previous.execution,`${replay.symbol} execution settings must remain frozen`);
  assert.equal(replay.bars[0].date,'2025-01-02 04:00');
  assert.equal(replay.bars.at(-1).date,'2025-12-31 19:00');
  const simulation=backtest(replay.bars,detect(replay.bars,replay.config),replay.backtestOptions,replay.config.stopBuffer,replay.config.minHigherLowPct);
  assert.deepEqual(simulation.stats,replay.backtest.stats,`${replay.symbol} exported statistics must reproduce`);
  const baseline=previous.results.find(r=>r.symbol===replay.symbol);
  const largestWin=Math.max(0,...simulation.trades.map(t=>t.pnl??0));
  const largestLoss=Math.min(0,...simulation.trades.map(t=>t.pnl??0));
  results.push({symbol:replay.symbol,candles:replay.bars.length,...simulation.stats,return2026:baseline.totalReturnPct,largestWin,largestLoss,otherTradePnl:simulation.stats.realizedPnl-largestWin,tradeDetails:simulation.trades.map(t=>({entry:t.entryDate,exit:t.exitDate,entryPrice:t.entryPrice,initialStop:t.initialStop,exitPrice:t.exitPrice,pnl:t.pnl,returnPct:t.returnPct,rMultiple:t.rMultiple,reason:t.exitReason,flags:t.flags}))});
}
const missingSpy=replays[0].bars.filter(b=>!new Set(replays[3].bars.map(s=>s.date)).has(b.date)).map(b=>b.date);
const summary={period:{from:'2025-01-01',through:'2025-12-31'},warmup:'No pre-year history; same policy as 2026 exports',config:previous.config,execution:previous.execution,missingSpy,results};
fs.writeFileSync(new URL('summary.json',root),JSON.stringify(summary,null,2));
const rows=results.map(r=>`| ${r.symbol} | ${r.totalReturnPct.toFixed(2)}% | ${r.return2026.toFixed(2)}% | ${r.closedTrades} | ${r.winRate.toFixed(1)}% | ${r.maxDrawdown.toFixed(2)}% |`);
fs.writeFileSync(new URL('summary.md',root),`# Frozen settings: 2025 versus 2026\n\nAll four user exports reproduce exactly with the current engine. Detector and execution settings match the saved 2026 baseline exactly. Both periods start without pre-year warmup; 2025 covers the full year, while 2026 ends October 13. Returns are not annualized.\n\n| Symbol | 2025 return | 2026 return through Oct 13 | 2025 closed trades | 2025 win rate | 2025 max drawdown |\n| --- | ---: | ---: | ---: | ---: | ---: |\n${rows.join('\n')}\n\nEach account starts independently at $1,000 with 100% cash allocation; all positions are closed. Fees and slippage remain zero. Sixteen closed trades in 2025 comprise seven wins and nine losses; the two exports together contain 29 trades. This does not establish a generally profitable setting across symbols and years: AMD and NVDA are positive in both periods, TSLA and SPY are negative in 2025.\n\nTSLA's March 25 trade exits April 7 at 04:00 on a gap through the stop and loses $237.98, driving most of its annual loss. AMD's biggest winner contributes $383.87 against $379.08 total net profit; the other actual trade PnLs sum to -$4.79. NVDA's biggest winner contributes $230.51 against $115.72 net; its other actual trade PnLs sum to -$114.79. These sums describe concentration in the exported outcomes, not a counterfactual rerun without those trades.\n\nThirteen of the sixteen 2025 trades have execution flags for assumed extended-hours stop fills. Before retuning, manually audit the large TSLA gap loss and major AMD/NVDA winners, and test costs. Cash allocation gives trades different risk percentages; a future risk-sizing comparison should preserve this baseline. The hourly session-boundary limitation and stop-limit gap assumptions remain unchanged.\n\nAMD, TSLA and NVDA contain 3,991 candles; SPY contains 3,990. SPY lacks ${missingSpy.join(', ') || 'no common-stock timestamp'} compared with AMD. A cross-symbol timestamp difference alone does not prove a missing provider bar; it is recorded for data review. Original replays and summary.json preserve all statistics, configuration, trade details and source data. No settings were tuned or application logic changed for this comparison.\n`);
console.log(JSON.stringify({verified:true,missingSpy,tslaGap:results.find(r=>r.symbol==='TSLA').tradeDetails[0],results:results.map(({symbol,totalReturnPct,closedTrades,maxDrawdown})=>({symbol,totalReturnPct,closedTrades,maxDrawdown}))},null,2));
