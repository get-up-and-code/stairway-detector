import { marketTime, defaults } from './detector.mjs';
import { backtestDefaults } from './backtest.mjs';

export function startupRange(now = new Date()) {
  const today = marketTime(now.toISOString()).slice(0, 10);
  const from = `${today.slice(0, 4)}-01-01`;
  const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
  return { from, to: yesterday < from ? today : yesterday };
}
export function settingsSignature(config, execution) {
  return JSON.stringify({config:Object.fromEntries(Object.keys(defaults).map(key=>[key,config[key]])),execution:Object.fromEntries(Object.keys(backtestDefaults).filter(key=>!['startDate','endDate'].includes(key)).map(key=>[key,execution[key] ?? backtestDefaults[key]]))});
}
