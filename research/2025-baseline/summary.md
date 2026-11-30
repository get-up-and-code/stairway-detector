# Frozen settings: 2025 versus 2026

All four user exports reproduce exactly with the current engine. Detector and execution settings match the saved 2026 baseline exactly. Both periods start without pre-year warmup; 2025 covers the full year, while 2026 ends October 13. Returns are not annualized.

| Symbol | 2025 return | 2026 return through Oct 13 | 2025 closed trades | 2025 win rate | 2025 max drawdown |
| --- | ---: | ---: | ---: | ---: | ---: |
| AMD | 37.91% | 120.72% | 4 | 50.0% | 11.68% |
| TSLA | -16.45% | 20.00% | 4 | 50.0% | 28.75% |
| NVDA | 11.57% | 10.21% | 7 | 42.9% | 10.91% |
| SPY | -1.49% | 12.81% | 1 | 0.0% | 2.55% |

Each account starts independently at $1,000 with 100% cash allocation; all positions are closed. Fees and slippage remain zero. Sixteen closed trades in 2025 comprise seven wins and nine losses; the two exports together contain 29 trades. This does not establish a generally profitable setting across symbols and years: AMD and NVDA are positive in both periods, TSLA and SPY are negative in 2025.

TSLA's March 25 trade exits April 7 at 04:00 on a gap through the stop and loses $237.98, driving most of its annual loss. AMD's biggest winner contributes $383.87 against $379.08 total net profit; the other actual trade PnLs sum to -$4.79. NVDA's biggest winner contributes $230.51 against $115.72 net; its other actual trade PnLs sum to -$114.79. These sums describe concentration in the exported outcomes, not a counterfactual rerun without those trades.

Thirteen of the sixteen 2025 trades have execution flags for assumed extended-hours stop fills. Before retuning, manually audit the large TSLA gap loss and major AMD/NVDA winners, and test costs. Cash allocation gives trades different risk percentages; a future risk-sizing comparison should preserve this baseline. The hourly session-boundary limitation and stop-limit gap assumptions remain unchanged.

AMD, TSLA and NVDA contain 3,991 candles; SPY contains 3,990. SPY lacks 2025-12-09 19:00 compared with AMD. A cross-symbol timestamp difference alone does not prove a missing provider bar; it is recorded for data review. Original replays and summary.json preserve all statistics, configuration, trade details and source data. No settings were tuned or application logic changed for this comparison.
