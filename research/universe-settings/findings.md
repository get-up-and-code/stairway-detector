# Expanded-universe settings research — October 14, 2026

The strongest candidates for further manual testing are **AAPL, COIN and MU**. This search did **not** establish profitable, robust settings for every instrument. Nothing was promoted or changed in the app's saved presets or Forward configuration. “Selected” means the winner under the stated search rule, not a proven optimum.

## Method and boundaries

- Used the app's real detector/backtest engine on cached FMP hourly candles, with extended hours and the existing execution assumptions. Missing 2025 history was downloaded once and cached.
- Tested **648 configurations per symbol**, all 18 symbols (11,664 symbol/configuration training runs). Training: calendar 2025. Ranked training return minus 0.75×drawdown, requiring at least eight closed trades. Took the top 20 per symbol into January–June 2026 validation, requiring three closed trades. Selected by the weaker half-year-equivalent return, drawdown, a small mean-return term and a small penalty for optional close entries. Exact formula and all shortlists are in results.json/search.mjs.
- Froze those selections before evaluating **July 1–October 13, 2026**. That period was reserved from this search, but you may already have inspected its baseline results; it is not wholly unseen research data. No selections were changed after those results.
- Subsequently checked the four candidates positive in every initial period against **2024** without changing them. This is an independent earlier-regime check, not a chronological forward test. SMH failed it.
- Search axes: ATR multiplier 0.75/1/1.5/2/2.5/3; minimum swing spacing 0/2/4 candles; minimum HL step 0/1/2%; all three exits; close re-entry On/Off; overnight catch-up On/Off.
- Fixed: ATR14, body highs, close confirmation, minimum HH 0.1%, entry buffer $1.06, stop buffer $0.51, regular-session entries, limit $0.25, $1,000 starting cash and 100% allocation. These are candidates within this bounded grid; percentage reversals, other ATR lookbacks, peak sources and buffer values were not optimized.
- Each evaluation period starts flat with a fresh $1,000 account. 2026 periods use earlier 2025 candles as detector warmup; 2025 and the separate 2024 check have no pre-January warmup. Positions are marked to market at period end, never forced closed. Independent period returns must not be added or multiplied to reproduce a continuous run.
- Primary numbers use zero costs for comparison with the saved baseline. Stress uses 2bps commission plus 5bps slippage per side. No leverage or overlapping positions. Hourly execution and extended-hours stops remain assumptions.
- Later close-entry options fill at candle close plus costs and bypass the $0.25 ceiling. All-session stop execution is unchanged. Session classification uses bar start; first regular close is typically around 11:00 ET.

## Settings for every addition

All rows retain the fixed settings above. **Close re-entry is Off for every selected candidate**. “Overnight” is the new catch-up option. Width 0 and HL 0 mean Off. These are research candidates, including unsuccessful ones; the table is not an instruction to deploy them.

| Symbol | ATR multiplier | Width (candles) | Min HL (%) | Exit | Overnight | Assessment |
|---|---:|---:|---:|---|---|---|
| AAPL | 0.75× | 0 | 0 | Second-most-recent HL | On | Candidate for manual validation |
| MSFT | 0.75× | 4 | 0 | Structure break | On | No consistent edge established |
| AMZN | 0.75× | 2 | 0 | Structure break | Off | No consistent edge established |
| META | 0.75× | 0 | 0 | Structure break | Off | No consistent edge established |
| GOOGL | 1× | 0 | 1 | Second-most-recent HL | On | No consistent edge established |
| NFLX | 0.75× | 2 | 0 | Second-most-recent HL | On | No consistent edge established |
| PLTR | 0.75× | 0 | 0 | Second-most-recent HL | On | No consistent edge established |
| COIN | 1× | 0 | 0 | Structure break | Off | Candidate for manual validation |
| AVGO | 1× | 0 | 0 | Second-most-recent HL | Off | No consistent edge established |
| MU | 0.75× | 2 | 0 | Second-most-recent HL | On | Candidate for manual validation |
| QQQ | 1× | 0 | 0 | Second-most-recent HL | Off | No consistent edge established |
| IWM | 1.5× | 0 | 0 | Structure break | Off | No consistent edge established |
| DIA | 1.5× | 0 | 0 | Structure break | Off | No consistent edge established |
| SMH | 1× | 0 | 1 | Second-most-recent HL | On | Mixed: failed 2024 check |

## Performance of frozen selections

Return includes any open PnL. The last column is the saved baseline on the same reserved dates. These are separate accounts per row, not portfolio performance.

| Symbol | 2025 training | Jan–Jun 2026 selection | Jul–Oct 13 reserved | Reserved closed trades | Reserved max DD | Baseline reserved |
|---|---:|---:|---:|---:|---:|---:|
| AAPL | +5.84% | +17.23% | +10.89% | 5 | 4.73% | -2.85% |
| MSFT | -3.05% | +0.31% | +7.78% | 3 | 2.78% | +24.06% |
| AMZN | +1.42% | -1.65% | -5.47% | 6 | 5.89% | -6.29% |
| META | -6.59% | -2.29% | -5.62% | 6 | 8.94% | +5.00% |
| GOOGL | +45.22% | +15.33% | -11.47% | 2 | 12.76% | -10.70% |
| NFLX | -1.29% | +15.78% | +2.31% | 3 | 9.44% | -3.49% |
| PLTR | +32.15% | -2.51% | +9.15% | 6 | 9.21% | -9.95% |
| COIN | +5.21% | +1.69% | +1.39% | 2 | 6.01% | -2.44% |
| AVGO | +19.34% | +16.73% | -6.74% | 2 | 7.33% | -7.49% |
| MU | +96.43% | +56.04% | +6.69% | 4 | 9.06% | +2.90% |
| QQQ | +3.14% | +16.85% | -7.93% | 4 | 8.13% | +0.00% |
| IWM | -1.23% | +7.28% | +0.00% | 0 | 0.00% | +0.00% |
| DIA | -2.00% | +5.17% | -0.95% | 1 | 1.68% | +0.00% |
| SMH | +10.16% | +45.15% | +2.25% | 2 | 5.86% | +0.00% |

## Earlier-year check and costs

Only the four initially positive candidates were checked in 2024. Their settings were frozen before that check.

| Symbol | 2024 candidate | 2024 baseline | 2024 stressed | 2024 closed | Reserved stressed |
|---|---:|---:|---:|---:|---:|
| AAPL | +2.30% | +4.22% | +0.60% | 12 | +10.04% |
| COIN | +33.49% | -10.08% | +32.19% | 7 | +1.10% |
| MU | +14.31% | -0.72% | +12.57% | 11 | +0.38% |
| SMH | -3.33% | +1.80% | -4.27% | 7 | +1.96% |

**AAPL:** best overall balance in this search. The selected settings are positive in 2024, 2025 and both 2026 segments, including cost stress. Three of four nearby parameter perturbations also remained positive across all initial periods under stress, although some returns were small.

**COIN:** the saved baseline loses 39.57% over the continuous January 2025–October 13, 2026 run. The candidate gains 8.46%, or 5.76% under stress, with 18 closed trades and 13.17% zero-cost drawdown (baseline drawdown 47.68%). Candidate 2024 is +33.49% across seven closed trades. This is a substantial improvement, but not robust proof: nearby ATR/width/HL perturbations each lost money in at least one initial period, and only two trades closed in the reserved period. Forward-paper test rather than assume a stable optimum.

**MU:** strong candidate across periods, but reserved return falls from +6.69% to +0.38% under cost stress. One smaller-ATR neighbor loses money in the reserved period. Its promising historical performance has meaningful sensitivity to fills and parameter choice.

**SMH:** initially positive in all three periods, but the frozen candidate loses 3.33% in 2024 (4.27% stressed). Keep experimental.

**Others:** AMZN, META, GOOGL, AVGO and QQQ lost money in the reserved period with the selected settings. MSFT/NFLX/PLTR had negative training or validation periods. IWM had no reserved trades; a 0% return is inactivity, not evidence of an edge. DIA had one reserved closed trade and lost money. Do not manufacture a different “optimal” setting by retuning on these failures.

## What changed COIN?

| Variant | 2025 | Jan–Jun 2026 | Jul–Oct 13 |
|---|---:|---:|---:|
| baseline | -31.38% | -9.73% | -2.44% |
| exitOnly | -3.22% | -2.01% | +1.39% |
| filtersOnly | +22.42% | -5.78% | -2.44% |
| combined | +5.21% | +1.69% | +1.39% |

Exit-only changes the baseline exit to structure break; filters-only turns width and minimum HL step Off; combined makes both changes. Structure exits reduced losses, while removing the filters admitted different setups. No buffer or ATR multiplier change was needed for this candidate. Close re-entry and overnight catch-up both remain Off.

## Shared settings and engine observations

The selected shared configuration is ATR14×1, width Off, minimum HL Off, trailing second-most-recent HL and overnight catch-up On. It does **not** work consistently across the watchlist; do not replace the baseline globally. The original four were included as controls: in particular, the selected TSLA variant lost 5.37% reserved versus +11.15% for its baseline. Leave the existing baseline intact.

A cost test changes **whether** some stop-limit orders fill, not just their PnL. On higher-priced symbols, 5bps entry slippage can exceed the fixed $0.25 limit allowance, removing all trades in some stressed runs (e.g. META). A stressed zero return therefore can mean no fills. Price-relative entry/limit buffers are a worthwhile future research lever; they were deliberately not tuned here.

2025–2026 raw gap checks showed no split-sized discontinuities; that is a sanity check, not a full audit of adjusted-price history. There is no independently validated broker fill feed.

Backtested returns are hypothetical, with assumptions and hindsight limitations; see the SEC investor bulletin on [performance claims](https://www.investor.gov/introduction-investing/general-resources/news-alerts/alerts-bulletins/investor-bulletins-47). Here, multiple-comparison bias remains despite period separation and the 2024 check.

## Reproduce and next action

Use Node 24 to run load-history.mjs, search.mjs, check-neighbors.mjs, diagnostics.mjs and check-2024.mjs from the project root. load-history/check-2024 require the existing FMP environment key and only request uncovered cache days. search.mjs reads the first saved preset as the baseline; the exact original baseline is retained in results.json. Data hashes and coverage are also in results.json; the immutable input snapshot for this run is local data/universe-search-input.json (ignored by Git).

Results and shortlists: results.json. Neighbor checks: neighbors.json. Continuous runs and COIN ablations: diagnostics.json. Earlier-year check: earlier-2024.json. Candidate definitions for all 14 additions: candidate-presets.json; they are research data, not an automatic preset import or promotion.

Manually compare AAPL, COIN and MU setups to your chart annotations, then save separate clearly named research presets if they match. Keep the global frozen baseline and current Forward revision unchanged. A genuinely new future paper-testing interval is the next useful test.
