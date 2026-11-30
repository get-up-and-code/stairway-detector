// Bar timestamps are UTC interval starts. Raised stops apply to the next full bar.
export const minuteStopPolicy=Object.freeze({id:'minute-close-v1',timeframe:'1Min',settleMs:35000,maximumQuoteSpread:0.01});
export const minuteCeil=time=>Math.ceil(Date.parse(time)/60000)*60000;
export const settledMinuteEnd=now=>Math.floor((now.getTime()-minuteStopPolicy.settleMs)/60000)*60000;

// Shared with deterministic minute-level verification; never use a wick as evidence.
export function confirmMinuteStop(bars,{start,end,now,history}){
 if(!Array.isArray(bars)||!Number.isFinite(start)||!Number.isFinite(end)||end>settledMinuteEnd(now))throw Error('Invalid settled minute range.');
 const ordered=[...bars].sort((a,b)=>Date.parse(a.t)-Date.parse(b.t));
 let prior=-Infinity,evidence=null;
 for(const b of ordered){
  const at=Date.parse(b.t),prices=[b.o,b.h,b.l,b.c];
  if(!Number.isFinite(at)||at%60000!==0||at<=prior||at<start||at+60000>end||prices.some(p=>typeof p!=='number'||!Number.isFinite(p)||p<=0)||b.l>Math.min(b.o,b.c)||b.h<Math.max(b.o,b.c)||b.l>b.h||!Number.isFinite(b.v)||b.v<=0||!Number.isFinite(b.n)||b.n<1)throw Error('Invalid or out-of-range minute candle; stop confirmation unavailable.');
  prior=at;
  const stop=history.filter(s=>Date.parse(s.effectiveAt)<=at).at(-1)?.price;
  if(stop>0&&b.c<=stop&&!evidence)evidence={policy:minuteStopPolicy.id,bar:{...b},stop,confirmedAt:now.toISOString()};
 }
 return {evidence,lastBarAt:ordered.at(-1)?.t??null};
}
