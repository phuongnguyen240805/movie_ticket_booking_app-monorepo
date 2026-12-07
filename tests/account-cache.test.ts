import { DatabaseSync } from 'node:sqlite';
import { describe,it,expect } from 'vitest';
import { AccountStore } from '../apps/mobile/src/data/local/accountStore';
import type { SqlDatabase,SqlConnection,SqlValue } from '../apps/mobile/src/data/local/catalogStore';

class TestDatabase implements SqlDatabase {
 readonly db=new DatabaseSync(':memory:');
 async execAsync(sql:string){this.db.exec(sql);}
 async runAsync(sql:string,...params:SqlValue[]){return this.db.prepare(sql).run(...params);}
 async getAllAsync<T>(sql:string,...params:SqlValue[]){return this.db.prepare(sql).all(...params) as T[];}
 async withExclusiveTransactionAsync(task:(sql:SqlConnection)=>Promise<void>){this.db.exec('BEGIN');try{await task(this);this.db.exec('COMMIT');}catch(e){this.db.exec('ROLLBACK');throw e;}}
}
describe('P5 personal SQLite cache isolation',()=>{
 it('invalidates requests belonging to a previous component/cache instance after logout',async()=>{
  const db=new TestDatabase();try{
   const previous=new AccountStore(db);await previous.initialize();const oldSession=await previous.switchUser('one');
   const next=new AccountStore(db);await next.initialize();await next.switchUser(null);
   await previous.replace('one',oldSession,'late-private-response');expect(await next.read('one')).toBeNull();
  }finally{db.db.close();}
 });
 it('keeps the signed-in account cache but deletes other users and rejects late responses after logout',async()=>{
  const db=new TestDatabase();try{
   const store=new AccountStore(db);await store.initialize();const first=await store.switchUser('one');await store.replace('one',first,'private-one');expect(await store.read('one')).toBe('private-one');
   const restarted=new AccountStore(db);await restarted.initialize();await restarted.switchUser('one');expect(await restarted.read('one')).toBe('private-one');
   const second=await store.switchUser('two');expect(await store.read('one')).toBeNull();await store.replace('two',second,'private-two');
   await store.switchUser(null);await store.replace('two',second,'late-response');expect(await store.read('two')).toBeNull();
  }finally{db.db.close();}
 });
});
