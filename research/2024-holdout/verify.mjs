import fs from 'node:fs';
import assert from 'node:assert/strict';
import { detect } from '../../lib/detector.mjs';
import { backtest } from '../../lib/backtest.mjs';

const root=new URL('./',import.meta.url);
const frozen=JSON.parse(fs.readFileSync(new URL('../2025-2026-width2/summary.json',root)));
const results=[];
for(const symbol of ['AMD','TSLA','NVDA','SPY']) {
  const replay=JSON.parse(fs.readFileSync(new URL(`${symbol.toLowerCase()}.json`,root),'utf8').replace(/^\uFEFF/,''));
  assert.deepEqual(replay.config,frozen.settings,`${symbol} must use the frozen detector settings`);
  assert.deepEqual(replay.backtestOptions,frozen.execution,`${symbol} must use the frozen execution settings`);
  assert.equal(replay.bars[0].date,'2024-01-02 04:00');
  assert.equal(replay.bars.at(-1).date,'2024-12-31 19:00');
  const simulation=backtest(replay.bars,detect(replay.bars,replay.config),replay.backtestOptions,replay.config.stopBuffer,replay.config.minHigherLowPct);
  assert.deepEqual(simulation.stats,replay.backtest.stats,`${symbol} exported results must reproduce`);
  results.push({symbol,candles:replay.bars.length,...simulation.stats,trades:simulation.trades.map(t=>({entry:t.entryDate,exit:t.exitDate,pnl:t.pnl,returnPct:t.returnPct,reason:t.exitReason,flags:t.flags}))});
}
const summary={period:{from:'2024-01-01',through:'2024-12-31'},warmup:'No pre-year candles',settings:frozen.settings,execution:frozen.execution,results};
fs.writeFileSync(new URL('summary.json',root),JSON.stringify(summary,null,2));
const rows=results.map(r=>`| ${r.symbol} | ${r.totalReturnPct.toFixed(2)}% | ${r.closedTrades} | ${r.winRate.toFixed(1)}% | ${r.maxDrawdown.toFixed(2)}% | ${r.profitFactor.toFixed(2)} |`);
fs.writeFileSync(new URL('summary.md',root),`# Frozen configuration: untouched 2024 holdout\n\nThe user identifies 2024 as untouched during configuration selection. All four exports use exactly the detector and execution settings frozen after the 2025–2026 width-2 investigation. All exported statistics reproduce exactly with the current engine. No parameters were optimized on this holdout. Original replays are retained.\n\n| Symbol | Return | Closed trades | Win rate | Max close-to-close drawdown | Profit factor |\n| --- | ---: | ---: | ---: | ---: | ---: |\n${rows.join('\n')}\n\nAll positions are closed, so returns contain no unrealized profit. Each simulation starts independently with $1,000 and allocates 100% cash to one position. There are 20 closed trades (11 wins, 9 losses); 10 trades carry assumed extended-hours stop execution flags. Each symbol has 4,023 completed hourly candles, January 2 through December 31, 2024, with no pre-year warmup. Commission and slippage are zero. Results are separate accounts, not a combined portfolio.\n\nThe shared configuration is ATR 14 × 1; body peaks; close confirmation; minimum setup swing separation 2 candles; minimum HH step 0.1%; minimum HL step 1%; entry buffer $1.06; stop buffer $0.51; regular entry hours; second-most-recent qualifying HL trailing exit; stop-limit ceiling $0.25. Width filters setup qualification, and the HL percentage also filters trailing lows.\n\nAll four positive holdout results support transfer beyond the 2025–2026 selection window, reducing concern about a fit limited to that window. They do not prove absence of overfitting or future profitability: the holdout has only 20 trades, prior configuration search was extensive, and modeled fills and costs remain important. TSLA's 23.05% drawdown exceeds its 10.72% return; NVDA's 14.86% drawdown exceeds its 6.84% return. SPY was positive here but negative in the 2025–2026 continuous replay, so the result is not universal profitability across every symbol and period.\n\nKeep this configuration and its holdout result frozen. The next validation phase should examine execution costs, assumed extended-hours fills, risk sizing, and prospective paper-trade alignment before further signal tuning. Historical runs made after seeing this holdout are additional research, not a fresh untouched test on the same 2024 data. No app code or strategy settings were changed for this analysis.\n`);
console.log('All four holdout exports match the frozen settings and reproduce exactly.');
