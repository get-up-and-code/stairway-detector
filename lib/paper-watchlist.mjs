import {detect} from './detector.mjs';

export async function paperWatchlist(store, symbol, setupId, armedAt) {
  const control = await store.control();
  const version = await store.version();
  const scan = {deployment:control.deployment_id, through:control.watermark,
    total:version?.symbols.length ?? 0, checked:0, setups:[]};
  if (!version || version.id !== control.version_id || !scan.through) return scan;
  const symbols = symbol ? version.symbols.filter(ticker => ticker === symbol) : version.symbols;
  const select = store.db.prepare('SELECT date,open,high,low,close,volume FROM alpaca_candles WHERE version_id=? AND symbol=? AND date<=? ORDER BY date');
  for (const ticker of symbols) {
    const bars = await select.all(version.id,ticker,scan.through);
    if (!bars.length) continue;
    scan.checked++;
    const result = detect(bars,version.config);
    const armed = result.setups.filter(setup => setup.status === 'Armed');
    if (symbol) {
      const setup = (armedAt ? result.setups : armed).find(candidate =>
        candidate.id === setupId && (!armedAt || bars[candidate.armedAt].date === armedAt));
      if (setup) scan.chart = {bars,result:{...result,setups:[setup]}};
    } else {
      for (const setup of armed) scan.setups.push({symbol:ticker,id:setup.id,entry:setup.entry,
        armedAt:bars[setup.armedAt].date,close:bars.at(-1).close});
    }
  }
  const current = await store.control();
  if (current.deployment_id !== control.deployment_id || current.watermark !== control.watermark) {
    return {...scan,changed:true,checked:0,setups:[],chart:undefined};
  }
  return scan;
}
