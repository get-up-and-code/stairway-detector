import {DatabaseSync} from 'node:sqlite';
import {CandleCache} from '../lib/candle-cache.mjs';
import {PresetStore} from '../lib/settings-presets.mjs';
const source=new DatabaseSync('data/candles.sqlite',{readOnly:true}),cache=new CandleCache('data/portfolio-verification.sqlite');
for(const symbol of ['TSLA','NVDA','AMD','SPY','MSFT','MU','SMH']){const bars=source.prepare('SELECT date_et AS date,open,high,low,close,volume FROM candles WHERE symbol=? AND date_et>=? AND date_et<? ORDER BY date_et').all(symbol,'2026-01-01','2026-10-14').map(b=>({...b}));cache.save(symbol,'2026-01-01','2026-10-15',bars,'2099-01-01',new Date().toISOString());}
const original=source.prepare('SELECT * FROM settings_presets ORDER BY name LIMIT 1').get(),settings=JSON.parse(original.settings_json);const store=new PresetStore(cache.db);if(!store.list().length)store.save({name:original.name,...settings});
source.close();cache.close();console.log('Isolated portfolio verification cache ready. Artificial empty coverage is test-only.');
