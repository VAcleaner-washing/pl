// Actual extension Edge handler against the isolated PostgreSQL migration.
// No Supabase network calls; PGlite uses a synthetic schema and one connection.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {stripTypeScriptTypes} from 'node:module';
import * as config from '../supabase/functions/vacleaner-extend-rental-v1/config.ts';
import * as settlement from '../supabase/functions/vacleaner-extend-rental-v1/settlement.mjs';
const {PGlite}=await import(process.env.VACLEANER_PGLITE_MODULE||'@electric-sql/pglite');
const db=new PGlite();
const read=name=>fs.readFileSync(name,'utf8');
try {
await db.exec(`
create role anon; create role authenticated; create role service_role bypassrls;
create table public.vacleaner_bookings(
 id uuid primary key, booking_code text not null, product_code text not null, product_label text not null,
 start_date date not null, return_date date not null, start_at timestamptz not null, end_at timestamptz not null,
 pickup_window text not null, return_window text not null, rental_days integer not null,
 fulfillment text not null, customer_name text not null, customer_phone text not null,
 customer_telegram text, customer_comment text, extras jsonb not null, base_amount integer not null,
 extras_amount integer not null default 0, delivery_amount integer not null, total_amount integer not null,
 prepayment_amount integer not null default 200, status text not null, source text not null, ip_hash text, admin_note text,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 confirmed_at timestamptz, completed_at timestamptz, fulfillment_address text,
 prepayment_paid boolean not null default false, prepayment_paid_at timestamptz,
 deposit_amount integer not null default 0, deposit_paid boolean not null default false, hold_expires_at timestamptz, issued_at timestamptz,
 issue_payment_amount integer not null default 0, issue_payment_paid boolean not null default false, issue_payment_paid_at timestamptz,
 deposit_paid_at timestamptz, deposit_returned boolean not null default false, deposit_returned_at timestamptz,
 return_payment_amount integer not null default 0, return_payment_paid boolean not null default false, return_payment_paid_at timestamptz,
 customer_instagram text, preferred_contact text, fulfillment_address_detail text, client_request_id text
);
create table public.vacleaner_inventory(resource_code text primary key,capacity integer not null,active boolean not null);
create table public.vacleaner_booking_resources(booking_id uuid references public.vacleaner_bookings(id),resource_code text,quantity integer);

create table public.admin_users(user_id uuid primary key);
create table public.vacleaner_settings(key text primary key,value jsonb,updated_at timestamptz);
insert into public.vacleaner_inventory values ('puzzi',2,true),('jimmy',1,true);
grant select,insert,update,delete on public.vacleaner_bookings,public.vacleaner_booking_resources to service_role;
grant select on public.admin_users,public.vacleaner_inventory,public.vacleaner_settings to service_role;
`);
await db.exec(read('supabase/migrations/20260807110000_vacleaner_slot_reservation_authority.sql'));
const exact=read('supabase/migrations/20261228130212_vacleaner_exact_time_availability.sql');
await db.exec(exact.slice(exact.indexOf('create or replace function public.vacleaner_apply_reservation('),exact.indexOf('create or replace function public.vacleaner_admin_set_equipment_unit_status(')));
await db.exec(read('supabase/migrations/20261231062100_vacleaner_overdue_issued_availability.sql'));
const audit=read('supabase/migrations/20260806173000_vacleaner_v3_audit_security.sql');
await db.exec(audit.slice(0,audit.indexOf('-- Public clients work only through Edge Functions.')));
await db.exec(read('supabase/migrations/20261230150000_vacleaner_delivery_quote_write_guard.sql'));
await db.exec(read('supabase/migrations/20261230235500_vacleaner_atomic_rental_extension.sql'));
const id='00000000-0000-4000-8000-000000000001',actor='00000000-0000-4000-8000-000000000100',other='00000000-0000-4000-8000-000000000002';
await db.query('insert into public.admin_users values($1)',[actor]);
const signature='public.vacleaner_extend_rental_atomic(uuid,jsonb,date,text,timestamptz,integer,integer,integer,jsonb,uuid)';
assert.deepEqual((await db.query(`select has_function_privilege('anon',$1,'execute') anon,has_function_privilege('authenticated',$1,'execute') authenticated,has_function_privilege('service_role',$1,'execute') service_role`,[signature])).rows[0],{anon:false,authenticated:false,service_role:true});
console.log('PASS atomic RPC executable by service_role only');

const policy={policyVersion:2,zones:[]},revision='2026-12-30T00:00:00Z';
await db.query("insert into public.vacleaner_settings values('delivery_fee',$1::jsonb,$2::timestamptz)",[JSON.stringify({deliveryZonesV2:policy}),revision]);
const oldHistory=Array.from({length:10},(_,i)=>({synthetic_event:i}));
const originalExtras={base_before_discount:1400,rental_extensions:oldHistory,delivery:{tariff_version:2,quote_id:'fixture-quote',tariff_revision:revision,quote_policy:policy,quote_required:false,zone:'green',amount:250},return_time:'08:00',items:[{code:'extra',price:100}],settlement:{expenses_amount:1750,received_amount:1434,completed:false}};
async function reset(){
 await db.exec('reset role; delete from public.vacleaner_booking_resources; delete from public.vacleaner_bookings;');
 await db.query(`insert into public.vacleaner_bookings(id,booking_code,product_code,product_label,start_date,return_date,start_at,end_at,pickup_window,return_window,rental_days,fulfillment,customer_name,customer_phone,extras,base_amount,extras_amount,delivery_amount,total_amount,prepayment_amount,prepayment_paid,deposit_amount,deposit_paid,status,source,issued_at)
 values($1,'FIXTURE-EXT','puzzi','Puzzi','2026-12-21','2026-12-23','2026-12-21T08:00Z','2026-12-23T08:00Z','morning','morning',2,'delivery','Synthetic','0500000000',$2::jsonb,1400,100,250,1750,200,true,1234,true,'issued','fixture','2026-12-21T08:00Z')`,[id,JSON.stringify(originalExtras)]);
 await db.query("insert into public.vacleaner_booking_resources values($1,'puzzi',1),($1,'jimmy',1)",[id]);
}
const row=async()=>(await db.query('select to_jsonb(b) as row from public.vacleaner_bookings b where id=$1',[id])).rows[0].row;
const snapshot=async()=>({booking:await row(),resources:(await db.query('select resource_code,quantity from public.vacleaner_booking_resources where booking_id=$1 order by resource_code',[id])).rows,audit:(await db.query('select to_jsonb(a) as row from public.vacleaner_booking_audit a where booking_id=$1 order by a.id',[id])).rows});
let weekday=250,rpcCalls=0,raceGate=null,raceEntered=0;
const source=stripTypeScriptTypes(read('supabase/functions/vacleaner-extend-rental-v1/index.ts'),{mode:'transform'}).replace(/^import[^\n]+\n/gm,'');
let serve;
const mock={
 auth:{getUser:async token=>({data:{user:token==='fixture-token'?{id:actor}:null},error:null})},
 from(table){
   const q={select(){return q},eq(){return q},maybeSingle:async()=>({data:{user_id:actor},error:null}),single:async()=>({data:await row(),error:null}),in:async()=>{
     assert.equal(table,'vacleaner_settings');
     const catalog=structuredClone(config.DEFAULT_CATALOG);catalog.products.puzzi.weekday=weekday;
     catalog.products.puzzi.resources={puzzi:2}; // deliberately changed since issue
     return {data:[{key:'catalog',value:catalog},{key:'booking_slots',value:config.DEFAULT_SLOTS}],error:null};
   }};
   assert(['admin_users','vacleaner_bookings','vacleaner_settings'].includes(table));return q;
 },
 async rpc(name,p){
   rpcCalls++;assert.equal(name,'vacleaner_extend_rental_atomic');
   if(raceGate){raceEntered++;if(raceEntered===2)raceGate.release();await raceGate.promise;}
   try{
     const result=await db.query(`select to_jsonb(public.vacleaner_extend_rental_atomic($1::uuid,$2::jsonb,$3::date,$4,$5::timestamptz,$6::integer,$7::integer,$8::integer,$9::jsonb,$10::uuid)) as booking`,
      [p.p_booking_id,JSON.stringify(p.p_expected_booking),p.p_return_date,p.p_return_window,p.p_end_at,p.p_rental_days,p.p_new_base_amount,p.p_new_total_amount,JSON.stringify(p.p_next_extras),p.p_actor_id]);
     return {data:result.rows[0].booking,error:null};
   }catch(error){return {data:null,error:{message:error.message,code:error.code}}}
 }
};
vm.runInNewContext(source,{...config,...settlement,createClient:()=>mock,structuredClone,Request,Response,Date,console:{error(){}},Deno:{env:{get:()=>'fixture-only'},serve(fn){serve=fn}}});
const call=async body=>{
 const current=await row(),request={bookingId:id,returnDate:'2026-12-24',returnWindow:'morning',returnTime:'09:00',...body};
 const quote=config.rentalExtensionQuote(current,{...config.DEFAULT_CATALOG.products.puzzi,weekday},request.returnDate,request.returnWindow);
 const response=await serve(new Request('https://fixture.invalid/extend',{method:'POST',headers:{Authorization:'Bearer fixture-token','Content-Type':'application/json'},body:JSON.stringify({expectedUpdatedAt:current.updated_at,expectedAddedRentalAmount:quote?.added,expectedNewBaseAmount:quote?.newBase,expectedTotalAmount:quote?.newTotal,...request})}));
 return {status:response.status,body:await response.json()};
};
await reset();
let before=await snapshot();
await db.exec('alter table public.vacleaner_bookings add constraint fixture_finance_failure check(total_amount<=1750); set role service_role;');
let r=await call({expectedUpdatedAt:before.booking.updated_at,expectedAddedRentalAmount:250,expectedTotalAmount:2000});
assert.equal(r.status,500,JSON.stringify(r.body));assert.deepEqual(await snapshot(),before);
await db.exec('reset role; alter table public.vacleaner_bookings drop constraint fixture_finance_failure; set role service_role;');
r=await call({expectedUpdatedAt:before.booking.updated_at,expectedAddedRentalAmount:250,expectedTotalAmount:2000});
assert.equal(r.status,200,JSON.stringify(r.body));let after=await snapshot();
assert.equal(after.booking.return_date,'2026-12-24');assert.equal(after.booking.base_amount,1650);assert.equal(after.booking.total_amount,2000);
assert.equal(after.booking.extras_amount,100);assert.equal(after.booking.delivery_amount,250);assert.equal(after.booking.prepayment_amount,200);assert.equal(after.booking.prepayment_paid,true);assert.equal(after.booking.deposit_amount,1234);assert.equal(after.booking.deposit_paid,true);assert.equal(after.booking.issued_at,before.booking.issued_at);
assert.deepEqual(after.resources,before.resources);assert.deepEqual(after.booking.extras.delivery,before.booking.extras.delivery);
assert.deepEqual(after.booking.extras.rental_extensions.slice(0,-1),oldHistory);
assert.equal(after.booking.extras.rental_extensions.at(-1).added_rental_amount,250);
assert.equal(after.booking.extras.settlement.expenses_amount,2000);
assert.equal(after.booking.extras.settlement.received_amount,1434);
assert.ok(after.audit.length>before.audit.length);for(const {row:a} of after.audit.slice(before.audit.length)){assert.equal(a.actor_id,actor);assert.equal(a.source,'edge:extend_rental')}
assert.deepEqual(after.audit.slice(0,before.audit.length),before.audit);
console.log('PASS actual handler financial failure rolls back date/resource/history/audit; safe retry, saved old price and v2 delivery, actual resource/deposit/payment snapshots preserved');

await reset();before=await snapshot();await db.exec('set role service_role;');
const count=rpcCalls;
for(const field of ['expectedUpdatedAt','expectedAddedRentalAmount','expectedNewBaseAmount','expectedTotalAmount']){r=await call({[field]:undefined});assert.equal(r.status,409);assert.equal(r.body.error,'extension_quote_refresh_required');assert.equal(rpcCalls,count);assert.deepEqual(await snapshot(),before);}
console.log('PASS old clients missing any quote/revision field receive refresh-required without writes');
r=await call({expectedAddedRentalAmount:1});assert.equal(r.status,409);assert.equal(r.body.error,'extension_price_changed');assert.equal(rpcCalls,count);assert.deepEqual(await snapshot(),before);
weekday=900;r=await call({expectedTotalAmount:2650});assert.equal(r.status,200);assert.equal((await row()).base_amount,2300);assert.equal((await row()).total_amount,2650);
console.log('PASS catalog price up/down incremental; mismatched UI quote rejected without writes');

await reset();before=await snapshot();await db.exec('set role service_role;');
r=await call({returnDate:'2026-12-23',returnTime:'09:00',expectedAddedRentalAmount:0,expectedTotalAmount:1750});assert.equal(r.status,200,JSON.stringify(r.body));
assert.equal((await row()).end_at,'2026-12-23T09:00:00+00:00');assert.equal((await row()).total_amount,1750);
assert.equal((await row()).extras.rental_extensions.at(-1).added_rental_amount,0);
console.log('PASS same-paid-day extension records only date/time, no new charge');

await reset();await db.query(`insert into public.vacleaner_bookings(id,booking_code,product_code,product_label,start_date,return_date,start_at,end_at,pickup_window,return_window,rental_days,fulfillment,customer_name,customer_phone,extras,base_amount,delivery_amount,total_amount,status,source)
 values($1,'FIXTURE-OTHER','jimmy','Jimmy','2026-12-23','2026-12-24','2026-12-23T08:00Z','2026-12-24T08:00Z','morning','morning',1,'pickup','Other','0500000000','{}',300,0,300,'confirmed','fixture')`,[other]);
await db.query("insert into public.vacleaner_booking_resources values($1,'jimmy',1)",[other]);before=await snapshot();await db.exec('set role service_role;');
r=await call({});assert.equal(r.status,409);assert.equal(r.body.error,'inventory_conflict');assert.deepEqual(await snapshot(),before);
console.log('PASS actual historical resource conflict prevents extension; no writes on conflict');

await reset();before=await snapshot();await db.exec('set role service_role;');weekday=250;
let release;const promise=new Promise(resolve=>{release=resolve});raceGate={release,promise};raceEntered=0;
const concurrent=await Promise.all([call({returnDate:'2026-12-24'}),call({returnDate:'2026-12-25'})]);raceGate=null;
assert.deepEqual(concurrent.map(x=>x.status).sort(),[200,409]);assert.equal(concurrent.find(x=>x.status===409).body.error,'extension_conflict');
after=await snapshot();assert.equal(after.booking.extras.rental_extensions.length,oldHistory.length+1);
assert.equal(after.booking.base_amount,after.booking.return_date==='2026-12-24'?1650:1900);
assert.equal(after.booking.total_amount,after.booking.base_amount+350);
console.log('PASS two stale handler snapshots reaching the actual CAS produce one winner (single-connection PGlite, no network/multi-session claim)');
}finally{await db.close()}
