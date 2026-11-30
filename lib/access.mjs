import {timingSafeEqual,createHash} from 'node:crypto';
export const sameSecret=(a,b)=>timingSafeEqual(createHash('sha256').update(String(a??'')).digest(),createHash('sha256').update(String(b??'')).digest());
export const cronPaths=new Set(['/api/cron/execution','/api/cron/history']);
export function authorizedCron(request,env=process.env){return Boolean(env.CRON_SECRET&&sameSecret(request.headers.get('authorization'),`Bearer ${env.CRON_SECRET}`));}
export function accessResponse(request,env=process.env){
  const url=new URL(request.url),host=request.headers.get('host')||url.host;
  let hostname;try{hostname=new URL(`http://${host}`).hostname;}catch{return new Response('Invalid host',{status:400});}
  const local=!env.VERCEL&&['localhost','127.0.0.1','[::1]'].includes(hostname);
  if(cronPaths.has(url.pathname))return authorizedCron(request,env)?null:new Response('Unauthorized',{status:401});
  if(local&&!env.STAIRWAY_ACCESS_PASSWORD)return null;
  if(!env.STAIRWAY_ACCESS_PASSWORD)return new Response('Application access is not configured.',{status:503});
  const auth=request.headers.get('authorization')||'';let decoded='';try{if(auth.startsWith('Basic '))decoded=Buffer.from(auth.slice(6),'base64').toString('utf8');}catch{}
  const expected=`${env.STAIRWAY_ACCESS_USER||'stairway'}:${env.STAIRWAY_ACCESS_PASSWORD}`;
  if(!sameSecret(decoded,expected))return new Response('Sign in to Stairway.',{status:401,headers:{'WWW-Authenticate':'Basic realm="Stairway", charset="UTF-8"','Cache-Control':'no-store'}});
  return null;
}
export function assertAppRequest(request,write=false){
  const denied=accessResponse(request);if(denied){const error=new Error('Authentication required.');error.status=denied.status;throw error;}
  const url=new URL(request.url),origin=request.headers.get('origin'),host=request.headers.get('host')||url.host;
  if(write&&origin&&new URL(origin).host!==host){const error=new Error('Cross-origin actions are blocked.');error.status=403;throw error;}
}
