import fs from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {measureBehavior,rankBehaviors,behaviorPolicy} from '../../lib/behavior.mjs';
import {instruments} from '../../lib/symbols.mjs';
const db=new DatabaseSync('data/candles.sqlite',{readOnly:true}),asOf='2026-10-13';
const rows=rankBehaviors(instruments.map(i=>({...i,...measureBehavior(db.prepare('SELECT date_et AS date,open,high,low,close,volume FROM candles WHERE symbol=? AND date_et<=? ORDER BY date_et').all(i.symbol,asOf+' 23:59'),asOf)})));
fs.writeFileSync('research/behavior-screen/screen-2026-10-13.json',JSON.stringify({asOf,policy:behaviorPolicy,rows},null,2));
for(const r of rows)console.log(JSON.stringify({symbol:r.symbol,new:r.candidate??false,eligible:r.eligible,return:r.returnPct,efficiency:r.efficiency,atr:r.atrPct,volume:r.dollarVolume,gap:r.gapAtr,moveShare:r.largestMoveShare}));
db.close();
