import { storageHandler } from "@/lib/storage/runtime.mjs";
import { getStorage as getCandleCache } from '@/lib/storage/runtime.mjs';
import { paperStore as PaperStore } from '@/lib/storage/runtime.mjs';
import { portfolioStore as PortfolioStore } from '@/lib/storage/runtime.mjs';
import { AlpacaPaper, paperConfigured, PaperError, assertLocalPaperRequest as local } from '@/lib/alpaca-paper.mjs';
import { connectPaper, paperTick, resolveUncertain } from '@/lib/paper-execution.mjs';
import { validateRange } from '@/lib/market-data.mjs';
import { marketTime } from '@/lib/detector.mjs';
import {paperWatchlist} from '@/lib/paper-watchlist.mjs';
import {numberPortfolioVersions} from '@/lib/portfolio-editor.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
async function state(store) {
  const snapshot = await store.snapshot();
  if(snapshot.version){
    const rows=await store.db.prepare('SELECT * FROM portfolio_versions ORDER BY id').all();
    const versions=numberPortfolioVersions(rows.map(row=>({...row,...JSON.parse(row.definition_json)})));
    snapshot.version=versions.find(version=>version.id===snapshot.version.id)??snapshot.version;
  }
  return {
    configured: paperConfigured(),
    feed: process.env.ALPACA_DATA_FEED || 'iex',
    heartbeatStale: Boolean(snapshot.control.heartbeat && Date.now() - Date.parse(snapshot.control.heartbeat) > (store.db.kind==='postgres'?180000:30000)),
    ...snapshot
  };
}
async function handleGET(request) {
  try {
    local(request);
    const store = PaperStore(getCandleCache().db);
    const params = new URL(request.url).searchParams;
    if (params.has('setupQuotes') || params.has('setupQuote')) {
      const symbol=params.get('setupQuote');
      const control=await store.control(),version=await store.version();
      if(control.deployment_id!==params.get('deployment') || !version || version.id!==control.version_id ||
        (symbol !== null && !version.symbols.includes(symbol))) {
        throw new PaperError('Quotes are unavailable for this deployment.',404);
      }
      const symbols=symbol === null ? version.symbols : [symbol];
      const api=new AlpacaPaper();
      const {quotes}=await api.quotes(symbols);
      const latest=Object.fromEntries(symbols.flatMap(ticker=>{
        const quote=quotes?.[ticker],ask=Number(quote?.ap);
        return Number.isFinite(ask)&&ask>0&&Number.isFinite(Date.parse(quote?.t))
          ? [[ticker,{ask,at:quote.t,feed:api.feed}]] : [];
      }));
      return Response.json(symbol === null ? {quotes:latest} : {quote:latest[symbol]??null},
        {headers:{'Cache-Control':'no-store'}});
    }
    if (params.has('watchlist')) {
      const symbol = params.get('symbol');
      const scan = await paperWatchlist(store,symbol,Number(params.get('setup')),params.get('armedAt'));
      return Response.json(scan,{headers:{'Cache-Control':'no-store'}});
    }
    const snapshot = await state(store);
    if (new URL(request.url).searchParams.has('export')) {
      const db = store.db;
      return Response.json({
        ...snapshot,
        allOrders: await store.orders(),
        allFills: await db.prepare('SELECT * FROM alpaca_fills ORDER BY id').all(),
        allEvents: await db.prepare('SELECT * FROM alpaca_events ORDER BY id').all()
      }, {
        headers: {
          'Cache-Control': 'no-store',
          'Content-Disposition': 'attachment; filename="stairway-alpaca-paper-journal.json"'
        }
      });
    }
    return Response.json(snapshot, {
      headers: {
        'Cache-Control': 'no-store'
      }
    });
  } catch (e) {
    return Response.json({
      error: e.status ? e.message : 'Unable to read paper execution state.'
    }, {
      status: e.status || 500
    });
  }
}
async function handlePOST(request) {
  try {
    local(request, true);
    const raw = await request.text();
    if (raw.length > 4000) throw new PaperError('Paper action is too large.');
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      throw new PaperError('Invalid paper action.');
    }
    if (!body || typeof body !== 'object') throw new PaperError('Invalid paper action.');
    const cache = getCandleCache(),
      store = PaperStore(cache.db);
    if (body.action === 'deploy') {
      const v = await PortfolioStore(cache.db).version(body.versionId);
      if (!v) throw new PaperError('Select a frozen portfolio version.');
      validateRange(v.symbols[0], body.warmupFrom, marketTime(new Date().toISOString()).slice(0, 10));
      await store.deploy(v, body.warmupFrom);
    } else if (body.action === 'connect') await connectPaper({
      cache
    });else if (body.action === 'mode') await store.mode(body.mode);else if (body.action === 'tick') await paperTick({
      cache,
      scan: false
    });else if (body.action === 'resolve') await resolveUncertain({
      cache,
      id: body.id
    });else throw new PaperError('Unknown paper action.');
    return Response.json(await state(store), {
      headers: {
        'Cache-Control': 'no-store'
      }
    });
  } catch (e) {
    return Response.json({
      error: e.status ? e.message : 'Unable to update paper execution state.'
    }, {
      status: e.status || 500
    });
  }
}
export const GET = storageHandler(handleGET);
export const POST = storageHandler(handlePOST);
