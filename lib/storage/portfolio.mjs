import {earningsDaysBefore as validateEarningsDays} from '../earnings-policy.mjs';
// Async Postgres repository. Signal and execution calculations use the shared engines.
import { legacyIsBusy } from '../monitor-conflicts.mjs';
import { randomUUID, createHash } from 'node:crypto';
import { presetSettings, PresetError } from '../settings-presets.mjs';
import { isSupportedSymbol } from '../symbols.mjs';
import { portfolioPolicy, portfolioBacktest } from '../portfolio-engine.mjs';
import { detect, marketTime } from '../detector.mjs';
import { validateRange } from '../market-data.mjs';
const parse = row => row ? {
  ...row,
  ...JSON.parse(row.definition_json)
} : null;
export class PortfolioStore {
  constructor(db) {
    this.db = db;
  }
  async draft(id) {
    return parse(await this.db.prepare('SELECT * FROM portfolio_drafts WHERE id=?').get(id));
  }
  async version(id) {
    return parse(await this.db.prepare('SELECT * FROM portfolio_versions WHERE id=?').get(id));
  }
  async control() {
    const row = await this.db.prepare('SELECT * FROM portfolio_live WHERE id=1').get();
    return {
      ...row,
      snapshot: row.snapshot_json ? JSON.parse(row.snapshot_json) : null
    };
  }
  async prepareDraft({
    id,
    name,
    presetId,
    symbols,
    startingCapital,
    maximumPositions = 1,
    allocationMode = 'fixed-slots',
    capitalPerTradePct,
    riskPerTradePct,
    entryTiming = 'trigger',
    earningsDaysBefore = 0,
    closeSameSectorForEarnings = false,
    config,
    execution
  }) {
    try{validateEarningsDays({earningsDaysBefore});}catch(error){throw new PresetError(error.message);}
    if (id !== undefined && !(await this.draft(id))) throw new PresetError('Portfolio draft no longer exists.', 404);
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 80) throw new PresetError('Use a portfolio name of 1–80 characters.');
    if (!Array.isArray(symbols) || !symbols.length || symbols.some(s => !isSupportedSymbol(s)) || new Set(symbols).size !== symbols.length) throw new PresetError('Select unique supported tickers.');
    if (!Number.isFinite(startingCapital) || startingCapital < 1 || startingCapital > 1e9) throw new PresetError('Use starting capital between $1 and $1 billion.');
    if (!Number.isInteger(maximumPositions) || maximumPositions < 1 || maximumPositions > 20) throw new PresetError('Use 1–20 maximum active trades.');
    if (!['fixed-slots', 'equal-split'].includes(allocationMode)) throw new PresetError('Select fixed slots or equal split on entry.');
    const customSize=allocationMode==='fixed-slots'&&capitalPerTradePct!=null&&capitalPerTradePct!=='';
    if(customSize&&(!Number.isFinite(capitalPerTradePct)||capitalPerTradePct<1||capitalPerTradePct>100))throw new PresetError('Use 1–100% portfolio equity per trade.');
    if (!['trigger', 'close-confirmation', 'same-close'].includes(entryTiming)) throw new PresetError('Select trigger, same-close or next-open confirmation entry timing.');
    const previous=id?await this.draft(id):null;
    const row=await this.db.prepare('SELECT * FROM settings_presets WHERE id=?').get(presetId??'');
    if(!row&&!(config&&execution))throw new PresetError('Select a saved strategy preset.',404);
    const saved=row?JSON.parse(row.settings_json):previous;
    const settings=presetSettings(config??saved.config,{...(execution??saved.execution),startingCapital,allocationPct:100});
    const definition = {
      ...portfolioPolicy,
      engineVersion: 6,
      allocationMode,
      entryTiming,
      maximumPositions,
      earningsDaysBefore,
      ...(earningsDaysBefore > 0 && closeSameSectorForEarnings === true ? {closeSameSectorForEarnings: true} : {}),
      ...settings,
      symbols: [...symbols].sort(),
      presetId:presetId??previous?.presetId??null,
      presetName:row?.name??previous?.presetName??'Custom settings',
      ...(previous?.sourceVersionId?{sourceVersionId:previous.sourceVersionId}:{})
    };
    if(customSize)definition.capitalPerTradePct=capitalPerTradePct;
    if(allocationMode==='fixed-slots'&&riskPerTradePct!=null&&riskPerTradePct!==''){
      if(!Number.isFinite(riskPerTradePct)||riskPerTradePct<0.01||riskPerTradePct>100)throw new PresetError('Use 0.01–100% portfolio equity for risk per trade.');
      definition.riskPerTradePct=riskPerTradePct;
    }
    return {id:id??null,name:name.trim(),...definition,definition_json:JSON.stringify(definition)};
  }
  async saveDraft(body) {
    const draft=await this.prepareDraft(body),id=draft.id??randomUUID();
    await this.db.prepare('INSERT INTO portfolio_drafts VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,definition_json=excluded.definition_json,updated_at=excluded.updated_at').run(id,draft.name,draft.definition_json,new Date().toISOString());
    return this.draft(id);
  }
  async copyVersion(versionId) {
    const version=await this.version(versionId);if(!version)throw new PresetError('Portfolio version not found.',404);
    const id=randomUUID(),definition={...JSON.parse(version.definition_json),sourceVersionId:version.id};
    await this.db.prepare('INSERT INTO portfolio_drafts VALUES(?,?,?,?)').run(id,version.name,JSON.stringify(definition),new Date().toISOString());
    return this.draft(id);
  }
  async ensureVersion(id) {
    const draft=await this.draft(id);if(!draft)throw new PresetError('Portfolio draft not found.',404);
    const hash=createHash('sha256').update(draft.definition_json).digest('hex');
    const existing=await this.db.prepare('SELECT id FROM portfolio_versions WHERE draft_id=? AND hash=? AND name=? ORDER BY id DESC LIMIT 1').get(id,hash,draft.name);
    return existing?this.version(existing.id):this.freeze(id);
  }
  async freeze(id) {
    const d = await this.draft(id);
    if (!d) throw new PresetError('Select a saved portfolio draft.', 404);
    const definition = JSON.parse(d.definition_json),
      json = JSON.stringify(definition),
      hash = createHash('sha256').update(json).digest('hex');
    const result = await this.db.prepare('INSERT INTO portfolio_versions(draft_id,name,definition_json,hash,created_at) VALUES(?,?,?,?,?)').run(id, d.name, json, hash, new Date().toISOString());
    return await this.version(Number(result.lastInsertRowid));
  }
  async saveRun(version, warmupFrom, startDate, endDate, datasets, earningsInputs) {
    const result = portfolioBacktest(datasets, version, {
        startDate,
        endDate,
        earningsInputs
      }),
      id = randomUUID();
    await this.db.prepare('INSERT INTO portfolio_runs VALUES(?,?,?,?,?,?,?,?)').run(id, version.id, warmupFrom, startDate, endDate, new Date().toISOString(), JSON.stringify(datasets), JSON.stringify(result));
    return await this.run(id);
  }
  async run(id, inputs = false) {
    const row = await this.db.prepare('SELECT * FROM portfolio_runs WHERE id=?').get(id);
    if (!row) return null;
    return {
      id: row.id,
      versionId: row.version_id,
      warmupFrom: row.warmup_from,
      startDate: row.start_date,
      endDate: row.end_date,
      createdAt: row.created_at,
      result: JSON.parse(row.result_json),
      ...(inputs ? {
        datasets: JSON.parse(row.input_json),
        version: await this.version(row.version_id)
      } : {})
    };
  }
  async assertIdle(now = new Date()) {
    const c = await this.control();
    if (c.lease_until && c.lease_until > now.toISOString()) throw new PresetError('A portfolio scan is running. Wait for it to finish.', 409);
    return c;
  }
  async deploy(versionId, warmupFrom, now = new Date()) {
    const v = await this.version(versionId);
    if (!v) throw new PresetError('Select a frozen portfolio version.', 404);
    const today = marketTime(now.toISOString()).slice(0, 10);
    validateRange(v.symbols[0], warmupFrom, today);
    await this.db.exec('BEGIN IMMEDIATE');
    try {
      const c = await this.assertIdle(now);
      if (c.snapshot?.openTrade || c.snapshot?.openTrades?.length) throw new PresetError('Keep the deployed version until its open paper position closes.', 409);
      if (await this.db.prepare("SELECT name FROM sqlite_master WHERE name='forward_control'").get()) {
        const old = await this.db.prepare('SELECT * FROM forward_control WHERE id=1').get();
        if (old?.enabled || old?.lease_until > now.toISOString()) throw new PresetError('Pause legacy Forward monitoring and wait for its scan before portfolio deployment.', 409);
        if (old?.revision_id && (await this.db.prepare('SELECT snapshot_json FROM forward_progress WHERE revision_id=?').all(old.revision_id)).some(r => JSON.parse(r.snapshot_json).openTrade)) throw new PresetError('A legacy paper position is still open; finish it before portfolio deployment.', 409);
      }
      if (await this.db.prepare('SELECT version_id FROM portfolio_live_candles WHERE version_id=? LIMIT 1').get(v.id)) throw new PresetError('This version already has a Forward history. Resume it if still deployed, or freeze a new version for a fresh deployment.', 409);
      await this.db.prepare('UPDATE portfolio_live SET version_id=?,warmup_from=?,enabled=0,baseline_at=NULL,watermark=NULL,snapshot_json=NULL,last_scan=NULL,error=NULL WHERE id=1').run(v.id, warmupFrom);
      await this.db.exec('COMMIT');
    } catch (e) {
      await this.db.exec('ROLLBACK');
      throw e;
    }
  }
  async setEnabled(enabled) {
    if (typeof enabled !== 'boolean') throw new PresetError('Invalid monitoring state.');
    await this.db.exec('BEGIN IMMEDIATE');
    try {
      const c = await this.control();
      if (enabled && !c.version_id) throw new PresetError('Deploy a frozen portfolio version first.');
      if (enabled && legacyIsBusy(this.db)) throw new PresetError('Pause legacy monitoring and finish any open legacy position before starting portfolio monitoring.', 409);
      await this.db.prepare('UPDATE portfolio_live SET enabled=?,last_scan=NULL WHERE id=1').run(enabled ? 1 : 0);
      await this.db.exec('COMMIT');
    } catch (e) {
      await this.db.exec('ROLLBACK');
      throw e;
    }
  }
  async event(version, symbol, identity, kind, date, now, detail, notify = false) {
    const wall = s => Date.parse(s.replace(' ', 'T') + ':00Z');
    if (kind !== 'Baseline' && wall(marketTime(now)) - wall(date) > 3 * 3600000) detail = 'Recovered after a monitoring gap. ' + detail;
    await this.db.prepare('INSERT OR IGNORE INTO portfolio_live_events(version_id,symbol,identity,kind,event_at,observed_at,detail,notify) VALUES(?,?,?,?,?,?,?,?)').run(version, symbol, identity, kind, date, now, detail, notify ? 1 : 0);
  }
  async ingest(version, datasets, now = new Date(), earningsInputs) {
    const nowET = marketTime(now.toISOString()),
      wall = Date.parse(nowET.replace(' ', 'T') + ':00Z');
    for (const s of version.symbols) if (!datasets[s]?.length || datasets[s].some(b => Date.parse(b.date.replace(' ', 'T') + ':00Z') + 3600000 > wall)) throw new PresetError('Every portfolio symbol needs completed candles.');
    await this.db.exec('BEGIN IMMEDIATE');
    try {
      const before = await this.control();
      if (before.version_id !== version.id) throw new PresetError('Deployed version changed during scan.', 409);
      const additions=[];
      for(const symbol of version.symbols)for(const b of datasets[symbol])if(!before.watermark||b.date>before.watermark)additions.push({version_id:version.id,symbol,date:b.date,open:b.open,high:b.high,low:b.low,close:b.close,volume:b.volume});
      await this.db.bulk('portfolio_live_candles',additions);
      const frozen = Object.fromEntries(await Promise.all(version.symbols.map(async symbol => [symbol, (await this.db.prepare('SELECT date,open,high,low,close,volume FROM portfolio_live_candles WHERE version_id=? AND symbol=? ORDER BY date').all(version.id, symbol)).map(b => ({
        ...b
      }))])));
      const common = version.symbols.map(s => frozen[s].at(-1).date).sort()[0];
      for (const s of version.symbols) frozen[s] = frozen[s].filter(b => b.date <= common);
      const baselineAt = before.baseline_at ?? nowET;
      const key = (setup, bars) => JSON.stringify([setup.h1, setup.hl1, setup.h2].map(p => [bars[p.index].date, p.price]));
      for (const symbol of version.symbols) {
        const bars = frozen[symbol],
          d = detect(bars, version.config);
        if (!before.watermark) {
          await this.event(version.id, symbol, 'baseline', 'Baseline', common, now.toISOString(), 'Portfolio baseline established; historical signals and fills suppressed.');
        } else for (const event of d.events.filter(e => e.date > before.watermark)) {
          const setup = d.setups.find(s => s.id === event.setupId);
          await this.event(version.id, symbol, key(setup, bars), event.kind, event.date, now.toISOString(), event.detail, ['Armed', 'Triggered'].includes(event.kind));
        }
      }
      const result = portfolioBacktest(frozen, version, {
        startDate: baselineAt.slice(0, 10),
        earningsInputs, eligibleAfter: baselineAt
      });
      for (const d of result.decisions) {
        const blockers = d.blockingPositions ?? (d.blockedBy ? [d.blockedBy] : []);
        const blocked = blockers.length ? ` Blocked by ${blockers.map(b => `${b.symbol} trade ${b.tradeId}, entered ${b.entryDate}; ${b.statusAtClose} at candle close`).join('; ')}.` : '';
        await this.event(version.id, d.symbol, `${d.setupId}/${d.code}`, d.action === 'Taken' ? 'Paper entry' : `Paper ${d.action.toLowerCase()}`, d.date, now.toISOString(), d.reason + blocked);
      }
      for (const f of result.fills ?? []) if (f.reason.startsWith('Equal-split')) await this.event(version.id, f.symbol, `fill/${f.id}`, 'Paper rebalance', f.date, now.toISOString(), `${f.reason}: ${f.side} ${f.quantity.toFixed(6)} shares at $${f.price.toFixed(2)}; commission $${f.commission.toFixed(2)}, realized PnL $${f.realizedPnl.toFixed(2)}.`);
      for (const t of result.trades.filter(t => t.exitDate)) await this.event(version.id, t.symbol, `trade/${t.id}`, 'Paper exit', t.exitDate, now.toISOString(), `${t.exitReason}: $${t.exitPrice.toFixed(2)}, net PnL $${t.pnl.toFixed(2)}.`);
      await this.db.prepare('UPDATE portfolio_live SET baseline_at=?,watermark=?,snapshot_json=?,error=NULL WHERE id=1').run(baselineAt, common, JSON.stringify(result));
      await this.db.exec('COMMIT');
      return result;
    } catch (e) {
      await this.db.exec('ROLLBACK');
      throw e;
    }
  }
  async eventChart(id) {
    const event = await this.db.prepare('SELECT * FROM portfolio_live_events WHERE id=?').get(id);
    if (!event) throw new PresetError('Forward event not found.', 404);
    const version = await this.version(event.version_id),
      bars = (await this.db.prepare('SELECT date,open,high,low,close,volume FROM portfolio_live_candles WHERE version_id=? AND symbol=? AND date<=? ORDER BY date').all(version.id, event.symbol, event.event_at)).map(b => ({
        ...b
      }));
    const result = detect(bars, version.config);
    const setup = result.setups.find(s => JSON.stringify([s.h1, s.hl1, s.h2].map(p => [bars[p.index].date, p.price])) === event.identity);
    return {
      event,
      version,
      bars,
      result,
      selected: setup?.id ?? null
    };
  }
  async deploymentComparison() {
    const live = await this.control(),
      simulation = live.version_id ? await this.version(live.version_id) : null;
    const paper = (await this.db.prepare("SELECT name FROM sqlite_master WHERE name='alpaca_control'").get()) ? await this.db.prepare('SELECT version_id FROM alpaca_control WHERE id=1').get() : null;
    const broker = paper?.version_id ? await this.version(paper.version_id) : null,
      differences = [];
    const walk = (a, b, path = '') => {
      for (const key of new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})])) {
        const x = a?.[key],
          y = b?.[key],
          name = path ? `${path}.${key}` : key;
        if (x && y && typeof x === 'object' && typeof y === 'object' && !Array.isArray(x) && !Array.isArray(y)) walk(x, y, name);else if (JSON.stringify(x) !== JSON.stringify(y)) differences.push({
          field: name,
          simulation: x ?? null,
          broker: y ?? null
        });
      }
    };
    if (simulation && broker) walk(JSON.parse(simulation.definition_json), JSON.parse(broker.definition_json));
    return {
      simulationId: simulation?.id ?? null,
      brokerId: broker?.id ?? null,
      differences,
      identicalVersion: !!simulation && simulation.id === broker?.id
    };
  }
  async acknowledge(ids) {
    if (!Array.isArray(ids) || ids.length > 500 || ids.some(i => !Number.isSafeInteger(i) || i < 1)) throw new PresetError('Invalid notification identities.');
    const update = this.db.prepare('UPDATE portfolio_live_events SET read=1 WHERE id=?');
    for (const id of ids) await update.run(id);
  }
  async snapshot(runId) {
    const c = await this.control();
    return {
      activity: await this.db.prepare("SELECT * FROM portfolio_live_events WHERE version_id=? AND kind IN ('Armed','Triggered','Cancelled','Canceled','Ambiguous') ORDER BY event_at DESC,id DESC").all(c.version_id ?? -1),
      comparison: await this.deploymentComparison(),
      drafts: (await this.db.prepare('SELECT * FROM portfolio_drafts ORDER BY updated_at DESC').all()).map(parse),
      versions: (await this.db.prepare('SELECT * FROM portfolio_versions ORDER BY id DESC').all()).map(parse),
      runs: await this.db.prepare('SELECT id,version_id AS versionId,start_date AS startDate,end_date AS endDate,created_at AS createdAt FROM portfolio_runs ORDER BY created_at DESC LIMIT 100').all(),
      run: runId ? await this.run(runId) : null,
      live: {
        version: c.version_id ? await this.version(c.version_id) : null,
        enabled: Boolean(c.enabled),
        scanning: Boolean(c.lease_until && c.lease_until > new Date().toISOString()),
        baselineAt: c.baseline_at,
        watermark: c.watermark,
        lastScan: c.last_scan,
        error: c.error,
        snapshot: c.snapshot
      },
      events: await this.db.prepare('SELECT * FROM portfolio_live_events ORDER BY id DESC LIMIT 300').all()
    };
  }
}
