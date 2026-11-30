import {createRequire} from 'node:module';
import {writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {backupSqlite} from '../lib/storage/backup.mjs';
import {applySchema, importBackup} from '../lib/storage/migrate.mjs';
import {getPostgres, closePostgres, databaseStatus} from '../lib/storage/postgres.mjs';
const require = createRequire(import.meta.url);
require('@next/env').loadEnvConfig(process.cwd());
const [command, ...args] = process.argv.slice(2);
try {
  if (command === 'backup') {
    const manifest = await backupSqlite();
    console.log(JSON.stringify({backup: manifest.backup, bytes: manifest.bytes, sha256: manifest.sha256,
      tables: Object.keys(manifest.tableCounts).length, strategyVersions: manifest.strategies.length}, null, 2));
  } else if (command === 'check') {
    console.log(JSON.stringify(await databaseStatus(), null, 2));
  } else if (command === 'schema') {
    console.log(JSON.stringify(await applySchema(getPostgres())));
  } else if (command === 'migrate') {
    if (args.length !== 1) throw new Error('Supply one verified backup path: npm run db:migrate -- data/backups/FILE.sqlite');
    const result = await importBackup(getPostgres(), resolve(args[0]), {onProgress: info => console.log(`${info.table}: ${info.rows} rows staged`)});
    const report = `${resolve(args[0])}.postgres-import.json`;
    writeFileSync(report, JSON.stringify({...result, completedAt: new Date().toISOString()}, null, 2), {flag: 'wx'});
    console.log(JSON.stringify({committed: true, report, verifiedStrategyVersions: result.verifiedStrategyVersions, brokerMode: result.brokerMode}));
  } else throw new Error('Expected backup, check, schema or migrate.');
} catch (error) {
  // Database errors can contain SQL parameters, credentials or broker payloads. Never print raw errors.
  const safe = /^(Supply one|Expected |SQLite |Strategy v|Snapshot |Unexpected SQLite|Backup |Invalid backup|Import stopped:|Row-count verification|Set server-only)/.test(error.message);
  console.error(safe ? error.message : `Database operation failed (${error.code || error.name || 'unknown'}). No credentials or broker payloads printed.`);
  process.exitCode = 1;
} finally { await closePostgres(); }
