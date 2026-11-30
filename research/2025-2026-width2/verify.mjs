import fs from 'node:fs';
import assert from 'node:assert/strict';
import { detect } from '../../lib/detector.mjs';
import { backtest } from '../../lib/backtest.mjs';
const root=new URL('./',import.meta.url);
const results=[];
let settings,execution;
for(const symbol of ['AMD','TSLA','NVDA','SPY']) {
  const r=JSON.parse(fs.readFileSync(new URL(`${symbol.toLowerCase()}.json`,root),'utf8').replace(/^\uFEFF/,''));
  settings??=r.config; execution??=r.backtestOptions;
  assert.deepEqual(r.config,settings);assert.deepEqual(r.backtestOptions,execution);
  const detection=detect(r.bars,r.config);
  const actual=backtest(r.bars,detection,r.backtestOptions,r.config.stopBuffer,r.config.minHigherLowPct);
  assert.deepEqual(actual.stats,r.backtest.stats);
  const unfiltered=detect(r.bars,{...r.config,minSwingBars:0});
  const off=backtest(r.bars,unfiltered,r.backtestOptions,r.config.stopBuffer,r.config.minHigherLowPct);
  const removed=off.trades.filter(t=>!actual.trades.some(a=>a.entryDate===t.entryDate&&a.entryPrice===t.entryPrice));
  results.push({symbol,first:r.bars[0].date,last:r.bars.at(-1).date,candles:r.bars.length,stats:actual.stats,offStats:off.stats,removedOffTrades:removed.map(t=>({entry:t.entryDate,exit:t.exitDate,pnl:t.pnl,reason:t.exitReason})),trades:actual.trades.map(t=>({entry:t.entryDate,exit:t.exitDate,pnl:t.pnl,returnPct:t.returnPct,reason:t.exitReason,flags:t.flags}))});
}
fs.writeFileSync(new URL('summary.json',root),JSON.stringify({settings,execution,results},null,2));
const rows=results.map(r=>`| ${r.symbol} | ${r.stats.totalReturnPct.toFixed(2)}% | ${r.stats.closedTrades} | ${r.stats.winRate.toFixed(1)}% | ${r.stats.maxDrawdown.toFixed(2)}% | ${r.offStats.totalReturnPct.toFixed(2)}% |`);
fs.writeFileSync(new URL('summary.md',root),`# Continuous January 2025–October 2026 replay: two-candle width\n\nAll four exports reproduce exactly with the current detector/backtest engine and use identical settings. Data starts January 2, 2025 at 04:00 and ends October 13, 2026 at 19:00 ET. This is not data through October 14. Original exports are retained.\n\n| Symbol | Width 2 return | Closed trades | Win rate | Max drawdown | Width Off, same continuous history |\n| --- | ---: | ---: | ---: | ---: | ---: |\n${rows.join('\n')}\n\nAll positions are closed, accounts start independently at $1,000, and each trade uses 100% available cash. Fees/slippage remain zero. There are 25 trades total; 16 carry assumed extended-hours stop execution flags. AMD, TSLA and NVDA are positive; SPY is negative with two losing trades. These are not a shared portfolio or annualized returns.\n\nSettings: ATR 14 × 1; body peaks; close confirmation; width 2 candles on each of L0→H1→HL1→H2; minimum HH step 0.1%; minimum HL step 1%; entry buffer $1.06; stop buffer $0.51; regular entry hours; second-most-recent HL trailing exit; limit ceiling $0.25. The stored percentage reversal is 1 instead of the earlier 2, but is inactive in ATR mode. Width filters candidate setups only, leaving raw zigzag and trailing lows unchanged.\n\nThe Off column is rerun on exactly the same continuous source history, isolating width instead of conflating it with annual restart differences. The 2026 portion now inherits 2025 swing state and ongoing account equity; separate annual runs previously reset both initial history and cash. A removed trade is identified by entry timestamp and entry price. Subsequent entries, fills and position sizes can change when an earlier position is removed; differences are not simply the sum of deleted PnLs. Detailed Off statistics and removed trades are in summary.json.\n\nThis is an in-sample refinement made after examining 2025 outcomes. Preserve this configuration and use a further untouched period for the next evaluation. Before further tuning, audit large winners and gap losses and compare execution costs. No application settings or logic were changed for this analysis.\n`);
console.log(JSON.stringify(results.map(r=>({symbol:r.symbol,return:r.stats.totalReturnPct,offReturn:r.offStats.totalReturnPct,closed:r.stats.closedTrades,removed:r.removedOffTrades})),null,2));
