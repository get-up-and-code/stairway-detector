import pg from 'pg';
import {databaseCA} from './supabase-ca.mjs';
import {storageTables, qualifiedTable} from './tables.mjs';

if (typeof window !== 'undefined') throw new Error('Database access is server-only.');
export const postgresConfigured = (env = process.env) => Boolean(env.STAIRWAY_POSTGRES_URL);
// Keep a small compatibility surface for the reviewed migration and repository code.
// All statements in a transaction are pinned to the same checked-out pg client.
export function createPostgres(env = process.env) {
  if (!postgresConfigured(env)) throw new Error('Set server-only STAIRWAY_POSTGRES_URL.');
  const url=new URL(env.STAIRWAY_POSTGRES_URL);
  let ssl;
  if(url.hostname.endsWith('.supabase.com')){
    url.searchParams.delete('sslmode');url.searchParams.delete('uselibpqcompat');
    ssl={rejectUnauthorized:true,ca:databaseCA};
  }
  const pool = new pg.Pool({connectionString:url.toString(),...(ssl?{ssl}:{}),max:2,connectionTimeoutMillis:10000,
    idleTimeoutMillis:20000,maxLifetimeSeconds:300,application_name:'stairway',statement_timeout:30000,query_timeout:30000});
  pool.on('error',()=>{console.error('An idle Stairway database connection closed; the pool will replace it.');});
  const resultRows=result=>{const last=Array.isArray(result)?result.at(-1):result;const rows=last?.rows??[];rows.count=last?.rowCount??0;return rows;};
  const root={
    unsafe:async(text,values=[])=>resultRows(await pool.query(text,values)),
    reserve:async()=>{
      const connection=await pool.connect();let released=false,failed=null;const onError=error=>{failed=error;};connection.on('error',onError);
      return {assertAlive:()=>{if(released)throw Error('Database connection already released.');if(failed)throw failed;},unsafe:async(text,values=[])=>{if(failed)throw failed;if(released)throw Error('Database connection already released.');return resultRows(await connection.query(text,values));},release:()=>{if(!released){released=true;connection.removeListener('error',onError);connection.release(failed);}}};
    },
    begin:async callback=>{
      const connection=await root.reserve();
      try{await connection.unsafe('BEGIN');const value=await callback(connection);await connection.unsafe('COMMIT');return value;}
      catch(error){try{await connection.unsafe('ROLLBACK');}catch{/* The failed connection cannot commit further statements. */}throw error;}
      finally{connection.release();}
    },
    end:async()=>pool.end(),
  };
  return root;
}
let client;
export const getPostgres = () => client ??= createPostgres();
export async function closePostgres() {
  if (client) { const prior = client; client = undefined; await prior.end({timeout: 5}); }
}
export async function databaseStatus(sql = getPostgres()) {
  const present = await sql.unsafe(`SELECT table_name FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = ANY($1::text[])`,
    [[...storageTables.map(t => t.target), 'earnings_calendar_entries', 'earnings_calendar_refreshes']]);
  const names = new Set(present.map(row => row.table_name));
  const tables = [];
  for (const table of storageTables) {
    const count = names.has(table.target) ? Number((await sql.unsafe(`SELECT count(*) AS count FROM ${qualifiedTable(table.target)}`))[0].count) : null;
    tables.push({name: table.target, rows: count});
  }
  const sharedEarnings = ['earnings_calendar_entries', 'earnings_calendar_refreshes'].every(name => names.has(name));
  const latest = sharedEarnings ? (await sql.unsafe(`SELECT observed_at, window_start, window_end FROM public.earnings_calendar_refreshes
    WHERE status = 'succeeded' ORDER BY observed_at DESC LIMIT 1`))[0] : null;
  return {connected: true, currentExecutionStorage: process.env.STAIRWAY_STORAGE || (process.env.VERCEL ? 'postgres' : 'sqlite'), migrationReady: tables.every(t => t.rows !== null),
    tables, sharedEarnings: {present: sharedEarnings, latestSuccessfulRefresh: latest ?? null}};
}
export async function storedStrategies(sql = getPostgres()) {
  return sql.unsafe(`SELECT id, name, hash, created_at, definition_json FROM public.stairway_portfolio_versions ORDER BY id DESC`);
}
