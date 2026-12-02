'use client';
import { useId, useState } from 'react';
import { session } from '@/lib/detector.mjs';
const money = n => n.toFixed(2);
export default function PriceChart({ bars, result, selected, showSwings, showExtended, trade, focusSetup = false, symbol = 'TSLA', latestAsk, askStale = false }) {
  const [hover, setHover] = useState(null);
  const [zoom, setZoom] = useState(null);
  const chartId = useId();
  const plotId = chartId + '-plot';
  const riskId = chartId + '-risk';
  const selectedStructure = result.setups.find(s => s.id === selected);
  const count = focusSetup && selectedStructure ? Math.max(140, bars.length - selectedStructure.h1.index + 12) : 140;
  const visible = bars.slice(-(zoom ?? count)), start = bars.length - visible.length;
  if (!visible.length) return <div className="chart-empty">Load {symbol} candles to display the chart.</div>;
  const setup = result.setups.find(s => s.id === selected) ?? result.setups.at(-1);
  const levels = [...(setup ? [setup.entry, setup.stop] : []), ...(trade ? [trade.entryPrice, trade.exitPrice ?? trade.markPrice, ...trade.stopHistory.map(s => s.price)] : [])];
  if (Number.isFinite(latestAsk)) levels.push(latestAsk);
  const min = Math.min(...visible.map(b => b.low), ...levels) - 1.5;
  const max = Math.max(...visible.map(b => b.high), ...levels) + 2.5;
  const x = i => 30 + (i - start + 0.5) * 920 / visible.length;
  const y = p => 35 + (max - p) / (max - min) * 360;
  const width = Math.min(9, 920 / visible.length * 0.64);
  const maxVolume = Math.max(1, ...visible.map(bar => bar.volume));
  const hoverIndex = hover === null ? null : Math.min(visible.length - 1, Math.floor((hover - 30) / 920 * visible.length));
  const active = hoverIndex === null ? bars.at(-1) : visible[hoverIndex];
  const points = setup ? [['H1', setup.h1], ['HL1', setup.hl1], ['H2', setup.h2]] : [];
  const end = setup?.resolvedAt ?? bars.length - 1;
  const pullbackIndex = setup ? bars.findIndex((bar, i) => i > setup.h2.index && i <= end && bar.low === setup.developingLow) : -1;
  function changeZoom(next) {
    setHover(null);
    setZoom(next);
  }
  return <div className="chart-wrap">
    <div className="chart-zoom" role="group" aria-label="Chart zoom">
      <button type="button" disabled={visible.length <= 12} onClick={() => changeZoom(Math.max(12, Math.floor(visible.length / 2)))}>Zoom in</button>
      <button type="button" disabled={visible.length >= bars.length} onClick={() => changeZoom(Math.min(bars.length, visible.length * 2))}>Zoom out</button>
      <button type="button" disabled={zoom === null} onClick={() => changeZoom(null)}>Reset zoom</button>
    </div>
    <div className="ohlc"><span>{active.date} ET</span><span>O <b>{money(active.open)}</b></span><span>H <b>{money(active.high)}</b></span><span>L <b>{money(active.low)}</b></span><span>C <b className={active.close >= active.open ? 'green-text' : 'red-text'}>{money(active.close)}</b></span><span className="session-label">{session(active.date)} hours</span></div>
    <svg viewBox="0 0 1080 495" role="img" aria-label={`${symbol} hourly candlestick chart with confirmed swings, H1, HL1, H2, entry trigger and initial stop`} onPointerLeave={() => setHover(null)} onPointerMove={event => {
      const matrix = event.currentTarget.getScreenCTM();
      if (!matrix) return;
      const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
      setHover(point.x >= 30 && point.x <= 950 && point.y >= 30 && point.y <= 451 ? point.x : null);
    }}>
      <defs><linearGradient id={riskId} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="var(--accent)" stopOpacity=".09"/><stop offset="100%" stopColor="var(--accent)" stopOpacity=".02"/></linearGradient><clipPath id={plotId}><rect x="30" y="0" width="925" height="453"/></clipPath></defs>
      {showExtended && visible.map((bar, i) => session(bar.date) === 'Extended' && <rect key={`bg${i}`} x={x(i + start) - 460 / visible.length} y="30" width={920 / visible.length + 0.2} height="420" fill="var(--chart-extended)" opacity=".55" />)}
      {Array.from({ length: 7 }, (_, i) => { const p = min + (max - min) * i / 6; return <g key={i}><line x1="30" x2="950" y1={y(p)} y2={y(p)} stroke="var(--chart-grid)" strokeDasharray="3 5"/><text x="969" y={y(p) + 4} className="axis">{money(p)}</text></g>; })}
      {setup && <rect x={Math.max(30, x(setup.armedAt))} y={y(setup.entry)} width={Math.max(0, x(end) - Math.max(30, x(setup.armedAt)))} height={y(setup.stop) - y(setup.entry)} fill={`url(#${riskId})`}/>}
      {visible.map((b, i) => { const color = b.close >= b.open ? 'var(--positive)' : 'var(--negative)'; return <g key={b.date}><line x1={x(i + start)} x2={x(i + start)} y1={y(b.high)} y2={y(b.low)} stroke={color}/><rect x={x(i + start) - width / 2} y={y(Math.max(b.open, b.close))} width={width} height={Math.max(1.5, Math.abs(y(b.open) - y(b.close)))} fill={color}/><rect x={x(i + start) - width / 2} y={450 - b.volume / maxVolume * 32} width={width} height={b.volume / maxVolume * 32} fill={color} opacity=".22"/></g>; })}
      {showSwings && <polyline points={result.pivots.filter(p => p.index >= start).map(p => `${x(p.index)},${y(p.price)}`).join(' ')} fill="none" stroke="var(--muted)" strokeWidth="1.5" strokeDasharray="4 4"/>}
      {setup && <>
        <polyline clipPath={`url(#${plotId})`} points={points.map(([, p]) => `${x(p.index)},${y(p.price)}`).join(' ')} fill="none" stroke="var(--chart-structure)" strokeWidth="2"/>
        {[['ENTRY', setup.entry, 'var(--accent)'], ['STOP', setup.stop, 'var(--negative)']].map(([label, price, color]) => <g key={label}><line x1={Math.max(30, x(setup.h2.index))} x2="955" y1={y(price)} y2={y(price)} stroke={color} strokeDasharray="6 5"/><rect x="957" y={y(price) - 12} width="114" height="24" rx="4" fill={color}/><text x="964" y={y(price) + 4} fill="var(--chart-label)" fontSize="10" fontWeight="600">{label} {money(price)}</text></g>)}
        {points.filter(([, p]) => p.index >= start).map(([label, p]) => <g key={label}><circle cx={x(p.index)} cy={y(p.price)} r="4" fill="var(--chart-label)" stroke="var(--chart-structure)" strokeWidth="2"/><rect x={x(p.index) - 22} y={y(p.price) + (label === 'HL1' ? 11 : -31)} width="44" height="21" rx="4" fill="var(--chart-structure)"/><text x={x(p.index)} y={y(p.price) + (label === 'HL1' ? 25 : -17)} textAnchor="middle" fill="var(--chart-label)" fontSize="11" fontWeight="600">{label}</text></g>)}
        {setup.armedAt >= start && <g><line x1={x(setup.armedAt)} x2={x(setup.armedAt)} y1="32" y2="400" stroke="var(--accent)" opacity=".45" strokeDasharray="3 4"/><text x={Math.min(865, x(setup.armedAt) + 7)} y="23" fontSize="10" fill="var(--accent)">TRIGGER ARMED</text></g>}
      </>}
      {trade && <g clipPath={`url(#${plotId})`}>
        <path d={trade.stopHistory.filter(s => s.index < bars.length).map((s, i, history) => `${i ? 'L' : 'M'} ${x(s.index)} ${y(i ? history[i - 1].price : s.price)} L ${x(s.index)} ${y(s.price)} L ${x(Math.min(history[i + 1]?.index ?? trade.exitIndex ?? bars.length - 1, trade.exitIndex ?? bars.length - 1))} ${y(s.price)}`).join(' ')} fill="none" stroke="var(--purple)" strokeWidth="2" strokeDasharray="5 3"/>
        {[['BUY', trade.entryIndex, trade.entryPrice, 'var(--positive)'], ...(trade.exitIndex != null ? [['EXIT', trade.exitIndex, trade.exitPrice, 'var(--purple)']] : [])].map(([label, index, value, color]) => <g key={label}><circle cx={x(index)} cy={y(value)} r="5" fill={color} stroke="var(--surface)" strokeWidth="2"/><rect x={x(index) - 23} y={y(value) - (label === 'BUY' ? 48 : -14)} width="46" height="20" rx="4" fill={color}/><text x={x(index)} y={y(value) - (label === 'BUY' ? 34 : -28)} textAnchor="middle" fontSize="10" fill="var(--chart-label)">{label}</text></g>)}
      </g>}
      {pullbackIndex >= start && <g><circle cx={x(pullbackIndex)} cy={y(setup.developingLow)} r="4" fill="var(--chart-label)" stroke="var(--muted)" strokeDasharray="2 2"/><text x={Math.min(910, x(pullbackIndex))} y={y(setup.developingLow) + 21} textAnchor="middle" fontSize="10" fill="var(--muted)">HL2 developing</text></g>}
      {Number.isFinite(latestAsk) && <g pointerEvents="none">
        <line x1="30" x2="955" y1={y(latestAsk)} y2={y(latestAsk)} stroke="var(--blue)" strokeWidth="2" strokeDasharray="8 4"/>
        <text x="39" y={y(latestAsk) - 7} fill="var(--blue)" fontSize="12" fontWeight="700"
          paintOrder="stroke" stroke="var(--surface)" strokeWidth="4">ALPACA ASK {money(latestAsk)}{askStale && ' · STALE'}</text>
      </g>}
      {hoverIndex !== null && <g pointerEvents="none"><line x1={hover} x2={hover} y1="30" y2="451" stroke="var(--muted)" strokeDasharray="3 3"/><circle cx={x(hoverIndex + start)} cy={y(active.close)} r="3" fill="var(--chart-structure)"/></g>}
      {visible.filter((_, i) => i % Math.max(1, Math.floor(visible.length / 7)) === 0).map(b => <text key={b.date} x={x(bars.indexOf(b))} y="476" textAnchor="middle" className="axis">{b.date.slice(5, 10)} · {b.date.slice(11, 16)}</text>)}
    </svg>
    <div className="chart-legend"><span><i className="legend-line"/> Confirmed structure</span><span><i className="legend-line amber"/> Entry trigger</span><span><i className="legend-line coral"/> Initial stop</span>{trade && <span><i className="legend-line" style={{ background: 'var(--purple)' }}/> Trade stop</span>}<span><i className="legend-box"/> Extended hours</span><span className="legend-right">USD · America/New_York</span></div>
  </div>;
}
