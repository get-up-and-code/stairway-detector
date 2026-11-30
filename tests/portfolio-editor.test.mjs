import test from 'node:test';
import assert from 'node:assert/strict';
import {portfolioForm,portfolioEditSignature,portfolioFamilies,numberPortfolioVersions,numberPortfolioSnapshot} from '../lib/portfolio-editor.mjs';
import {defaults} from '../lib/detector.mjs';
import {backtestDefaults} from '../lib/backtest.mjs';

test('editor signatures detect unsaved rule changes without confusing identity or watchlist ordering',()=>{
 const version={id:54,name:'My portfolio',presetId:'original',symbols:['NVDA','AMD'],config:defaults,execution:{...backtestDefaults,startingCapital:2500},maximumPositions:3,allocationMode:'equal-split',entryTiming:'same-close'};
 const form=portfolioForm(version);
 assert.equal(form.startingCapital,2500);
 const signature=portfolioEditSignature(form);
 assert.equal(portfolioEditSignature({...form,id:'draft-copy',symbols:['AMD','NVDA']}),signature);
 assert.notEqual(portfolioEditSignature({...form,startingCapital:5000}),signature);
 assert.notEqual(portfolioEditSignature({...form,config:{...form.config,reversal:5}}),signature);
 assert.notEqual(portfolioEditSignature({...form,earningsDaysBefore:2}),signature);
 assert.equal(portfolioEditSignature({...form,execution:{...form.execution,startDate:'2020-01-01'}}),signature);
 assert.equal(portfolioEditSignature(form),portfolioEditSignature(portfolioForm(version,{config:{...defaults,reversal:5}})));
});

test('incremental copies share one library card while independent portfolios stay separate',()=>{
 const versions=[{id:1,draft_id:'original'},{id:2,draft_id:'copy',sourceVersionId:1},{id:3,draft_id:'next-copy',sourceVersionId:2},{id:4,draft_id:'independent'}];
 const families=portfolioFamilies(versions,[{id:'copy',sourceVersionId:1},{id:'next-copy',sourceVersionId:2}]);
 assert.equal(families.length,2);const original=families.find(f=>f.id==='original');
 assert.equal(original.latest.id,3);assert.deepEqual(original.versions.map(v=>v.id),[3,2,1]);assert.equal(original.drafts.length,2);
});

test('versions count independently for each portfolio and follow existing copy lineage',()=>{
 const versions=[{id:63,draft_id:'b'},{id:62,draft_id:'copy-a',sourceVersionId:54},{id:61,draft_id:'b'},{id:54,draft_id:'a'}];
 const numbered=numberPortfolioVersions(versions),numbers=new Map(numbered.map(v=>[v.id,v.versionNumber]));
 assert.deepEqual([...numbers],[[63,2],[62,2],[61,1],[54,1]]);
 assert.equal(numbered.find(v=>v.id===62).portfolioId,'a');
 const snapshot=numberPortfolioSnapshot({versions,runs:[{versionId:61}],run:{versionId:63},live:{version:versions[3]}});
 assert.equal(snapshot.run.versionNumber,2);assert.equal(snapshot.runs[0].versionNumber,1);assert.equal(snapshot.live.version.versionNumber,1);
 assert.equal(versions[0].versionNumber,undefined);assert.equal(snapshot.live.version.id,54);
});
