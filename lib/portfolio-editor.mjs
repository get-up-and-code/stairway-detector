import {defaults} from './detector.mjs';
import {backtestDefaults} from './backtest.mjs';

export function portfolioForm(portfolio, preset) {
  return {
    id: portfolio?.id ?? '', name: portfolio?.name ?? 'New portfolio',
    presetId: portfolio?.presetId ?? preset?.id ?? '',
    symbols: [...(portfolio?.symbols ?? ['TSLA','NVDA','AMD','SPY'])],
    startingCapital: portfolio?.execution?.startingCapital ?? 1000,
    maximumPositions: portfolio?.maximumPositions ?? 1,
    allocationMode: portfolio?.allocationMode === 'equal-split' ? 'equal-split' : 'fixed-slots',
    capitalPerTradePct: portfolio?.allocationMode === 'equal-split' ? '' : (portfolio?.capitalPerTradePct ?? ''),
    riskPerTradePct: portfolio?.allocationMode === 'equal-split' ? '' : (portfolio?.riskPerTradePct ?? ''),
    entryTiming: portfolio?.entryTiming ?? (portfolio?.engineVersion === 3 ? 'same-close' : 'trigger'),
    earningsDaysBefore: portfolio?.earningsDaysBefore ?? 0,
    closeSameSectorForEarnings: portfolio?.earningsDaysBefore > 0 && portfolio?.closeSameSectorForEarnings === true,
    config: {...defaults, ...(portfolio?.config ?? preset?.config)},
    execution: {...backtestDefaults, ...(portfolio?.execution ?? preset?.execution)},
  };
}
export function portfolioEditSignature(form) {
  const normalized=portfolioForm(form);
  normalized.startingCapital=Number(form.startingCapital??normalized.startingCapital);
  normalized.maximumPositions=Number(form.maximumPositions??normalized.maximumPositions);
  normalized.execution.startingCapital=normalized.startingCapital;
  normalized.execution.allocationPct=100;
  delete normalized.execution.startDate;delete normalized.execution.endDate;
  if (normalized.execution.profitGatedTrailing === false) delete normalized.execution.profitGatedTrailing;
  delete normalized.id;
  normalized.symbols.sort();
  return JSON.stringify(normalized);
}

// Working copies keep their own draft identities, but belong to the original
// portfolio in the library. Following saved provenance prevents duplicate cards.
export function portfolioFamilies(versions, drafts) {
  const byId=new Map(versions.map(version=>[version.id,version]));
  const root=(version,seen=new Set())=>{
    if(seen.has(version.id))return version.draft_id;
    seen.add(version.id);
    const source=byId.get(version.sourceVersionId);
    return source?root(source,seen):version.draft_id;
  };
  const families=new Map();
  for(const version of [...versions].sort((a,b)=>b.id-a.id)){
    const id=root(version);
    if(!families.has(id))families.set(id,{id,latest:version,versions:[],drafts:[]});
    families.get(id).versions.push(version);
  }
  for(const draft of drafts){
    const source=byId.get(draft.sourceVersionId),id=source?root(source):draft.id;
    if(families.has(id))families.get(id).drafts.push(draft);
  }
  return [...families.values()];
}

export function numberPortfolioVersions(versions) {
  const numbers=new Map();
  for(const family of portfolioFamilies(versions,[])){
    [...family.versions].reverse().forEach((version,index)=>numbers.set(version.id,{portfolioId:family.id,versionNumber:index+1}));
  }
  return versions.map(version=>({...version,...numbers.get(version.id)}));
}

export function numberPortfolioSnapshot(snapshot) {
  const versions=numberPortfolioVersions(snapshot.versions);
  const lookup=new Map(versions.map(version=>[version.id,version]));
  const numberRun=run=>run?{...run,versionNumber:lookup.get(run.versionId)?.versionNumber}:run;
  return {...snapshot,versions,runs:snapshot.runs.map(numberRun),run:numberRun(snapshot.run),
    live:{...snapshot.live,version:snapshot.live.version?lookup.get(snapshot.live.version.id):null}};
}
