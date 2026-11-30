import { withStorage } from "./storage/runtime.mjs";
import { legacyIsBusy } from './monitor-conflicts.mjs';
import { PresetError } from './settings-presets.mjs';
import { randomUUID } from 'node:crypto';
import { getStorage as getCandleCache } from './storage/runtime.mjs';
import { portfolioStore as PortfolioStore } from './storage/runtime.mjs';
import { loadMarketData } from './market-data.mjs';
import { marketTime } from './detector.mjs';
import {loadEarningsInputs} from './storage/earnings-inputs.mjs';
export async function scanPortfolio({
  cache = getCandleCache(),
  now = new Date(),
  fetcher = fetch,
  key = process.env.FMP_API_KEY,
  force = false
} = {}) {
  return withStorage(cache, async () => {
    const store = PortfolioStore(cache.db),
      state = await store.control();
    if (!state.version_id || !state.enabled && !force) return {
      skipped: true
    };
    if (!force && !state.error && state.last_scan?.slice(0, 13) === now.toISOString().slice(0, 13)) return {
      skipped: true
    };
    const owner = randomUUID(),
      leaseUntil = new Date(now.getTime() + 600000).toISOString();
    let acquired;
    await cache.db.exec('BEGIN IMMEDIATE');
    try {
      if (legacyIsBusy(cache.db, now)) throw new PresetError('Legacy monitoring, a scan or an open legacy position blocks portfolio scanning.', 409);
      acquired = (await cache.db.prepare('UPDATE portfolio_live SET lease_owner=?,lease_until=? WHERE id=1 AND (lease_until IS NULL OR lease_until<?)').run(owner, leaseUntil, now.toISOString())).changes;
      await cache.db.exec('COMMIT');
    } catch (e) {
      await cache.db.exec('ROLLBACK');
      throw e;
    }
    if (!acquired) return {
      skipped: true,
      busy: true
    };
    try {
      const version = await store.version(state.version_id),
        datasets = {},
        today = marketTime(now.toISOString()).slice(0, 10);
      for (const symbol of version.symbols) {
        const current = await store.control();
        if (current.lease_owner !== owner || current.version_id !== version.id || !current.enabled && (!force || state.enabled)) return {
          skipped: true,
          paused: true
        };
        try {
          const data = await loadMarketData({
            cache,
            symbol,
            from: state.watermark?.slice(0, 10) || state.warmup_from,
            to: today,
            now,
            fetcher,
            key
          });
          datasets[symbol] = data.bars;
        } catch (error) {
          const message = `${symbol}: ${error.status ? error.message : 'Unable to load portfolio candles.'} Shared account not advanced; retry all symbols.`;
          await cache.db.prepare('UPDATE portfolio_live SET error=?,last_scan=? WHERE lease_owner=?').run(message, now.toISOString(), owner);
          return {
            skipped: false,
            error: message
          };
        }
        await cache.db.prepare('UPDATE portfolio_live SET lease_until=? WHERE lease_owner=?').run(new Date(Date.now() + 600000).toISOString(), owner);
      }
      const current = await store.control();
      if (current.lease_owner !== owner || current.version_id !== version.id || !current.enabled && (!force || state.enabled)) return {
        skipped: true,
        paused: true
      };
      const earningsInputs=await loadEarningsInputs({definition:version,from:(state.baseline_at??today).slice(0,10),to:today,now});
      await store.ingest(version, datasets, now, earningsInputs);
      await cache.db.prepare('UPDATE portfolio_live SET last_scan=? WHERE lease_owner=?').run(now.toISOString(), owner);
      return {
        skipped: false
      };
    } catch (error) {
      await cache.db.prepare('UPDATE portfolio_live SET error=? WHERE lease_owner=?').run(error.status ? error.message : 'Unable to process portfolio candles; shared account not advanced.', owner);
      throw error;
    } finally {
      await cache.db.prepare('UPDATE portfolio_live SET lease_owner=NULL,lease_until=NULL WHERE lease_owner=?').run(owner);
    }
  });
}
