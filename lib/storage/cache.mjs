import {PostgresDatabase} from './database.mjs';
import {daysBetween,nextDay} from '../candle-cache.mjs';
export class PostgresCache {
  constructor(sql){this.db=new PostgresDatabase(sql);}
  async coverage(symbol,from,to){return new Set((await this.db.prepare('SELECT day_et FROM fetched_days WHERE symbol=? AND day_et>=? AND day_et<=?').all(symbol,from,to)).map(r=>r.day_et));}
  async read(symbol,from,to){return this.db.prepare('SELECT date_et AS date,open,high,low,close,volume FROM candles WHERE symbol=? AND date_et>=? AND date_et<? ORDER BY date_et').all(symbol,from,nextDay(to));}
  async save(symbol,from,to,bars,today,fetchedAt){
    return this.db.session(async()=>{
    await this.db.exec('BEGIN');try{
      await this.db.prepare('DELETE FROM candles WHERE symbol=? AND date_et>=? AND date_et<?').run(symbol,from,nextDay(to));
      await this.db.bulk('candles',bars.map(b=>({symbol,date_et:b.date,open:b.open,high:b.high,low:b.low,close:b.close,volume:b.volume,fetched_at:fetchedAt})),{ignore:false});
      // Coverage is only committed with the validated candles, including successful empty days.
      const days=daysBetween(from,to).filter(day=>day<today);
      for(const day of days)await this.db.prepare('INSERT INTO fetched_days VALUES(?,?,?) ON CONFLICT(symbol,day_et) DO UPDATE SET fetched_at=excluded.fetched_at').run(symbol,day,fetchedAt);
      await this.db.exec('COMMIT');
    }catch(e){await this.db.exec('ROLLBACK');throw e;}
    },{isolated:true});
  }
}
