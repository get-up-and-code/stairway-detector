# Frozen 2026 comparison baseline

User-supplied replay exports for January 1–October 13, 2026. All symbols have 3136 candles, 2026-01-02 04:00 through 2026-10-13 19:00 ET. Detector and execution settings are identical; current code exactly reproduces every exported statistic. Original exports are retained alongside this summary.

| Symbol | Return | Closed PnL | Closed trades | Wins / losses | Max drawdown | Flagged trades |
| --- | ---: | ---: | ---: | --- | ---: | ---: |
| AMD | 120.72% | $1207.23 | 5 | 4 / 1 | 10.59% | 1 |
| TSLA | 20.00% | $200.03 | 3 | 3 / 0 | 10.00% | 3 |
| NVDA | 10.21% | $102.15 | 4 | 2 / 2 | 7.55% | 2 |
| SPY | 12.81% | $128.11 | 1 | 1 / 0 | 2.19% | 0 |

Each simulation starts with $1,000 and allocates 100% of available cash to one position. Accounts are independent; results are not a combined portfolio. All positions are closed, so no return comes from unrealized PnL. Commission and slippage are zero. Drawdown is measured at candle closes; flagged trades retain the export's execution assumptions. Thirteen closed trades total (10 wins, 3 losses) remain a small sample.

## Frozen settings

ATR reversal, lookback 14 hourly candles, multiplier 1; body peaks; close confirmation; minimum separation 0 candles; HH step 0.1%; HL step 1%; entry buffer $1.06; stop buffer $0.51. Regular entry hours; trailing exit under second-most-recent qualifying confirmed higher low; stop-limit ceiling $0.25 above trigger. Blank evaluation dates use all loaded history. The stored percentage reversal value of 2 is inactive in ATR mode. The 1% HL filter also applies to trailing-stop advancement.

## Next comparison

Use the same settings for 2025 before adjusting anything. If loading late-2024 warmup, restrict evaluation to January 1–December 31, 2025. Note that these 2026 exports start January 2 without pre-year warmup; initial swing/ATR state therefore differs from a warmed run. Record the distinction, or later rerun 2026 with the same warmup policy while retaining this original baseline. Compare trade count, PnL, drawdown, execution flags and manual setup alignment; then check fees and slippage separately.
