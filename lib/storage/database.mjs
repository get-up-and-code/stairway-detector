import {createPostgres} from './postgres.mjs';
import {AsyncLocalStorage} from 'node:async_hooks';
import {storageTables} from './tables.mjs';
import {PaperError} from '../alpaca-paper.mjs';
const tables = new Map(storageTables.map(t=>[t.source,t]));
export function translateQuery(input) {
  let query=input.trim(), ignored=/^INSERT OR IGNORE /i.test(query);
  if (/\bsqlite_master\b/i.test(query)) throw new Error('SQLite metadata must be resolved before SQL translation.');
  query=query.replace(/^INSERT OR IGNORE /i,'INSERT ').replace(/name\s*=\s*\?\s+COLLATE NOCASE/gi,'lower(name)=lower(?)').replace(/name COLLATE NOCASE/gi,'lower(name)');
  const insert=/^INSERT INTO\s+(\w+)\s+VALUES/i.exec(query);
  if(insert){const table=tables.get(insert[1]);if(!table)throw new Error('Unknown write table.');query=query.replace(/^(INSERT INTO\s+\w+)\s+VALUES/i,`$1 (${table.columns.map(c=>`"${c}"`).join(',')}) VALUES`);}
  let index=0;
  query=query.replace(/('(?:''|[^'])*')|(\?)|\b([a-zA-Z_][a-zA-Z_0-9]*)\b/g,(token,literal,parameter,word)=>literal?literal:parameter?`$${++index}`:tables.has(word)?`public."${tables.get(word).target}"`:word==='rowid'?'record_order':word);
  query=query.replace(/\bAS\s+(\w+)/gi,(_,alias)=>`AS "${alias}"`);
  for(const match of query.matchAll(/\b(?:FROM|JOIN|(?<!DO )UPDATE|INTO)\s+([^\s(]+)/gi))if(!/^public\."stairway_\w+"$/.test(match[1]))throw new Error('SQL refers to an unowned table.');
  if(ignored&&!/\bON CONFLICT\b/i.test(query))query+=' ON CONFLICT DO NOTHING';
  const identity=/^INSERT INTO public\."(stairway_\w+)"/i.exec(query);
  if(identity&&storageTables.find(t=>t.target===identity[1])?.identity&&!/\bRETURNING\b/i.test(query))query+=' RETURNING id';
  return query;
}
export class PostgresDatabase {
  kind='postgres';
  context=new AsyncLocalStorage();
  constructor(sql,{schema='public'}={}){
    if(schema!=='public'&&!/^stairway_test_[a-f0-9]+$/.test(schema))throw Error('Invalid database schema.');
    this.sql=sql;this.schema=schema;
  }
  scoped(query){return this.schema==='public'?query:query.replaceAll('public.',`"${this.schema}".`);}
  async session(fn,{isolated=false}={}){
    if(this.context.getStore()&&!isolated)return fn();
    return this.context.run({transaction:null,owner:this.context.getStore()?.owner??null,revisions:new Map(),jobGuard:this.context.getStore()?.jobGuard},async()=>{
      try{return await fn();}finally{const state=this.context.getStore();if(state.transaction){try{await state.transaction.unsafe('ROLLBACK');}finally{state.transaction.release();state.transaction=null;}}}
    });
  }
  setOwner(owner){const state=this.context.getStore();if(!state)throw Error('Missing database session.');state.owner=owner;}
  async assertOwner(sql){
    this.context.getStore()?.jobGuard?.();
    const owner=this.context.getStore()?.owner;if(!owner)return;
    const rows=await sql.unsafe(this.scoped('SELECT lease_owner,lease_until FROM public.stairway_alpaca_control WHERE id=1 FOR UPDATE'));
    if(rows[0]?.lease_owner!==owner||!rows[0].lease_until||Date.parse(rows[0].lease_until)<=Date.now())throw new PaperError('Paper worker lease lost.',409);
  }
  prepare(input){
    const metadata=/SELECT name FROM sqlite_master WHERE name='(\w+)'/i.exec(input);
    const execute=async(...values)=>{
      if(metadata)return tables.has(metadata[1])?[{name:metadata[1]}]:[];
      const query=this.scoped(translateQuery(input)),state=this.context.getStore();
      state?.jobGuard?.();
      const write=/^(INSERT|UPDATE|DELETE)\b/i.test(query);
      if(state?.transaction){if(write)await this.assertOwner(state.transaction);return state.transaction.unsafe(query,values);}
      if(write&&state?.owner)return this.sql.begin(async tx=>{await this.assertOwner(tx);return tx.unsafe(query,values);});
      return this.sql.unsafe(query,values);
    };
    return {all:async(...v)=>Array.from(await execute(...v)).map(row=>{const result={...row};delete result.record_order;return result;}),get:async(...v)=>{const row=(await execute(...v))[0];if(row)delete row.record_order;return row;},run:async(...v)=>{const rows=await execute(...v);const changed=rows.count??rows.length;
      const mutation=/^(?:INSERT(?: OR IGNORE)? INTO|UPDATE|DELETE FROM)\s+(\w+)/i.exec(input.trim());
      const revisions=this.context.getStore()?.revisions;if(changed&&mutation&&revisions)revisions.set(mutation[1],(revisions.get(mutation[1])??0)+1);
      return {changes:changed,lastInsertRowid:rows[0]?.id};}};
  }
  async exec(command){
    const state=this.context.getStore();if(!state)throw Error('Transactions require a database session.');
    if(/^BEGIN/i.test(command)){
      if(state.transaction)throw Error('Nested transaction is not supported.');
      const tx=await this.sql.reserve();state.transaction=tx;
      try{await tx.unsafe('BEGIN');await tx.unsafe('SELECT pg_advisory_xact_lock(1937006969, 2)');await this.assertOwner(tx);}catch(e){await tx.unsafe('ROLLBACK');tx.release();state.transaction=null;throw e;}return;
    }
    if(!/^(COMMIT|ROLLBACK)$/i.test(command.trim()))throw Error('Runtime DDL is disabled. Apply a reviewed database migration.');
    if(!state.transaction){if(/^ROLLBACK$/i.test(command))return;throw Error('No active transaction.');}
    const tx=state.transaction;try{await tx.unsafe(command);}finally{state.transaction=null;tx.release();}
  }
  async bulk(tableName,rows,{ignore=true}={}){
    if(!rows.length)return;const table=tables.get(tableName);if(!table)throw Error('Unknown write table.');
    for(let offset=0;offset<rows.length;offset+=1000){
      const batch=rows.slice(offset,offset+1000),values=batch.flatMap(row=>table.columns.map(c=>row[c]??null));let i=0;
      const query=`INSERT INTO public."${table.target}" (${table.columns.map(c=>`"${c}"`).join(',')}) VALUES ${batch.map(()=>`(${table.columns.map(()=>`$${++i}`).join(',')})`).join(',')}${ignore?' ON CONFLICT DO NOTHING':''}`;
      const state=this.context.getStore(),sql=state?.transaction??this.sql;await this.assertOwner(sql);await sql.unsafe(this.scoped(query),values);
    }
  }
  async jobLock(key,fn){
    const lockClient=createPostgres(),reserved=await lockClient.reserve();let timer,failed,heartbeat=Promise.resolve();
    try{
      await reserved.unsafe('BEGIN');
      const locked=(await reserved.unsafe('SELECT pg_try_advisory_xact_lock(1937006969,$1) AS locked',[key]))[0].locked;
      if(!locked){await reserved.unsafe('ROLLBACK');return {busy:true};}
      // Transaction-pooler compatible: keep the lock inside a live transaction.
      timer=setInterval(()=>{heartbeat=heartbeat.then(()=>reserved.unsafe('SELECT 1')).catch(e=>{failed=e;});},15000);timer.unref();
      const value=await this.session(async()=>{const state=this.context.getStore(),prior=state.jobGuard;state.jobGuard=()=>{reserved.assertAlive();if(failed)throw failed;};try{return await fn();}finally{state.jobGuard=prior;}});
      clearInterval(timer);timer=null;await heartbeat;if(failed)throw failed;
      await reserved.unsafe('COMMIT');return value;
    }catch(e){if(timer)clearInterval(timer);timer=null;await heartbeat;try{await reserved.unsafe('ROLLBACK');}catch{}throw e;}
    finally{if(timer)clearInterval(timer);reserved.release();await lockClient.end();}
  }
}
