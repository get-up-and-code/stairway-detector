import { storageHandler } from "@/lib/storage/runtime.mjs";
import { getStorage as getCandleCache } from '@/lib/storage/runtime.mjs';
import { portfolioStore as PortfolioStore } from '@/lib/storage/runtime.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
async function handleGET(request) {
  try {
    const cache = getCandleCache(),
      store = PortfolioStore(cache.db),
      id = new URL(request.url).searchParams.get('run');
    const value = id ? await store.run(id, true) : {
      exportedAt: new Date().toISOString(),
      paperOnly: true,
      ...(await store.snapshot()),
      events: await cache.db.prepare('SELECT * FROM portfolio_live_events ORDER BY id').all()
    };
    if (!value) return Response.json({
      error: 'Run not found.'
    }, {
      status: 404
    });
    return Response.json(value, {
      headers: {
        'Cache-Control': 'no-store',
        'Content-Disposition': `attachment; filename="stairway-portfolio-${id ? 'run' : 'journal'}.json"`
      }
    });
  } catch {
    return Response.json({
      error: 'Unable to export portfolio.'
    }, {
      status: 500
    });
  }
}
export const GET = storageHandler(handleGET);
