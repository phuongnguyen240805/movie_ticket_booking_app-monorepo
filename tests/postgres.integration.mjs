import { test,before,after,beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createServer } from 'node:net';
import { createServer as httpServer } from 'node:http';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import EmbeddedPostgres from 'embedded-postgres';
import { createPool } from '../apps/api/src/configs/postgres.js';
import { createRepository } from '../apps/api/src/repositories/postgres.js';
import { migrate,migrationStatus } from '../apps/api/scripts/migrate.mjs';
import { importSnapshot,exportSnapshot,validateSnapshot } from '../apps/api/scripts/snapshot.mjs';
import { verifySnapshots } from '../scripts/migration/verify-snapshot.mjs';
import { createApp } from '../apps/api/src/app.js';
import { createRoutes } from '../apps/api/src/routes/postgresRoutes.js';
import { createPayments,createStripeWebhook } from '../apps/api/src/services/payments.js';
import { createFunctions } from '../apps/api/src/services/inngest/postgresFunctions.js';
const requireApi=createRequire(new URL('../apps/api/package.json',import.meta.url));
const Stripe=requireApi('stripe');
const express=requireApi('express');

let database,owner,pool,repository;
const source=()=>({
 users:[{_id:'user_one',name:'One',email:'one@example.test',image:''},{_id:'user_two',name:'Two',email:'two@example.test',image:''}],
 movies:[{_id:'m1',title:'Phim thử',overview:'',poster_path:null,genres:[{id:1,name:'Drama'}],casts:[],extra:{unknown:null}}],
 shows:[{_id:'s1',movie:'m1',showDateTime:'2035-01-01T10:00:00.000Z',showPrice:12.5,occupiedSeats:{}}],bookings:[],favorites:[],
});
before(async()=>{
 const port=await new Promise(resolve=>{const server=createServer();server.listen(0,'127.0.0.1',()=>{const p=server.address().port;server.close(()=>resolve(p));});});
 const tempRoot=fileURLToPath(new URL('../.tmp/',import.meta.url));await mkdir(tempRoot,{recursive:true});
 database=new EmbeddedPostgres({databaseDir:await mkdtemp(path.join(tempRoot,'movie-pg-test-')),user:'postgres',password:'fixture-only',port,persistent:false,autoRehydrateSymlinks:true,initdbFlags:['--encoding=UTF8','--locale=C'],postgresFlags:['-h','127.0.0.1']});
 await database.initialise();await database.start();
 owner=createPool({DATABASE_URL:`postgres://postgres:fixture-only@127.0.0.1:${port}/postgres`});
 await migrate(owner);await migrate(owner);
 await owner.query("CREATE ROLE movie_runtime LOGIN PASSWORD 'fixture-runtime' IN ROLE movie_app");
 pool=createPool({DATABASE_URL:`postgres://movie_runtime:fixture-runtime@127.0.0.1:${port}/postgres`});
 repository=createRepository(pool);
}, {timeout:90_000});
after(async()=>{if(pool)await pool.end();if(owner)await owner.end();if(database)await database.stop();});
beforeEach(async()=>{await owner.query('TRUNCATE cinema.users,cinema.movies,cinema.shows,cinema.bookings,cinema.booking_seats,cinema.seat_reservations,cinema.favorites,cinema.processed_events,cinema.outbox_events CASCADE');});

test('P1: migrations are repeatable, runtime has DML but cannot change schema',async()=>{
 assert.deepEqual((await migrationStatus(owner)).map(row=>row.status),['applied']);
 assert.equal((await owner.query('SELECT count(*) FROM public.movie_schema_migrations')).rows[0].count,'1');
 await assert.rejects(pool.query('CREATE TABLE cinema.forbidden(id text)'),/permission denied/);
 await owner.query('CREATE ROLE movie_anonymous');
 const c=await owner.connect();try{await c.query('SET ROLE movie_anonymous');await assert.rejects(c.query('SELECT * FROM cinema.users'),/permission denied/);}finally{await c.query('RESET ROLE');c.release();}
});
test('P2: snapshot import preserves legacy fields, paid seats, money, favorites and supports resume',async()=>{
 const fixture=source();fixture.shows[0].occupiedSeats={A1:'user_one'};
 fixture.bookings=[{_id:'b1',user:'user_one',show:'s1',amount:12.5,bookedSeats:['A1'],isPaid:true,paymentLink:'',createdAt:'2026-01-01T00:00:00.000Z',updatedAt:'2026-01-01T00:00:00.000Z',unknown:null}];
 fixture.favorites=[{userId:'user_one',movieId:'m1'}];
 await importSnapshot(owner,fixture);await importSnapshot(owner,fixture);
 assert.equal(verifySnapshots(fixture,await exportSnapshot(owner)).passed,true);
 assert.equal((await pool.query('SELECT amount_minor FROM cinema.bookings')).rows[0].amount_minor,'1250');
 const broken=source();broken.favorites=[{userId:'missing',movieId:'m1'}];assert.throws(()=>validateSnapshot(broken),/missing user/);
});
test('P2: an inconsistent source aborts without partial writes',async()=>{
 const fixture=source();fixture.shows[0].occupiedSeats={A1:'user_one'};
 await assert.rejects(importSnapshot(owner,fixture),/Orphan/);
 assert.equal((await owner.query('SELECT count(*) FROM cinema.users')).rows[0].count,'0');
});
test('P3: V1/V2 HTTP contracts use PostgreSQL; auth/ownership and favorite versions are enforced',async()=>{
 await importSnapshot(owner,source());
 const app=createApp({source:'postgres',getCatalog:()=>repository.getCatalog(),legacyRoutes:app=>app.use('/api',createRoutes(repository,{payments:{},tmdb:{get:async()=>({data:{results:[]}})},authorize:async(req,admin)=>{
  const userId=req.headers.authorization?.replace('Bearer ','');if(admin){const e=new Error('Admin required');e.status=403;throw e;}return userId?{userId}:null;
 }}))});
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));const base=`http://127.0.0.1:${server.address().port}`;
 try{
  const v1=await(await fetch(`${base}/api/show/all`)).json();const v2=await(await fetch(`${base}/api/v2/catalog/snapshot`)).json();assert.deepEqual(v1.shows,v2.movies);assert.equal(v2.source,'postgres');
  assert.equal((await fetch(`${base}/api/user/bookings`)).status,401);
  assert.equal((await fetch(`${base}/api/admin/dashboard`,{headers:{Authorization:'Bearer user_one'}})).status,403);
  const put=await fetch(`${base}/api/v2/me/favorites/m1`,{method:'PUT',headers:{Authorization:'Bearer user_one','Content-Type':'application/json'},body:JSON.stringify({favorite:true,version:0})});assert.equal(put.status,200);
  const own=await(await fetch(`${base}/api/user/favorites`,{headers:{Authorization:'Bearer user_one'}})).json();assert.equal(own.movies.length,1);
  const other=await(await fetch(`${base}/api/user/favorites`,{headers:{Authorization:'Bearer user_two'}})).json();assert.equal(other.movies.length,0);
  const conflict=await fetch(`${base}/api/v2/me/favorites/m1`,{method:'PUT',headers:{Authorization:'Bearer user_one','Content-Type':'application/json'},body:JSON.stringify({favorite:false,version:0})});assert.equal(conflict.status,409);
 }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});
test('P3: Clerk duplicate/out-of-order updates and deletion do not resurrect users',async()=>{
 await repository.syncUser({id:'clerk_user',first_name:'New'},200);
 await repository.syncUser({id:'clerk_user',first_name:'Old'},100);
 assert.equal((await repository.users())[0].name,'New');
 await repository.syncUser({id:'clerk_user'},300,true);
 await repository.syncUser({id:'clerk_user',first_name:'Old'},250);
 assert.equal(await repository.hasUser('clerk_user'),false);
});
test('P4: simultaneous claims for one seat have exactly one winner and roll back loser',async()=>{
 await importSnapshot(owner,source());
 const results=await Promise.allSettled([repository.reserve('user_one','s1',['A1'],'request-one'),repository.reserve('user_two','s1',['A1'],'request-two')]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(results.find(r=>r.status==='rejected').reason.status,409);
 assert.equal((await pool.query('SELECT count(*) FROM cinema.bookings')).rows[0].count,'1');
});
test('P4: idempotency key recovers a booking and rejects changed payload',async()=>{
 await importSnapshot(owner,source());
 const a=await repository.reserve('user_one','s1',['A1'],'request-one');const b=await repository.reserve('user_one','s1',['A1'],'request-one');assert.equal(a._id,b._id);
 await assert.rejects(repository.reserve('user_one','s1',['A2'],'request-one'),e=>e.status===409);
});
test('P4: seat layout rejects nonexistent seats and exceeding the web five-seat limit',async()=>{
 await importSnapshot(owner,source());
 for(const seats of [['A10'],['K1'],['A1','A1'],['A1','A2','A3','A4','A5','A6']])await assert.rejects(repository.reserve('user_one','s1',seats,'request-bad'),e=>e.status===400);
 assert.equal((await pool.query('SELECT count(*) FROM cinema.bookings')).rows[0].count,'0');
});
test('P4: replayed payment creates one confirmation; expiration cannot release paid seats',async()=>{
 await importSnapshot(owner,source());const b=await repository.reserve('user_one','s1',['A1'],'request-one');
 const session={id:'cs_one',metadata:{bookingId:b._id},payment_status:'paid',amount_total:1250,currency:'usd',payment_intent:'pi_one'};
 await repository.settlePayment('evt_one',session);await repository.settlePayment('evt_one',session);await repository.settlePayment('evt_two',session);
 await owner.query("UPDATE cinema.bookings SET hold_expires_at=now()-interval '1 minute' WHERE id=$1",[b._id]);
 assert.equal(await repository.expire(b._id),false);
 assert.equal((await repository.loadBooking(b._id)).isPaid,true);
 assert.equal((await pool.query("SELECT count(*) FROM cinema.outbox_events WHERE name='app/show.booked'")).rows[0].count,'1');
 assert.equal((await pool.query('SELECT count(*) FROM cinema.seat_reservations')).rows[0].count,'1');
});
test('P4: late payment goes to review without taking the replacement booking seat',async()=>{
 await importSnapshot(owner,source());const old=await repository.reserve('user_one','s1',['A1'],'request-one');
 await owner.query("UPDATE cinema.bookings SET hold_expires_at=now()-interval '1 minute' WHERE id=$1",[old._id]);await repository.expire(old._id);
 const replacement=await repository.reserve('user_two','s1',['A1'],'request-two');
 await repository.settlePayment('evt_late',{id:'cs_late',metadata:{bookingId:old._id},payment_status:'paid',amount_total:1250,currency:'usd',payment_intent:'pi_late'});
 assert.equal((await repository.loadBooking(old._id)).status,'payment_review');
 assert.equal((await pool.query('SELECT booking_id FROM cinema.seat_reservations')).rows[0].booking_id,replacement._id);
});
test('P4: provider outage retains pending booking and durable outbox for retry',async()=>{
 await importSnapshot(owner,source());const b=await repository.reserve('user_one','s1',['A1'],'request-one');
 const payments=createPayments(repository,{checkout:{sessions:{create:async()=>{throw new Error('provider timeout');}}}},'https://web.example.test');
 await assert.rejects(payments.checkout(b._id),/timeout/);
 assert.equal((await repository.loadBooking(b._id)).status,'pending');
 await assert.rejects(repository.dispatch(async()=>{throw new Error('Inngest unavailable');}),/unavailable/);
 assert.equal((await pool.query('SELECT count(*) FROM cinema.outbox_events WHERE delivered_at IS NULL')).rows[0].count,'1');
 const sent=[];await repository.dispatch(async e=>sent.push(e));assert.equal(sent.length,1);assert.equal((await repository.dispatch(async()=>{})),0);
});
test('P4: favorite toggles are serialized and reminders are persisted once',async()=>{
 await importSnapshot(owner,source());await Promise.all([repository.setFavorite('user_one','m1'),repository.setFavorite('user_one','m1')]);assert.equal((await repository.favorites('user_one')).length,0);
 let sends=0;await Promise.all([repository.sendOnce('reminder:b1',async()=>{sends++;}),repository.sendOnce('reminder:b1',async()=>{sends++;})]);assert.equal(sends,1);
});
test('P4: expired hold recovers an ambiguous checkout or releases a hold that never reached Stripe',async()=>{
 await importSnapshot(owner,source());const b=await repository.reserve('user_one','s1',['A1'],'request-one');
 await owner.query("UPDATE cinema.bookings SET hold_expires_at=now()-interval '1 minute' WHERE id=$1",[b._id]);
 let listingFails=true;
 const sessions={list:()=>({async *[Symbol.asyncIterator](){if(listingFails)throw new Error('provider unavailable');}})};
 const payments=createPayments(repository,{checkout:{sessions}},'https://web.example.test');
 await assert.rejects(payments.expire(b._id),/unavailable/);assert.equal((await repository.loadBooking(b._id)).status,'pending');
 listingFails=false;await payments.expire(b._id);assert.equal((await repository.loadBooking(b._id)).status,'expired');
 assert.equal((await pool.query('SELECT count(*) FROM cinema.seat_reservations')).rows[0].count,'0');
});
test('P4: real Stripe SDK over HTTP preserves idempotency, verifies signatures and retries durable payment state',async()=>{
 await importSnapshot(owner,source());const b=await repository.reserve('user_one','s1',['A1'],'request-one');
 const requests=[];const sessions=new Map();let unavailable=true;
 const provider=httpServer(async(req,res)=>{
  const chunks=[];for await(const chunk of req)chunks.push(chunk);const form=new URLSearchParams(Buffer.concat(chunks).toString());
  requests.push({method:req.method,path:req.url,key:req.headers['idempotency-key']});res.setHeader('Content-Type','application/json');
  if(unavailable){res.statusCode=503;res.end(JSON.stringify({error:{type:'api_error',message:'Fixture outage'}}));return;}
  if(req.url==='/v1/checkout/sessions'&&req.method==='POST'){
   const key=req.headers['idempotency-key'];if(!sessions.has(key))sessions.set(key,{id:'cs_http',object:'checkout.session',status:'open',url:'https://checkout.stripe.test/session',amount_total:Number(form.get('line_items[0][price_data][unit_amount]')),currency:form.get('line_items[0][price_data][currency]'),metadata:{bookingId:form.get('metadata[bookingId]')},payment_status:'unpaid'});
   res.end(JSON.stringify(sessions.get(key)));return;
  }
  if(req.url==='/v1/checkout/sessions/cs_http'){res.end(JSON.stringify(sessions.values().next().value));return;}
  res.statusCode=501;res.end(JSON.stringify({error:{message:'Unexpected provider call'}}));
 });
 await new Promise(resolve=>provider.listen(0,'127.0.0.1',resolve));
 const stripe=new Stripe('sk_test_fixture',{host:'127.0.0.1',port:provider.address().port,protocol:'http',maxNetworkRetries:0,timeout:1000});
 const payments=createPayments(repository,stripe,'https://web.example.test');
 const app=createApp({beforeJson:app=>app.post('/api/stripe',express.raw({type:'application/json'}),createStripeWebhook(stripe,payments,'whsec_fixture'))});
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));const endpoint=`http://127.0.0.1:${server.address().port}/api/stripe`;
 try{
  await assert.rejects(payments.checkout(b._id));assert.equal((await repository.loadBooking(b._id)).status,'pending');
  unavailable=false;await payments.checkout(b._id);await payments.checkout(b._id);assert.equal(sessions.size,1);
  assert.equal(requests.filter(r=>r.method==='POST').every(r=>r.key===`checkout:${b._id}`),true);
  const session={...sessions.values().next().value,payment_status:'paid',payment_intent:'pi_http'};
  const payload=JSON.stringify({id:'evt_http',object:'event',type:'checkout.session.completed',data:{object:session}});
  assert.equal((await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:payload})).status,400);
  const signature=stripe.webhooks.generateTestHeaderString({payload,secret:'whsec_fixture'});
  for(let i=0;i<2;i++)assert.equal((await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json','stripe-signature':signature},body:payload})).status,200);
  assert.equal((await repository.loadBooking(b._id)).isPaid,true);assert.equal((await pool.query("SELECT count(*) FROM cinema.outbox_events WHERE name='app/show.booked'")).rows[0].count,'1');
 }finally{provider.closeAllConnections();server.closeAllConnections();await Promise.all([new Promise(resolve=>provider.close(resolve)),new Promise(resolve=>server.close(resolve))]);}
});
test('P3: Inngest handlers synchronize users, use showDateTime and send paid reminders once',async()=>{
 await importSnapshot(owner,source());
 const booking=await repository.reserve('user_one','s1',['A1'],'request-one');
 await repository.settlePayment('evt_jobs',{id:'cs_jobs',metadata:{bookingId:booking._id},payment_status:'paid',amount_total:1250,currency:'usd',payment_intent:'pi_jobs'});
 await owner.query("UPDATE cinema.shows SET starts_at=now()+interval '4 hours' WHERE id='s1'");
 const fakeInngest={createFunction:(config,trigger,handler)=>({...config,trigger,handler}),send:async()=>{}};
 const delivered=[];const functions=createFunctions(fakeInngest,repository,{},async mail=>delivered.push(mail));
 const step={run:async(name,action)=>action()};
 const reminders=functions.find(f=>f.id==='send-show-reminders');await reminders.handler({step});await reminders.handler({step});assert.equal(delivered.length,1);
 const notifications=functions.find(f=>f.id==='send-new-show-notifications');await notifications.handler({step,event:{id:'show-event',data:{movieTitle:'New movie'}}});assert.equal(delivered.length,3);
 const sync=functions.find(f=>f.id==='sync-user-from-clerk');await sync.handler({event:{ts:1000,data:{id:'clerk_job',first_name:'Created'}}});assert.equal(await repository.hasUser('clerk_job'),true);
 await assert.rejects(sync.handler({event:{data:{id:'bad'}}}),/version/);
});
test('P6: real API entrypoint starts against PostgreSQL and exposes catalog/auth/Inngest routes',async()=>{
 await importSnapshot(owner,source());
 const child=spawn(process.execPath,['src/index.js'],{cwd:fileURLToPath(new URL('../apps/api/',import.meta.url)),env:{...process.env,
  NODE_ENV:'test',DATA_SOURCE:'postgres',PORT:'0',DATABASE_URL:pool.options.connectionString,
  CLERK_PUBLISHABLE_KEY:'pk_test_dGVzdC5jbGVyay5hY2NvdW50cy5kZXYk',CLERK_SECRET_KEY:'sk_test_fixture',
  STRIPE_SECRET_KEY:'sk_test_fixture',STRIPE_WEBHOOK_SECRET:'whsec_fixture',INNGEST_DEV:'1',INNGEST_EVENT_KEY:'fixture',
  WEB_APP_URL:'http://localhost:5173',
 },stdio:['ignore','pipe','pipe']});
 let output='';child.stdout.on('data',chunk=>{output+=chunk;});child.stderr.on('data',chunk=>{output+=chunk;});
 try{
  const port=await new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>reject(new Error('API startup timed out')),15_000);
   child.stdout.on('data',()=>{const match=output.match(/API listening on port (\d+)/);if(match){clearTimeout(timer);resolve(Number(match[1]));}});
   child.once('exit',()=>{clearTimeout(timer);reject(new Error(`API exited before startup: ${output}`));});
  });
  const base=`http://127.0.0.1:${port}`;
  assert.equal((await(await fetch(`${base}/api/health`)).json()).source,'postgres');
  assert.equal((await(await fetch(`${base}/api/v2/catalog/snapshot`)).json()).movies[0]._id,'m1');
  assert.equal((await fetch(`${base}/api/user/bookings`)).status,401);
  assert.equal((await fetch(`${base}/api/inngest`)).status,200);
 }finally{child.kill();await new Promise(resolve=>{if(child.exitCode!==null||child.signalCode!==null)resolve();else child.once('exit',resolve);});}
});
