import fs from 'node:fs';
import assert from 'node:assert/strict';
import { detect } from '../../lib/detector.mjs';
import { backtest } from '../../lib/backtest.mjs';

const root = new URL('./', import.meta.url);
const replays = ['AMD','TSLA','NVDA','SPY'].map(symbol => JSON.parse(fs.readFileSync(new URL(`${symbol.toLowerCase()}.json`, root), 'utf8').replace(/^\uFEFF/, '')));
for (const replay of replays) {
  assert.deepEqual(replay.config, replays[0].config);
  assert.deepEqual(replay.backtestOptions, replays[0].backtestOptions);
  assert.deepEqual(replay.bars.map(b=>b.date),replays[0].bars.map(b=>b.date));
  const detection = detect(replay.bars,replay.config);
  const simulation = backtest(replay.bars,detection,replay.backtestOptions,replay.config.stopBuffer,replay.config.minHigherLowPct);
  assert.deepEqual(simulation.stats,replay.backtest.stats,`${replay.symbol} statistics must reproduce`);
}
const summary = {requestedPeriod:{from:'2026-01-01',through:'2026-10-13'},firstCandle:replays[0].bars[0].date,lastCandle:replays[0].bars.at(-1).date,config:replays[0].config,execution:replays[0].backtestOptions,results:replays.map(r=>({symbol:r.symbol,candles:r.bars.length,...r.backtest.stats}))};
fs.writeFileSync(new URL('summary.json',root),JSON.stringify(summary,null,2));
const money = n=>`$${n.toFixed(2)}`;
const rows = summary.results.map(r=>`| ${r.symbol} | ${r.totalReturnPct.toFixed(2)}% | ${money(r.realizedPnl)} | ${r.closedTrades} | ${r.wins} / ${r.losses} | ${r.maxDrawdown.toFixed(2)}% | ${r.flaggedTrades} |`);
fs.writeFileSync(new URL('summary.md',root),`# Frozen 2026 comparison baseline\n\nUser-supplied replay exports for January 1–October 13, 2026. All symbols have ${replays[0].bars.length} candles, ${summary.firstCandle} through ${summary.lastCandle} ET. Detector and execution settings are identical; current code exactly reproduces every exported statistic. Original exports are retained alongside this summary.\n\n| Symbol | Return | Closed PnL | Closed trades | Wins / losses | Max drawdown | Flagged trades |\n| --- | ---: | ---: | ---: | --- | ---: | ---: |\n${rows.join('\n')}\n\nEach simulation starts with $1,000 and allocates 100% of available cash to one position. Accounts are independent; results are not a combined portfolio. All positions are closed, so no return comes from unrealized PnL. Commission and slippage are zero. Drawdown is measured at candle closes; flagged trades retain the export's execution assumptions. Thirteen closed trades total (10 wins, 3 losses) remain a small sample.\n\n## Frozen settings\n\nATR reversal, lookback 14 hourly candles, multiplier 1; body peaks; close confirmation; minimum separation 0 candles; HH step 0.1%; HL step 1%; entry buffer $1.06; stop buffer $0.51. Regular entry hours; trailing exit under second-most-recent qualifying confirmed higher low; stop-limit ceiling $0.25 above trigger. Blank evaluation dates use all loaded history. The stored percentage reversal value of 2 is inactive in ATR mode. The 1% HL filter also applies to trailing-stop advancement.\n\n## Next comparison\n\nUse the same settings for 2025 before adjusting anything. If loading late-2024 warmup, restrict evaluation to January 1–December 31, 2025. Note that these 2026 exports start January 2 without pre-year warmup; initial swing/ATR state therefore differs from a warmed run. Record the distinction, or later rerun 2026 with the same warmup policy while retaining this original baseline. Compare trade count, PnL, drawdown, execution flags and manual setup alignment; then check fees and slippage separately.\n`);
console.log('All four exports reproduce exactly; baseline saved.');
