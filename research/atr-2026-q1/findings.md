# Shared ATR investigation: January 1–March 30, 2026

## Candidate to freeze for the next test

Use the same settings on AMD, TSLA and NVDA:

| Setting | Value |
| --- | --- |
| Reversal mode | ATR |
| Lookback | 14 hourly candles |
| Multiplier | 1× |
| High peak source | Candle body |
| Reversal confirmation | Candle close |
| Entry buffer | $1.06 |
| Stop buffer | $0.51 |
| Exit mode | Trailing: second-most-recent confirmed HL |
| Minimum swing separation / HH / HL step | 0 / 0 / 0 |
| Entry hours | Regular |
| Limit above trigger | $0.25 |
| Starting cash / cash allocation | $1,000 / 100% per independent symbol simulation |
| Baseline commission / slippage | 0 / 0 |
| Backtest date fields | Blank: entire loaded period |

**This changes confirmation from wick touch to candle close.** It is a separate research candidate, not a replacement for the configurations calibrated against the earlier manual trades. ATR uses full OHLC true ranges even when body peaks are selected. It includes all loaded sessions and gaps, uses Wilder smoothing, and locks the dollar distance during each leg.

## Results

| Symbol | Account return | Closed trades | Wins / losses | Max close-to-close drawdown | Return with cost stress |
| --- | ---: | ---: | --- | ---: | ---: |
| AMD | +1.05% | 1 | 1 / 0 | 5.16% | +0.91% |
| TSLA | +0.93% | 2 | 1 / 1 | 3.91% | +0.65% |
| NVDA | +2.69% | 2 | 1 / 1 | 5.97% | +2.40% |
| SPY, optional | -1.09% | 1 | 0 / 1 | 1.09% | No fills |

All baseline positions are closed, so these returns contain no unrealized profit. These are separate $1,000 accounts, not a combined portfolio. Cost stress uses 2 bps commission and 5 bps slippage per side, with the original $0.25 stop-limit ceiling unchanged. Core stock trade counts remain unchanged under this stress. SPY loses its only fill because entry slippage exceeds that ceiling; its zero stress return is not improved trade performance.

Lookbacks 14, 20 and 28 at multiplier 1 with body peaks, close confirmation and trailing exits produce the same AMD/TSLA/NVDA trades and returns. SPY differs. This gives some lookback stability. However, multipliers 0.5 and 1.5 at lookback 14 perform worse across the stock group, so multiplier robustness is not established.

The numerically strongest minimum-return candidate is lookback 5, multiplier 1, body peaks, close confirmation, structure-break exit: AMD +4.94%, TSLA +0.97%, NVDA +1.77%, also only five closed trades total. Cost-stressed returns remain positive (+4.79%, +0.69%, +1.49%). It lacks the same lookback plateau as the 14/20/28 trailing candidate, so it was not chosen as the main next-period candidate.

## Scope and limitations

The initial sweep held the manually calibrated body/wick-touch settings fixed and tested 8 lookbacks × 11 multipliers × 3 exit modes: 264 configurations. None was profitable on all three core stocks. Keeping each stock's earlier exit preference (AMD/TSLA trailing, NVDA structure) did not produce a positive result on all three either.

A second sweep added wick/body peak sources and wick/close confirmation, for 1,056 total configurations, evaluated independently on all four symbols. Five configurations are positive on AMD, TSLA and NVDA; all use body peaks and close confirmation. Three are the identical-trade 14/20/28 lookback family above. Counts refer to configurations, not independent successful strategies. Ranking compares the worst of the three stock returns, with mean return as a tie-break; no-trade results were excluded when choosing an active candidate. Buffers, width/height filters, entry session, sizing, limit ceiling and date range were not tuned.

Only five closed stock trades support the chosen candidate. Searching many configurations can select a chance fit. The modest returns, drawdowns larger than total returns, and sensitivity to multiplier mean this is an exploratory hypothesis rather than a validated profitable strategy. Do not retune it on the next period before recording the result.

The simulation consumes triggers outside regular entry hours. Its 09:00–10:00 hourly candle is classified as extended even though it straddles the 09:30 open. At the chosen settings, AMD skips four triggers for entry-hour reasons, including January 29 and March 11 at 09:00. Finer candles are needed to resolve those market-open touches. Three of the five selected stock trades have an extended-hours exit assumption. All stops execute in every session; gap stops use the worse open. Cash allocation is not constant risk per trade. No take-profit or delayed stop-limit retracement fill is modeled.

The full loaded interval has 960 completed candles per symbol, January 2 at 04:00 through March 30 at 19:00 ET. No pre-January warmup was added because the investigation preserves the user's current loaded history. A 200-candle lookback suppresses roughly the first 12.5 full extended-hours sessions during warmup; this can change results independently of its smoothing. Keep a consistent earlier warmup history when comparing future runs, and distinguish loaded history from the backtest evaluation dates.

## Provenance and reproduction

The user's existing Chrome Stairway tab was inspected at localhost:3000. It showed TSLA, ATR 200 × 0.5, body peaks, wick-touch confirmation, trailing exits, January 1–March 30 loaded, 960/960 replay candles, and -10.26% return. Its Export replay action produced the saved tsla.json. The local engine exactly reproduces the export's full statistics. AMD/NVDA/SPY candles were retrieved through the existing app's /api/bars endpoint for the same dates; all timestamp lists match TSLA exactly.

Chrome disconnected after the export and could not be reattached. Candidate results therefore come from the same local detector/backtest engine on saved app data, **not a completed browser verification of the final settings**. The app's original settings were not changed to the candidate. No production detector or UI code was changed for this investigation.

Run compare.mjs with Node 22.13 or later from the project root, then diagnostics.mjs. results.json stores every combination and cost checks; diagnostics.json stores the chosen candidate's actual trades and skipped decisions. The four symbol JSON files preserve the source candles. A fresh data pull is not needed to reproduce these results.

For the next test, freeze the candidate above, choose a distinct period, and compare manually identified setups, extra/missed trades, entry/exit timing, closed returns and drawdowns. Retain the original manually calibrated settings separately. A candidate should match the intended structure as well as produce acceptable results; profit alone is insufficient evidence.
