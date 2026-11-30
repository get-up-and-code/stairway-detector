import { storageHandler } from "@/lib/storage/runtime.mjs";
import { getStorage as getCandleCache } from '@/lib/storage/runtime.mjs';
import { portfolioStore as PortfolioStore } from '@/lib/storage/runtime.mjs';
import { presetStore as PresetStore } from '@/lib/storage/runtime.mjs';
import { PresetError } from '@/lib/settings-presets.mjs';
import { validateRange, loadMarketData } from '@/lib/market-data.mjs';
import { marketTime } from '@/lib/detector.mjs';
import { scanPortfolio } from '@/lib/portfolio-monitor.mjs';
import {loadEarningsInputs} from '@/lib/storage/earnings-inputs.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
async function response(store, presets, run) {
  return Response.json({
    ...(await store.snapshot(run)),
    presets: await presets.list()
  }, {
    headers: {
      'Cache-Control': 'no-store'
    }
  });
}
async function handleGET(request) {
  try {
    const cache = getCandleCache(),
      presets = PresetStore(cache.db),
      store = PortfolioStore(cache.db);
    const params = new URL(request.url).searchParams;
    if (params.has('event')) {
      const id = Number(params.get('event'));
      if (!Number.isSafeInteger(id) || id < 1) return Response.json({
        error: 'Invalid event.'
      }, {
        status: 400
      });
      return Response.json(await store.eventChart(id), {
        headers: {
          'Cache-Control': 'no-store'
        }
      });
    }
    return await response(store, presets, params.get('run'));
  } catch {
    return Response.json({
      error: 'Unable to load portfolios.'
    }, {
      status: 500
    });
  }
}
async function handlePOST(request) {
  try {
    const text = await request.text();
    if (text.length > 30000) throw new PresetError('Portfolio request is too large.', 413);
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      throw new PresetError('Invalid portfolio request.');
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new PresetError('Invalid portfolio request.');
    const cache = getCandleCache(),
      presets = PresetStore(cache.db),
      store = PortfolioStore(cache.db);
    let run;
    if (body.action === 'saveDraft') await store.saveDraft(body);else if (body.action === 'freeze') await store.freeze(body.id);else if (body.action === 'run') {
      const v = await store.version(body.versionId);
      if (!v) throw new PresetError('Select a frozen portfolio version.', 404);
      validateRange(v.symbols[0], body.warmupFrom, body.endDate);
      validateRange(v.symbols[0], body.startDate, body.endDate);
      if (body.warmupFrom > body.startDate) throw new PresetError('Warmup must begin on or before the test start.');
      const today = marketTime(new Date().toISOString()).slice(0, 10);
      if (body.endDate > today) throw new PresetError('Test through must be today or earlier.');
      const datasets = {};
      let count = 0;
      for (const symbol of v.symbols) {
        const data = await loadMarketData({
          cache,
          symbol,
          from: body.warmupFrom,
          to: body.endDate,
          key: process.env.FMP_API_KEY
        });
        datasets[symbol] = data.bars;
        count += data.bars.length;
        if (count > 250000) throw new PresetError('Use a narrower range or fewer symbols (250,000 input candles maximum).');
      }
      const earningsInputs=await loadEarningsInputs({definition:v,from:body.startDate,to:body.endDate});
      run = (await store.saveRun(v, body.warmupFrom, body.startDate, body.endDate, datasets, earningsInputs)).id;
    } else if (body.action === 'deploy') await store.deploy(body.versionId, body.warmupFrom);else if (body.action === 'monitor') await store.setEnabled(body.enabled);else if (body.action === 'scan') {
      if (!(await store.control()).version_id) throw new PresetError('Deploy a portfolio first.');
      await scanPortfolio({
        cache,
        force: true
      });
    } else if (body.action === 'acknowledge') await store.acknowledge(body.ids);else throw new PresetError('Unknown portfolio action.');
    return await response(store, presets, run);
  } catch (error) {
    return Response.json({
      error: error.status ? error.message : 'Unable to update portfolio.'
    }, {
      status: error.status ?? 500
    });
  }
}
export const GET = storageHandler(handleGET);
export const POST = storageHandler(handlePOST);
