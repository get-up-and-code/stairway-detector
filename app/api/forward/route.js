import {storageBackend} from '@/lib/storage/runtime.mjs';
import { getCandleCache } from '@/lib/candle-cache.mjs';
import { ForwardStore } from '@/lib/forward-store.mjs';
import { PresetStore, PresetError } from '@/lib/settings-presets.mjs';
import { scanForward } from '@/lib/forward-monitor.mjs';
export const runtime='nodejs';
export const dynamic='force-dynamic';
function snapshot(store,presets) {return {...store.snapshot(),presets:presets.list()};}
export async function GET() {
  if(storageBackend()==='postgres')return Response.json({error:'Legacy Forward is retired. Use the portfolio monitor.'},{status:410});
  try{const cache=getCandleCache(),presets=new PresetStore(cache.db),store=new ForwardStore(cache.db);return Response.json(snapshot(store,presets),{headers:{'Cache-Control':'no-store'}});}
  catch{return Response.json({error:'Unable to load the forward workspace.'},{status:500});}
}
export async function POST(request) {
  if(storageBackend()==='postgres')return Response.json({error:'Legacy Forward is retired.'},{status:410});
  try {
    const text=await request.text();if(text.length>20000)throw new PresetError('Request too large.',413);
    let body;try{body=JSON.parse(text);}catch{throw new PresetError('Invalid forward request.');}
    if(!body||typeof body!=='object')throw new PresetError('Invalid forward request.');
    const cache=getCandleCache(),presets=new PresetStore(cache.db),store=new ForwardStore(cache.db);
    if(body.action==='promote')store.promote(body.presetId,body.warmupFrom);
    else if(body.action==='monitor')store.setEnabled(body.enabled);
    else if(body.action==='watchlist')store.setWatchlist(body.symbols);
    else if(body.action==='acknowledge')store.acknowledge(body.ids);
    else if(body.action==='scan') {
      if(!store.control().revision_id)throw new PresetError('Promote a preset before scanning.');
      await scanForward({cache,force:true});
    } else throw new PresetError('Unknown forward action.');
    return Response.json(snapshot(store,presets));
  } catch(error) {return Response.json({error:error instanceof PresetError||error.status?error.message:'Unable to update the forward workspace.'},{status:error.status??500});}
}
