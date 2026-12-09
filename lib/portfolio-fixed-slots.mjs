import {riskSizedQuantity} from './portfolio-risk.mjs';
import { stopLocksInProfit } from './profit-gated-stop.mjs';
import {earningsGuard} from './earnings-policy.mjs';
import {detect,session,isHigherStep} from './detector.mjs';
import {backtest} from './backtest.mjs';

const ranking='earliest-opportunity-then-armed-then-symbol';
// Historical runs and Forward replay call this same deterministic shared-cash engine.
export function fixedSlotBacktest(datasets,definition,range={},providedDetections={}) {
 const earnings=earningsGuard(definition,range.earningsInputs);
 const {config:signal,execution}=definition;
 const options={...execution,startDate:range.startDate??'',endDate:range.endDate??'',allocationPct:definition.capitalPerTradePct??100/definition.maximumPositions};
 backtest([],detect([],signal),options,signal.stopBuffer,signal.minHigherLowPct);
 if(definition.engineVersion!==2||!Number.isInteger(definition.maximumPositions)||definition.maximumPositions<1||definition.maximumPositions>20||definition.allocationMode!=='fixed-slots'||definition.ranking!==ranking)throw Error('Unsupported portfolio engine or allocation policy.');
 const symbols=[...definition.symbols].sort(),assets={},timeline=new Map(),candidateTimes=new Map();
 for(const symbol of symbols){
  const bars=datasets[symbol];if(!bars?.length)throw Error(`Missing ${symbol} candles.`);
  for(let i=1;i<bars.length;i++)if(bars[i].date<=bars[i-1].date)throw Error(`Unsorted or duplicate ${symbol} candles.`);
  const detection=providedDetections[symbol]??detect(bars,signal),pivots=new Map();
  assets[symbol]={bars,detection,pivots};
  for(let index=0;index<bars.length;index++){const b=bars[index];if(!timeline.has(b.date))timeline.set(b.date,new Map());timeline.get(b.date).set(symbol,{bar:b,index});}
  for(const p of detection.pivots.filter(p=>p.type==='low')){const group=pivots.get(p.confirmedAt)??[];group.push(p);pivots.set(p.confirmedAt,group);}
  for(const setup of detection.setups){if(!['Triggered','Ambiguous'].includes(setup.status))continue;const date=bars[setup.resolvedAt].date;if(range.eligibleAfter&&date<=range.eligibleAfter)continue;const group=candidateTimes.get(date)??[];group.push({symbol,setup});candidateTimes.set(date,group);}
 }
 const through=symbols.map(s=>assets[s].bars.at(-1).date).sort()[0];
 const dates=[...timeline.keys()].sort().filter(date=>date<=through&&(!options.startDate||date.slice(0,10)>=options.startDate)&&(!options.endDate||date.slice(0,10)<=options.endDate));
 const fee=options.commissionBps/10000,slip=options.slippageBps/10000;
 const trades=[],decisions=[],equity=[],pending=new Map(),marks=new Map();
 const positions=[];
 let cash=options.startingCapital,realized=0,peak=cash,maxDrawdown=0,occupiedCandles=0;
 const record=(candidate,date,action,reason,code,blockedBy=null)=>decisions.push({symbol:candidate.symbol,setupId:candidate.setup.id,index:assets[candidate.symbol].bars.findIndex(b=>b.date===date),date,action,reason,code,blockedBy});
 function exit(t,bar,index,price,reason){
  if(session(bar.date)!=='Regular')t.flags.push('Extended-hours stop fill assumed');
  const exitPrice=Math.max(0,price*(1-slip)),exitFee=exitPrice*t.quantity*fee,pnl=(exitPrice-t.entryPrice)*t.quantity-t.entryFee-exitFee;
  Object.assign(t,{status:'Closed',exitIndex:index,exitDate:bar.date,exitPrice,exitFee,pnl,returnPct:pnl/(t.entryPrice*t.quantity+t.entryFee)*100,rMultiple:pnl/t.initialRisk,exitReason:reason});
  cash+=exitPrice*t.quantity-exitFee;realized+=pnl;positions.splice(positions.indexOf(t),1);
 }
 for(const date of dates){
  const bars=timeline.get(date);
  if(session(date)==='Regular')for(const position of [...positions]){
   const current=bars.get(position.symbol);
   if(current&&earnings.blocked(position.symbol,date))exit(position,current.bar,current.index,current.bar.open,'Earnings avoidance');
  }
  const atOpen=[...positions],cashAtOpen=cash;
  const summary=t=>({tradeId:t.id,symbol:t.symbol,entryDate:t.entryDate,setupId:t.setupId,statusAtClose:t.status});
  const openingEquity=cash+atOpen.reduce((sum,t)=>sum+t.quantity*(bars.get(t.symbol)?.bar.open??marks.get(t.symbol)??t.entryPrice),0);
  const exited=[];
  for(const position of atOpen){const current=bars.get(position.symbol);if(current&&current.bar.low<=position.currentStop){const {bar,index}=current,structure=options.stopMode==='structure'&&position.currentStop>position.initialStop;exit(position,bar,index,Math.min(bar.open,position.currentStop),structure?(bar.open<position.currentStop?'Gap through structure stop':'Structure break'):bar.open<position.currentStop?'Gap through stop':position.currentStop>position.initialStop?'Trailing stop':'Initial stop');exited.push(position);}}
  for(const [symbol,{bar}]of bars)marks.set(symbol,bar.close);
  const delayed=[];
  for(const [key,candidate]of pending){const current=bars.get(candidate.symbol);if(!current)continue;const {bar}=current,weekday=new Date(`${date.slice(0,10)}T12:00:00Z`).getUTCDay();if(bar.low<=candidate.setup.hl1.price){record(candidate,date,'Skipped','Overnight catch-up invalidated: HL1 touched before entry','structure-invalid');pending.delete(key);}else if(session(date)==='Regular'&&weekday!==0&&weekday!==6){delayed.push({...candidate,catchUp:true});pending.delete(key);}}
  const rank=(a,b)=>assets[a.symbol].bars[a.setup.armedAt].date.localeCompare(assets[b.symbol].bars[b.setup.armedAt].date)||a.symbol.localeCompare(b.symbol)||a.setup.id-b.setup.id;
  const candidates=[...(candidateTimes.get(date)??[])].sort(rank),closeQueue=[...delayed];
  const takenThisBar=[];let intrabarSpent=0;
  for(const phase of ['trigger','close'])for(const candidate of phase==='trigger'?candidates:closeQueue.sort(rank)){
   const {symbol,setup,catchUp}=candidate,{bar,index}=bars.get(symbol),asset=assets[symbol];
   const earningsReason=earnings.entryReason(symbol,date);if(earningsReason){record(candidate,date,'Skipped',earningsReason,'earnings-avoidance');continue;}
   // Slots occupied at the open remain reserved for this candle. Only the explicit
   // close re-entry option can reuse a slot released during that candle.
   const reserved=[...atOpen,...takenThisBar];
   const reentry=Boolean(!catchUp&&options.reentryAtClose&&exited.length&&(reserved.length>=definition.maximumPositions||atOpen.some(t=>t.symbol===symbol&&!positions.includes(t))));
   if(phase==='trigger'&&reentry){closeQueue.push(candidate);continue;}
   const atClose=phase==='close';
   const blockers=atClose?[...positions,...takenThisBar.filter(t=>!positions.includes(t))]:reserved;
   const sameSymbol=blockers.filter(t=>t.symbol===symbol);
   if(blockers.length>=definition.maximumPositions||sameSymbol.length){
    const active=blockers.some(t=>atOpen.includes(t)),code=sameSymbol.length?'symbol-position-active':active?'portfolio-position-active':'same-candle-selection';
    const blocking=(sameSymbol.length?sameSymbol:blockers).map(summary);
    record(candidate,date,'Skipped',sameSymbol.length?'Ticker already has a position reserved for this candle':active?'Portfolio at capacity; positions active at candle open':'Portfolio capacity filled by earlier same-candle selections',code,blocking[0]);
    Object.assign(decisions.at(-1),{blockingPositions:blocking,maximumPositions:definition.maximumPositions});continue;
   }
   if(bar.open<=setup.hl1.price){record(candidate,date,'Skipped','HL1 already violated at candle open','structure-invalid');continue;}
   if(!atClose&&setup.status==='Ambiguous'&&bar.open<setup.entry&&bar.low>setup.stop){record(candidate,date,'Skipped','Unknown entry / HL1 ordering without a stop touch','ambiguous-entry');continue;}
   const weekday=new Date(`${date.slice(0,10)}T12:00:00Z`).getUTCDay(),regular=session(date)==='Regular'&&weekday!==0&&weekday!==6;
   if(options.entrySession==='regular'&&!regular){if(options.overnightAtClose&&bar.low>setup.hl1.price){pending.set(`${symbol}/${setup.id}`,candidate);record(candidate,date,'Deferred','Outside regular hours; waiting for first regular candle close','outside-hours-deferred');}else record(candidate,date,'Skipped','Trigger outside regular entry hours; no delayed entry','outside-entry-hours');continue;}
   if(atClose&&(bar.close<setup.entry||bar.low<=setup.hl1.price)){record(candidate,date,'Skipped','Candle-close entry requires close at/above trigger and intact HL1','structure-invalid');continue;}
   const entryPrice=(atClose?bar.close:Math.max(bar.open,setup.entry))*(1+slip);
   if(!atClose&&entryPrice>setup.entry+options.limitBuffer+1e-9){record(candidate,date,'Unfilled','Opening price / slippage exceeds stop-limit ceiling','limit-unfilled');continue;}
   const accountEquity=atClose?cash+positions.reduce((sum,t)=>sum+t.quantity*marks.get(t.symbol),0):openingEquity;
   const budget=Math.min(accountEquity/(definition.capitalPerTradePct==null?definition.maximumPositions:100/options.allocationPct),cash,atClose?cash:Math.max(0,cashAtOpen-intrabarSpent));
   const quantity=Math.min(budget/(entryPrice*(1+fee)),riskSizedQuantity(definition,accountEquity,entryPrice,setup.stop));
   if(quantity<=1e-12){record(candidate,date,'Skipped','No available cash for a fixed slot','insufficient-cash');continue;}
   if(setup.stop>=entryPrice){record(candidate,date,'Skipped','Invalid initial risk','invalid-risk');continue;}
   const entryFee=entryPrice*quantity*fee;
   const position={id:trades.length+1,symbol,setupId:setup.id,status:'Open',entryIndex:index,entryDate:date,entryPrice,quantity,entryFee,initialStop:setup.stop,currentStop:setup.stop,initialRisk:(entryPrice-setup.stop)*quantity,accountEquityAtEntry:accountEquity,intendedAccountRiskPct:100*(entryPrice-setup.stop)*quantity/accountEquity,higherLows:[{...setup.hl1}],stopHistory:[{index,price:setup.stop,reason:'Initial HL1 stop'}],entryTiming:atClose?'close':'trigger',flags:atClose?[catchUp?'Overnight catch-up at regular candle close; market fill assumed':'Re-entry at exit candle close; market fill assumed']:setup.status==='Ambiguous'&&bar.open<setup.entry?['Entry / HL1 order unknown; entry-first assumption']:[]};
   for(const pivot of asset.detection.pivots){const last=position.higherLows.at(-1);if(pivot.type==='low'&&pivot.confirmedAt<index&&pivot.index>last.index&&isHigherStep(pivot.price,last.price,signal.minHigherLowPct))position.higherLows.push({...pivot});}
   cash-=entryPrice*quantity+entryFee;if(Math.abs(cash)<1e-8)cash=0;
   positions.push(position);trades.push(position);takenThisBar.push(position);if(!atClose)intrabarSpent+=budget;
   record(candidate,date,'Taken',atClose?(catchUp?'Overnight catch-up at first regular candle close':'Re-entry at candle close after prior position exited'):'First eligible opportunity; oldest armed then ticker breaks hourly ties','taken');
   if(!atClose&&bar.low<=position.currentStop){if(bar.open<setup.entry)position.flags.push('Entry / stop order unknown; adverse same-candle stop assumed');exit(position,bar,index,position.currentStop,'Entry candle stop');}
  }
  for(const position of positions)if(options.stopMode!=='fixed'){
   const current=bars.get(position.symbol);if(current){const {index}=current,asset=assets[position.symbol];for(const pivot of asset.pivots.get(index)??[]){const last=position.higherLows.at(-1);if(pivot.index>last.index&&isHigherStep(pivot.price,last.price,signal.minHigherLowPct))position.higherLows.push({...pivot});}
    if(position.higherLows.length>=(options.stopMode==='structure'?1:2)){const anchor=position.higherLows.at(options.stopMode==='structure'?-1:-2),next=Math.round((anchor.price-signal.stopBuffer)*100)/100;if(next>position.currentStop&&(!options.profitGatedTrailing||stopLocksInProfit(next,position,fee,slip))){position.currentStop=next;position.stopHistory.push({index:index+1,price:next,reason:options.stopMode==='structure'?'Most recent confirmed higher low · structure break':'Second-most-recent confirmed higher low',confirmedAt:index,pivotIndex:anchor.index});}}}
  }
  const unrealized=positions.reduce((sum,t)=>sum+(marks.get(t.symbol)-t.entryPrice)*t.quantity-t.entryFee,0),held=positions.reduce((sum,t)=>sum+marks.get(t.symbol)*t.quantity,0),value=cash+held;
  peak=Math.max(peak,value);maxDrawdown=Math.max(maxDrawdown,100*(peak-value)/peak);
  if(atOpen.length||takenThisBar.length)occupiedCandles++;
  equity.push({date,index:equity.length,value,cash,realized,unrealized,exposurePct:value?100*held/value:0,positionSymbol:positions.map(t=>t.symbol).join(', ')||null,positionCount:positions.length,staleMark:positions.some(t=>!bars.has(t.symbol))});
 }
 for(const position of positions){position.markPrice=marks.get(position.symbol);position.unrealizedPnl=(position.markPrice-position.entryPrice)*position.quantity-position.entryFee;}
 const closed=trades.filter(t=>t.status==='Closed'),wins=closed.filter(t=>t.pnl>1e-8).length,losses=closed.filter(t=>t.pnl< -1e-8).length,grossProfit=closed.reduce((v,t)=>v+Math.max(0,t.pnl),0),grossLoss=closed.reduce((v,t)=>v+Math.max(0,-t.pnl),0);
 return {engineVersion:2,through,config:options,maximumPositions:definition.maximumPositions,allocationMode:definition.allocationMode,trades,decisions,equity,openTrade:positions[0]??null,openTrades:positions,stats:{closedTrades:closed.length,wins,losses,breakeven:closed.length-wins-losses,winRate:closed.length?100*wins/closed.length:null,realizedPnl:realized,unrealizedPnl:equity.at(-1)?.unrealized??0,endingEquity:equity.at(-1)?.value??options.startingCapital,totalReturnPct:100*((equity.at(-1)?.value??options.startingCapital)/options.startingCapital-1),maxDrawdown,grossProfit,grossLoss,profitFactor:grossLoss?grossProfit/grossLoss:null,skipped:decisions.filter(d=>!['Taken','Deferred'].includes(d.action)).length,positionBlocked:decisions.filter(d=>['portfolio-position-active','symbol-position-active'].includes(d.code)).length,collisions:decisions.filter(d=>d.code==='same-candle-selection').length,flaggedTrades:trades.filter(t=>t.flags.length).length,exposureTimePct:dates.length?100*occupiedCandles/dates.length:0,staleMarks:equity.filter(e=>e.staleMark).length}};
}
