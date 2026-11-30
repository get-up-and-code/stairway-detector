import {AlpacaPaper} from '../alpaca-paper.mjs';
import {earningsDaysBefore} from '../earnings-policy.mjs';
import {loadSharedEarnings} from './earnings.mjs';
import {getPostgres} from './postgres.mjs';
export const shiftDate = (date, days) => new Date(Date.parse(date+'T12:00:00Z')+days*86400000).toISOString().slice(0,10);
const unavailable = (from,to) => ({status:'unavailable',events:[],tradingDays:[],from,to,knowledgeMode:'current_snapshot'});
export async function loadEarningsInputs({definition,from,to,now=new Date(),live=false,api,sql,calendarLoader,earningsLoader=loadSharedEarnings}) {
  if (!earningsDaysBefore(definition)) return undefined;
  try {
    const calendarFrom=shiftDate(from,-21),calendarTo=shiftDate(to,14);
    const calendar=await earningsLoader({symbols:definition.symbols,from,to:calendarTo,asOf:now},sql??getPostgres());
    if (!calendar.coverage.fullCoverage || (live && calendar.status!=='available')) {
      if (!live) throw new Error('The shared earnings calendar does not cover this backtest range. Choose a covered date range or turn earnings avoidance off.');
    }
    api??=calendarLoader?undefined:new AlpacaPaper();
    const sessions=await (calendarLoader?calendarLoader(calendarFrom,calendarTo):api.tradingCalendar(calendarFrom,calendarTo));
    if (!Array.isArray(sessions) || !sessions.length || sessions.some(s=>!/^\d{4}-\d{2}-\d{2}$/.test(s.date))) throw new Error('Exchange calendar unavailable.');
    return {status:calendar.coverage.fullCoverage&&(!live||calendar.status==='available')?'available':'unavailable',from,to,
      events:calendar.events,tradingDays:sessions.map(s=>s.date),observedAt:calendar.observedAt,
      knowledgeMode:live?'current_snapshot':'retrospective',
      note:live?undefined:'Retrospective earnings dates from the saved calendar snapshot; not a point-in-time reconstruction of historical announcement knowledge.'};
  } catch(error) {
    if(live)return unavailable(from,to);
    const failure=new Error(error.message);failure.status=503;throw failure;
  }
}
