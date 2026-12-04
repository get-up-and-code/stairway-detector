import { randomUUID } from 'node:crypto';
import { defaults, detect } from './detector.mjs';
import { backtest, backtestDefaults } from './backtest.mjs';

export class PresetError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
export function presetSettings(config, execution) {
  if (!config || !execution || typeof config !== 'object' || typeof execution !== 'object' || Array.isArray(config) || Array.isArray(execution)) throw new PresetError('Supply detector settings and backtest assumptions.');
  const detector = Object.fromEntries(Object.keys(defaults).map(key=>[key,config[key] ?? defaults[key]]));
  const options = Object.fromEntries(Object.keys(backtestDefaults).filter(key=>!['startDate','endDate'].includes(key)).map(key=>[key,execution[key] ?? backtestDefaults[key]]));
  if (execution.profitGatedTrailing !== undefined && execution.profitGatedTrailing !== false) options.profitGatedTrailing = execution.profitGatedTrailing;
  try { backtest([],detect([],detector),options,detector.stopBuffer,detector.minHigherLowPct); }
  catch (error) { throw new PresetError(error.message); }
  return { config:detector,execution:options };
}
export class PresetStore {
  constructor(db) {
    this.db=db;
    db.exec('CREATE TABLE IF NOT EXISTS settings_presets (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, settings_json TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)');
  }
  list() { return this.db.prepare('SELECT * FROM settings_presets ORDER BY name COLLATE NOCASE').all().map(row=>({id:row.id,name:row.name,...JSON.parse(row.settings_json),createdAt:row.created_at,updatedAt:row.updated_at})); }
  save({id,name,config,execution}) {
    if(typeof name!=='string'||!name.trim()||name.trim().length>80) throw new PresetError('Use a preset name of 1–80 characters.');
    if(id!==undefined&&(typeof id!=='string'||!id)) throw new PresetError('Invalid preset identity.');
    if(id && (typeof id!=='string'||!this.db.prepare('SELECT id FROM settings_presets WHERE id=?').get(id))) throw new PresetError('Preset no longer exists.',404);
    name=name.trim();
    const existing=this.db.prepare('SELECT id FROM settings_presets WHERE name=? COLLATE NOCASE').get(name);
    if(existing && existing.id!==id) throw new PresetError('That name already exists. Select it and use Update, or choose another name.',409);
    const settings=presetSettings(config,execution),now=new Date().toISOString();
    id??=randomUUID();
    try {
      this.db.prepare('INSERT INTO settings_presets VALUES (?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,settings_json=excluded.settings_json,updated_at=excluded.updated_at').run(id,name,JSON.stringify(settings),now,now);
    } catch(error) {
      if(error.message.includes('UNIQUE constraint')) throw new PresetError('That name already exists.',409);
      throw error;
    }
    return this.list().find(preset=>preset.id===id);
  }
  remove(id) {
    if(typeof id!=='string'||!id) throw new PresetError('Select a preset to delete.');
    if(this.db.prepare('DELETE FROM settings_presets WHERE id=?').run(id).changes===0) throw new PresetError('Preset no longer exists.',404);
  }
}
