import { stopLocksInProfit } from '../profit-gated-stop.mjs';
// Async Postgres repository. Signal and execution calculations use the shared engines.
import { createHash, randomUUID } from 'node:crypto';
import { PaperError, terminalOrder } from '../alpaca-paper.mjs';
import { minuteStopPolicy } from '../minute-stops.mjs';
const parse = row => row ? {
  ...row,
  ...(row.detail_json ? JSON.parse(row.detail_json) : {})
} : null;
export class PaperStore {
  constructor(db) {
    this.db = db;
  }
  async control() {
    return await this.db.prepare('SELECT * FROM alpaca_control WHERE id=1').get();
  }
  async event(kind, detail, now = new Date()) {
    await this.db.prepare('INSERT INTO alpaca_events(date,kind,detail) VALUES(?,?,?)').run(now.toISOString(), kind, detail);
  }
  async version() {
    const id = (await this.control()).version_id;
    if (!id) return null;
    const row = await this.db.prepare('SELECT * FROM portfolio_versions WHERE id=?').get(id);
    return row ? {
      ...row,
      ...JSON.parse(row.definition_json)
    } : null;
  }
  async trades() {
    return (await this.db.prepare('SELECT * FROM alpaca_trades WHERE deployment_id=? ORDER BY rowid').all((await this.control()).deployment_id ?? '')).map(parse);
  }
  async orders() {
    const context=this.db.context.getStore(),revision=context?.revisions.get('alpaca_orders')??0;
    if(context&&this.orderContext===context&&this.orderRevision===revision&&this.orderCache)return this.orderCache;
    const rows=await this.db.prepare('SELECT * FROM alpaca_orders ORDER BY rowid').all();
    this.orderCache=rows.map(row=>({...row,request:JSON.parse(row.request_json)}));
    this.orderContext=context;this.orderRevision=revision;
    return this.orderCache;
  }
  async batch() {
    return parse(await this.db.prepare("SELECT * FROM alpaca_batches WHERE status='active' ORDER BY rowid LIMIT 1").get());
  }
  async signal(id) {
    return parse(await this.db.prepare('SELECT * FROM alpaca_signals WHERE id=?').get(id));
  }
  async deploy(version, warmupFrom) {
    if (version.entryTiming !== 'same-close' && version.engineVersion !== 3) throw new PaperError('Alpaca V1 supports same-close confirmation portfolios. Freeze one with that entry timing.');
    if (version.execution.entrySession !== 'regular') throw new PaperError('Alpaca V1 supports regular-hours entries with optional overnight catch-up.');
    if (!['fixed-slots', 'equal-split'].includes(version.allocationMode)) throw new PaperError('Unsupported paper allocation mode.');
    await this.db.exec('BEGIN IMMEDIATE');
    try {
      const c = await this.control();
      if ((await this.batch()) || c.mode !== 'paused' || c.lease_until && c.lease_until > new Date().toISOString() || (await this.trades()).some(t => t.quantity > 1e-6) || (await this.orders()).some(o => !terminalOrder(o.status))) throw new PaperError('Pause paper execution and finish all owned positions and orders before replacing its version.', 409);
      await this.db.prepare('UPDATE alpaca_control SET version_id=?,deployment_id=?,warmup_from=?,history_hour=NULL,history_updated=NULL,baseline=NULL,watermark=NULL,last_scan=NULL,error=NULL WHERE id=1').run(version.id, randomUUID(), warmupFrom);
      await this.db.prepare("UPDATE alpaca_signals SET status='stale' WHERE status='ready'").run();
      await this.event('Deployment', `Frozen portfolio v${version.id}; paused; next scan establishes a baseline.`);
      await this.db.exec('COMMIT');
    } catch (e) {
      await this.db.exec('ROLLBACK');
      throw e;
    }
  }
  async mode(mode) {
    if (!['paused', 'observe', 'automate'].includes(mode)) throw new PaperError('Invalid paper mode.');
    const c = await this.control();
    if (!c.version_id) throw new PaperError('Deploy a paper portfolio first.');
    if (mode === 'automate' && !c.account_id) throw new PaperError('Connect and verify a dedicated Alpaca paper account first.');
    await this.db.prepare('UPDATE alpaca_control SET mode=?,error=NULL WHERE id=1').run(mode);
    if (mode !== 'automate') await this.db.prepare("UPDATE alpaca_signals SET status='observed' WHERE status='ready'").run();
    await this.event('Mode', `${mode}. Pausing entries never disables management of owned positions.`);
  }
  async acquire(now = new Date()) {
    const owner = randomUUID();
    const expires = new Date(now.getTime() + 120000).toISOString();
    const changed = (await this.db.prepare('UPDATE alpaca_control SET lease_owner=?,lease_until=?,heartbeat=? WHERE id=1 AND (lease_until IS NULL OR lease_until<?)').run(owner,expires,now.toISOString(),now.toISOString())).changes;
    if(changed)this.db.setOwner(owner);
    return changed ? owner : null;
  }
  async renew(owner) {
    if(Date.now()>=(this.db.context.getStore()?.deadline??Infinity)){const e=new PaperError('Continuing next scheduled invocation.',202);e.code='STAIRWAY_YIELD';throw e;}
    const now = new Date();
    const changed = (await this.db.prepare('UPDATE alpaca_control SET lease_until=?,heartbeat=? WHERE lease_owner=? AND lease_until>?').run(new Date(now.getTime()+120000).toISOString(),now.toISOString(),owner,now.toISOString())).changes;
    if(!changed)throw new PaperError('Paper worker lease lost.',409);
  }
  async release(owner) {
    this.db.setOwner(null);
    await this.db.prepare('UPDATE alpaca_control SET lease_owner=NULL,lease_until=NULL WHERE lease_owner=?').run(owner);
  }
  async rememberSignal(version, symbol, at, setup, status, detail) {
    const key = createHash('sha256').update(JSON.stringify([(await this.control()).deployment_id, version.id, symbol, at, setup.h1, setup.hl1, setup.h2])).digest('hex');
    const inserted = await this.db.prepare('INSERT OR IGNORE INTO alpaca_signals VALUES(?,?,?,?,?,?)').run(key, version.id, symbol, at, status, JSON.stringify({
      setup,
      detail
    }));
    if (inserted.changes) await this.event('Signal', `${symbol} · ${at} ET · ${status}: ${detail}`);
    return await this.signal(key);
  }
  async signalStatus(id, status, detail) {
    const s = await this.signal(id);
    await this.db.prepare('UPDATE alpaca_signals SET status=?,detail_json=? WHERE id=?').run(status, JSON.stringify({
      setup: s.setup,
      detail
    }), id);
  }
  async createTrade(signal) {
    const id = 'pt-' + signal.id.slice(0, 24);
    await this.db.prepare('INSERT OR IGNORE INTO alpaca_trades(id,signal_id,deployment_id,symbol,stop,detail_json) VALUES(?,?,?,?,?,?)').run(id, signal.id, (await this.control()).deployment_id, signal.symbol, signal.setup.stop, JSON.stringify({
      executionPolicy: minuteStopPolicy.id,
      setup: signal.setup,
      higherLows: signal.setup.initialHigherLows ?? [signal.setup.hl1],
      entryReference: signal.setup.entry,
      referenceClose: signal.referenceClose ?? null,
      signalAt: signal.signal_at,
      initialStop: signal.setup.stop
    }));
    return (await this.trades()).find(t => t.id === id);
  }
  async createBatch(signal, plan, now = new Date()) {
    const id = 'pb-' + signal.id.slice(0, 24);
    await this.db.prepare('INSERT OR IGNORE INTO alpaca_batches VALUES(?,?,?,?,?)').run(id, signal.id, 'active', now.toISOString(), JSON.stringify(plan));
    await this.signalStatus(signal.id, 'executing', 'Persistent allocation batch created.');
    return await this.batch();
  }
  async finishBatch(id, status) {
    await this.db.prepare('UPDATE alpaca_batches SET status=? WHERE id=?').run(status, id);
    const b = await this.db.prepare('SELECT signal_id FROM alpaca_batches WHERE id=?').get(id);
    if (b) await this.signalStatus(b.signal_id, status, status === 'completed' ? 'Broker allocation completed.' : 'Allocation interrupted; actual fills retained and stops restored.');
  }
  async intent({
    key,
    batchId = null,
    tradeId,
    symbol,
    side,
    purpose,
    body
  }, now = new Date()) {
    const id = 'swp-' + createHash('sha256').update(key).digest('hex').slice(0, 32);
    await this.db.prepare('INSERT OR IGNORE INTO alpaca_orders(id,batch_id,trade_id,symbol,side,purpose,status,created_at,updated_at,request_json) VALUES(?,?,?,?,?,?,?,?,?,?)').run(id, batchId, tradeId, symbol, side, purpose, 'planned', now.toISOString(), now.toISOString(), JSON.stringify({
      ...body,
      symbol,
      side,
      client_order_id: id
    }));
    return (await this.orders()).find(o => o.id === id);
  }
  async sending(id) {
    await this.db.prepare("UPDATE alpaca_orders SET status='sending',updated_at=? WHERE id=? AND status='planned'").run(new Date().toISOString(), id);
  }
  async reconcile(order, now = new Date()) {
    await this.db.exec('BEGIN IMMEDIATE');
    try {
      const local = await this.db.prepare('SELECT * FROM alpaca_orders WHERE id=?').get(order.client_order_id);
      if (!local) throw new PaperError('Unowned broker order cannot be applied.');
      const qty = Number(order.filled_qty || 0),
        value = qty * Number(order.filled_avg_price || 0),
        delta = qty - local.filled_quantity;
      if (!Number.isFinite(qty) || !Number.isFinite(value) || delta < -1e-7 || value < local.filled_value - 1e-5 || delta <= 1e-8 && Math.abs(value - local.filled_value) > 0.01) throw new PaperError('Broker fill totals changed unexpectedly; reconciliation required.', 409);
      if (delta > 1e-8) {
        const t = await this.db.prepare('SELECT * FROM alpaca_trades WHERE id=?').get(local.trade_id);
        if (!t) throw new PaperError('Missing owned trade for broker fill.');
        const price = (value - local.filled_value) / delta;
        if (!(price > 0)) throw new PaperError('Invalid broker fill price.');
        if (local.side === 'sell' && delta > t.quantity + 1e-6) throw new PaperError('Broker sale exceeds the owned quantity; entries halted.', 409);
        const realized = local.side === 'sell' ? (price - t.basis) * delta : 0,
          newQuantity = local.side === 'buy' ? t.quantity + delta : Math.max(0, t.quantity - delta),
          basis = local.side === 'buy' ? (t.quantity * t.basis + delta * price) / newQuantity : t.basis;
        await this.db.prepare('UPDATE alpaca_trades SET quantity=?,basis=?,realized=realized+? WHERE id=?').run(newQuantity, basis, realized, t.id);
        const detail = JSON.parse(t.detail_json);
        if (local.side === 'buy' && !detail.firstFillAt) await this.db.prepare('UPDATE alpaca_trades SET detail_json=? WHERE id=?').run(JSON.stringify({
          ...detail,
          firstFillAt: order.filled_at || now.toISOString()
        }), t.id);
        const version = await this.version(),
          lows = detail.higherLows ?? [];
        if (local.side === 'buy' && version.execution.stopMode !== 'fixed' && lows.length >= (version.execution.stopMode === 'structure' ? 1 : 2)) {
          const anchor = lows.at(version.execution.stopMode === 'structure' ? -1 : -2),
            candidate = Math.round((anchor.price - version.config.stopBuffer) * 100) / 100;
          const stop = (!version.execution.profitGatedTrailing || stopLocksInProfit(candidate, {basis, quantity: newQuantity})) ? Math.max(t.stop, candidate) : t.stop;
          await this.db.prepare('UPDATE alpaca_trades SET stop=? WHERE id=?').run(stop, t.id);
          if (stop > t.stop && detail.minuteStop) {
            detail.minuteStop.history.push({
              effectiveAt: now.toISOString(),
              price: stop
            });
            await this.db.prepare('UPDATE alpaca_trades SET detail_json=? WHERE id=?').run(JSON.stringify(detail), t.id);
          }
        }
        await this.db.prepare('INSERT INTO alpaca_fills(order_id,cumulative_quantity,date,symbol,side,quantity,price,realized) VALUES(?,?,?,?,?,?,?,?)').run(local.id, qty, order.filled_at || now.toISOString(), local.symbol, local.side, delta, price, realized);
        await this.event('Fill', `${local.symbol}: ${local.side} ${delta.toFixed(6)} @ $${price.toFixed(4)}; ${local.purpose}; realized $${realized.toFixed(2)}.`, now);
      }
      await this.db.prepare('UPDATE alpaca_orders SET status=?,broker_id=?,filled_quantity=?,filled_value=?,updated_at=?,response_json=? WHERE id=?').run(local.status === 'cancel_requested' && !terminalOrder(order.status) ? 'cancel_requested' : order.status, order.id, qty, value, now.toISOString(), JSON.stringify(order), local.id);
      await this.db.exec('COMMIT');
    } catch (e) {
      await this.db.exec('ROLLBACK');
      throw e;
    }
  }
  async snapshot() {
    const c = await this.control();
    return {
      executionPolicy: minuteStopPolicy,
      backtestComparable: false,
      control: {
        ...c,
        account_json: undefined,
        account: c.account_json ? JSON.parse(c.account_json) : null
      },
      version: await this.version(),
      trades: await this.trades(),
      orders: (await this.orders()).slice(-150),
      batch: await this.batch(),
      signals: (await this.db.prepare('SELECT * FROM alpaca_signals ORDER BY rowid DESC LIMIT 100').all()).map(parse),
      fills: await this.db.prepare('SELECT * FROM alpaca_fills ORDER BY id DESC LIMIT 200').all(),
      events: await this.db.prepare('SELECT * FROM alpaca_events ORDER BY id DESC LIMIT 150').all()
    };
  }
}
