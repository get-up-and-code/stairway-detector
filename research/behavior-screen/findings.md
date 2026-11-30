# Behavior screen and new candidates — October 14, 2026

Added a Behavior tab and expanded the research pool from 18 to 34 symbols. The new pool was specified before inspecting its behavior rankings; no Stairway backtest PnL was used to select these candidates. The pool itself is discretionary and influenced by prior research, so this remains exploratory.

Information cutoff: **October 13, 2026**, using the preceding 60 observed sessions. New symbols with a positive return, median daily dollar-volume proxy ≥ $100 million and top-third efficiency among all positive/liquid peers qualify. Volatility and gaps are diagnostic only. This is a proposed screening policy, not validated strategy eligibility.

## New qualifying candidates

| Symbol | Median daily $ volume proxy | 60-session return | Trend efficiency | Median daily ATR / price | Median gap / ATR |
|---|---:|---:|---:|---:|---:|
| XOM | $1.36B | +17.21% | 23.12% | 2.49% | 0.11× |
| DELL | $2.56B | +49.31% | 20.43% | 6.69% | 0.10× |
| CRWD | $1.39B | +30.02% | 15.83% | 5.31% | 0.04× |

**XOM** provides a lower-volatility comparison outside the technology-heavy examples. **DELL** and **CRWD** offer stronger recent upward movement with higher relative volatility. These are inferences from the cached measurements, not claims of profitable Stairway results. Keep the existing ATR preset fixed when testing them.

Do not interpret the 60-session price returns above as strategy returns. No historical Stairway outcome was used to select the three. The latest snapshot has no subsequent observations yet; its outcome column stays pending.

## Full pool and controls

New research symbols: TSM, ARM, ASML, AMAT, LRCX, KLAC, QCOM, INTC, DELL, ANET, CRWD, UBER, GE, CAT, JPM, XOM. All are available in the research dropdown and remain disabled by default in Forward. Neither presets nor the active Forward revision were changed.

All qualifying symbols, including existing controls: MSFT, PLTR, XOM, DELL, CRWD, META, SPY, QQQ.

ANET and TSM are positive but do not reach the top-third efficiency cutoff. Other new candidates are retained in the table, including those with negative trailing returns. Failed candidates are not deleted or hidden.

The five reference winners are not forced into the screen: MSFT qualifies at this cutoff; TSLA, AMD, MU and SMH do not. SPY qualifies despite its previously disappointing strategy results. This is evidence that the screen is not simply a fitted copy of the winners list, but it is also evidence that the screen has not established strategy suitability. Year-to-date results and trailing-60-session behavior describe different intervals.

## Calculation and limitations

Daily bars aggregate all available hourly sessions, including extended hours. Dollar volume is hourly close × volume summed per day, then the median over 60 days; actual dollar turnover and spreads are unavailable. Efficiency is absolute net change / sum of absolute daily close changes. The separate positive-return requirement excludes persistent declines. Daily Wilder ATR14 uses fourteen warmup sessions before the sixty-session measurement window. Gap / ATR uses prior-session ATR. See Fidelity’s [ATR explanation](https://www.fidelity.com/learning-center/trading-investing/technical-analysis/technical-indicator-guide/atr) for the distinction between volatility and direction.

The app checks calendar-day fetch coverage and requires 74 observed sessions. A cached day marked empty by the provider is not an independently verified exchange holiday. Intraday record completeness and adjusted-price accuracy are provider assumptions. Current symbol membership is used even in historical snapshots; it is not a survivorship-free historical index. No benchmark-derived profit thresholds were fitted.

The historical next-20-session outcome is separate from ranking. It uses the saved baseline preset, starts flat after the information cutoff, uses earlier bars for warmup and marks open positions to market. It requires 20 subsequent observed sessions with calendar-day cache coverage. The exported API snapshot includes the exact preset and its assumptions.

## Next test

Freeze this policy and the shared preset, retain XOM/DELL/CRWD as the dated candidate cohort, and paper-observe them alongside the full comparison pool. Examine whether eligibility predicts subsequent Stairway results, including drawdown and trade counts. Do not change thresholds in response to the same subsequent period. Rolling monthly snapshots can test the policy separately; account for overlapping 60-session lookbacks and 20-session outcomes rather than treating each row as independent evidence.

The measurements are descriptive hypotheses; they do not establish expected returns.
