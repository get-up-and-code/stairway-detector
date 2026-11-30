// Behavioral measurements use prices through asOf only; no strategy PnL enters ranking.
export const behaviorPolicy = Object.freeze({lookback:60,atrPeriod:14,minimumDollarVolume:100_000_000,topFraction:1/3});
export function median(values) {const sorted=[...values].sort((a,b)=>a-b),n=sorted.length;return n?n%2?sorted[(n-1)/2]:(sorted[n/2-1]+sorted[n/2])/2:null;}
export function dailyBars(bars,through) {
  const days=new Map();
  for(const bar of [...bars].sort((a,b)=>a.date.localeCompare(b.date))){
    const day=bar.date.slice(0,10),weekday=new Date(`${day}T12:00:00Z`).getUTCDay();
    if(day>through||weekday===0||weekday===6)continue;
    if(!days.has(day))days.set(day,{date:day,open:bar.open,high:bar.high,low:bar.low,close:bar.close,volume:0,dollarVolume:0,candles:0});
    const d=days.get(day);d.high=Math.max(d.high,bar.high);d.low=Math.min(d.low,bar.low);d.close=bar.close;d.volume+=bar.volume;d.dollarVolume+=bar.close*bar.volume;d.candles++;
  }
  return [...days.values()];
}
export function measureBehavior(bars,asOf) {
  const {lookback,atrPeriod}=behaviorPolicy;
  const daily=dailyBars(bars,asOf),needed=lookback+atrPeriod;
  if(daily.length<needed)return {ready:false,reason:`Need ${needed} observed sessions; have ${daily.length}.`,sessions:daily.length};
  const history=daily.slice(-needed),window=history.slice(-lookback),anchor=history.at(-lookback-1);
  const atrs=[],gaps=[],moves=[];let atr=0;
  for(let i=0;i<history.length;i++){
    const d=history[i],previous=history[i-1];
    const tr=previous?Math.max(d.high-d.low,Math.abs(d.high-previous.close),Math.abs(d.low-previous.close)):d.high-d.low;
    if(i<atrPeriod)atr+=tr/atrPeriod;else {if(atr>0)gaps.push(Math.abs(d.open-previous.close)/atr);atr=(atr*(atrPeriod-1)+tr)/atrPeriod;atrs.push(100*atr/d.close);moves.push(Math.abs(d.close-previous.close));}
  }
  const path=moves.reduce((a,b)=>a+b,0),last=window.at(-1),change=last.close-anchor.close;
  const stale=(Date.parse(asOf)-Date.parse(last.date))/86400000>7;
  return {ready:!stale,reason:stale?'Latest cached session is more than seven calendar days old.':null,firstSession:window[0].date,coverageFrom:history[0].date,lastSession:last.date,sessions:lookback,returnPct:100*change/anchor.close,efficiency:path?Math.abs(change)/path:0,dollarVolume:median(window.map(d=>d.dollarVolume)),atrPct:median(atrs),gapAtr:median(gaps),largestMoveShare:path?Math.max(...moves)/path:0};
}
export function rankBehaviors(rows) {
  const liquid=rows.filter(r=>r.ready&&r.dollarVolume>=behaviorPolicy.minimumDollarVolume&&r.returnPct>0).sort((a,b)=>b.efficiency-a.efficiency||a.symbol.localeCompare(b.symbol));
  const selected=new Set(liquid.slice(0,Math.ceil(liquid.length*behaviorPolicy.topFraction)).map(r=>r.symbol));
  const volatility=rows.filter(r=>r.ready).map(r=>r.atrPct).sort((a,b)=>a-b);
  return rows.map(r=>({...r,eligible:selected.has(r.symbol),efficiencyRank:liquid.findIndex(x=>x.symbol===r.symbol)+1||null,volatilityBand:!r.ready?'—':r.atrPct<=volatility[Math.floor((volatility.length-1)/3)]?'Low':r.atrPct<=volatility[Math.floor(2*(volatility.length-1)/3)]?'Medium':'High',screenReason:!r.ready?r.reason:r.dollarVolume<behaviorPolicy.minimumDollarVolume?'Below liquidity floor':r.returnPct<=0?'Non-positive trailing return':selected.has(r.symbol)?'Top third of positive, liquid peers':'Below top-third efficiency'})).sort((a,b)=>Number(b.eligible)-Number(a.eligible)||(a.efficiencyRank??Infinity)-(b.efficiencyRank??Infinity)||a.symbol.localeCompare(b.symbol));
}
