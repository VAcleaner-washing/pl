// Execute the actual migration and reservation authority in an isolated
// PostgreSQL engine. Run with a pinned local PGlite install, e.g.
// VACLEANER_PGLITE_MODULE=/tmp/pgtest/node_modules/@electric-sql/pglite/dist/index.js node scripts/test-delivery-route-atomic-sql.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
const {PGlite}=await import(process.env.VACLEANER_PGLITE_MODULE||'@electric-sql/pglite');
const db=new PGlite();
try {
await db.exec(`
create role anon; create role authenticated; create role service_role;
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
insert into public.vacleaner_inventory values ('puzzi',2,true);
grant select,update on public.vacleaner_bookings to service_role;
`);
await db.exec(fs.readFileSync('supabase/migrations/20260807110000_vacleaner_slot_reservation_authority.sql','utf8'));
await db.exec(fs.readFileSync('supabase/migrations/20261214130000_vacleaner_atomic_booking_edit_route.sql','utf8'));
await db.exec(fs.readFileSync('supabase/migrations/20261230153000_vacleaner_v2_route_quote_identity.sql','utf8'));
const id='00000000-0000-4000-8000-000000004406';
const select=async()=> (await db.query('select to_jsonb(b) as row from public.vacleaner_bookings b where id=$1',[id])).rows[0].row;
const resources=[{resource_code:'puzzi',quantity:1}];
const initialExtras={delivery:{amount:250,legs:2},financial_snapshot:{rental:700}};
async function reset(extras=initialExtras){
 await db.exec('delete from public.vacleaner_booking_resources;delete from public.vacleaner_bookings');
 await db.query(`insert into public.vacleaner_bookings(id,booking_code,product_code,product_label,start_date,return_date,start_at,end_at,pickup_window,return_window,rental_days,fulfillment,customer_name,customer_phone,extras,base_amount,delivery_amount,total_amount,deposit_amount,status,source,fulfillment_address)
 values($1,'SYNTHETIC-4406','puzzi','Puzzi','2026-12-20','2026-12-21','2026-12-20T09:00:00Z','2026-12-21T09:00:00Z','morning','morning',1,'delivery','Synthetic','0500000000',$2::jsonb,700,250,950,1000,'confirmed','fixture','Полтава, Тестова, 1')`,[id,JSON.stringify(extras)]);
 await db.query('insert into public.vacleaner_booking_resources values($1,$2,$3)',[id,'puzzi',1]);
}
const makePatch=(row,over={})=>({...row,admin_note:'edited',...over});
const edit=(expected,patch)=>db.query('select to_jsonb(public.vacleaner_admin_edit_booking($1,$2::jsonb,$3::jsonb,$4::jsonb,null)) as row',[id,JSON.stringify(expected),JSON.stringify(patch),JSON.stringify(resources)]).then(x=>x.rows[0].row);
const route=(source='road_city',km=8.7)=>({route_km:km,pricing_distance_km:0,distance_source:source,route_backfilled_at:'2026-12-14T12:00:00Z'});
// Identical filter to admin-data-v1: exact expected address, timestamp and extras.
// All data is synthetic; no Supabase connection or real records.
const casRoute=async(snapshot,meta)=>db.query(`update public.vacleaner_bookings set extras=$2::jsonb,updated_at=clock_timestamp()
 where id=$1 and fulfillment='delivery' and fulfillment_address=$3 and updated_at=$4::timestamptz and extras=$5::jsonb returning id`,
 [id,JSON.stringify({...snapshot.extras,delivery:{...snapshot.extras.delivery,...meta}}),snapshot.fulfillment_address,snapshot.updated_at,JSON.stringify(snapshot.extras)]);
for(const source of ['road_city','manual_map']){
 await reset();const before=await select();assert.equal((await casRoute(before,route(source))).rows.length,1);
 const stale=makePatch(before,{extras:{...before.extras,delivery:{...before.extras.delivery,...route('road_city',2)}}});
 const result=await edit(before,stale);assert.equal(result.extras.delivery.route_km,8.7);assert.equal(result.extras.delivery.distance_source,source);
 assert.equal(result.extras.delivery.route_backfilled_at,'2026-12-14T12:00:00Z');assert.equal(result.admin_note,'edited');assert.equal(result.total_amount,950);
 console.log('PASS route-first, stale positive editor distance, '+source);
}
await reset();let before=await select();await edit(before,makePatch(before));
assert.equal((await casRoute(before,route())).rows.length,0,'stale route CAS cannot overwrite edit');
let latest=await select();assert.equal((await casRoute(latest,route())).rows.length,1);assert.equal((await select()).admin_note,'edited');
console.log('PASS edit-first, stale CAS rejected, fresh route succeeds');
await reset();before=await select();assert.equal((await casRoute(before,route())).rows.length,1);
const moved=await edit(before,makePatch(before,{fulfillment_address:'Полтава, Інша, 2'}));assert.equal(moved.extras.delivery.route_km,undefined);assert.equal(moved.fulfillment_address,'Полтава, Інша, 2');
assert.equal((await casRoute(before,route())).rows.length,0);console.log('PASS changed address never inherits old distance');
await reset({delivery:{amount:250,legs:2,...route('manual_map')},financial_snapshot:{rental:700}});before=await select();
const normalized=await edit(before,makePatch(before,{fulfillment_address:'ПОЛТАВА,  Тестова, 1 · під’їзд 2',extras:initialExtras}));
assert.equal(normalized.extras.delivery.distance_source,'manual_map');assert.equal(normalized.extras.delivery.route_km,8.7);console.log('PASS normalized address preserves manual route');
await reset();before=await select();await db.query('update public.vacleaner_bookings set admin_note=$1,updated_at=clock_timestamp() where id=$2',['concurrent',id]);
await assert.rejects(edit(before,makePatch(before)),/booking_edit_conflict/);assert.equal((await select()).admin_note,'concurrent');
console.log('PASS non-route update rejects stale edit');
await reset();before=await select();const invalid=makePatch(before,{start_date:'2026-12-22',return_date:'2026-12-23',start_at:'2026-12-22T09:00Z',end_at:'2026-12-23T09:00Z',product_label:null});
await assert.rejects(edit(before,invalid),/null value/);assert.deepEqual(await select(),before);
assert.equal((await db.query('select count(*)::int as n from public.vacleaner_booking_resources where booking_id=$1',[id])).rows[0].n,1);
console.log('PASS failed patch rolls back successful reservation in same transaction');
await reset({delivery:{amount:250,legs:2,tariff_version:2,quote_id:'old',...route('road_city',8.7)},financial_snapshot:{rental:700}});
before=await select();
const requote=await edit(before,makePatch(before,{extras:{...before.extras,delivery:{...before.extras.delivery,quote_id:'new',route_km:6.5,pricing_distance_km:6.5,distance_source:'road_city'}}}));
assert.equal(requote.extras.delivery.route_km,6.5);assert.equal(requote.extras.delivery.quote_id,'new');
console.log('PASS new v2 quote retains its newly accepted route');
const perms=(await db.query(`select has_function_privilege('anon','public.vacleaner_admin_edit_booking(uuid,jsonb,jsonb,jsonb,timestamptz)','execute') anon,
has_function_privilege('authenticated','public.vacleaner_admin_edit_booking(uuid,jsonb,jsonb,jsonb,timestamptz)','execute') authenticated,
has_function_privilege('service_role','public.vacleaner_admin_edit_booking(uuid,jsonb,jsonb,jsonb,timestamptz)','execute') service_role`)).rows[0];
assert.deepEqual(perms,{anon:false,authenticated:false,service_role:true});console.log('PASS RPC service_role only');
}finally{await db.close()}
