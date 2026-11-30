'use client';

const widths = [0, 1, 2, 3, 4, 6, 8, 12, 16, 24, 48];
const heights = [0, 0.1, 0.25, 0.5, 0.75, 1, 1.5, 2, 3, 5, 10, 20];
export default function StructureControls({ config, onChange, compact = false }) {
  return <>{[
    ['peakSource', 'High peak source', 'Body ignores upper wicks; low pivots always retain wick lows', [['wick', 'Upper wick'], ['body', 'Candle body']]],
    ['reversalConfirmation', 'Reversal confirmation', 'A later completed candle must reach the reversal threshold', [['close', 'Candle close'], ['wick', 'Wick touch']]],
  ].map(([key, label, note, values]) => compact ? <label key={key} title={note}>{label}<select value={config[key]} onChange={e => onChange(key, e.target.value)}>{values.map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select></label> : <div className="setting-row" key={key}><label htmlFor={`detector-${key}`}>{label}<small>{note}</small></label><select id={`detector-${key}`} value={config[key]} onChange={e => onChange(key, e.target.value)}>{values.map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select></div>)}{compact && ['entryBuffer', 'stopBuffer'].map(key => <label key={key}>{key === 'entryBuffer' ? 'Entry buffer ($ above H2)' : 'Stop buffer ($ below HL1 wick)'}<input type="number" min="0.01" max="20" step="0.01" value={config[key]} onChange={e => { const value = Number(e.target.value); if (value > 0 && value <= 20) onChange(key, value); }}/></label>)}{[
    ['minSwingBars', 'Min swing separation', 'Minimum candles on each setup leg: L0 → H1 → HL1 → H2; raw zigzag unchanged', widths, 'bars'],
    ['minHigherHighPct', 'Min higher-high step', 'H2 above H1, as a percentage of H1', heights, '%'],
    ['minHigherLowPct', 'Min higher-low step', 'HL1 above the prior low; also filters trailing lows', heights, '%'],
  ].map(([key, label, note, values, unit]) => compact ? <label key={key} title={note}>{label} ({unit === 'bars' ? 'candles' : '%'})<select value={config[key]} onChange={e => onChange(key, Number(e.target.value))}>{values.map(value => <option key={value} value={value}>{value === 0 ? '0 · Off' : `${value}${unit === 'bars' ? ' candles' : '%'}`}</option>)}</select></label> : <div className="setting-row" key={key}><label htmlFor={`detector-${key}`}>{label}<small>{note}</small></label><select id={`detector-${key}`} value={config[key]} onChange={e => onChange(key, Number(e.target.value))}>{values.map(value => <option key={value} value={value}>{value === 0 ? '0 · Off' : `${value}${unit === 'bars' ? ' candles' : '%'}`}</option>)}</select></div>)}</>;
}
