# Continuous January 2025–October 2026 replay: two-candle width

All four exports reproduce exactly with the current detector/backtest engine and use identical settings. Data starts January 2, 2025 at 04:00 and ends October 13, 2026 at 19:00 ET. This is not data through October 14. Original exports are retained.

| Symbol | Width 2 return | Closed trades | Win rate | Max drawdown | Width Off, same continuous history |
| --- | ---: | ---: | ---: | ---: | ---: |
| AMD | 157.28% | 7 | 57.1% | 11.61% | 204.39% |
| TSLA | 24.66% | 5 | 80.0% | 12.71% | 0.27% |
| NVDA | 12.38% | 11 | 45.5% | 10.91% | 22.97% |
| SPY | -3.14% | 2 | 0.0% | 4.18% | 11.13% |

All positions are closed, accounts start independently at $1,000, and each trade uses 100% available cash. Fees/slippage remain zero. There are 25 trades total; 16 carry assumed extended-hours stop execution flags. AMD, TSLA and NVDA are positive; SPY is negative with two losing trades. These are not a shared portfolio or annualized returns.

Settings: ATR 14 × 1; body peaks; close confirmation; width 2 candles on each of L0→H1→HL1→H2; minimum HH step 0.1%; minimum HL step 1%; entry buffer $1.06; stop buffer $0.51; regular entry hours; second-most-recent HL trailing exit; limit ceiling $0.25. The stored percentage reversal is 1 instead of the earlier 2, but is inactive in ATR mode. Width filters candidate setups only, leaving raw zigzag and trailing lows unchanged.

The Off column is rerun on exactly the same continuous source history, isolating width instead of conflating it with annual restart differences. The 2026 portion now inherits 2025 swing state and ongoing account equity; separate annual runs previously reset both initial history and cash. A removed trade is identified by entry timestamp and entry price. Subsequent entries, fills and position sizes can change when an earlier position is removed; differences are not simply the sum of deleted PnLs. Detailed Off statistics and removed trades are in summary.json.

This is an in-sample refinement made after examining 2025 outcomes. Preserve this configuration and use a further untouched period for the next evaluation. Before further tuning, audit large winners and gap losses and compare execution costs. No application settings or logic were changed for this analysis.
