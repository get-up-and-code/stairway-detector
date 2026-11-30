import { storageHandler } from "@/lib/storage/runtime.mjs";
import { getStorage as getCandleCache } from '@/lib/storage/runtime.mjs';
import { loadMarketData, validateRange, MarketDataError } from '@/lib/market-data.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
async function respond(request, refresh) {
  const params = new URL(request.url).searchParams;
  const symbol = params.get('symbol') ?? 'TSLA',
    from = params.get('from'),
    to = params.get('to');
  try {
    validateRange(symbol, from, to);
    const data = await loadMarketData({
      cache: getCandleCache(),
      symbol,
      from,
      to,
      refresh,
      key: process.env.FMP_API_KEY
    });
    return Response.json(data, {
      headers: {
        'Cache-Control': 'no-store'
      }
    });
  } catch (error) {
    return Response.json({
      error: error instanceof MarketDataError ? error.message : 'Unable to access the local candle database. Use Node 22.13+ and a writable project data folder.'
    }, {
      status: error instanceof MarketDataError ? error.status : 500
    });
  }
}
async function handleGET(request) {
  return await respond(request, false);
}
async function handlePOST(request) {
  return await respond(request, true);
}
export const GET = storageHandler(handleGET);
export const POST = storageHandler(handlePOST);
