# Stairway detector · V1

Long-only price-structure research and paper-trading workbench. JavaScript + Next.js App Router + Tailwind + shadcn-style UI primitives, with persistent SQLite research storage and Alpaca paper execution.

## Run

The app opens in **Monitor**, with an Overview of the deployed Alpaca paper strategy, worker status, valuation timestamps, cash, PnL, open positions and stops. Armed setup observations come from the separate simulation deployment and are labeled with its version and last scan. Historical setup notifications are retained under **Journals**. A stale heartbeat is shown explicitly; a saved automation mode does not establish that the worker is online.

**Configuration** contains frozen-version selection, broker connection and automation controls, simulation deployment and the legacy Forward workspace. **Simulation** contains modeled account results. **Research** contains Portfolio, Detector, Backtest and Behavior tools; research history is first requested when Research is opened. Navigation does not change deployed settings or worker cadence.

Use Node.js 22.13+ or 24 LTS. Node 20.10 on this machine is too old.

```sh
npm install
cp .env.example .env.local
# Set FMP_API_KEY in .env.local (optional for demo/import mode)
npm run dev
```

Open http://localhost:3000. FMP_API_KEY stays server-only; never prefix it with NEXT_PUBLIC_. SQLite requires Node 22.13+ and persistent writable disk. This cache is intended for the local app; Vercel's ephemeral filesystem will not preserve it between deployments or instances.

Use the **Symbol** dropdown above the tabs to choose among 18 supported instruments, including TSLA, NVDA, AMD and SPY. Changing it automatically loads saved candles and fetches missing FMP history for the current From/To range. Detector and Backtest share the selection and sensitivity settings. Charts, company/exchange labels, imports and replay exports follow the selection. Old candles/trades are cleared on a symbol change; failed loads leave an empty chart with an error rather than relabeling another symbol's data. Stale responses cannot overwrite a later selection. The API enforces the same supported-symbol allowlist.

Both synthetic demo buttons explicitly return the symbol to TSLA; demo candles are never presented as historical prices for another instrument.

## Detector contract

- All completed hourly candles participate, including extended hours. The FMP route requests extended=true from the stable historical-chart/1hour endpoint and excludes the current incomplete hour.
- Percentage reversal remains the default (2%, adjustable). Optional ATR reversal uses Wilder RMA true range over all loaded hourly candles, including extended hours and overnight gaps. The default lookback is 14 candles and multiplier is 2; these are starting controls, not optimized values. ATR seeds with the mean of the first N true ranges (the first candle uses high minus low). No pivot confirms until warmup completes and a following candle arrives. Each swing leg locks its dollar reversal distance to ATR × multiplier; the initial leg locks after warmup, and each later leg locks using ATR at the previous pivot's confirmation close. New extremes do not change that leg's dollar threshold. The chosen close/wick confirmation and body/wick peak source still apply. Both tabs display the locked distance in dollars and percent of the current extreme, plus latest ATR. Replay and JSON exports retain ATR settings and per-pivot locked thresholds. Loading a different start date can change ATR warmup and initial swing state; use the same earlier warmup history for comparisons. Fourteen hourly candles is not fourteen daily sessions.
- A qualifying sequence is L0 → H1 → HL1 → H2, with HL1 > L0 and H2 > H1. The prior low establishes that HL1 is higher.
- On H2 confirmation, arm immediately during the developing HL2 pullback. Do not wait for an HL2 pivot. Discard candidates whose pullback has already touched HL1.
- High peak source defaults to upper wick. Optional candle-body peaks use max(open, close), ignoring upper wicks while retaining wick lows. Reversal confirmation defaults to close; optional wick touch uses a later candle's low/high and is only known when that candle completes. Both settings are shared across Detector and Backtest.
- Entry = selected H2 peak + dollar buffer; initial stop = HL1 wick − dollar buffer. Both buffers default to $0.10; custom cent amounts are available in both tabs.
- From the next candle after arming: entry touch → Triggered; HL1 touch/break → Cancelled; both on one candle → Ambiguous. Gaps are marked, never treated as guaranteed fills.
- Detector trigger observations include all sessions and label the candle session, without treating a price touch as a fill. The Backtest applies its separate simulated execution assumptions. No orders are placed.
- Each pivot has its extreme index and later confirmedAt index. Replay uses only the visible prefix, with no future candles.
- When a reversal confirms, the next leg keeps all wick extrema already observed after that pivot's candle, including wicks before the confirmation close. The pivot candle itself is excluded from the opposite leg because hourly OHLC cannot order its high and low. This prevents delayed confirmation from losing a real earlier low/high.
- New structures can form after cancellation or trigger. The Detector keeps all of these structures. The separate Backtest view simulates trade selection, trailing stops and exits; partial profits, ranking, shorting, extra indicators and multi-symbol scans remain deferred.

## Backtest view

Switch between **Detector** and **Backtest** above the chart. Both use the same data, detector settings and causal candle-replay prefix. Reversal, minimum swing separation and minimum HH/HL steps are configurable in either tab and stay synchronized. Reset research settings restores detector and execution defaults while preserving evaluation dates. Export replay includes these settings, trades, selection decisions, equity and summary statistics alongside the original detector output.

### Structure width and height

- **Min swing separation** qualifies each of the three confirmed setup legs (L0 → H1, H1 → HL1, HL1 → H2) by the difference between pivot candle indices, including extended-hours candles. Zero is Off; one candle admits all chronologically valid candidates. An undersized leg rejects that setup without blocking reversal confirmation or altering the raw zigzag, ATR leg updates, or trailing-low sequence. Later setups are still evaluated normally. This replaces the original reversal-blocking behavior, which could stall indefinitely behind a narrow early extreme. The minimum HL percentage continues to qualify trailing lows.
- **Min higher-high step** requires `(H2 − H1) / H1 × 100` to meet the percentage threshold.
- **Min higher-low step** requires `(HL1 − prior low) / prior low × 100` to meet the threshold. The same threshold qualifies successive higher lows used to advance the backtest's trailing stop.
- Both height settings default to zero, keeping the existing strict requirement that each new high/low be higher. Height filters qualify staircase steps; they do not remove otherwise confirmed points from the raw zigzag overlay. Reversal size still controls the high-to-low retracement needed for pivot confirmation.

The defaults reproduce the earlier detector and backtest. For manual comparison, adjust one control at a time: reversal for retracement size, separation for swing width, and HH/HL steps for the rise between matching highs/lows. Shared changes immediately recompute both views.

The backtest takes the first eligible trigger while flat and allows one position at a time. It continues to detect all setups during a trade. Triggers during an active position are recorded as skipped and never become delayed entries. When multiple eligible setups trigger on the same candle, the oldest armed setup wins (setup ID breaks any remaining tie). A position held at the candle open blocks re-entry for that entire candle, even if the stop exits it during that hour.

Initial stop uses HL1 exactly as in the Detector. The **Exit mode** dropdown offers initial stop only, trailing (the default), and structure break. Trailing uses the second-most-recent qualifying confirmed rising low, less the shared stop buffer: HL2 confirmation leaves the stop under HL1; HL3 confirmation moves it under HL2. Structure break uses the most recent qualifying confirmed higher low minus that same buffer, exiting on a wick touch without waiting for a lower low to be confirmed. Both rising-stop modes use the shared minimum higher-low distance. Stops never move down. Newly raised stops become executable on the next candle, never earlier on their confirmation candle. Confirmed lows from before the entry are available without future data. All modes retain the initial protective stop, execute in all sessions, and fill gaps at the worse open with configured slippage and fees.

Settings include starting cash (default $1,000), cash allocation (100%), entry hours, stop-limit ceiling above the trigger ($0.25), commission and slippage per side in basis points (both zero), and optional test start/end dates. Fractional shares are modeled without borrowing; entry fees are included within the allocation budget. Blank dates use all visible replay candles. Earlier loaded candles establish structure as warmup, without creating positions before the selected start. Open positions are marked at the final close and never forcibly liquidated at the range end.

Closed-trade PnL, win rate, return and R multiples use actual simulated fill prices and costs. Open PnL is separate, including the entry fee but not a hypothetical future exit fee. Account equity equals available cash plus the open position at its latest close. Win rate includes closed breakeven trades in the denominator; breakevens are shown separately. Drawdown uses sampled candle closes and the initial cash baseline, not intrabar extremes. Profit factor uses net winning PnL divided by net losing PnL; no-loss positive samples display infinity, and no closed PnL displays a dash.

### Execution assumptions and limitations

- Regular-hours entries are the default. A weekday candle starting 09:30–15:59 New York time is eligible; all-sessions entry mode is also available. There is no holiday/early-close calendar. Hourly bars straddling a session boundary cannot reveal whether their trigger occurred inside regular hours. Signals outside eligible hours are consumed, never delayed.
- Stop-limit entries use the trigger or a higher candle open, plus entry slippage, up to the configured ceiling. An opening gap/slippage above that ceiling is unfilled. The simulator does not assume a later retracement fill or leave a pending order behind. OHLC cannot establish queue priority or liquidity, so any simulated fill is an assumption.
- Protective exits use a **stop-market approximation in all sessions**, rather than a modeled stop-limit exit. Stops fill at the worse of their level and a lower candle open, minus exit slippage. Extended-hours exits are flagged because actual broker eligibility/liquidity may differ.
- An ambiguous entry/HL1 candle without an actual stop touch is skipped without inventing a fill, unless its opening price establishes entry first. When entry and stop both touch on one candle, the simulator assumes entry then stop (the adverse ordering) and flags it when the open did not establish entry first. Flags appear in the ledger and inspector; headline statistics include these adverse modeled stop exits.
- No fixed take-profit, partial exits, taxes, spreads beyond configured slippage, margin, borrowing, or actual orders are modeled.

The trade ledger lets you inspect entry, exit, share quantity, costs, PnL and return. Select a trade to show BUY/EXIT markers and its stop path on the chart. Select skipped/unfilled journal entries to inspect the corresponding setup and reason. The selection journal can filter taken vs skipped/unfilled entries.

**Simulation demo** loads a separate synthetic lifecycle fixture with a trailing-stop win, competing skipped triggers, and an open re-entry. It is not a TSLA backtest or evidence of strategy performance. **Reset demo** returns to the original still-armed Detector fixture.

## Data and replay

Default data is synthetic, shaped like the screenshots. It is not TSLA historical data and does not establish a screenshot match. Load real TSLA data across the screenshot period using FMP (requires intraday plan access) or import CSV/JSON to calibrate sensitivity.

Simple CSV schema (no embedded commas):

```csv
date,open,high,low,close,volume
2026-10-12 09:30:00,375.10,376.20,374.50,375.90,250000
```

Supply at least five candles. JSON accepts an array or an object with a bars array using the same fields. Imports are assumed to be completed 1H bars for the selected symbol; timeframe cannot be verified from session gaps. An explicit symbol in a row or at the JSON root must match the dropdown. Unlabeled candles are assigned to the selected instrument. New York wall-clock timestamps are accepted directly; offset/UTC timestamps convert to New York. Duplicate timestamps and invalid OHLC/volume fail visibly. Limits: 50,000 candles / 5 MB. Imports remain in the replay only; they do not mark FMP cache coverage.

The chart displays the last 140 candles of the replay prefix. Move the slider back to inspect older structure. Select journal events to inspect setups. Swings/Sessions toggles affect overlays only. Hover for OHLC. Export saves visible candles, configuration and detector results as JSON. It can be imported again as candle data; adjust settings separately.

History loads support up to five years. Missing ranges are split into at most 90 calendar days per FMP request. A record-limit response fails visibly and is not marked complete. The app never silently runs a backtest on only the successfully downloaded portion of a failed load; retry resumes from the saved chunks.

FMP API reference: https://site.financialmodelingprep.com/developer/docs (1 Hour Interval Stock Chart).

Next.js conventions were verified using bundled 16.4 guides after updating the scaffold's dependency version. The original 16.2.4 package did not contain dist/docs.

## Checks

```sh
npm test
npm run lint
npm run build
```

Tests cover causal detector and portfolio replay, early arming, wick cancellation, same-bar ambiguity, gap/session observations, re-entry, import validation, New York timestamp conversion, fees/slippage, cash sizing, trade selection, gap stops, next-candle trailing, date boundaries and open-position accounting.


## Local candle storage

**Load history** reads `data/candles.sqlite` first, fetching only missing dates from FMP. **Refresh from FMP** explicitly redownloads the selected range and replaces each successfully validated chunk, including provider corrections. It can change results when FMP revises its history. The banner and load message distinguish local reads from provider downloads and report request counts. Fully cached ranges work without an FMP key; missing history and refresh still require it.

The database stores FMP 1H candles with extended hours, ET wall-clock timestamps, OHLCV, and acquisition timestamps. Its unique symbol/timestamp key prevents duplicates. Calendar-day coverage is stored separately from candles: successful empty days (weekends, holidays, or unavailable provider history) are remembered. Use Refresh if an empty historical range later becomes available. HTTP failures, malformed candles, out-of-range rows and record-limit responses never mark a chunk complete. Writes are transactional per chunk; failed refresh chunks keep the previous data, while already completed chunks remain saved. Concurrent requests for the same symbol are serialized within the server process.

Only completed candles are stored. Today is not marked fully downloaded, so loading a range containing today refetches that day; future end dates are clamped to today. This is on-demand loading, without polling or a scheduled job. The cache does not extend your FMP plan's historical coverage.

The initial cache is seeded with the 960 candles per symbol from the existing January 1–March 30, 2026 investigation for AMD, TSLA, NVDA and SPY, without additional FMP requests. SQLite files and WAL/SHM sidecars are excluded from Git. Back up the entire `data` folder with the app stopped so SQLite's journal is consistent; preserve that folder when moving or updating the app. Deleting it discards cached history, which would then need to be downloaded again.

The **From/To** fields control loaded history; **Test from/through** control the evaluation period. For comparable ATR and swing initialization, load consistent earlier history before the evaluation start. No automatic warmup is added and backtest settings are not changed by the cache.

### Node runtime selection

The npm dev/build/start/test/lint commands now check for a Node runtime with working SQLite support before launching. They try the current runtime, compatible executables already on PATH, and the installed Codex bundled runtime. This handles a terminal whose default node is still version 20 without changing your global Node installation. Startup prints the selected version. A compatible runtime can also be selected explicitly with STAIRWAY_NODE (an absolute node executable path). If none is available, install Node 24 LTS and reopen the terminal.

After changing the launcher, stop the existing dev server with Ctrl+C and run npm run dev again. As a direct alternative, run node scripts/run-with-node.mjs dev. A running Node 20 server cannot switch runtimes without restarting; your SQLite database is preserved.


## Saved settings presets

One collapsible **Research settings** panel appears above the Detector/Backtest tabs, starts closed, and contains both saved presets and every detector/backtest control. Its loaded settings remain applied when switching tabs. The collapsed header shows the loaded preset and flags unsaved signal/execution edits. Presets live in the `settings_presets` table in the same local `data/candles.sqlite` database as candles, and persist across server restarts. Choose a saved preset and click **Load** to apply it to both tabs. Enter a name and use **Save as new** to capture current detector settings and backtest assumptions. **Update** explicitly replaces the selected preset with current controls; duplicate names (case-insensitive) cannot silently overwrite another preset. **Delete** requires confirmation and removes only the saved preset, leaving candles and active controls intact.

Presets include reversal mode, percentage threshold, ATR lookback/multiplier, peak source, confirmation mode, width/height filters, entry/stop buffers, cash allocation, starting cash, entry hours, exit mode, stop-limit ceiling, commission and slippage. They do not store or change the selected symbol, loaded From/To range, Test from/through dates, candles or replay cursor. On page load, the first preset in the alphabetical saved list loads automatically. If there are no presets, detector/backtest defaults apply. Further control edits are not saved automatically. Symbols and evaluation dates are not included in preset dirty status. All values are validated server-side before writing. The preset created for this session is **Stairway ATR — frozen baseline**, copied from the verified 2024 holdout configuration.


## Startup and forward-testing direction

Startup selects TSLA and loads January 1 through yesterday in America/New_York from SQLite, downloading only uncovered days. On January 1, the range ends on January 1 to avoid an invalid date range; there may be no completed candles yet. Startup uses real history rather than a synthetic demo. Demo fixtures remain available through Reset demo and Simulation demo. Missing data or preset failures are shown explicitly; the app does not relabel demo candles as market data. Startup requests are cancelled on unmount and stale responses cannot replace a later data selection.

Detector and Backtest form one research workspace, sharing a single editable configuration. The separate Forward workspace described below runs explicitly promoted, immutable strategy revisions. Research edits and replays cannot change its settings or emit its notifications.

## Legacy Forward workspace, watchlist and setup notifications

The **Legacy Forward · independent symbol accounts** panel under Forward retains the original paper-observation workspace. Select a saved preset and a warmup start date, choose **Promote saved preset**, and confirm. Promotion copies validated detector/execution settings into an immutable numbered revision, preserves the originating preset ID/name, and leaves monitoring paused. Updating or deleting the research preset cannot change the revision. All journal events, setup identities, immutable observed candles, notifications and paper snapshots carry that revision ID in SQLite.

Choose **Scan now** for an initial baseline, or **Start monitoring** to let the local server scan automatically. The first successful scan of each symbol records already-armed setups as baseline observations but suppresses historical alerts and historical paper trades. New Armed/Triggered events on later completed candles generate one persistent in-app notification per event. Cancelled/Ambiguous events and simulated entries/exits are also journaled, together with skipped or unfilled paper-entry reasons. Setup identities derive from their dated H1/HL1/H2 points rather than the research setup number. Repeated scans and restarts do not duplicate events.

Paper entries must occur on a full candle beginning after the baseline observation time. The runner uses the existing single-position backtest execution model independently per symbol, including entry hours, stop-limit ceiling, fees, slippage, trailing stops, gaps and ambiguity flags. It reconstructs paper state from the frozen observed candle stream; it never places brokerage orders. Once observed, a forward candle is retained unchanged even if the research cache is refreshed. Per-symbol closed and unrealized PnL are independent accounts, not a shared portfolio. A new promotion is blocked while the current revision has any open paper position. A symbol with an open position cannot be removed from the enabled watchlist.

**Pause monitoring** stops automatic fetching, not the persistent journal. Resume catches up on completed candles since the previous watermark; simulated trades and signals during downtime may be reconstructed retrospectively. Journal events observed more than two hours after their confirming candle completed are labelled recovered after a monitoring gap. Provider failures preserve prior state and are shown per symbol; an unsuccessful first baseline is retried without historical alerts. Warmup and evaluation are not reset at January 1 for an existing revision: it retains its original history.

The monitor runs in the Node server through Next instrumentation. It checks once per minute and attempts at most one automatic scan per UTC hour, Monday–Friday, 04:00–21:00 ET; holidays are not separately modeled. Every scan uses completed hourly candles and advances only after successful processing. The initial warmup loads through the current date; later requests begin on the last observed candle's date, using cached history and fetching only uncovered calendar days. Manual Scan now can retry within the same hour. A SQLite lease prevents multiple local server instances from scanning concurrently; stale leases expire after ten minutes. Monitoring resumes after a server restart if enabled. The server and computer must stay running: closing a browser tab is fine, stopping the server is not. There is no cloud worker.

The research symbol dropdown now includes 18 instruments: TSLA, NVDA, AMD, SPY, AAPL, MSFT, AMZN, META, GOOGL, NFLX, PLTR, COIN, AVGO, MU, QQQ, IWM, DIA and SMH. The Forward watchlist defaults to the original four. Check additional symbols and click **Save watchlist** explicitly; new symbols baseline on their first scan. Missing history still requires FMP and appropriate plan access. Symbols fail independently so one unsupported provider response does not stop the others.

**Enable browser alerts** requests browser notification permission when clicked. In-app alerts always persist in SQLite; desktop delivery additionally requires a supported browser, permission and an open app page. The Forward component stays connected even while viewing Detector or Backtest. Existing stored alerts are not replayed as desktop notifications when a page opens, and notification tags plus a browser-local delivery cursor suppress repeated delivery. The desktop preference is saved locally after permission is granted. **Mark read** acknowledges the currently returned unread alerts. No email, SMS, webhook or other external delivery is configured.

The UI shows the most recent 300 journal events, up to 200 observed setups and up to 200 notifications. **Export full journal** downloads all stored revision definitions, per-symbol paper snapshots, events and notification acknowledgements, including archived revisions. Original frozen candles remain in the database and its backups. Research exports and replays never create Forward alerts.

`STAIRWAY_DB_PATH` is an optional server-only absolute database path for isolated verification or an alternate persistent local store. Default storage remains `data/candles.sqlite`. Verification for this feature uses `data/forward-verification.sqlite`; its historical coverage and synthetic notification fixture are test-only and must not be used for real monitoring. No actual forward version is automatically promoted or started during installation. Restart the app after this update so the instrumentation worker is registered, then promote and start your chosen version from the Forward tab.

## Optional candle-close entries

Research settings offer two independent switches, both Off by default and included in saved presets, replays and newly promoted Forward versions:

- **Re-entry after exit:** enter a qualifying trigger at the candle close only when a position held at candle open exited during that candle. It never adds an overlapping position or revisits triggers skipped on earlier candles.
- **Overnight breakout catch-up:** with Regular hours entries, retain an outside-hours trigger until the first available regular-session candle closes. HL1 must remain untouched from the trigger onward and that close must be at or above the original entry trigger. A failed attempt is discarded; it is not chased on later candles. With All sessions entries, this option has no effect.

These are market-at-close approximations: the fill is close plus entry slippage, with commission, and the stop-limit ceiling does not apply. Initial risk is measured from that actual fill. Stops become executable on the next candle; confirmed trailing levels may advance for the next candle. Intrabar trigger entries have priority over catch-up entries due at the close; the existing oldest-armed tie-break applies within each group. Deferred decisions appear in the selection journal but are not counted as skipped/unfilled. Trade flags identify close fills.

The app still classifies sessions by hourly candle start: a 09:00 candle straddling the 09:30 open is not considered a regular-session candle. On such data, the first regular candle usually starts at 10:00 ET, and its close is around 11:00. Entry dates shown in the ledger are candle timestamps; the close-entry flag identifies fills at the end of that candle. Existing Forward revisions retain their original execution behavior; explicitly promote another saved preset to use these options there.

## Behavior research and new candidates

The **Behavior** tab compares all 34 supported symbols using a dated, trailing 60-observed-session snapshot. It reads SQLite only, never downloads data automatically, and does not change research settings, presets, Forward versions or enabled symbols. Historical rankings use only prices through the selected information date; strategy outcomes are separate and never enter the screen. **Export snapshot** retains policy, the comparison pool, metrics, and the exact saved preset used for the outcome column.

The initial exploratory policy is fixed: median daily dollar-volume proxy at least $100 million, positive 60-session close return, then the top third of those peers by directional efficiency. Ties use the ticker alphabetically. Efficiency is absolute net close change divided by summed absolute close changes. Median daily ATR/price, cross-sectional volatility thirds, median overnight gap/previous ATR and the largest daily move's share of total movement are diagnostics only. None of these cutoffs were tuned to reproduce the five reference winners. The policy is a hypothesis, not a validated universe filter.

Daily observations aggregate **all cached hourly sessions**, including extended hours. Dollar volume is the sum of hourly close × volume, not exchange-reported actual dollar turnover. Wilder daily ATR14 seeds from fourteen preceding observed sessions, then measures the sixty-session window: at least 74 sessions are required. These daily ATR measurements differ from the detector's hourly ATR. Calendar-day fetch coverage is checked; provider-empty trading days and missing intraday records are not independently repaired. Snapshots more than seven calendar days stale are marked unavailable. Today's partial session is excluded by the default date.

For historical dates, the next-20-session outcome starts flat on the next observed session, uses prior bars as detector warmup, and marks an open position to market at the end. The saved **Stairway ATR — frozen baseline** is used when present, otherwise the first alphabetical preset; its full configuration accompanies the response/export. Outcome values remain unavailable until twenty subsequent observed sessions with cache coverage exist. Editing that saved preset changes future calculations of historical outcomes. No live form edits influence these measurements. This is a retrospective analysis of today's research universe, not a historical membership database; backfilled or corrected candles can change a recalculated snapshot.

Sixteen new symbols are available for research and disabled by default in Forward: TSM, ARM, ASML, AMAT, LRCX, KLAC, QCOM, INTC, DELL, ANET, CRWD, UBER, GE, CAT, JPM and XOM. They span chip-related businesses and comparison businesses outside that sector. Initial behavior-only screening through October 13, 2026 identifies **XOM, DELL and CRWD** as new qualifying candidates. This is an inference from cached price/volume behavior, not a claim of profitable Stairway backtests. See `research/behavior-screen/findings.md`. Adding them does not alter a running watchlist.

## Versioned portfolios: shared-account Backtest and Forward

The **Portfolio** tab creates editable drafts from a saved strategy preset, selected tickers and starting capital. **Save draft** copies the saved strategy and execution settings; unsaved research controls are not read. **Freeze new version** creates an immutable numbered portfolio definition containing that complete snapshot, originating preset identity/name, tickers, capital, engine version, allocation policy and ranking policy. Editing/deleting a preset or editing a draft cannot change an existing version. Each version has a content hash for its definition. Freeze another version to test a changed universe or settings.

Drafts offer **fixed slots** (the default) and **equal split on entry**, with 1–20 maximum active trades. In fixed-slot mode, each entry budgets current portfolio equity divided by the maximum positions, capped by cash and including entry commission. Intrabar entries use equity marked at that candle's opening prices (last known mark if a held symbol has no bar); optional close entries use close equity. Unused slots and exit proceeds remain cash. Existing quantities and stops are never rebalanced. Only one position per ticker is allowed. Slots and cash occupied at candle open stay reserved through that candle; the existing close re-entry option can reuse released capacity at close. Normal entries precede all close entries; within each phase the frozen ranking applies. Capacity skips record every blocking position; duplicate-ticker skips and insufficient-cash skips are explicit. There is no leverage, margin or partial-sale rebalancing. Initial stop distance and intended account risk are shown per trade; gap losses can exceed initial risk.

**Historical equal-split definitions using engine version 3** retain their original close-entry behavior. Eligible setups enter at the trigger candle close, require a close at/above the trigger and an intact HL1, and bypass the intrabar stop-limit ceiling. New stops activate on the following candle. Existing position stops execute before close entries; the frozen exit-candle re-entry option still controls reuse of a position/slot occupied at the open. Extended triggers are skipped unless the frozen overnight catch-up option is enabled. Capacity and duplicate-ticker skips retain their blockers. Same-close candidates use the frozen armed-time/ticker ranking.

**New equal-split drafts use engine version 4: trigger entries.** Entry fills use `max(open, trigger)` plus slippage, enforce the existing stop-limit ceiling, and retain the same ambiguous-entry and adverse entry-candle stop rules as fixed slots. A candle close below the trigger no longer filters out a triggered entry. Only the existing overnight catch-up and exit-candle re-entry options can produce close entries.

At a trigger admission, earlier holdings are priced at their current candle opens as an explicit approximation for unavailable simultaneous prices. Holdings entered earlier in the same candle use their raw entry reference prices, avoiding a sale at a pre-entry open. Optional close-entry rebalances use candle closes. Missing held-ticker candles skip a rebalance without executing any of it. The resulting weights are equal at those reference prices, not necessarily at the subsequent candle close.

Opening-gap stops execute first. Normal trigger entries and allocation changes then precede non-gap stop touches; optional close entries follow those stops. This deterministic hourly ordering prevents intrabar stop proceeds being used to fund earlier trigger allocations. It is a modeling assumption, not observed cross-symbol event ordering, and affected trades are flagged. Slots occupied at candle open remain reserved unless the frozen close re-entry option permits replacement. Allocation fills disclose the pricing approximation.

Existing frozen versions, completed runs and live deployments are not upgraded. Save an older equal-split draft, then freeze a new version to adopt trigger execution; the UI identifies legacy close-entry versions separately. Both historical and Forward replay dispatch by frozen engine version.

**Entry timing is independent of allocation in new engine-5 definitions.** Drafts provide `Trigger` (default) and `Candle-close confirmation → next eligible open`. Both fixed slots and equal split support either. Trigger timing delegates to the original fixed-slot or trigger equal-split execution path, preserving its results. The timing choice is frozen in the portfolio definition/hash and appears in backtest and Forward version details. Saving an older draft upgrades only that editable draft; previous versions/runs/deployments retain their original engines.

For confirmation timing, a triggered setup must close at/above the trigger with its HL1 untouched. Confirmation records a Deferred decision and reserves no capital. It can fill only at a later candle's opening price, plus costs, when the entry session permits trading. Waiting through excluded sessions cancels the signal if HL1 is touched. An eligible open below the trigger or at/below HL1 cancels the entry without retrying. Otherwise, the open is a market fill: the intrabar stop-limit ceiling does not cap it. If no later eligible candle exists in the test range, the signal remains pending and contributes no hypothetical trade/PnL. Capacity, ranking and same-ticker restrictions are checked at the opening fill.

Opening gap stops execute before next-open entries, and non-gap stop touches follow them; a newly entered position can stop out on its fill candle. Equal-split holdings rebalance using their actual same-timestamp candle opens, with a required bar for every held ticker; fixed slots keep existing quantities. Commission and slippage apply to each fill. `Overnight catch-up` permits first-regular-close confirmation of an extended trigger; `Exit-candle re-entry` permits confirmation after capacity is released by that candle's exit. In confirmation mode these exceptions still wait for the next eligible open, never fill at the confirming close. Confirmation time, opening fill time, pending entries and cancellation reasons are retained in exports and the journal. Backtest and Forward use this same engine.

**Same-close confirmation is explicitly selectable again.** New engine-6 drafts offer `Trigger`, `Confirm + fill at same close (original)`, and `Candle-close confirmation → next open`, independently of allocation. Same-close equal split delegates to the preserved engine-3 execution path and reproduces its original results exactly, including costs, partial fills, ranking and capacity rules. Fixed-slot same-close entries use the same close-confirmation/session rules while budgeting equity divided by maximum positions, capped by cash, without rebalancing existing holdings. New stops activate on the following candle. The fill assumes confirmation and execution at the same close; it is distinct from the next-open option. Both are clearly labeled in the version details. Historical frozen versions remain immutable.

The first entry invests all available equity, allowing for costs. Each additional admission rebalances all active holdings plus the newcomer to equal post-cost market values. Overweight positions are partially sold; underweight positions can be increased using available cash and sale proceeds. No margin is used. A complete rebalance plan is calculated before any fills; a missing close for any held symbol skips the new entry without making partial changes. Sales precede buys, and commission/slippage apply to every fill. Existing structure and stops are retained. A strategy exit leaves proceeds in cash until another admission; there is no daily or exit-triggered rebalance.

The fills ledger distinguishes initial entries, allocation reductions/increases, and strategy exits. Weighted cost basis and proportional entry fees attribute partial-sale PnL. Realized account PnL includes partial sales on still-open trades; unrealized PnL covers remaining shares. Win rate and profit factor use fully closed trades, combining all their partial fills. The trade table shows original versus remaining shares and total PnL. All fills are stored in run exports and Forward snapshots; allocation changes also become deduplicated persistent Forward journal events. Historical engine-3 close-entry results should not be compared as a pure allocation change against trigger-entry fixed slots. New engine-4 definitions align trigger entry rules, subject to the explicit rebalance pricing and intrabar ordering approximations above.

Fixed-slot definitions use engine version 2 and persist their maximum positions in the frozen definition and hash. Existing engine-1 full-cash versions and saved runs retain their original behavior. One fixed slot uses that original execution path, reproducing the baseline. Both portfolio backtests and Forward use the same versioned allocation engine, including multiple open positions and independent stops.

The portfolio engine processes the union of candle timestamps through the earliest final candle available across all selected symbols. Earlier eligible timestamps have priority. Within an hourly timestamp, normal intrabar entries precede optional candle-close catch-up entries. Within the same phase, the setup armed earliest wins; alphabetical ticker and local setup ID resolve remaining ties. Unknown cross-symbol intrabar ordering is deliberately not inferred from candle highs. An invalid or unfilled candidate does not occupy capital. A new signal never displaces an existing position. Existing stop, slippage, commission, stop-limit, entry-hour and optional close-entry assumptions are preserved. No take-profit is added.

The selection journal distinguishes **Portfolio position already active at candle open** from **Another setup won the same-candle selection**. Both include the blocking symbol, trade ID, setup ID, entry time and status at that candle's close. A position that exits during the candle still blocks normal entries; the frozen optional exit-candle close re-entry rule can permit a close entry after it exits. Earlier skipped triggers are not queued for later entry. Deferred overnight triggers retain the existing first-regular-close rules. Skipped opportunities remain observations, never hypothetical contributions to PnL.

For a frozen version, choose **Warmup from**, **Test from** and **Test through**, then **Run portfolio backtest**. The account starts flat on the evaluation start; earlier loaded history only warms up the detector. History is cache-first, with missing FMP windows downloaded using the existing provider integration. Input ranges are limited to five years, with an aggregate maximum of 250,000 candles per run. Every successful run persists its exact version reference, warmup/evaluation dates, original input candles and complete result in SQLite. The saved-run selector reopens prior runs; **Export complete run and input candles** provides the immutable definition and inputs for reproducing a run even after research-cache corrections. The UI shows the newest 100 run references; all stored runs remain exportable by ID.

Results show shared-account equity, closed/open PnL, drawdown, candle-based exposure, intended account risk, trades and selection decisions. Equity and drawdown use hourly close marks and realized stop fills, not independently observed intrabar account extremes. Any held-symbol missing candle carries its last mark and increments a visible stale-mark diagnostic. Positions remain open and marked to market at the range end. The journal shows the most recent 300 matching decisions; exports retain all. Backtests and Forward replay use the same `portfolioBacktest` engine and versioned allocation/ranking policy. Legacy per-symbol research uses the original simulator; one-symbol equivalence tests cover the existing exits and optional close entries.

In **Forward**, choose the same frozen version and a warmup date, then **Deploy selected version** and confirm. Deployment is paused. **Scan portfolio now** establishes the initial baseline without historical entries or Armed/Triggered alerts. **Start portfolio monitoring** enables the existing local server worker. Only trigger candles beginning after the baseline observation are eligible for new paper trades. Deployed symbols and settings cannot be edited; they come from the frozen portfolio. Replacing a deployment is blocked while a paper position is open, including when paused. A version with existing Forward candle history cannot be redeployed for a fresh baseline: resume the active version or freeze a new one.

The worker checks every minute and attempts at most one automatic batch per UTC hour on weekdays from 04:00 through 21:00 ET. It first loads every selected symbol, then atomically commits immutable observed candles and recomputes the shared account. A fetch/processing failure prevents account advancement and appears in the Forward error message. The common watermark waits for the slowest symbol. Repeated scans deduplicate events and notifications. A lease prevents duplicate portfolio scans across local server processes; stale leases expire after ten minutes. Pause preserves history; resume recovers missed completed candles, marked as recovered after a monitoring gap. Monitoring requires the computer and Node server to remain running; it is not a brokerage connection or cloud worker.

Armed/Triggered setup observations generate persistent in-app notifications whether or not capital is available. Paper entries, exits, deferrals and skips are journaled separately; blocker details are included in the shared-account journal. Optional **Enable portfolio browser alerts** uses browser permission and an open app page, including while viewing another tab. Stored alerts are not replayed on reload; browser-local delivery IDs and notification tags suppress repeated delivery. These preferences are independent of legacy Forward desktop alerts. **Export full journal** retains all portfolio events across versions, not just the UI's latest 300; original observed candles remain in SQLite.

The previous Forward implementation remains under **Legacy Forward · independent symbol accounts**. Its versions, observations and journals are retained and are not silently migrated into a shared account. Legacy and portfolio monitoring/manual scans block each other while the other is enabled, scanning, or holding a paper position. Pause and finish any legacy position before deploying a portfolio. The existing single-symbol Backtest and Behavior tabs remain available.

Portfolio data is stored in `portfolio_drafts`, `portfolio_versions`, `portfolio_runs`, `portfolio_live`, `portfolio_live_candles` and `portfolio_live_events` in the existing SQLite database. No real portfolio is automatically created, frozen, deployed or started by installation. Restart the app after updating so the worker includes portfolio scanning.

Verification uses the isolated ignored `data/portfolio-verification.sqlite`. `scripts/prepare-portfolio-verification.mjs` seeds a small cache with artificial empty-day coverage specifically to prevent provider calls during UI tests; that database must never be used for real monitoring. Production data, presets and deployments are not changed by that verification workflow.


## Local Alpaca paper execution

The Forward tab now has a separate **Alpaca paper account · actual broker fills** workspace. It does not submit simulated Forward fills as orders. It detects fresh setups using the frozen strategy and observed hourly candles, and sizes allocations from actual reconciled broker positions. V1 supports **same-close confirmation, regular-hours entries, fixed slots or equal split**, including optional overnight breakout catch-up. Trigger and next-open-confirmation portfolios are rejected for broker deployment rather than silently changed. Existing backtests, frozen definitions and simulated Forward histories are unaffected.

### Setup

1. Create a dedicated empty Alpaca paper account and generate **paper** API keys. No money is required for paper execution. Keep this account exclusive to this app; foreign positions/orders cause reconciliation to halt instead of being adopted.
2. Add `ALPACA_PAPER_KEY_ID` and `ALPACA_PAPER_SECRET_KEY` to `.env.local`. Set `ALPACA_DATA_FEED=iex` or `sip` according to your entitlements. FMP remains the hourly signal-data source. IEX-only quotes can differ from FMP/consolidated data and may be stale outside their coverage; fresh quotes are required for orders. SIP needs the appropriate Alpaca data entitlement. Never put keys in a preset, browser field or spreadsheet.
3. Stop any development server using the same port, run `npm run build`, then **`npm run local`**. Open `http://127.0.0.1:3000`. This starts a production server bound to loopback and restarts it after an unexpected exit. Logs append to `data/logs/local-server.log`. The existing Node wrapper selects a SQLite-compatible Node runtime.
4. Select your frozen portfolio in Forward and set its warmup date. In the Alpaca panel, choose **Use selected frozen version for Alpaca**, then **Verify paper connection and assets**. Verification checks account identity, cash, and tradable/fractionable status of every selected asset. The first deployment starts paused. A larger Alpaca balance does not enlarge the strategy budget: allocation is capped by the frozen starting capital plus this deployment's realized and unrealized returns, and by actual broker cash. No margin is intentionally used.
5. Start with **Observe signals only**. The first complete data scan establishes a baseline and suppresses all historical orders. Review signals, feed freshness and the worker heartbeat. **Enable automated paper orders** is a separate explicit control. Enabling it is persisted across restarts; observation/paused signals are never retroactively turned into orders.

The client is hardcoded to `https://paper-api.alpaca.markets`; live endpoints are unsupported even if other Alpaca environment variables are present. Credentials stay server-side and are not stored in SQLite. Paper controls reject non-local hostnames and cross-origin mutations. Keep the server local; remote access/authentication is not implemented.

### What executes

The worker reconciles orders/positions and checks quotes every five seconds while running. Hourly FMP downloads run separately so provider latency does not hold the execution lease or block exit checks. Provider data is refreshed at least once per eligible hour, retrying if the common completed candle is delayed. Every ticker must be available before the signal watermark advances. Observed candle history is frozen independently of research-cache corrections. Missing or stale quotes prevent new orders and are surfaced in the panel. Broker paper fills, rather than hourly OHLC assumptions, drive quantities and realized PnL.

After a qualifying close, regular-hours orders use actual market prices. They cannot guarantee a fill at the confirming close. The journal retains the reference close and actual fill prices separately. Entry signals older than approximately two minutes are marked stale, and expired/interrupted allocation batches do not catch up hours later. Same-candle selection uses the frozen armed-time/ticker ranking. Already-held symbols, portfolio capacity and candle-open occupancy are respected. Missed signals and skip reasons remain visible.

Equal split sells overweight holdings first, confirms cancellation of legacy protective orders and actual funding fills, then buys underweight holdings and the new position. Fixed slots only funds the new position. Quantities are rounded down to six decimal places and funding uses a 0.2% cash cushion; fees/spreads can still affect execution. Partial fills update weighted basis and realized PnL once per cumulative filled quantity. Failed, expired or paused batches cancel remaining orders and preserve actual fills; they never pretend the whole allocation succeeded. Minute-close risk checks continue during allocations. Gross fill PnL is tracked; broker fees are not separately imported yet.

Paper execution uses the versioned **minute-close-v1** stop policy, exported separately from the frozen hourly strategy. Historical raw Alpaca `1Min` candles are requested for held positions from the selected IEX/SIP feed, with pagination. A candle becomes eligible 35 seconds after its minute ends, allowing time for late updates. Only a finite, internally consistent candle with positive trade count and volume whose **close is at or below the applicable stop** confirms an exit. Quotes and wick touches cannot trigger it. The first eligible candle starts after the first fill; a stop raised mid-minute applies to the next full minute. Confirmed evidence retains OHLCV, trade count, timestamp, stop, feed and policy in the trade and broker journal. Settlement reduces revision risk but does not guarantee finalized or error-free market data.

Broker-native stop orders would bypass close confirmation, so owned legacy stops are canceled and reconciled; no new native stops are created. **All stop protection now requires the computer, server and market-data connection to remain online, including regular hours.** Once a close confirms the exit, a fresh finite quote with spread at most 1% is required for execution. Regular sessions use market orders; extended sessions during 04:00–20:00 ET on exchange trading days use DAY limit orders priced 0.5% below the current bid. Unfilled limits are canceled/repriced after approximately a minute. A quote recovery does not erase a confirmed breach. Limits and fills are not guaranteed; settlement and spread filtering can delay exits during fast declines.

### Restarts and recovery

SQLite persists the selected version, account binding, mode, baseline/watermark, immutable observed candles, signals, trade cost basis/stops, allocation batches, order intentions and cumulative fills. Each intention is committed **before** submission and carries a deterministic client order ID. Startup first reconciles that ID and actual positions before sending another order. An accepted order with a lost response is recovered, not blindly duplicated. Partial fills are applied transactionally and repeated reconciliations are idempotent. A single process-aware SQLite lease prevents overlapping workers; dead local-process leases can be recovered immediately, and other leases expire conservatively.

If a submission remains uncertain and Alpaca reports no order, automatic resubmission is blocked. Pause entries, inspect the broker account, and use **Resolve uncertain order**. The control either recovers an existing order, or after five minutes and matching positions marks a broker-confirmed absent intention canceled locally. This never resubmits it. Position/account mismatches halt execution with a persistent error; do not manually change this dedicated account. `Reconcile now` checks broker state without waiting for a provider download.

After downtime, persisted minute cursors recover unprocessed candles in bounded one-day windows using the stop known at each minute. Hourly wick touches never latch a recovery exit. Trailing updates learned after downtime become effective when observed, without applying a newly raised stop to earlier minutes. Missing, stale, failed or invalid minute data cannot confirm an exit; it blocks new allocations and reports an error while existing confirmed exits continue. Latest data is considered stale if no eligible bar exists within five minutes of the settled boundary. Older confirmed breaches still exit at **current** executable prices, never a fabricated historical fill. Pausing entries continues minute confirmation and management of held positions. Windows sleep is not changed by this app.

Existing held trades migrate prospectively when first observed by this policy; the journal records that time. Unsubmitted legacy quote latches are cleared, but broker-submitted risk exits are retained and reconciled. Existing frozen strategy definitions and historical results are preserved. **Hourly Backtest and simulated Forward still model wick stops and cannot validate minute-close execution.** The paper panel and JSON export mark this difference. Shared minute-confirmation replay tests verify causality and stop timing; a performance backtest of this policy requires minute-level inputs and execution assumptions beyond the hourly research dataset.

A consistent whole-database backup is created daily under `data/backups/stairway-YYYY-MM-DD.sqlite` when the configured worker runs; override with `STAIRWAY_BACKUP_DIR`. Backups include research and broker journals and are retained until you remove them. Use **Export broker journal** for a separate JSON audit. To restore SQLite, stop all Stairway processes first, preserve the existing database and its WAL/SHM files together, then restore a consistent backup and reconcile the broker before enabling entries. A backup may predate actual broker activity; reconciliation will halt on an unexplained position rather than adopt it. Never delete the database to clear an execution error.

### Optional Windows startup

After a successful production build, run `powershell -NoProfile -File scripts/install-local-startup.ps1` to install a current-user Task Scheduler task. It starts a hidden local supervisor **at Windows sign-in**, restarts after failure and avoids duplicate task instances. It does not run before sign-in, disable sleep, install a Windows service, or start paper automation by itself; the saved paper mode controls that. Remove it with `powershell -NoProfile -File scripts/install-local-startup.ps1 -Remove`. Installation is optional and is not performed automatically by the app.

Automated tests use a simulated broker, including lost responses, partial fills, actual funding checks, legacy stop cancellation, minute-close confirmation, stale data, account mismatch, disk-backup recovery and missed closes. Real account/asset/order compatibility must still be verified with your supplied paper credentials. A configured running worker adopts the new policy when restarted with this build; saved automation mode continues to apply.


## Intrinziq Postgres preparation

Stairway has its own server-only `STAIRWAY_POSTGRES_URL` connection to the existing Intrinziq database. Only the 17 `public.stairway_*` tables in `db/stairway.sql` belong to Stairway. Intrinziq's broker, strategy and job tables are not used. The shared `public.earnings_calendar_entries` and `public.earnings_calendar_refreshes` tables are read-only inputs; Stairway does not refresh or copy that calendar. The calendar reader uses observation-time snapshots and reports unavailable, incomplete and stale coverage. An earnings trading filter has not been enabled.

The storage engine is explicitly selected with `STAIRWAY_STORAGE`. Adding the Postgres URL alone does not change it, deploy anything or enable cloud orders. The Postgres runtime is described below. Configuration shows the Postgres connection, imported strategy count and calendar freshness. `/api/database` is a read-only local-host status endpoint; remote authentication and the Postgres runtime cutover are separate work.

Commands use the same SQLite-capable Node launcher as the app and load the ignored `.env.local` file:

```sh
npm run db:backup
npm run db:check
npm run db:schema
npm run db:migrate -- data/backups/FILE.sqlite
```

`db:backup` uses SQLite's online backup API, so committed WAL contents are included in a consistent full-database snapshot. The backup includes all 25 tables, including legacy history. Its adjacent manifest records a SHA-256 file checksum, table counts and every frozen strategy hash. The source is opened read-only. Backups and manifests stay under ignored `data/backups`.

`db:schema` creates/verifies only Stairway's prefixed tables and indexes. `db:migrate` requires a checksum-verified backup and empty destination tables. It imports the 17 current tables in one database transaction; the eight legacy `forward_*` tables are excluded. It preserves record IDs, original JSON text, all frozen definitions, saved backtests, observed candles and broker journals. Identity sequences are advanced to the saved SQLite sequence values. Counts and all strategy-definition hashes are verified before commit. The copied simulation is disabled, the copied broker mode is paused, and worker leases are cleared. No orders are submitted and the local SQLite control state is unchanged. A populated destination is never silently overwritten.

The import is a snapshot, not continuous synchronization. Any subsequent local activity must be accounted for before cutover. Before enabling a hosted worker, stop the local execution owner, reconcile actual Alpaca state and confirm that the hosted snapshot is current. Keep the original database and verified backup until the hosted runtime and recovery behavior have been validated.


## Postgres runtime and Vercel

`STAIRWAY_STORAGE=postgres` selects the asynchronous Postgres repositories and candle cache. Vercel requires this backend and never falls back to SQLite. Node 24 is selected for hosted builds. `STAIRWAY_STORAGE=sqlite` remains available for local research and compatibility checks. The 17 owned tables retain the `stairway_` prefix; the eight legacy Forward tables are not part of the hosted runtime. Intrinziq's execution tables are not used.

The runtime preserves insertion order for signals, batches, trades and orders using `record_order`, copied from the SQLite snapshot's original row IDs. Original frozen strategy JSON and hashes remain unchanged. Transactions use reserved database connections. Broker leases use random ownership tokens, expiration and owner checks before writes; cloud workers never interpret another machine's process IDs. Separate advisory locks prevent overlapping execution and history jobs. The execution invocation yields after approximately 50 seconds at checked work boundaries, preserving outstanding order intentions for the next minute.

`vercel.json` schedules `/api/cron/execution` and `/api/cron/history` once per minute. Each handler requires `Authorization: Bearer CRON_SECRET`, Postgres storage, a production environment and `STAIRWAY_CRON_ENABLED=true`. The history job refreshes completed hourly data, retries delayed publications, and advances the optional simulation. The execution job uses already-cached hourly data while independently reconciling fills, checking settled minute candles and progressing allocation batches. Native local interval workers are disabled for Postgres and Vercel.

Hosted entry signals expire after three minutes. An admitted allocation has its own thirty-minute deadline, allowing minute-by-minute cancellation, funding and partial-fill reconciliation without expiring against the original signal. Local SQLite retains the earlier timing. Fresh executable quotes are still required at submission, and minute-close stops retain the existing 35-second settlement policy. Pausing entries continues management of owned positions whenever the scheduled worker runs. A stale heartbeat is reported after three minutes on the hosted backend.

The app requires HTTP Basic authentication over HTTPS for hosted access, using `STAIRWAY_ACCESS_USER` and `STAIRWAY_ACCESS_PASSWORD`. Page and API access are protected; mutation requests also reject foreign origins. A cron bearer token cannot access the interactive trading controls. The server-only database URL, broker keys, access password and cron secret belong in Vercel environment variables and ignored local `.env.local`, never in client variables or source control. Preview cron invocations cannot execute against production. `.vercelignore` excludes local databases, backups, research artifacts and credentials from uploads.

Validation commands:

```sh
npm test
npm run test:postgres
npm run lint
npm run build -- --webpack
```

The Postgres integration suite creates an isolated temporary `stairway_test_*` schema, uses a simulated broker, and removes only that test schema afterward. It verifies version immutability, cache rollback, simulation replay, lost-response fill reconciliation, stale-owner rejection and delayed allocations. It never submits real or paper broker orders.

Before enabling hosted schedules, preserve the SQLite backup, ensure the local execution owner is stopped, verify the imported account/version against Alpaca and keep the hosted broker mode paused. Enabling scheduled checks is separate from enabling automated paper orders. The cloud account remains paused until explicitly changed through its controls.


### Shared transaction-pooler connections

The hosted runtime uses node-postgres with parameterized, unnamed queries. Its pool stays small, with bounded connection and query timeouts. Supabase connections verify the server certificate and hostname using the bundled public Supabase Root 2021 CA. Intrinziq's database client and dependencies are unchanged.

The shared database endpoint uses transaction pooling. Cron locks therefore use transaction-level advisory locks on a dedicated checked-out connection, with a bounded keepalive while the job runs. They do not depend on session-level advisory locks surviving a pooler transaction boundary. All data transactions remain pinned to one checked-out connection, and worker ownership is checked before broker-journal writes. Concurrent authenticated API reads and transaction-pooled lock acquisition are covered by the deployment checks.

Application access credentials generated for this installation are saved in ignored `data/hosting-access.txt`; keep that file private. Database and broker secrets stay in ignored `.env.local` and must be configured as production Vercel environment variables. The app password is separate from the cron bearer secret.


## Earnings avoidance

In Portfolios, the editor has an **Avoid earnings** option: Off or 1-5 trading days before the announcement. It blocks entries from the start of that window through the earnings date and closes owned positions. Eligibility resumes the next trading day. The exchange calendar comes from the existing Alpaca paper API, so market holidays and weekends do not count; no additional environment variables or database tables are needed. Earnings are read only from Intrinziq's shared calendar. Stairway never changes Intrinziq execution or earnings tables.

Backtest edits without saving, then explicitly save a new portfolio version to adopt the policy. Existing frozen versions, including v54, retain their original behavior. Save a version explicitly for each window you want to keep; the selected number is included in the immutable strategy hash. This is a portfolio setting, used by portfolio backtests, portfolio simulation and paper execution. The single-symbol detector backtest remains a separate research tool.

Portfolio backtests close at the first available regular-session candle open within the window, with normal costs. Hosted execution requests a reconciled risk exit during regular trading; actual fills and partial fills remain broker-driven. Pending buys are cancelled and reconciled when the window begins. A missing or stale earnings calendar blocks new buys while existing stop management continues; known earnings exits remain active. Scheduled exits cannot guarantee a fill before an unexpected announcement or an outage.

Each saved historical earnings-enabled run contains its exact earnings events, exchange dates and snapshot observation time in `result.earningsInputs`, alongside the input candles. Pass that object as `range.earningsInputs` to `portfolioBacktest` to reproduce the result. Historical runs are explicitly labeled retrospective: calendar dates observed later are not proof that those dates were known at each historical trade. Requests outside shared calendar coverage fail instead of silently assuming no earnings. Old saved results are not rewritten.


## Workspace navigation

- **Portfolios** is the main editing and testing workflow. Open a saved draft or edit a copy of any previous version. Copies retain the original detector and execution settings even if its preset was later changed or deleted. Backtests preview the current edits without saving a draft, version or test run. Save new version explicitly to keep the settings; unchanged saves reuse the existing version. Each portfolio has an independent v1, v2, etc. sequence, including its incremental working copies. Internal database IDs remain unchanged for broker and historical references. Earlier versions and exact saved test inputs remain available in version history and saved backtests. Incremental copies are grouped under the same portfolio in the library.
- **Monitor** shows the selected paper portfolio, positions, worker heartbeat and broker activity. Trading settings open in a side panel: select a version, verify the account, choose a mode, and explicitly confirm automated orders. Selecting a portfolio from the editor only opens this setup; it does not deploy or start it. Maintenance and database diagnostics are under Advanced settings.
- **Research tools** contains Chart lab (structure inspection and optional single-symbol simulated trades) and Historical stock screen (cached historical comparisons). These tools do not change the running portfolio.

The optional Model comparison in Monitor retains the forward simulation, setup charts, model journals and alerts. It is independent of brokerage orders. Historical model fills and broker minute-close stops use different assumptions. Existing strategy versions, executions and journals are unchanged by the navigation update.
