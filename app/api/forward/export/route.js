import {storageBackend} from '@/lib/storage/runtime.mjs';
import { getCandleCache } from '@/lib/candle-cache.mjs';
import { ForwardStore } from '@/lib/forward-store.mjs';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export function GET() {
  if(storageBackend()==='postgres')return Response.json({error:'Legacy Forward is retired.'},{status:410});
  try {
    const cache=getCandleCache(),store=new ForwardStore(cache.db);
    const versions=cache.db.prepare('SELECT id FROM forward_revisions ORDER BY id').all().map(r=>store.revision(r.id));
    const progress=cache.db.prepare('SELECT * FROM forward_progress ORDER BY revision_id,symbol').all().map(p=>({versionId:p.revision_id,symbol:p.symbol,baselineAt:p.baseline_at,watermark:p.watermark,lastChecked:p.last_checked,error:p.error,...JSON.parse(p.snapshot_json)}));
    const events=cache.db.prepare('SELECT * FROM forward_events ORDER BY id').all();
    const notifications=cache.db.prepare('SELECT * FROM forward_notifications ORDER BY id').all();
    return Response.json({exportedAt:new Date().toISOString(),paperOnly:true,versions,watchlist:store.watchlist(),progress,events,notifications},{headers:{'Cache-Control':'no-store','Content-Disposition':'attachment; filename="stairway-forward-journal.json"'}});
  }catch{return Response.json({error:'Unable to export the forward journal.'},{status:500});}
}
