import fs from 'node:fs';
import {CandleCache} from '../../lib/candle-cache.mjs';
import {loadMarketData} from '../../lib/market-data.mjs';
import {instruments} from '../../lib/symbols.mjs';
const env=fs.readFileSync('.env.local','utf8');
const key=process.env.FMP_API_KEY??env.match(/^FMP_API_KEY\s*=\s*(.*)$/m)?.[1].trim().replace(/^['"]|['"]$/g,'');
const cache=new CandleCache();
for(const {symbol} of instruments){
 try{const result=await loadMarketData({cache,symbol,from:'2025-01-01',to:'2026-10-13',key}); console.log(JSON.stringify({symbol,bars:result.bars.length,requests:result.cache.providerRequests}));}
 catch(e){console.log(JSON.stringify({symbol,error:e.status?e.message:'Download failed'}));}
}
cache.close();
