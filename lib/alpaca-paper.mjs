import {assertAppRequest} from './access.mjs';
const trading='https://paper-api.alpaca.markets';
const data='https://data.alpaca.markets';
const calendars=new Map();
export class PaperError extends Error {constructor(message,status=400){super(message);this.status=status;}}
export const terminalOrder=s=>['filled','canceled','expired','rejected','replaced','done_for_day'].includes(s);
export function assertLocalPaperRequest(request,write=false){
 if(process.env.STAIRWAY_STORAGE==='postgres'||process.env.VERCEL)return assertAppRequest(request,write);
 const url=new URL(request.url),host=request.headers.get('host')||url.host;let external;
 try{external=new URL(`${url.protocol}//${host}`);}catch{throw new PaperError('Invalid local host.',403);}
 if(!['localhost','127.0.0.1','[::1]'].includes(external.hostname))throw new PaperError('Paper execution controls are local-computer only.',403);
 const origin=request.headers.get('origin');if(write&&origin&&origin!==external.origin)throw new PaperError('Cross-origin paper actions are blocked.',403);
}
export function paperConfigured(env=process.env){return Boolean(env.ALPACA_PAPER_KEY_ID&&env.ALPACA_PAPER_SECRET_KEY);}
export class AlpacaPaper {
 constructor({env=process.env,fetcher=fetch}={}){this.env=env;this.fetcher=fetcher;if(!paperConfigured(env))throw new PaperError('Add ALPACA_PAPER_KEY_ID and ALPACA_PAPER_SECRET_KEY to .env.local and restart.',503);this.feed=env.ALPACA_DATA_FEED||'iex';if(!['iex','sip'].includes(this.feed))throw new PaperError('ALPACA_DATA_FEED must be iex or sip.');}
 async request(path,{method='GET',body,marketData=false,missing=false}={}){
  let response;try{response=await this.fetcher((marketData?data:trading)+path,{method,headers:{'APCA-API-KEY-ID':this.env.ALPACA_PAPER_KEY_ID,'APCA-API-SECRET-KEY':this.env.ALPACA_PAPER_SECRET_KEY,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{}),cache:'no-store',signal:AbortSignal.timeout(15000)});}catch{throw new PaperError('Alpaca request interrupted. Order status must be reconciled before any retry.',502);}
  if(missing&&response.status===404)return null;
  if(!response.ok){const error=new PaperError(`Alpaca paper API returned HTTP ${response.status}; check the account and order journal.`,response.status>=500?502:409);error.brokerStatus=response.status;throw error;}
  if(response.status===204)return null;
  try{return await response.json();}catch{throw new PaperError('Alpaca returned unreadable data; reconciliation required.',502);}
 }
 account(){return this.request('/v2/account');}
 positions(){return this.request('/v2/positions');}
 orders(){return this.request('/v2/orders?status=open&limit=500&nested=false');}
 order(clientId){return this.request(`/v2/orders:by_client_order_id?client_order_id=${encodeURIComponent(clientId)}`,{missing:true});}
 asset(symbol){return this.request(`/v2/assets/${encodeURIComponent(symbol)}`);}
 clock(){return this.request('/v2/clock');}
 tradingCalendar(from,to){return this.request(`/v2/calendar?start=${encodeURIComponent(from)}&end=${encodeURIComponent(to)}`);}
 async tradingDay(day){if(!calendars.has(day)){const rows=await this.request(`/v2/calendar?start=${day}&end=${day}`);calendars.set(day,rows.some(row=>row.date===day));}return calendars.get(day);}
 quotes(symbols){return symbols.length?this.request(`/v2/stocks/quotes/latest?symbols=${symbols.map(encodeURIComponent).join(',')}&feed=${this.feed}`,{marketData:true}):Promise.resolve({quotes:{}});}
 async minuteBars(symbol,start,end){
  const bars=[],tokens=new Set();let token;
  do{
   const query=new URLSearchParams({symbols:symbol,timeframe:'1Min',start,end,feed:this.feed,adjustment:'raw',sort:'asc',limit:'10000',...(token?{page_token:token}:{})});
   const response=await this.request(`/v2/stocks/bars?${query}`,{marketData:true});
   if(!response?.bars||typeof response.bars!=='object'||(response.bars[symbol]!==undefined&&!Array.isArray(response.bars[symbol])))throw new PaperError('Unreadable minute candles; stop confirmation unavailable.',502);
   bars.push(...(response.bars[symbol]??[]));token=response.next_page_token;
   if(token&&(typeof token!=='string'||tokens.has(token)||tokens.size>=20))throw new PaperError('Invalid minute candle pagination; stop confirmation unavailable.',502);
   if(token)tokens.add(token);
  }while(token);
  return bars;
 }
 submit(body){if(!body.client_order_id)throw new PaperError('Every paper order requires a persistent client ID.');return this.request('/v2/orders',{method:'POST',body});}
 cancel(id){return this.request(`/v2/orders/${encodeURIComponent(id)}`,{method:'DELETE'});}
}

export function freshQuote(quote,now=new Date(),maximumAgeMs=15000){
 const time=Date.parse(quote?.t),bid=Number(quote?.bp),ask=Number(quote?.ap);
 if(!Number.isFinite(time)||now.getTime()-time>maximumAgeMs||time>now.getTime()+5000||!Number.isFinite(bid)||!Number.isFinite(ask)||!(bid>0)||ask<bid)throw new PaperError('Missing or stale executable quote; no new order submitted.',409);
 return {bid,ask,at:quote.t};
}
export const quantityString=q=>Math.floor((q+1e-10)*1e6)/1e6+'';
