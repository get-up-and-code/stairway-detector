import fs from 'node:fs';
import {CandleCache} from '../../lib/candle-cache.mjs';
import {loadMarketData} from '../../lib/market-data.mjs';
import {instruments} from '../../lib/symbols.mjs';
const env=fs.readFileSync('.env.local','utf8'),key=process.env.FMP_API_KEY??env.match(/^FMP_API_KEY\s*=\s*(.*)$/m)?.[1].trim().replace(/^['"]|['"]$/g,'');
const cache=new CandleCache();
for(const {symbol} of instruments.filter(i=>i.candidate)){
 try{const data=await loadMarketData({cache,symbol,from:'2026-01-01',to:'2026-10-13',key});console.log(JSON.stringify({symbol,bars:data.bars.length,requests:data.cache.providerRequests}));}
 catch(e){console.log(JSON.stringify({symbol,error:e.status?e.message:'Unable to download history'}));}
}
cache.close();
