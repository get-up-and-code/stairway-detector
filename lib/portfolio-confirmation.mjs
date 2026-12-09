import {riskSizedQuantity} from './portfolio-risk.mjs';
import { stopLocksInProfit } from './profit-gated-stop.mjs';
import {earningsGuard} from './earnings-policy.mjs';
import {detect,session,isHigherStep} from './detector.mjs';
import {backtest} from './backtest.mjs';

const ranking='earliest-opportunity-then-armed-then-symbol';
// Historical runs and Forward replay call this same deterministic shared-cash engine.
export function confirmationPortfolioBacktest(datasets,definition,range={},providedDetections={}) {
 const earnings=earningsGuard(definition,range.earningsInputs);
 const {config:signal,execution}=definition;
 const options={...execution,startDate:range.startDate??'',endDate:range.endDate??'',allocationPct:definition.allocationMode==='fixed-slots'?(definition.capitalPerTradePct??100/definition.maximumPositions):100};
 backtest([],detect([],signal),options,signal.stopBuffer,signal.minHigherLowPct);
 if(definition.engineVersion!==5||!Number.isInteger(definition.maximumPositions)||definition.maximumPositions<1||definition.maximumPositions>20||!['equal-split','fixed-slots'].includes(definition.allocationMode)||definition.entryTiming!=='close-confirmation'||definition.ranking!==ranking)throw Error('Unsupported portfolio engine or allocation policy.');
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
 const trades=[],decisions=[],equity=[],fills=[],pending=new Map(),marks=new Map();
 const positions=[],confirmed=new Map();
 let cash=options.startingCapital,realized=0,peak=cash,maxDrawdown=0,occupiedCandles=0;
 const record=(candidate,date,action,reason,code,blockedBy=null)=>decisions.push({symbol:candidate.symbol,setupId:candidate.setup.id,index:assets[candidate.symbol].bars.findIndex(b=>b.date===date),date,action,reason,code,blockedBy});
 function fill(t,date,side,quantity,price,commission,reason,pnl=0){
  fills.push({id:fills.length+1,tradeId:t.id,symbol:t.symbol,date,side,quantity,price,commission,reason,realizedPnl:pnl,pricingAssumption:reason.startsWith('Equal-split')?'Next eligible candle open for all holdings, plus commission and slippage.':null});
 }
 function sell(t,date,quantity,mark,reason){
  const price=Math.max(0,mark*(1-slip)),commission=price*quantity*fee;
  const allocatedFee=t.remainingEntryFee*quantity/t.quantity;
  const pnl=(price-t.averageEntryPrice)*quantity-allocatedFee-commission;
  t.quantity-=quantity;t.remainingEntryFee-=allocatedFee;t.realizedPnl+=pnl;
  cash+=price*quantity-commission;realized+=pnl;
  fill(t,date,'Sell',quantity,price,commission,reason,pnl);
  return {price,commission};
 }
 function buy(t,date,quantity,mark){
  const price=mark*(1+slip),commission=price*quantity*fee;
  t.averageEntryPrice=(t.averageEntryPrice*t.quantity+price*quantity)/(t.quantity+quantity);
  t.quantity+=quantity;t.remainingEntryFee+=commission;t.entryFee+=commission;t.entryNotional+=price*quantity;
  t.riskCapital+=Math.max(0,price-t.currentStop)*quantity;
  cash-=price*quantity+commission;
  fill(t,date,'Buy',quantity,price,commission,'Equal-split allocation increase');
 }
 function exit(t,bar,index,mark,reason){
  if(session(bar.date)!=='Regular')t.flags.push('Extended-hours stop fill assumed');
  const sale=sell(t,bar.date,t.quantity,mark,reason);
  Object.assign(t,{status:'Closed',exitIndex:index,exitDate:bar.date,exitPrice:sale.price,exitFee:sale.commission,pnl:t.realizedPnl,returnPct:100*t.realizedPnl/(t.entryNotional+t.entryFee),rMultiple:t.realizedPnl/t.riskCapital,exitReason:reason});
  positions.splice(positions.indexOf(t),1);
 }
 // Solve the common post-cost market value, including both sales and purchases.
 // The whole plan is validated before touching holdings or cash.
 function allocationPlan(priceFor,newMark){
  const accountEquity=cash+positions.reduce((sum,t)=>sum+t.quantity*priceFor(t),0);
  const balance=target=>cash+positions.reduce((sum,t)=>{
   const mark=priceFor(t),delta=target/mark-t.quantity;
   return sum-(delta>=0?delta*mark*(1+slip)*(1+fee):delta*mark*(1-slip)*(1-fee));
  },0)-target*(1+slip)*(1+fee);
  let lo=0,hi=accountEquity/(positions.length+1);
  for(let i=0;i<80;i++){const mid=(lo+hi)/2;if(balance(mid)>=0)lo=mid;else hi=mid;}
  return {accountEquity,target:lo,quantity:lo/newMark,changes:positions.map(t=>({trade:t,mark:priceFor(t),delta:lo/priceFor(t)-t.quantity}))};
 }
 for(const date of dates){
  const bars=timeline.get(date);
  if(session(date)==='Regular')for(const position of [...positions]){
   const current=bars.get(position.symbol);
   if(current&&earnings.blocked(position.symbol,date))exit(position,current.bar,current.index,current.bar.open,'Earnings avoidance');
  }
  const atOpen=[...positions],decisionStart=decisions.length;
  const summary=t=>({tradeId:t.id,symbol:t.symbol,entryDate:t.entryDate,setupId:t.setupId,statusAtClose:t.status});
  const exited=[];
  const stopExit=position=>{const current=bars.get(position.symbol);if(!current||current.bar.low>position.currentStop)return;const {bar,index}=current;
   const sameCandle=position.entryDate===date,structure=options.stopMode==='structure'&&position.currentStop>position.initialStop;
   if(sameCandle&&bar.open<position.entryReferencePrice)position.flags.push('Entry / stop order unknown; adverse same-candle stop assumed');
   exit(position,bar,index,Math.min(bar.open,position.currentStop),sameCandle?'Entry candle stop':structure?(bar.open<position.currentStop?'Gap through structure stop':'Structure break'):bar.open<position.currentStop?'Gap through stop':position.currentStop>position.initialStop?'Trailing stop':'Initial stop');exited.push(position);
  };
  // Gap stops execute before next-open entries; non-gap stop touches occur
  // after the opening entries and allocations.
  for(const position of atOpen){const current=bars.get(position.symbol);if(current&&current.bar.open<=position.currentStop)stopExit(position);}
  for(const [symbol,{bar}]of bars)marks.set(symbol,bar.close);
  const delayed=[];
  for(const [key,candidate]of pending){const current=bars.get(candidate.symbol);if(!current)continue;const {bar}=current,weekday=new Date(`${date.slice(0,10)}T12:00:00Z`).getUTCDay();if(bar.low<=candidate.setup.hl1.price){record(candidate,date,'Skipped','Overnight catch-up invalidated: HL1 touched before entry','structure-invalid');pending.delete(key);}else if(session(date)==='Regular'&&weekday!==0&&weekday!==6){delayed.push({...candidate,catchUp:true});pending.delete(key);}}
  const rank=(a,b)=>assets[a.symbol].bars[a.setup.armedAt].date.localeCompare(assets[b.symbol].bars[b.setup.armedAt].date)||a.symbol.localeCompare(b.symbol)||a.setup.id-b.setup.id;
  const nextOpen=[];
  for(const [key,candidate]of confirmed){
   const current=bars.get(candidate.symbol);if(!current||date<=candidate.confirmedAt)continue;
   const {bar}=current,weekday=new Date(`${date.slice(0,10)}T12:00:00Z`).getUTCDay(),regular=session(date)==='Regular'&&weekday!==0&&weekday!==6;
   if(options.entrySession==='regular'&&!regular){if(bar.low<=candidate.setup.hl1.price){record(candidate,date,'Skipped','HL1 violated while waiting for an eligible opening fill','structure-invalid');confirmed.delete(key);}continue;}
   confirmed.delete(key);
   if(bar.open<candidate.setup.entry||bar.open<=candidate.setup.hl1.price){record(candidate,date,'Skipped','Next eligible open below trigger or through HL1; confirmed entry cancelled','confirmation-open-invalid');continue;}
   nextOpen.push(candidate);
  }
  const candidates=nextOpen.sort(rank),closeQueue=[],takenThisBar=[];
  for(const phase of ['trigger','close']){
   if(phase==='close')for(const position of [...positions])stopExit(position);
   for(const candidate of phase==='trigger'?candidates:closeQueue.sort(rank)){
   const {symbol,setup}=candidate,{bar,index}=bars.get(symbol),asset=assets[symbol],atClose=phase==='close';
   const earningsReason=earnings.entryReason(symbol,date);if(earningsReason){record(candidate,date,'Skipped',earningsReason,'earnings-avoidance');continue;}
   if(definition.allocationMode==='equal-split'&&positions.some(t=>earnings.entryReason(t.symbol,date))){record(candidate,date,'Skipped','Equal-split allocation waits for an existing earnings-window position to close.','earnings-avoidance');continue;}
   const reserved=[...atOpen,...takenThisBar];
   const blockers=atClose?positions:reserved;
   const sameSymbol=blockers.filter(t=>t.symbol===symbol);
   if(blockers.length>=definition.maximumPositions||sameSymbol.length){
    const active=blockers.some(t=>atOpen.includes(t)),code=sameSymbol.length?'symbol-position-active':active?'portfolio-position-active':'same-candle-selection';
    const blocking=(sameSymbol.length?sameSymbol:blockers).map(summary);
    record(candidate,date,'Skipped',sameSymbol.length?'Ticker already has a position reserved for this candle':active?'Portfolio at capacity; positions active at candle open':'Portfolio capacity filled by earlier same-candle selections',code,blocking[0]);
    Object.assign(decisions.at(-1),{blockingPositions:blocking,maximumPositions:definition.maximumPositions});continue;
   }
   if(bar.open<=setup.hl1.price){record(candidate,date,'Skipped','HL1 already violated at candle open','structure-invalid');continue;}
   const weekday=new Date(`${date.slice(0,10)}T12:00:00Z`).getUTCDay(),regular=session(date)==='Regular'&&weekday!==0&&weekday!==6;
   if(options.entrySession==='regular'&&!regular){if(options.overnightAtClose&&bar.low>setup.hl1.price){pending.set(`${symbol}/${setup.id}`,candidate);record(candidate,date,'Deferred','Outside regular hours; waiting for first regular candle close','outside-hours-deferred');}else record(candidate,date,'Skipped','Trigger outside regular entry hours; no delayed entry','outside-entry-hours');continue;}
   if(atClose&&(bar.close<setup.entry||bar.low<=setup.hl1.price)){record(candidate,date,'Skipped','Candle-close entry requires close at/above trigger and intact HL1','structure-invalid');continue;}
   const entryMark=bar.open,entryPrice=entryMark*(1+slip);
   if(setup.stop>=entryPrice){record(candidate,date,'Skipped','Invalid initial risk','invalid-risk');continue;}
   if(definition.allocationMode==='equal-split'&&positions.some(t=>!bars.has(t.symbol))){record(candidate,date,'Skipped','Equal-split entry needs a current candle for every held ticker','rebalance-missing-price');continue;}
   const priceFor=t=>t.entryDate===date?t.entryReferencePrice:bars.get(t.symbol)?.bar.open??marks.get(t.symbol)??t.averageEntryPrice;
   const accountEquity=cash+positions.reduce((sum,t)=>sum+t.quantity*priceFor(t),0);
   const plan=definition.allocationMode==='equal-split'?allocationPlan(priceFor,entryMark):{quantity:Math.min(cash,accountEquity/(definition.capitalPerTradePct==null?definition.maximumPositions:100/options.allocationPct))/(entryPrice*(1+fee)),changes:[]};
   const quantity=definition.allocationMode==='fixed-slots'
    ? Math.min(plan.quantity,riskSizedQuantity(definition,accountEquity,entryPrice,setup.stop)) : plan.quantity;
   if(quantity<=1e-12){record(candidate,date,'Skipped','Insufficient equity for equal-split entry','insufficient-cash');continue;}
   for(const change of plan.changes.filter(c=>c.delta< -1e-10))sell(change.trade,date,-change.delta,change.mark,'Equal-split allocation reduction');
   for(const change of plan.changes.filter(c=>c.delta>1e-10))buy(change.trade,date,change.delta,change.mark);
   const entryFee=entryPrice*quantity*fee;
   const position={id:trades.length+1,symbol,setupId:setup.id,status:'Open',entryIndex:index,entryDate:date,entryPrice,quantity,initialQuantity:quantity,averageEntryPrice:entryPrice,entryNotional:entryPrice*quantity,realizedPnl:0,remainingEntryFee:entryFee,entryFee,initialStop:setup.stop,currentStop:setup.stop,initialRisk:(entryPrice-setup.stop)*quantity,riskCapital:(entryPrice-setup.stop)*quantity,accountEquityAtEntry:accountEquity,intendedAccountRiskPct:100*(entryPrice-setup.stop)*quantity/accountEquity,higherLows:[{...setup.hl1}],stopHistory:[{index,price:setup.stop,reason:'Initial HL1 stop'}],entryReferencePrice:entryMark,entryTiming:'next-open',confirmedAt: candidate.confirmedAt,flags:['Candle-close confirmation; next eligible open market fill assumed']};
   for(const pivot of asset.detection.pivots){const last=position.higherLows.at(-1);if(pivot.type==='low'&&pivot.confirmedAt<index&&pivot.index>last.index&&isHigherStep(pivot.price,last.price,signal.minHigherLowPct))position.higherLows.push({...pivot});}
   cash-=entryPrice*quantity+entryFee;if(Math.abs(cash)<1e-8)cash=0;
   positions.push(position);trades.push(position);takenThisBar.push(position);
   fill(position,date,'Buy',quantity,entryPrice,entryFee,'Close-confirmed setup · next eligible open');
   record(candidate,date,'Taken','Candle-close confirmation filled at next eligible open; market price plus costs','taken');
   }
  }

  // Confirmation is observed only after this candle's stops and closes are known.
  // Confirmation reserves no cash: capacity is checked again at the opening fill.
  for(const candidate of [...(candidateTimes.get(date)??[]),...delayed].sort(rank)){
   const {symbol,setup}=candidate,{bar}=bars.get(symbol);
   const earningsReason=earnings.entryReason(symbol,date);if(earningsReason){record(candidate,date,'Skipped',earningsReason,'earnings-avoidance');continue;}
   if(definition.allocationMode==='equal-split'&&positions.some(t=>earnings.entryReason(t.symbol,date))){record(candidate,date,'Skipped','Equal-split allocation waits for an existing earnings-window position to close.','earnings-avoidance');continue;}
   const weekday=new Date(`${date.slice(0,10)}T12:00:00Z`).getUTCDay(),regular=session(date)==='Regular'&&weekday!==0&&weekday!==6;
   if(options.entrySession==='regular'&&!regular){
    if(options.overnightAtClose&&bar.low>setup.hl1.price){pending.set(`${symbol}/${setup.id}`,candidate);record(candidate,date,'Deferred','Outside regular hours; waiting for first regular close confirmation','outside-hours-deferred');}
    else record(candidate,date,'Skipped','Trigger outside regular entry hours; no delayed entry','outside-entry-hours');
    continue;
   }
   if(bar.low<=setup.hl1.price||bar.close<setup.entry){record(candidate,date,'Skipped','Confirmation requires close at/above trigger and intact HL1','close-not-confirmed');continue;}
   const reserved=options.reentryAtClose?positions:[...atOpen,...takenThisBar];
   const same=reserved.filter(t=>t.symbol===symbol);
   if(reserved.length>=definition.maximumPositions||same.length){const blocking=(same.length?same:reserved).map(summary);record(candidate,date,'Skipped',same.length?'Ticker position blocks close confirmation':'Portfolio capacity blocks close confirmation',same.length?'symbol-position-active':'portfolio-position-active',blocking[0]);Object.assign(decisions.at(-1),{blockingPositions:blocking,maximumPositions:definition.maximumPositions});continue;}
   confirmed.set(`${symbol}/${setup.id}`,{...candidate,confirmedAt:date});
   record(candidate,date,'Deferred','Close confirmed; awaiting next eligible candle open','close-confirmed');
  }

  for(const position of positions)if(options.stopMode!=='fixed'){
   const current=bars.get(position.symbol);if(current){const {index}=current,asset=assets[position.symbol];for(const pivot of asset.pivots.get(index)??[]){const last=position.higherLows.at(-1);if(pivot.index>last.index&&isHigherStep(pivot.price,last.price,signal.minHigherLowPct))position.higherLows.push({...pivot});}
    if(position.higherLows.length>=(options.stopMode==='structure'?1:2)){const anchor=position.higherLows.at(options.stopMode==='structure'?-1:-2),next=Math.round((anchor.price-signal.stopBuffer)*100)/100;if(next>position.currentStop&&(!options.profitGatedTrailing||stopLocksInProfit(next,position,fee,slip))){position.currentStop=next;position.stopHistory.push({index:index+1,price:next,reason:options.stopMode==='structure'?'Most recent confirmed higher low · structure break':'Second-most-recent confirmed higher low',confirmedAt:index,pivotIndex:anchor.index});}}}
  }
  for(const d of decisions.slice(decisionStart)){for(const blocker of [...(d.blockingPositions??[]),...(d.blockedBy?[d.blockedBy]:[])])blocker.statusAtClose=trades.find(t=>t.id===blocker.tradeId)?.status??blocker.statusAtClose;}
  const unrealized=positions.reduce((sum,t)=>sum+(marks.get(t.symbol)-t.averageEntryPrice)*t.quantity-t.remainingEntryFee,0),held=positions.reduce((sum,t)=>sum+marks.get(t.symbol)*t.quantity,0),value=cash+held;
  peak=Math.max(peak,value);maxDrawdown=Math.max(maxDrawdown,100*(peak-value)/peak);
  if(atOpen.length||takenThisBar.length)occupiedCandles++;
  equity.push({date,index:equity.length,value,cash,realized,unrealized,exposurePct:value?100*held/value:0,positionSymbol:positions.map(t=>t.symbol).join(', ')||null,positionCount:positions.length,staleMark:positions.some(t=>!bars.has(t.symbol))});
 }
 for(const position of positions){position.markPrice=marks.get(position.symbol);position.unrealizedPnl=(position.markPrice-position.averageEntryPrice)*position.quantity-position.remainingEntryFee;}
 const closed=trades.filter(t=>t.status==='Closed'),wins=closed.filter(t=>t.pnl>1e-8).length,losses=closed.filter(t=>t.pnl< -1e-8).length,grossProfit=closed.reduce((v,t)=>v+Math.max(0,t.pnl),0),grossLoss=closed.reduce((v,t)=>v+Math.max(0,-t.pnl),0);
 return {engineVersion:5,entryTiming:definition.entryTiming,through,config:options,maximumPositions:definition.maximumPositions,allocationMode:definition.allocationMode,pendingEntries:[...confirmed.values()].map(c=>({symbol:c.symbol,setupId:c.setup.id,confirmedAt:c.confirmedAt})),trades,decisions,equity,fills,openTrade:positions[0]??null,openTrades:positions,stats:{rebalanceFills:fills.filter(f=>f.reason.startsWith('Equal-split')).length,closedTrades:closed.length,wins,losses,breakeven:closed.length-wins-losses,winRate:closed.length?100*wins/closed.length:null,realizedPnl:realized,unrealizedPnl:equity.at(-1)?.unrealized??0,endingEquity:equity.at(-1)?.value??options.startingCapital,totalReturnPct:100*((equity.at(-1)?.value??options.startingCapital)/options.startingCapital-1),maxDrawdown,grossProfit,grossLoss,profitFactor:grossLoss?grossProfit/grossLoss:null,skipped:decisions.filter(d=>!['Taken','Deferred'].includes(d.action)).length,positionBlocked:decisions.filter(d=>['portfolio-position-active','symbol-position-active'].includes(d.code)).length,collisions:decisions.filter(d=>d.code==='same-candle-selection').length,flaggedTrades:trades.filter(t=>t.flags.length).length,exposureTimePct:dates.length?100*occupiedCandles/dates.length:0,staleMarks:equity.filter(e=>e.staleMark).length}};
}
