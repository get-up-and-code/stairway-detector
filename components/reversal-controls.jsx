'use client';

export default function ReversalControls({ config, onChange, result, compact = false }) {
  function field(key, label, note, control) {
    return compact ? <label key={key} title={note}>{label}{control}</label> : <div key={key} className="setting-row"><label htmlFor={`reversal-${key}`}>{label}<small>{note}</small></label>{control}</div>;
  }
  const atrMode = config.reversalMode === 'atr';
  const state = result.reversalState;
  return <>
    {field('mode', 'Reversal mode', 'Percentage or volatility-based swing distance', <select id="reversal-mode" value={config.reversalMode} onChange={e => onChange('reversalMode', e.target.value)}><option value="percent">Percentage</option><option value="atr">ATR</option></select>)}
    {!atrMode && field('percent', 'Swing reversal (%)', 'Retracement threshold for the selected confirmation mode', <select id="reversal-percent" value={config.reversal} onChange={e => onChange('reversal', Number(e.target.value))}>{[0.5, 1, 1.5, 2, 3, 4, 5].map(value => <option key={value} value={value}>{value.toFixed(1)}%</option>)}</select>)}
    {atrMode && <>
      {field('period', 'ATR lookback (candles)', 'Wilder ATR over all loaded hourly candles, including extended hours', <select id="reversal-period" value={config.atrPeriod} onChange={e => onChange('atrPeriod', Number(e.target.value))}>{[5, 10, 14, 20, 28, 50, 100, 200].map(value => <option key={value} value={value}>{value} candles</option>)}</select>)}
      {field('multiplier', 'ATR multiplier', 'Reversal distance = locked ATR × multiplier', <select id="reversal-multiplier" value={config.atrMultiplier} onChange={e => onChange('atrMultiplier', Number(e.target.value))}>{[0.5, 1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].map(value => <option key={value} value={value}>{value}×</option>)}</select>)}
      <p className={compact ? 'atr-status' : 'settings-note'} role="status">{state?.distance > 0 ? `Active ${state.direction === 'up' ? 'pullback' : 'bounce'} threshold: $${state.distance.toFixed(2)} (${state.percent.toFixed(2)}% of current extreme). Latest ATR: $${state.atr.toFixed(2)}. Held fixed until the next pivot confirms.` : `ATR warming up: needs ${config.atrPeriod} completed candles and a positive range. Confirmation starts on the following candle.`} Hourly Wilder ATR includes extended hours and gaps; 14 candles is not 14 days.</p>
    </>}
  </>;
}
