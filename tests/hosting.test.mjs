import test from 'node:test';
import assert from 'node:assert/strict';
import {accessResponse,authorizedCron,sameSecret} from '../lib/access.mjs';
import {translateQuery} from '../lib/storage/database.mjs';
import {storageBackend} from '../lib/storage/runtime.mjs';
const request=(path='/',authorization='',host='stairway.example')=>new Request('https://stairway.example'+path,{headers:{host,authorization}});
test('hosted application fails closed and requires its own access password',()=>{
 assert.equal(accessResponse(request(),{VERCEL:'1'}).status,503);
 const env={VERCEL:'1',STAIRWAY_ACCESS_PASSWORD:'private'};
 assert.equal(accessResponse(request('/', '','localhost'),env).status,401);
 assert.equal(accessResponse(request('/', 'Basic '+Buffer.from('stairway:private').toString('base64')),env),null);
 assert.equal(accessResponse(request('/', 'Basic '+Buffer.from('stairway:wrong').toString('base64')),env).status,401);
 assert.equal(sameSecret('abc','abd'),false);
});
test('cron bearer credentials are restricted to the two cron paths',()=>{
 const env={VERCEL:'1',CRON_SECRET:'cron',STAIRWAY_ACCESS_PASSWORD:'app'};
 assert.equal(authorizedCron(request('/api/cron/execution','Bearer cron'),env),true);
 assert.equal(accessResponse(request('/api/cron/execution','Bearer cron'),env),null);
 assert.equal(accessResponse(request('/api/paper','Bearer cron'),env).status,401);
 assert.equal(accessResponse(request('/api/cron/execution','Basic '+Buffer.from('stairway:app').toString('base64')),env).status,401);
});
test('Vercel cannot silently fall back to a local SQLite database',()=>{
 assert.equal(storageBackend({VERCEL:'1'}),'postgres');
 assert.throws(()=>storageBackend({VERCEL:'1',STAIRWAY_STORAGE:'sqlite'}),/requires Postgres/);
 assert.throws(()=>storageBackend({STAIRWAY_STORAGE:'typo'}),/Unknown/);
});
test('Postgres SQL mapping preserves parameters, aliases and owned conflict updates',()=>{
 assert.equal(translateQuery('SELECT id AS versionId FROM portfolio_versions WHERE id=?'),'SELECT id AS "versionId" FROM public."stairway_portfolio_versions" WHERE id=$1');
 assert.ok(translateQuery('INSERT INTO fetched_days VALUES(?,?,?) ON CONFLICT(symbol,day_et) DO UPDATE SET fetched_at=excluded.fetched_at').includes('DO UPDATE SET'));
 assert.throws(()=>translateQuery('UPDATE auto_trading_orders SET status=?'),/unowned/);
 assert.ok(translateQuery('INSERT OR IGNORE INTO alpaca_orders VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)').includes('"request_json"'));
});
