// Explicit ownership allowlist. Never map writes to unprefixed Intrinziq tables.
export const storageTables = [
  {
    "source": "settings_presets",
    "target": "stairway_settings_presets",
    "columns": [
      "id",
      "name",
      "settings_json",
      "created_at",
      "updated_at"
    ],
    "primaryKey": [
      "id"
    ],
    "identity": null
  },
  {
    "source": "portfolio_drafts",
    "target": "stairway_portfolio_drafts",
    "columns": [
      "id",
      "name",
      "definition_json",
      "updated_at"
    ],
    "primaryKey": [
      "id"
    ],
    "identity": null
  },
  {
    "source": "portfolio_versions",
    "target": "stairway_portfolio_versions",
    "columns": [
      "id",
      "draft_id",
      "name",
      "definition_json",
      "hash",
      "created_at"
    ],
    "primaryKey": [
      "id"
    ],
    "identity": "id"
  },
  {
    "source": "portfolio_runs",
    "target": "stairway_portfolio_runs",
    "columns": [
      "id",
      "version_id",
      "warmup_from",
      "start_date",
      "end_date",
      "created_at",
      "input_json",
      "result_json"
    ],
    "primaryKey": [
      "id"
    ],
    "identity": null
  },
  {
    "source": "candles",
    "target": "stairway_candles",
    "columns": [
      "symbol",
      "date_et",
      "open",
      "high",
      "low",
      "close",
      "volume",
      "fetched_at"
    ],
    "primaryKey": [
      "symbol",
      "date_et"
    ],
    "identity": null
  },
  {
    "source": "fetched_days",
    "target": "stairway_fetched_days",
    "columns": [
      "symbol",
      "day_et",
      "fetched_at"
    ],
    "primaryKey": [
      "symbol",
      "day_et"
    ],
    "identity": null
  },
  {
    "source": "portfolio_live",
    "target": "stairway_portfolio_live",
    "columns": [
      "id",
      "version_id",
      "warmup_from",
      "enabled",
      "baseline_at",
      "watermark",
      "snapshot_json",
      "lease_owner",
      "lease_until",
      "last_scan",
      "error"
    ],
    "primaryKey": [
      "id"
    ],
    "identity": null
  },
  {
    "source": "portfolio_live_candles",
    "target": "stairway_portfolio_live_candles",
    "columns": [
      "version_id",
      "symbol",
      "date",
      "open",
      "high",
      "low",
      "close",
      "volume"
    ],
    "primaryKey": [
      "version_id",
      "symbol",
      "date"
    ],
    "identity": null
  },
  {
    "source": "portfolio_live_events",
    "target": "stairway_portfolio_live_events",
    "columns": [
      "id",
      "version_id",
      "symbol",
      "identity",
      "kind",
      "event_at",
      "observed_at",
      "detail",
      "notify",
      "read"
    ],
    "primaryKey": [
      "id"
    ],
    "identity": "id"
  },
  {
    "source": "alpaca_control",
    "target": "stairway_alpaca_control",
    "columns": [
      "id",
      "version_id",
      "deployment_id",
      "warmup_from",
      "mode",
      "account_id",
      "baseline",
      "watermark",
      "lease_owner",
      "lease_until",
      "heartbeat",
      "last_scan",
      "error",
      "account_json",
      "scan_error",
      "history_updated"
    ],
    "primaryKey": [
      "id"
    ],
    "identity": null
  },
  {
    "source": "alpaca_signals",
    "target": "stairway_alpaca_signals",
    "columns": [
      "id",
      "version_id",
      "symbol",
      "signal_at",
      "status",
      "detail_json"
    ],
    "primaryKey": [
      "id"
    ],
    "identity": null,
    "rowOrder": true
  },
  {
    "source": "alpaca_trades",
    "target": "stairway_alpaca_trades",
    "columns": [
      "id",
      "signal_id",
      "deployment_id",
      "symbol",
      "quantity",
      "basis",
      "realized",
      "stop",
      "detail_json"
    ],
    "primaryKey": [
      "id"
    ],
    "identity": null,
    "rowOrder": true
  },
  {
    "source": "alpaca_batches",
    "target": "stairway_alpaca_batches",
    "columns": [
      "id",
      "signal_id",
      "status",
      "created_at",
      "detail_json"
    ],
    "primaryKey": [
      "id"
    ],
    "identity": null,
    "rowOrder": true
  },
  {
    "source": "alpaca_orders",
    "target": "stairway_alpaca_orders",
    "columns": [
      "id",
      "batch_id",
      "trade_id",
      "symbol",
      "side",
      "purpose",
      "status",
      "broker_id",
      "filled_quantity",
      "filled_value",
      "created_at",
      "updated_at",
      "request_json",
      "response_json"
    ],
    "primaryKey": [
      "id"
    ],
    "identity": null,
    "rowOrder": true
  },
  {
    "source": "alpaca_fills",
    "target": "stairway_alpaca_fills",
    "columns": [
      "id",
      "order_id",
      "cumulative_quantity",
      "date",
      "symbol",
      "side",
      "quantity",
      "price",
      "realized"
    ],
    "primaryKey": [
      "id"
    ],
    "identity": "id"
  },
  {
    "source": "alpaca_candles",
    "target": "stairway_alpaca_candles",
    "columns": [
      "version_id",
      "symbol",
      "date",
      "open",
      "high",
      "low",
      "close",
      "volume"
    ],
    "primaryKey": [
      "version_id",
      "symbol",
      "date"
    ],
    "identity": null
  },
  {
    "source": "alpaca_events",
    "target": "stairway_alpaca_events",
    "columns": [
      "id",
      "date",
      "kind",
      "detail"
    ],
    "primaryKey": [
      "id"
    ],
    "identity": "id"
  }
];
export const legacyTables = ["forward_candles", "forward_control", "forward_events", "forward_notifications", "forward_progress", "forward_revisions", "forward_setups", "forward_watchlist"];
export const qualifiedTable = table => {
  const entry = storageTables.find(item => item.source === table || item.target === table);
  if (!entry) throw new Error("Unknown Stairway table.");
  return `public."${entry.target}"`;
};
