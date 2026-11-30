import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

// Runtime-local databases are persistent data, not files to bundle into a deployment.
export const cachePath = resolve(/*turbopackIgnore: true*/ process.env.STAIRWAY_DB_PATH || resolve(process.cwd(), 'data', 'candles.sqlite'));
export const nextDay = day => new Date(Date.parse(`${day}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
export function daysBetween(from, to) {
  const days = [];
  for (let day = from; day <= to; day = nextDay(day)) days.push(day);
  return days;
}
export class CandleCache {
  constructor(path = cachePath) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS candles (
        symbol TEXT NOT NULL, date_et TEXT NOT NULL,
        open REAL NOT NULL, high REAL NOT NULL, low REAL NOT NULL, close REAL NOT NULL, volume REAL NOT NULL,
        fetched_at TEXT NOT NULL, PRIMARY KEY(symbol, date_et));
      CREATE TABLE IF NOT EXISTS fetched_days (
        symbol TEXT NOT NULL, day_et TEXT NOT NULL, fetched_at TEXT NOT NULL,
        PRIMARY KEY(symbol, day_et));`);
  }
  coverage(symbol, from, to) {
    return new Set(this.db.prepare('SELECT day_et FROM fetched_days WHERE symbol=? AND day_et>=? AND day_et<=?').all(symbol, from, to).map(row => row.day_et));
  }
  read(symbol, from, to) {
    return this.db.prepare('SELECT date_et AS date, open, high, low, close, volume FROM candles WHERE symbol=? AND date_et>=? AND date_et<? ORDER BY date_et').all(symbol, from, nextDay(to)).map(row => ({ ...row }));
  }
  save(symbol, from, to, bars, today, fetchedAt) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('DELETE FROM candles WHERE symbol=? AND date_et>=? AND date_et<?').run(symbol, from, nextDay(to));
      const insert = this.db.prepare('INSERT INTO candles VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
      for (const bar of bars) insert.run(symbol, bar.date, bar.open, bar.high, bar.low, bar.close, bar.volume, fetchedAt);
      const coverage = this.db.prepare('INSERT INTO fetched_days VALUES (?, ?, ?) ON CONFLICT(symbol, day_et) DO UPDATE SET fetched_at=excluded.fetched_at');
      for (const day of daysBetween(from, to)) if (day < today) coverage.run(symbol, day, fetchedAt);
      this.db.exec('COMMIT');
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  close() { this.db.close(); }
}
let cache;
export function getCandleCache() { return cache ??= new CandleCache(); }
