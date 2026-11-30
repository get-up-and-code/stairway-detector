// Async Postgres repository. Signal and execution calculations use the shared engines.
import { randomUUID } from 'node:crypto';
import { presetSettings, PresetError } from '../settings-presets.mjs';
export class PresetStore {
  constructor(db) {
    this.db = db;
  }
  async list() {
    return (await this.db.prepare('SELECT * FROM settings_presets ORDER BY name COLLATE NOCASE').all()).map(row => ({
      id: row.id,
      name: row.name,
      ...JSON.parse(row.settings_json),
      createdAt: row.created_at,
      updatedAt: row.updated_at
    }));
  }
  async save({
    id,
    name,
    config,
    execution
  }) {
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 80) throw new PresetError('Use a preset name of 1–80 characters.');
    if (id !== undefined && (typeof id !== 'string' || !id)) throw new PresetError('Invalid preset identity.');
    if (id && (typeof id !== 'string' || !(await this.db.prepare('SELECT id FROM settings_presets WHERE id=?').get(id)))) throw new PresetError('Preset no longer exists.', 404);
    name = name.trim();
    const existing = await this.db.prepare('SELECT id FROM settings_presets WHERE name=? COLLATE NOCASE').get(name);
    if (existing && existing.id !== id) throw new PresetError('That name already exists. Select it and use Update, or choose another name.', 409);
    const settings = presetSettings(config, execution),
      now = new Date().toISOString();
    id ??= randomUUID();
    try {
      await this.db.prepare('INSERT INTO settings_presets VALUES (?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,settings_json=excluded.settings_json,updated_at=excluded.updated_at').run(id, name, JSON.stringify(settings), now, now);
    } catch (error) {
      if (error.code === '23505') throw new PresetError('That name already exists.', 409);
      throw error;
    }
    return (await this.list()).find(preset => preset.id === id);
  }
  async remove(id) {
    if (typeof id !== 'string' || !id) throw new PresetError('Select a preset to delete.');
    if ((await this.db.prepare('DELETE FROM settings_presets WHERE id=?').run(id)).changes === 0) throw new PresetError('Preset no longer exists.', 404);
  }
}
