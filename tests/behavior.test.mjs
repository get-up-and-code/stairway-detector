import test from 'node:test';
import assert from 'node:assert/strict';
import {measureBehavior,rankBehaviors,dailyBars} from '../lib/behavior.mjs';
function fixture(count=100){const rows=[];for(let i=0;rows.length<count;i++){const date=new Date(Date.UTC(2026,0,1+i));if([0,6].includes(date.getUTCDay()))continue;const close=100+rows.length;rows.push({date:date.toISOString().slice(0,10)+' 10:00',open:close-.5,high:close+1,low:close-1,close,volume:2e6});}return rows;}
test('daily aggregation includes extended sessions and uses hourly dollar-volume proxy',()=>{
 const input=[{date:'2026-01-05 04:00',open:10,high:12,low:9,close:11,volume:2},{date:'2026-01-05 19:00',open:11,high:14,low:10,close:13,volume:3}];
 assert.deepEqual(dailyBars(input,'2026-01-05'),[{date:'2026-01-05',open:10,high:14,low:9,close:13,volume:5,dollarVolume:61,candles:2}]);
});
test('behavior uses exactly 60 changes, normalized volatility, and no future prices',()=>{
 const rows=fixture(),asOf=rows[79].date.slice(0,10),m=measureBehavior(rows,asOf);
 assert.equal(m.ready,true);assert.equal(m.efficiency,1);assert.equal(m.sessions,60);
 assert.ok(Math.abs(m.returnPct-100*60/119)<1e-9);assert.ok(m.atrPct>0);assert.ok(m.gapAtr>=0);
 const poison=rows.map((r,i)=>i>79?{...r,close:1,high:1e9,volume:1e12}:r);
 assert.deepEqual(measureBehavior(poison,asOf),m);assert.deepEqual(measureBehavior(rows.slice(0,80),asOf),m);
});
test('insufficient and stale histories are not eligible; flat paths remain finite',()=>{
 const rows=fixture();assert.equal(measureBehavior(rows.slice(0,73),rows[72].date.slice(0,10)).ready,false);
 assert.equal(measureBehavior(rows,'2026-12-31').ready,false);
 const flat=rows.map(r=>({...r,open:100,high:100,low:100,close:100}));const m=measureBehavior(flat,flat.at(-1).date.slice(0,10));
 assert.equal(m.efficiency,0);assert.equal(m.atrPct,0);assert.equal(m.gapAtr,null);
});
test('screen rejects efficient declines and illiquid winners, and ignores PnL',()=>{
 const rows=[{symbol:'A',ready:true,dollarVolume:2e8,returnPct:10,efficiency:.8,atrPct:2},{symbol:'B',ready:true,dollarVolume:2e8,returnPct:5,efficiency:.6,atrPct:3},{symbol:'C',ready:true,dollarVolume:2e8,returnPct:3,efficiency:.4,atrPct:4},{symbol:'D',ready:true,dollarVolume:2e8,returnPct:-20,efficiency:.99,atrPct:5},{symbol:'E',ready:true,dollarVolume:1e6,returnPct:50,efficiency:1,atrPct:6}];
 const ranked=rankBehaviors(rows);assert.deepEqual(ranked.filter(r=>r.eligible).map(r=>r.symbol),['A']);
 assert.deepEqual(rankBehaviors(rows.map(r=>({...r,subsequent:{returnPct:r.symbol==='A'?-100:1000}}))).map(r=>[r.symbol,r.eligible]),ranked.map(r=>[r.symbol,r.eligible]));
 assert.deepEqual(rankBehaviors([]),[]);
});
