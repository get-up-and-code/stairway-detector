import test from 'node:test';
import assert from 'node:assert/strict';
import {confirmMinuteStop,settledMinuteEnd,minuteCeil} from '../lib/minute-stops.mjs';
import {AlpacaPaper} from '../lib/alpaca-paper.mjs';
const bar=(t,c=89)=>({t,o:100,h:101,l:85,c,v:100,n:10});
const history=[{effectiveAt:'2026-10-12T15:00:00Z',price:90}];
const start=Date.parse('2026-10-12T15:00:00Z'),end=start+60000;

test('confirmation is causal and waits the full 35 seconds after minute close',()=>{
 const candle=bar('2026-10-12T15:00:00Z');
 const early=new Date('2026-10-12T15:01:34Z'),settled=new Date('2026-10-12T15:01:35Z');
 assert.equal(settledMinuteEnd(early),start);assert.throws(()=>confirmMinuteStop([candle],{start,end,now:early,history}));
 assert.equal(confirmMinuteStop([candle],{start,end,now:settled,history}).evidence.stop,90);
 assert.equal(confirmMinuteStop([bar(candle.t,100)],{start,end,now:settled,history}).evidence,null);
});

test('minute replay uses the stop known at that minute, never a later raised level',()=>{
 const now=new Date('2026-10-12T15:04:35Z'),history=[{effectiveAt:'2026-10-12T15:00:13Z',price:90},{effectiveAt:'2026-10-12T15:02:10Z',price:95}];
 const candles=[bar('2026-10-12T15:01:00Z',94),bar('2026-10-12T15:02:00Z',94),bar('2026-10-12T15:03:00Z',94)];
 const result=confirmMinuteStop(candles,{start:minuteCeil(history[0].effectiveAt),end:Date.parse('2026-10-12T15:04:00Z'),now,history});
 assert.equal(result.evidence.bar.t,'2026-10-12T15:03:00Z');assert.equal(result.evidence.stop,95);
 for(let count=1;count<=candles.length;count++){
  const replay=confirmMinuteStop(candles.slice(0,count),{start:minuteCeil(history[0].effectiveAt),end:Date.parse(candles[count-1].t)+60000,now,history});
  assert.equal(Boolean(replay.evidence),count===3);
 }
});

test('missing candles supply no evidence; invalid OHLC, duplicate and future bars are rejected',()=>{
 const options={start,end,now:new Date('2026-10-12T15:01:35Z'),history},candle=bar('2026-10-12T15:00:00Z');
 assert.equal(confirmMinuteStop([],options).evidence,null);
 for(const bars of [[candle,candle],[{...candle,c:0}],[{...candle,n:0}],[{...candle,v:0}],[{...candle,t:'2026-10-12T15:01:00Z'}],[{...candle,c:110}]])assert.throws(()=>confirmMinuteStop(bars,options));
});

test('historical minute client explicitly selects raw 1Min feed and follows every page',async()=>{
 const calls=[],api=new AlpacaPaper({env:{ALPACA_PAPER_KEY_ID:'test',ALPACA_PAPER_SECRET_KEY:'test',ALPACA_DATA_FEED:'iex'},fetcher:async url=>{
  calls.push(new URL(url));return Response.json(calls.length===1?{bars:{AMD:[bar('2026-10-12T15:00:00Z')]},next_page_token:'page2'}:{bars:{AMD:[bar('2026-10-12T15:01:00Z')]},next_page_token:null});
 }});
 const rows=await api.minuteBars('AMD','2026-10-12T15:00:00Z','2026-10-12T15:01:59Z');
 assert.equal(rows.length,2);assert.equal(calls[0].searchParams.get('timeframe'),'1Min');assert.equal(calls[0].searchParams.get('adjustment'),'raw');assert.equal(calls[0].searchParams.get('feed'),'iex');assert.equal(calls[1].searchParams.get('page_token'),'page2');
});
