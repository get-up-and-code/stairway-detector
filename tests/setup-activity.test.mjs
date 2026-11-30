import test from 'node:test';
import assert from 'node:assert/strict';
import {groupSetupActivity} from '../lib/setup-activity.mjs';
const event=(id,symbol,identity,kind,version_id=1)=>({id,symbol,identity,kind,version_id,event_at:`2026-10-23 ${String(id).padStart(2,'0')}:00`});
test('cancelled lifecycle moves armed history out of active while other setups for the ticker remain',()=>{
 const events=[event(1,'JPM','a','Armed'),event(3,'JPM','a','Cancelled'),event(4,'JPM','b','Armed'),event(2,'TSLA','x','Armed')];
 const groups=groupSetupActivity(events);
 assert.deepEqual(groups.active.map(g=>g.symbol),['JPM','TSLA']);assert.equal(groups.active[0].setups.length,1);
 assert.deepEqual(groups.cancelled[0].setups[0].events.map(e=>e.kind),['Cancelled','Armed']);
 assert.equal(events[0].id,1);
});
test('versions isolate setup identities and latest status is independent of input order',()=>{
 const groups=groupSetupActivity([event(5,'AMD','same','Cancelled',1),event(4,'AMD','same','Triggered',2),event(2,'AMD','same','Armed',2),event(1,'AMD','same','Armed',1)]);
 assert.equal(groups.active[0].setups[0].latest.kind,'Triggered');assert.equal(groups.active[0].setups[0].versionId,2);
 assert.equal(groups.cancelled[0].setups[0].versionId,1);
});
test('empty input and account-only events produce no setup groups',()=>{
 assert.deepEqual(groupSetupActivity([]),{active:[],cancelled:[]});
 assert.deepEqual(groupSetupActivity([event(1,'TSLA','a','Baseline'),event(2,'TSLA','a','Paper exit')]),{active:[],cancelled:[]});
});
