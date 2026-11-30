import fs from 'node:fs';
import {CandleCache} from '../../lib/candle-cache.mjs';
import {loadMarketData} from '../../lib/market-data.mjs';
import {detect} from '../../lib/detector.mjs';
import {backtest} from '../../lib/backtest.mjs';
const results=JSON.parse(fs.readFileSync('research/universe-settings/results.json'));
const env=fs.readFileSync('.env.local','utf8'),key=process.env.FMP_API_KEY??env.match(/^FMP_API_KEY\s*=\s*(.*)$/m)?.[1].trim().replace(/^['"]|['"]$/g,'');
const cache=new CandleCache(),output={};
for(const symbol of ['AAPL','COIN','MU','SMH']){
 try{const data=await loadMarketData({cache,symbol,from:'2024-01-01',to:'2024-12-31',key});
 const c=results.symbols[symbol].candidate;
 function run(candidate,stress=false){return backtest(data.bars,detect(data.bars,candidate.config),{...candidate.execution,startDate:'2024-01-01',endDate:'2024-12-31',...(stress?{commissionBps:2,slippageBps:5}:{})},candidate.config.stopBuffer,candidate.config.minHigherLowPct).stats;}
 output[symbol]={bars:data.bars.length,first:data.bars[0].date,last:data.bars.at(-1).date,candidate:run(c),baseline:run(results.baseline),stress:run(c,true)};
 console.log(JSON.stringify({symbol,candidate:output[symbol].candidate.totalReturnPct,baseline:output[symbol].baseline.totalReturnPct,stress:output[symbol].stress.totalReturnPct,closed:output[symbol].candidate.closedTrades}));
 }catch(e){output[symbol]={error:e.status?e.message:'Unable to verify earlier history'};console.log(JSON.stringify({symbol,...output[symbol]}));}
}
fs.writeFileSync('research/universe-settings/earlier-2024.json',JSON.stringify(output,null,2));cache.close();
