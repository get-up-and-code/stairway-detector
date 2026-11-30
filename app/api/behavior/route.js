import { storageHandler } from "@/lib/storage/runtime.mjs";
import { daysBetween } from '@/lib/candle-cache.mjs';
import { getStorage as getCandleCache } from '@/lib/storage/runtime.mjs';
import { instruments } from '@/lib/symbols.mjs';
import { measureBehavior, rankBehaviors, behaviorPolicy, dailyBars } from '@/lib/behavior.mjs';
import { marketTime } from '@/lib/detector.mjs';
import { presetStore as PresetStore } from '@/lib/storage/runtime.mjs';
import { presetSettings } from '@/lib/settings-presets.mjs';
import { detect } from '@/lib/detector.mjs';
import { backtest } from '@/lib/backtest.mjs';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
async function handleGET(request) {
  try {
    const today = marketTime(new Date().toISOString()).slice(0, 10),
      latest = new Date(Date.parse(`${today}T00:00:00Z`) - 86400000).toISOString().slice(0, 10),
      asOf = new URL(request.url).searchParams.get('asOf') || latest;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf) || !Number.isFinite(Date.parse(asOf)) || new Date(asOf).toISOString().slice(0, 10) !== asOf || asOf > latest || asOf < '2021-01-01') return Response.json({
      error: 'Choose a valid information date through yesterday (ET), from 2021 onward.'
    }, {
      status: 400
    });
    const cache = getCandleCache(),
      presets = await PresetStore(cache.db).list(),
      preset = presets.find(p => p.name === 'Stairway ATR — frozen baseline') ?? presets[0];
    const settings = preset ? presetSettings(preset.config, preset.execution) : null;
    const rows = await Promise.all(instruments.map(async instrument => {
      const bars = await cache.read(instrument.symbol, '2020-01-01', latest),
        metrics = measureBehavior(bars, asOf);
      if (metrics.ready) {
        const covered = await cache.coverage(instrument.symbol, metrics.coverageFrom, asOf);
        if (daysBetween(metrics.coverageFrom, asOf).some(day => !covered.has(day))) {
          metrics.ready = false;
          metrics.reason = 'Incomplete cache coverage in measurement window; load this range before comparing.';
        }
      }
      const future = dailyBars(bars, latest).filter(d => d.date > asOf).slice(0, 20);
      let subsequent = {
        available: future.length,
        required: 20,
        returnPct: null,
        closed: null
      };
      if (settings && future.length === 20) {
        const end = future.at(-1).date,
          history = bars.filter(b => b.date.slice(0, 10) <= end),
          simulation = backtest(history, detect(history, settings.config), {
            ...settings.execution,
            startDate: future[0].date,
            endDate: end
          }, settings.config.stopBuffer, settings.config.minHigherLowPct);
        const covered = await cache.coverage(instrument.symbol, future[0].date, end);
        if (daysBetween(future[0].date, end).every(day => covered.has(day))) subsequent = {
          ...subsequent,
          from: future[0].date,
          through: end,
          returnPct: simulation.stats.totalReturnPct,
          closed: simulation.stats.closedTrades
        };
      }
      return {
        ...instrument,
        ...metrics,
        subsequent
      };
    }));
    return Response.json({
      asOf,
      latest,
      policy: behaviorPolicy,
      preset: preset ? {
        name: preset.name,
        id: preset.id,
        ...settings
      } : null,
      rows: rankBehaviors(rows),
      generatedAt: new Date().toISOString()
    }, {
      headers: {
        'Cache-Control': 'no-store'
      }
    });
  } catch {
    return Response.json({
      error: 'Unable to calculate behavior from the local cache.'
    }, {
      status: 500
    });
  }
}
export const GET = storageHandler(handleGET);
