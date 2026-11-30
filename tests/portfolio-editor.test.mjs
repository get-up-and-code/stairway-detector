import test from 'node:test';
import assert from 'node:assert/strict';
import {portfolioForm,portfolioEditSignature,portfolioFamilies} from '../lib/portfolio-editor.mjs';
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
