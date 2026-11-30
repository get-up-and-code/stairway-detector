# Frozen configuration: untouched 2024 holdout

The user identifies 2024 as untouched during configuration selection. All four exports use exactly the detector and execution settings frozen after the 2025–2026 width-2 investigation. All exported statistics reproduce exactly with the current engine. No parameters were optimized on this holdout. Original replays are retained.

| Symbol | Return | Closed trades | Win rate | Max close-to-close drawdown | Profit factor |
| --- | ---: | ---: | ---: | ---: | ---: |
| AMD | 25.57% | 5 | 60.0% | 13.35% | 5.51 |
| TSLA | 10.72% | 5 | 60.0% | 23.05% | 1.86 |
| NVDA | 6.84% | 6 | 33.3% | 14.86% | 1.43 |
| SPY | 5.63% | 4 | 75.0% | 4.56% | 4.43 |

All positions are closed, so returns contain no unrealized profit. Each simulation starts independently with $1,000 and allocates 100% cash to one position. There are 20 closed trades (11 wins, 9 losses); 10 trades carry assumed extended-hours stop execution flags. Each symbol has 4,023 completed hourly candles, January 2 through December 31, 2024, with no pre-year warmup. Commission and slippage are zero. Results are separate accounts, not a combined portfolio.

The shared configuration is ATR 14 × 1; body peaks; close confirmation; minimum setup swing separation 2 candles; minimum HH step 0.1%; minimum HL step 1%; entry buffer $1.06; stop buffer $0.51; regular entry hours; second-most-recent qualifying HL trailing exit; stop-limit ceiling $0.25. Width filters setup qualification, and the HL percentage also filters trailing lows.

All four positive holdout results support transfer beyond the 2025–2026 selection window, reducing concern about a fit limited to that window. They do not prove absence of overfitting or future profitability: the holdout has only 20 trades, prior configuration search was extensive, and modeled fills and costs remain important. TSLA's 23.05% drawdown exceeds its 10.72% return; NVDA's 14.86% drawdown exceeds its 6.84% return. SPY was positive here but negative in the 2025–2026 continuous replay, so the result is not universal profitability across every symbol and period.

Keep this configuration and its holdout result frozen. The next validation phase should examine execution costs, assumed extended-hours fills, risk sizing, and prospective paper-trade alignment before further signal tuning. Historical runs made after seeing this holdout are additional research, not a fresh untouched test on the same 2024 data. No app code or strategy settings were changed for this analysis.
