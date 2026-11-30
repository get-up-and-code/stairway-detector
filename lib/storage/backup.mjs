import {DatabaseSync, backup} from 'node:sqlite';
import {createReadStream, existsSync, mkdirSync, statSync, writeFileSync, readFileSync} from 'node:fs';
import {resolve, dirname} from 'node:path';
import {createHash, randomUUID} from 'node:crypto';

export async function fileHash(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}
export function inspectSnapshot(db) {
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
  const tableCounts = Object.fromEntries(tables.map(({name}) => [name, db.prepare(`SELECT count(*) AS count FROM "${name.replaceAll('"','""')}"`).get().count]));
  const versions = tableCounts.portfolio_versions ? db.prepare('SELECT id, hash, definition_json FROM portfolio_versions ORDER BY id').all() : [];
  for (const version of versions) {
    if (createHash('sha256').update(version.definition_json).digest('hex') !== version.hash) throw new Error(`Strategy v${version.id} has an invalid definition hash.`);
  }
  return {tableCounts, strategies: versions.map(v => ({id: v.id, hash: v.hash}))};
}
export async function backupSqlite({source = process.env.STAIRWAY_DB_PATH || 'data/candles.sqlite', directory = 'data/backups', now = new Date()} = {}) {
  source = resolve(source);
  if (!existsSync(source)) throw new Error('SQLite source does not exist.');
  mkdirSync(resolve(directory), {recursive: true});
  const path = resolve(directory, `stairway-before-postgres-${now.toISOString().replaceAll(':','-')}-${randomUUID().slice(0,8)}.sqlite`);
  const db = new DatabaseSync(source, {readOnly: true});
  try { await backup(db, path); } finally { db.close(); }
  const copy = new DatabaseSync(path, {readOnly: true});
  let inventory;
  try {
    const check = copy.prepare('PRAGMA quick_check').all();
    if (check.length !== 1 || check[0].quick_check !== 'ok') throw new Error('SQLite backup integrity check failed.');
    inventory = inspectSnapshot(copy);
  } finally { copy.close(); }
  const manifest = {format: 1, createdAt: now.toISOString(), source, backup: path, bytes: statSync(path).size,
    sha256: await fileHash(path), ...inventory};
  writeFileSync(`${path}.manifest.json`, JSON.stringify(manifest, null, 2) + '\n', {flag: 'wx'});
  return manifest;
}
export async function verifyBackup(path) {
  path = resolve(path);
  const manifest = JSON.parse(readFileSync(`${path}.manifest.json`, 'utf8'));
  if (manifest.format !== 1 || manifest.bytes !== statSync(path).size || manifest.sha256 !== await fileHash(path)) throw new Error('Backup manifest or checksum does not match.');
  if (resolve(manifest.backup) !== path || resolve(manifest.source) === path || !dirname(path)) throw new Error('Invalid backup path.');
  return manifest;
}
