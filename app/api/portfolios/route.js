import { storageHandler } from "@/lib/storage/runtime.mjs";
import { getStorage as getCandleCache } from '@/lib/storage/runtime.mjs';
import { portfolioStore as PortfolioStore } from '@/lib/storage/runtime.mjs';
import { presetStore as PresetStore } from '@/lib/storage/runtime.mjs';
import { PresetError } from '@/lib/settings-presets.mjs';
import { validateRange, loadMarketData } from '@/lib/market-data.mjs';
import { marketTime } from '@/lib/detector.mjs';
import { scanPortfolio } from '@/lib/portfolio-monitor.mjs';
import {loadEarningsInputs} from '@/lib/storage/earnings-inputs.mjs';
import {portfolioBacktest} from '@/lib/portfolio-engine.mjs';
import {numberPortfolioSnapshot} from '@/lib/portfolio-editor.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
async function response(store, presets, run, selection = {}) {
  return Response.json({
    ...numberPortfolioSnapshot(await store.snapshot(run)),
    presets: await presets.list(),
    ...selection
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
function validateTestRange(body){
  validateRange('TSLA',body.warmupFrom,body.endDate);
  validateRange('TSLA',body.startDate,body.endDate);
  if(body.warmupFrom>body.startDate)throw new PresetError('Warmup must begin on or before the test start.');
  if(body.endDate>marketTime(new Date().toISOString()).slice(0,10))throw new PresetError('Test through must be today or earlier.');
}
async function runTest(cache,store,version,body,preview=false){
  const datasets={};let count=0;
  for(const symbol of version.symbols){
    const data=await loadMarketData({cache,symbol,from:body.warmupFrom,to:body.endDate,key:process.env.FMP_API_KEY});
    datasets[symbol]=data.bars;count+=data.bars.length;
    if(count>250000)throw new PresetError('Use a narrower range or fewer symbols (250,000 input candles maximum).');
  }
  const earningsInputs=await loadEarningsInputs({definition:version,from:body.startDate,to:body.endDate});
  if(preview)return {preview:true,id:null,versionId:null,definition:version,
    warmupFrom:body.warmupFrom,startDate:body.startDate,endDate:body.endDate,
    result:portfolioBacktest(datasets,version,{startDate:body.startDate,endDate:body.endDate,earningsInputs})};
  return store.saveRun(version,body.warmupFrom,body.startDate,body.endDate,datasets,earningsInputs);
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
    let run,selectedDraftId,selectedVersionId;
    if(body.action==='preview'){
      validateTestRange(body);
      const definition=await store.prepareDraft(body);
      return Response.json({run:await runTest(cache,store,definition,body,true)},{headers:{'Cache-Control':'no-store'}});
    }else if(body.action==='copyVersion'){
      if(!Number.isSafeInteger(body.versionId)||body.versionId<1)throw new PresetError('Choose a portfolio version.');
      selectedDraftId=(await store.copyVersion(body.versionId)).id;
    }else if(body.action==='saveVersion'){
      await cache.db.exec('BEGIN IMMEDIATE');
      try{
        const draft=await store.saveDraft(body);
        selectedDraftId=draft.id;selectedVersionId=(await store.ensureVersion(draft.id)).id;
        await cache.db.exec('COMMIT');
      }catch(error){await cache.db.exec('ROLLBACK');throw error;}
    }else if (body.action === 'saveDraft') await store.saveDraft(body);else if (body.action === 'freeze') await store.freeze(body.id);else if (body.action === 'run') {
      const v = await store.version(body.versionId);
      if (!v) throw new PresetError('Select a frozen portfolio version.', 404);
      validateTestRange(body);
      run=(await runTest(cache,store,v,body)).id;
    } else if (body.action === 'deploy') await store.deploy(body.versionId, body.warmupFrom);else if (body.action === 'monitor') await store.setEnabled(body.enabled);else if (body.action === 'scan') {
      if (!(await store.control()).version_id) throw new PresetError('Deploy a portfolio first.');
      await scanPortfolio({
        cache,
        force: true
      });
    } else if (body.action === 'acknowledge') await store.acknowledge(body.ids);else throw new PresetError('Unknown portfolio action.');
    return await response(store, presets, run, {selectedDraftId,selectedVersionId});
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
