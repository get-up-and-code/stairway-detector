import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {storageTables, qualifiedTable} from './tables.mjs';
import {verifyBackup, inspectSnapshot} from './backup.mjs';

const schemaPath = fileURLToPath(new URL('../../db/stairway.sql', import.meta.url));
export const schemaSql = () => readFileSync(schemaPath, 'utf8') + '\n' + readFileSync(fileURLToPath(new URL('../../db/stairway-runtime.sql', import.meta.url)), 'utf8');
// Shared by setup/import; it never locks or changes Intrinziq's tables.
export const migrationLock = sql => sql.unsafe('SELECT pg_advisory_xact_lock(1937006969, 1)');
export async function applySchema(sql) {
  return sql.begin(async tx => { await migrationLock(tx); await tx.unsafe(schemaSql()); return {createdOrVerified: storageTables.length}; });
}
export function pausedImportRow(table, row) {
  const result = {...row};
  if (table === 'portfolio_live') { result.enabled = 0; result.lease_owner = null; result.lease_until = null; }
  if (table === 'alpaca_control') { result.mode = 'paused'; result.lease_owner = null; result.lease_until = null; result.heartbeat = null; }
  return result;
}
export function insertBatch(table, rows) {
  if (!rows.length) throw new Error('Cannot insert an empty batch.');
  const definition = storageTables.find(t => t.source === table);
  if (!definition) throw new Error('Unknown Stairway table.');
  const columns = [...definition.columns,...(definition.rowOrder?['record_order']:[])];
  const values = rows.flatMap(row => columns.map(column => row[column] ?? null));
  let index = 0;
  const tuples = rows.map(() => `(${columns.map(() => `$${++index}`).join(',')})`).join(',');
  return {query: `INSERT INTO ${qualifiedTable(table)} (${columns.map(c => `"${c}"`).join(',')}) VALUES ${tuples}`, values};
}
export async function importBackup(sql, path, {onProgress = () => {}} = {}) {
  const manifest = await verifyBackup(path);
  const source = new DatabaseSync(path, {readOnly: true});
  try {
    const actual = inspectSnapshot(source);
    if (JSON.stringify(actual.tableCounts) !== JSON.stringify(manifest.tableCounts)) throw new Error('Snapshot inventory differs from its manifest.');
    for (const table of storageTables) {
      const columns = source.prepare(`PRAGMA table_info(${table.source})`).all().map(c => c.name);
      if (JSON.stringify([...columns].sort()) !== JSON.stringify([...table.columns].sort())) throw new Error(`Unexpected SQLite columns in ${table.source}.`);
    }
    return await sql.begin(async tx => {
      await migrationLock(tx);
      await tx.unsafe("SET LOCAL statement_timeout = '120s'");
      await tx.unsafe(schemaSql());
      await tx.unsafe(`LOCK TABLE ${storageTables.map(t => qualifiedTable(t.source)).join(',')} IN ACCESS EXCLUSIVE MODE`);
      for (const table of storageTables) {
        if (Number((await tx.unsafe(`SELECT count(*) AS count FROM ${qualifiedTable(table.source)}`))[0].count)) throw new Error(`Import stopped: ${table.target} is not empty. No existing data was replaced.`);
      }
      const counts = {};
      for (const table of storageTables) {
        const columns = table.columns.map(c => `"${c}"`).join(',');
        const order = table.primaryKey.map(c => `"${c}"`).join(',');
        const rows = source.prepare(`SELECT ${table.rowOrder?'rowid AS record_order,':''}${columns} FROM "${table.source}"${order ? ` ORDER BY ${order}` : ''}`).iterate();
        let batch = [], bytes = 0, count = 0;
        const flush = async () => {
          if (!batch.length) return;
          const {query, values} = insertBatch(table.source, batch);
          await tx.unsafe(query, values); count += batch.length; batch = []; bytes = 0;
        };
        for (const row of rows) {
          batch.push(pausedImportRow(table.source, row));
          bytes += Object.values(row).reduce((sum, value) => sum + (typeof value === 'string' ? Buffer.byteLength(value) : 8), 0);
          if (batch.length >= 2000 || bytes >= 1024 * 1024) await flush();
        }
        await flush();
        const imported = Number((await tx.unsafe(`SELECT count(*) AS count FROM ${qualifiedTable(table.source)}`))[0].count);
        if (count !== manifest.tableCounts[table.source] || count !== imported) throw new Error(`Row-count verification failed: ${table.target}.`);
        if (table.identity || table.rowOrder) {
          const sequence = table.rowOrder ? source.prepare(`SELECT coalesce(max(rowid),0) AS seq FROM ${table.source}`).get().seq : source.prepare('SELECT seq FROM sqlite_sequence WHERE name=?').get(table.source)?.seq ?? 0;
          await tx.unsafe('SELECT setval(pg_get_serial_sequence($1, $2), $3, $4)', [`public.${table.target}`, table.rowOrder?'record_order':table.identity, Math.max(1, sequence), sequence > 0]);
        }
        counts[table.target] = imported;
        await onProgress({table: table.target, rows: imported});
      }
      const versions = await tx.unsafe('SELECT id, hash, definition_json FROM public.stairway_portfolio_versions ORDER BY id');
      for (const version of versions) {
        const original = manifest.strategies.find(v => v.id === version.id);
        if (!original || original.hash !== version.hash || createHash('sha256').update(version.definition_json).digest('hex') !== original.hash) throw new Error(`Strategy v${version.id} failed hash verification.`);
      }
      return {committed: true, backupSha256: manifest.sha256, counts, verifiedStrategyVersions: versions.length,
        simulationEnabled: false, brokerMode: 'paused', excludedLegacyTables: 8};
    });
  } finally { source.close(); }
}
