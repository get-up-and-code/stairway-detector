import {assertAppRequest} from '../access.mjs';
import {AsyncLocalStorage} from 'node:async_hooks';
import {getCandleCache} from '../candle-cache.mjs';
import {PresetStore} from '../settings-presets.mjs';
import {PortfolioStore} from '../portfolio-store.mjs';
import {PaperStore} from '../paper-store.mjs';
import {PresetStore as PgPresetStore} from './presets.mjs';
import {PortfolioStore as PgPortfolioStore} from './portfolio.mjs';
import {PaperStore as PgPaperStore} from './paper.mjs';
import {PostgresCache} from './cache.mjs';
import {getPostgres} from './postgres.mjs';
export function storageBackend(env=process.env){const mode=env.STAIRWAY_STORAGE||(env.VERCEL?'postgres':'sqlite');if(!['sqlite','postgres'].includes(mode))throw Error('Unknown storage backend.');if(env.VERCEL&&mode!=='postgres')throw Error('Vercel requires Postgres storage.');return mode;}
let pgCache;
export function getStorage(){return storageBackend()==='postgres'?(pgCache??=new PostgresCache(getPostgres())):getCandleCache();}
export const presetStore=db=>db.kind==='postgres'?new PgPresetStore(db):new PresetStore(db);
export const portfolioStore=db=>db.kind==='postgres'?new PgPortfolioStore(db):new PortfolioStore(db);
export const paperStore=db=>db.kind==='postgres'?new PgPaperStore(db):new PaperStore(db);
const localContext=new AsyncLocalStorage(),queues=new WeakMap();
export async function withStorage(cache,fn){
  if(cache.db.kind==='postgres')return cache.db.session(fn);
  if(localContext.getStore()===cache.db)return fn();
  const previous=queues.get(cache.db)??Promise.resolve();let release;
  const next=new Promise(resolve=>{release=resolve;});queues.set(cache.db,next);
  await previous;try{return await localContext.run(cache.db,fn);}finally{release();if(queues.get(cache.db)===next)queues.delete(cache.db);}
}
export const storageHandler=handler=>async request=>{
  try{assertAppRequest(request,!['GET','HEAD'].includes(request.method));}
  catch(e){return Response.json({error:e.message},{status:e.status||401});}
  return withStorage(getStorage(),()=>handler(request));
};
