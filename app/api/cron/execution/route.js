import {authorizedCron} from '@/lib/access.mjs';
import {runExecution} from '@/lib/cron.mjs';
export const runtime='nodejs';
export const dynamic='force-dynamic';
export const maxDuration=300;
export async function GET(request){
  if(!authorizedCron(request))return Response.json({error:'Unauthorized'},{status:401});
  if((process.env.VERCEL_ENV&&process.env.VERCEL_ENV!=='production')||process.env.STAIRWAY_CRON_ENABLED!=='true')return Response.json({skipped:true,reason:'Scheduled workers are disabled.'});
  try{const result=await runExecution();return Response.json(result,{status:result.error?503:200,headers:{'Cache-Control':'no-store'}});}catch{return Response.json({error:'Execution invocation failed; persisted state retained.'},{status:503});}
}
