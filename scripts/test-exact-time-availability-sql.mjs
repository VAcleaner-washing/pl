// Synthetic PostgreSQL regression; no connected database.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {peakReservedExact,exactBusinessNow,exactClock,exactSlotBounds} from '../config/exact-availability.mjs';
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
create table public.vacleaner_inventory(resource_code text primary key,capacity integer not null,active boolean not null,updated_at timestamptz);
create table public.vacleaner_booking_resources(booking_id uuid references public.vacleaner_bookings(id),resource_code text,quantity integer);
insert into public.vacleaner_inventory values ('puzzi',2,true);
grant select,update on public.vacleaner_bookings to service_role;
`);

await db.exec(`
create table public.admin_users(user_id uuid primary key);
create table public.vacleaner_equipment_units(id uuid primary key,resource_code text,status text,note text,updated_at timestamptz);
create table public.vacleaner_equipment_unit_events(unit_id uuid,action text,from_status text,to_status text,actor_id uuid,note text);
`);
await db.exec(fs.readFileSync('supabase/migrations/20260807110000_vacleaner_slot_reservation_authority.sql','utf8'));
const repair=fs.readFileSync('supabase/migrations/20261202022000_vacleaner_equipment_repair.sql','utf8');
await db.exec(repair.slice(repair.indexOf('create or replace function public.vacleaner_admin_set_equipment_unit_status('),repair.indexOf('create function public.vacleaner_admin_start_equipment_repair')));
const migration=fs.readdirSync('supabase/migrations').find(x=>x.endsWith('_vacleaner_exact_time_availability.sql'));
await db.exec(fs.readFileSync('supabase/migrations/'+migration,'utf8'));
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const res=[{resource_code:'puzzi',quantity:1}];
async function row(n,start,end,status='pending',hold=null){
 await db.query(`insert into public.vacleaner_bookings(id,booking_code,product_code,product_label,start_date,return_date,start_at,end_at,pickup_window,return_window,rental_days,fulfillment,customer_name,customer_phone,extras,base_amount,delivery_amount,total_amount,status,source,hold_expires_at)
 values($1,$2,'puzzi','Puzzi',$3,$4,$5,$6,'morning','morning',1,'pickup','Synthetic','0500000000','{}',700,0,700,$7,'fixture',$8)`,
 [id(n),'FIXTURE-'+n,start.slice(0,10),end.slice(0,10),start,end,status,hold]);
 if(status!=='pending')await db.query('insert into public.vacleaner_booking_resources values($1,$2,1)',[id(n),'puzzi']);
}
const reserve=(n,start,end,win='morning')=>db.query(`select public.vacleaner_apply_reservation($1,$2::date,$3::date,$4,$5,$6::timestamptz,$7::timestamptz,1,$8::jsonb,'confirmed',null)`,
[id(n),start.slice(0,10),end.slice(0,10),win,win,start,end,JSON.stringify(res)]);
const clear=()=>db.exec('delete from public.vacleaner_booking_resources;delete from public.vacleaner_bookings;');
const d='2026-12-29';
const ts=(date,time)=>date+'T'+time+':00Z';
const overdueStart=ts('2000-01-01','08:00'),overdueEnd=ts('2000-01-02','08:00');
const businessClock=Number((await db.query("select extract(epoch from ((clock_timestamp() at time zone 'Europe/Kyiv') at time zone 'UTC'))*1000 as ms")).rows[0].ms);
const day=offset=>new Date(businessClock+offset*86400000).toISOString().slice(0,10);
const nextStart=ts(day(2),'08:00'),nextEnd=ts(day(3),'10:00');
const signature='public.vacleaner_apply_reservation(uuid,date,date,text,text,timestamptz,timestamptz,integer,jsonb,text,timestamptz)';
const roles=async()=> (await db.query("select has_function_privilege('anon',$1,'execute') anon,has_function_privilege('authenticated',$1,'execute') authenticated,has_function_privilege('service_role',$1,'execute') service_role",[signature])).rows[0];
assert.deepEqual(await roles(),{anon:false,authenticated:false,service_role:true});
await db.exec("update public.vacleaner_inventory set capacity=1 where resource_code='puzzi'");
await row(1,overdueStart,overdueEnd,'issued');
await row(2,nextStart,nextEnd);
await reserve(2,nextStart,nextEnd);
assert.equal((await db.query('select status from public.vacleaner_bookings where id=$1',[id(2)])).rows[0].status,'confirmed');
console.log('REPRODUCED historical SQL incorrectly confirms a new booking over an overdue still-issued physical unit');

await db.exec(fs.readFileSync('supabase/migrations/20261231062100_vacleaner_overdue_issued_availability.sql','utf8'));
assert.deepEqual(await roles(),{anon:false,authenticated:false,service_role:true});
await clear();
await row(1,overdueStart,overdueEnd,'issued');
await row(2,nextStart,nextEnd);
const readReservation=async n=>({
 booking:(await db.query('select to_jsonb(b) row from public.vacleaner_bookings b where id=$1',[id(n)])).rows[0].row,
 resources:(await db.query('select * from public.vacleaner_booking_resources where booking_id=$1 order by resource_code',[id(n)])).rows
});
const beforeOverdueBooking=await readReservation(2);
await assert.rejects(reserve(2,nextStart,nextEnd),/inventory_conflict:puzzi:exact_time/);
assert.deepEqual(await readReservation(2),beforeOverdueBooking);
console.log('PASS overdue unreturned issued unit blocks new SQL reservation atomically; grants unchanged');
await db.query("update public.vacleaner_bookings set status='completed' where id=$1",[id(1)]);
await reserve(2,nextStart,nextEnd);
console.log('PASS physical completion releases overdue issued unit for reservation');

await clear();
await db.exec("update public.vacleaner_inventory set capacity=2 where resource_code='puzzi'");
await row(1,overdueStart,overdueEnd,'issued');
await row(2,nextStart,nextEnd);
await reserve(2,nextStart,nextEnd);
await row(3,nextStart,nextEnd);
await assert.rejects(reserve(3,nextStart,nextEnd),/inventory_conflict:puzzi:exact_time/);
console.log('PASS overdue unit only consumes its actual quantity: one spare available, no third reservation');

await clear();
await db.exec("update public.vacleaner_inventory set capacity=1 where resource_code='puzzi'");
await row(1,ts(day(1),'08:00'),nextStart,'issued');
await row(2,nextStart,nextEnd);
await reserve(2,nextStart,nextEnd);
console.log('PASS non-overdue exact issued handoff remains half-open');
await clear();
await row(1,overdueStart,overdueEnd,'completed');
await row(2,nextStart,nextEnd,'confirmed');
const reopen=()=>db.query(`select public.vacleaner_apply_reservation($1,$2::date,$3::date,'morning','morning',$4::timestamptz,$5::timestamptz,1,$6::jsonb,'issued',null)`,
[id(1),overdueStart.slice(0,10),overdueEnd.slice(0,10),overdueStart,overdueEnd,JSON.stringify(res)]);
const beforeReopen=await readReservation(1);
await assert.rejects(reopen(),/inventory_conflict:puzzi:exact_time/);
assert.deepEqual(await readReservation(1),beforeReopen);
await db.query("update public.vacleaner_bookings set status='cancelled' where id=$1",[id(2)]);
await reopen();
assert.equal((await db.query('select status from public.vacleaner_bookings where id=$1',[id(1)])).rows[0].status,'issued');
console.log('PASS overdue completed→issued correction rechecks future capacity and succeeds only with real spare stock');
await clear();


// Historical bare call cannot distinguish an intentional status correction
// from the ordinary Edge request that read 'pending' before another writer.
await clear();
await row(1,nextStart,nextEnd);
const staleOld=(await readReservation(1)).booking;
await db.query("update public.vacleaner_bookings set status='cancelled',updated_at=clock_timestamp()+interval '1 second' where id=$1",[id(1)]);
await reserve(1,nextStart,nextEnd);
assert.equal(staleOld.status,'pending');
assert.equal((await readReservation(1)).booking.status,'confirmed');
console.log('REPRODUCED bare reservation RPC overwrites competing cancellation');

const casMigration='supabase/migrations/20261231062800_vacleaner_reservation_status_cas.sql';
await db.exec(fs.readFileSync(casMigration,'utf8'));
const casSignature='public.vacleaner_apply_reservation_if_current(uuid,text,timestamptz,date,date,text,text,timestamptz,timestamptz,integer,jsonb,text,timestamptz)';
assert.deepEqual((await db.query("select has_function_privilege('anon',$1,'execute') anon,has_function_privilege('authenticated',$1,'execute') authenticated,has_function_privilege('service_role',$1,'execute') service_role",[casSignature])).rows[0],{anon:false,authenticated:false,service_role:true});
assert.deepEqual(await roles(),{anon:false,authenticated:false,service_role:true});
console.log('PASS guarded reservation is service-role-only and preserves original RPC grants');
const guarded=(n,expected,target='confirmed',start=nextStart,end=nextEnd)=>db.query(
 `select public.vacleaner_apply_reservation_if_current($1,$2,$3::timestamptz,$4::date,$5::date,'morning','morning',$6::timestamptz,$7::timestamptz,1,$8::jsonb,$9,$10::timestamptz)`,
 [id(n),expected.status,expected.updated_at,start.slice(0,10),end.slice(0,10),start,end,JSON.stringify(res),target,target==='waiting_payment'?'2099-01-01T00:00:00Z':null]
);
for(const target of ['waiting_payment','confirmed']){
 await clear();await row(1,nextStart,nextEnd);
 const expected=(await readReservation(1)).booking;
 await db.query("update public.vacleaner_bookings set status='cancelled',updated_at=clock_timestamp()+interval '1 second',admin_note='competing cancellation' where id=$1",[id(1)]);
 const competing=await readReservation(1);
 await db.exec('set role service_role');
 await assert.rejects(guarded(1,expected,target),/booking_edit_conflict/);
 await db.exec('reset role');
 assert.deepEqual(await readReservation(1),competing);
 console.log('PASS guarded '+target+' cannot revive cancelled booking or change money/resources');

 await clear();await row(1,nextStart,nextEnd);
 const before=(await readReservation(1)).booking;
 await db.query("update public.vacleaner_bookings set updated_at=clock_timestamp()+interval '1 second',admin_note='competing same-status edit' where id=$1",[id(1)]);
 const changed=await readReservation(1);
 await db.exec('set role service_role');
 await assert.rejects(guarded(1,before,target),/booking_edit_conflict/);
 await db.exec('reset role');
 assert.deepEqual(await readReservation(1),changed);
 await db.exec('set role service_role');
 await guarded(1,changed.booking,target);
 await db.exec('reset role');
 assert.equal((await readReservation(1)).booking.status,target);
 assert.equal((await readReservation(1)).booking.admin_note,'competing same-status edit');
 console.log('PASS same-status changed revision rejects stale '+target+'; fresh decision succeeds');
}
await clear();
await row(1,nextStart,nextEnd,'confirmed');
await row(2,nextStart,nextEnd);
const guardedConflict=await readReservation(2);
await db.exec('set role service_role');
await assert.rejects(guarded(2,guardedConflict.booking),/inventory_conflict/);
await db.exec('reset role');
assert.deepEqual(await readReservation(2),guardedConflict);
console.log('PASS valid revision still uses canonical inventory guard atomically');
await clear();
await row(1,nextStart,nextEnd,'cancelled');
await db.exec('set role service_role');
// The dedicated authorized correction uses the original authority, not the
// guarded ordinary-update path. A manager may legitimately reopen cancelled.
await reserve(1,nextStart,nextEnd);
await db.exec('reset role');
assert.equal((await readReservation(1)).booking.status,'confirmed');
console.log('PASS intentional cancelled→confirmed correction via original authority still supported');
await clear();

const testNow=Date.parse('2026-12-29T14:00:00Z');
assert.equal(exactBusinessNow(testNow),Date.parse('2026-12-29T16:00:00Z'));
assert.equal(exactBusinessNow(Date.parse('2026-07-01T14:00:00Z')),Date.parse('2026-07-01T17:00:00Z'));
assert.equal(exactBusinessNow(Date.parse('2026-12-29T22:00:00Z')),Date.parse('2026-12-30T00:00:00Z'));
const jsClockBefore=exactBusinessNow();
const sqlClock=Number((await db.query("select extract(epoch from ((clock_timestamp() at time zone 'Europe/Kyiv') at time zone 'UTC'))*1000 as ms")).rows[0].ms);
const jsClockAfter=exactBusinessNow();
assert.ok(sqlClock>=jsClockBefore-1000&&sqlClock<=jsClockAfter+1000);
console.log('PASS JS Kyiv business clock matches SQL and winter/summer/midnight fixtures');
const testSlots={morningStart:'08:00',morningEnd:'10:00',eveningStart:'17:30',eveningEnd:'20:00'};
const late={status:'issued',start_at:ts('2026-12-28','16:00'),end_at:ts(d,'16:00'),vacleaner_booking_resources:res};
const [eveningStart,eveningEnd]=exactSlotBounds(d,'evening',testSlots);
const exactNow=exactBusinessNow(testNow);
assert.equal(peakReservedExact([late],'puzzi',eveningStart,eveningEnd,testSlots,exactNow-1),0);
assert.equal(peakReservedExact([late],'puzzi',eveningStart,eveningEnd,testSlots,exactNow),1);
assert.equal(peakReservedExact([{...late,status:'confirmed'}],'puzzi',eveningStart,eveningEnd,testSlots,exactNow),0);
assert.equal(peakReservedExact([late],'jimmy',eveningStart,eveningEnd,testSlots,exactNow),0);
assert.equal(peakReservedExact([late,{...late}], 'puzzi', eveningStart, eveningEnd,testSlots,exactNow),2);
console.log('PASS shared helper exact deadline activates overdue block only for issued quantity; future handoff preserved');
// All generated consumers must use the same rule, not a second stale config.
// The browser API deliberately exposes peakReservedExact, including the optional
// deterministic clock used here; actual runtime calls default to Kyiv now.
const vm=await import('node:vm');
const context={window:{}};
vm.runInNewContext(fs.readFileSync('assets/vacleaner-core.js','utf8'),context);
const implementations=[context.window.VACLEANER_CORE];
for(const dir of ['vacleaner-booking-v5','vacleaner-admin-bookings-v3','vacleaner-admin-bookings-v4']){
 for(const ext of ['ts','deploy.js']) implementations.push(await import('../supabase/functions/'+dir+'/config.'+ext));
}
for(const impl of implementations){
 assert.equal(impl.peakReservedExact([late],'puzzi',eveningStart,eveningEnd,testSlots,exactNow),1);
 assert.equal(impl.peakReservedExact([late],'puzzi',eveningStart,eveningEnd,testSlots,exactNow-1),0);
}
console.log('PASS seven generated consumers including browser, public/legacy/current admin TS and deployment JS match exact clock occupancy');


await db.exec("update public.vacleaner_inventory set capacity=1 where resource_code='puzzi'");
await row(1,ts('2026-12-28','16:00'),ts(d,'16:00'),'confirmed');
await row(2,ts(d,'08:00'),ts('2026-12-30','10:00'));
await assert.rejects(reserve(2,ts(d,'08:00'),ts('2026-12-30','10:00')),/inventory_conflict/);
console.log('PASS SQL rejects false-free morning before 16:00 return');
assert.equal((await db.query('select status from public.vacleaner_bookings where id=$1',[id(2)])).rows[0].status,'pending');
console.log('PASS rejected reservation leaves prior state unchanged');
await reserve(2,ts(d,'16:00'),ts('2026-12-30','16:00'));
console.log('PASS exact return/pickup boundary permits handoff');
await clear();
await row(1,ts('2026-12-28','16:00'),ts(d,'16:00'),'waiting_payment','2000-01-01T00:00:00Z');
await row(2,ts(d,'08:00'),ts('2026-12-30','08:00'));
await reserve(2,ts(d,'08:00'),ts('2026-12-30','08:00'));
console.log('PASS expired hold releases capacity');
await clear();
await db.exec("update public.vacleaner_inventory set capacity=2 where resource_code='puzzi'");
await row(1,ts('2026-12-28','08:00'),ts(d,'12:00'),'confirmed');
await row(2,ts(d,'12:00'),ts('2026-12-30','08:00'),'confirmed');
await row(3,ts(d,'08:00'),ts('2026-12-30','08:00'));
await reserve(3,ts(d,'08:00'),ts('2026-12-30','08:00'));
console.log('PASS disjoint bookings do not inflate simultaneous capacity');
await clear();
const slots={morningStart:'08:00',morningEnd:'10:00',eveningStart:'17:30',eveningEnd:'20:00'};
const booking={start_at:ts('2026-12-28','16:00'),end_at:ts(d,'16:00'),vacleaner_booking_resources:res};
for(const [window,expected] of [['morning',1],['evening',0]])assert.equal(peakReservedExact([booking],'puzzi',...exactSlotBounds(d,window,slots),slots),expected);
console.log('PASS identical browser helper returns morning 1 and evening 0 occupied');
const future=new Date(Date.now()+3*86400000).toISOString().slice(0,10);
const future2=new Date(Date.now()+4*86400000).toISOString().slice(0,10);
const future3=new Date(Date.now()+5*86400000).toISOString().slice(0,10);
await row(1,ts(future,'16:00'),ts(future2,'16:00'),'confirmed');
await row(2,ts(future2,'08:00'),ts(future3,'08:00'),'confirmed');
await db.query('insert into public.admin_users values($1)',[id(100)]);
await db.query("insert into public.vacleaner_equipment_units(id,resource_code,status) values($1,'puzzi','ready'),($2,'puzzi','ready')",[id(101),id(102)]);
await assert.rejects(db.query("select public.vacleaner_admin_set_equipment_unit_status($1,'repair','fixture',$2)",[id(101),id(100)]),/equipment_reserved_overlap/);
console.log('PASS equipment capacity reduction rejects exact concurrent demand');
assert.equal((await db.query("select capacity from public.vacleaner_inventory where resource_code='puzzi'")).rows[0].capacity,2);
console.log('PASS failed capacity reduction leaves inventory unchanged');
const setUnit=status=>db.query('select public.vacleaner_admin_set_equipment_unit_status($1,$2,$3,$4) as result',[id(101),status,'fixture',id(100)]);
const fleetState=async()=>({
  unit:(await db.query('select status,note,updated_at from public.vacleaner_equipment_units where id=$1',[id(101)])).rows[0],
  inventory:(await db.query("select capacity,updated_at from public.vacleaner_inventory where resource_code='puzzi'")).rows[0],
  events:(await db.query('select count(*)::integer as count from public.vacleaner_equipment_unit_events where unit_id=$1',[id(101)])).rows[0].count,
});
const businessNow=Number((await db.query("select extract(epoch from ((now() at time zone 'Europe/Kyiv') at time zone 'UTC'))*1000 as ms")).rows[0].ms);
const at=minutes=>new Date(businessNow+minutes*60000).toISOString();

await clear();
await row(1,at(-1440),at(-60),'issued');
await row(2,at(1),at(1441),'confirmed');
const beforeOverdue=await fleetState();
await assert.rejects(setUnit('repair'),/equipment_reserved_overlap:puzzi:2/);
assert.deepEqual(await fleetState(),beforeOverdue);
console.log('PASS overdue issued plus imminent confirmed booking blocks repair atomically');

await db.query("update public.vacleaner_bookings set status='completed' where id=$1",[id(1)]);
const afterReturn=(await setUnit('repair')).rows[0].result;
assert.equal(afterReturn.changed,true);
assert.equal(afterReturn.capacity,1);
const returnedState=await fleetState();
assert.equal(returnedState.unit.status,'repair');
assert.equal(returnedState.inventory.capacity,1);
assert.equal(returnedState.events,beforeOverdue.events+1);
console.log('PASS completed return releases overdue repair guard and writes one event');
await setUnit('ready');

await clear();
await row(1,at(-1440),at(-60),'issued');
const spareBefore=await fleetState();
const spare=(await setUnit('repair')).rows[0].result;
assert.equal(spare.capacity,1);
assert.equal((await fleetState()).events,spareBefore.events+1);
console.log('PASS overdue issued alone permits repair when remaining capacity covers demand');
await setUnit('ready');

await clear();
await row(1,at(-60),at(60),'issued');
await row(2,at(60),at(1440),'confirmed');
const handoff=(await setUnit('repair')).rows[0].result;
assert.equal(handoff.capacity,1);
console.log('PASS scheduled exact issued/confirmed handoff permits repair without concurrent demand');
await setUnit('ready');

await clear();
await row(1,at(-1440),at(-60),'issued');
await row(2,at(1440),at(2880),'confirmed');
const futureBefore=await fleetState();
await assert.rejects(setUnit('retired'),/equipment_reserved_overlap:puzzi:2/);
assert.deepEqual(await fleetState(),futureBefore);
console.log('PASS overdue issued remains reserved for later capacity reduction until actual return');

await clear();
await row(1,at(-1440),at(-60),'issued');
await row(2,at(1),at(1441),'waiting_payment','2099-01-01T00:00:00Z');
const heldBefore=await fleetState();
await assert.rejects(setUnit('repair'),/equipment_reserved_overlap:puzzi:2/);
assert.deepEqual(await fleetState(),heldBefore);
await db.query("update public.vacleaner_bookings set hold_expires_at='2000-01-01T00:00:00Z' where id=$1",[id(2)]);
assert.equal((await setUnit('repair')).rows[0].result.capacity,1);
console.log('PASS active hold blocks unsafe repair; expired hold releases it');
await setUnit('ready');

await clear();
const writeBefore=await fleetState();
await db.exec(`
create function public.fixture_reject_equipment_event() returns trigger language plpgsql as $$
begin raise exception 'fixture_event_rejected'; end;
$$;
create trigger fixture_reject_equipment_event before insert on public.vacleaner_equipment_unit_events
for each row execute function public.fixture_reject_equipment_event();
`);
await assert.rejects(setUnit('repair'),/fixture_event_rejected/);
assert.deepEqual(await fleetState(),writeBefore);
console.log('PASS event failure rolls back unit status, inventory capacity and timestamps atomically');

// Exercise deployed waiver RPC against the exact updated reservation authority.
// Only synthetic rows; no customer data or connected database.
await db.exec(fs.readFileSync('supabase/migrations/20260909104500_vacleaner_prepayment_waiver.sql','utf8'));
await clear();
await db.exec("update public.vacleaner_inventory set capacity=1 where resource_code='puzzi'");
const waiverExtras={processing:{contacted:true,confirmation_sent:true,documents_required:false,identity_verified:true,customer_kind:'known'},prepayment_waiver:{active:true,reason:'same_day_or_agreement'}};
const waive=(n,extra=waiverExtras)=>db.query('select (public.vacleaner_confirm_without_prepayment_v1($1,$2::jsonb)).*',[id(n),JSON.stringify(extra)]);
const checkWaived=async n=>{
 const q=await db.query('select status,prepayment_paid,prepayment_amount,prepayment_paid_at,hold_expires_at,extras from public.vacleaner_bookings where id=$1',[id(n)]);
 const b=q.rows[0];assert.equal(b.status,'confirmed');assert.equal(b.prepayment_paid,false);assert.equal(b.prepayment_amount,0);assert.equal(b.prepayment_paid_at,null);assert.equal(b.hold_expires_at,null);assert.equal(b.extras.processing.contacted,true);assert.equal(b.extras.processing.confirmation_sent,true);assert.equal(b.extras.prepayment_waiver.active,true);
};
await row(1,ts('2026-12-28','16:00'),ts('2026-12-29','16:00'),'waiting_payment','2000-01-01T00:00:00Z');
await row(2,ts('2026-12-29','16:00'),ts('2026-12-30','16:00'),'confirmed');
await waive(1);await checkWaived(1);await waive(1);await checkWaived(1);
console.log('PASS actual expired-hold waiver reacquires exact handoff capacity, persists factual checklist, confirms unpaid/0, and retries idempotently');
await clear();
await row(1,ts('2026-12-28','16:00'),ts('2026-12-29','16:00'),'waiting_payment','2000-01-01T00:00:00Z');
await row(2,ts('2026-12-29','08:00'),ts('2026-12-30','08:00'),'confirmed');
const beforeWaive=(await db.query('select status,prepayment_paid,prepayment_amount,hold_expires_at,extras from public.vacleaner_bookings where id=$1',[id(1)])).rows[0];
await assert.rejects(waive(1),/inventory_conflict/);
assert.deepEqual((await db.query('select status,prepayment_paid,prepayment_amount,hold_expires_at,extras from public.vacleaner_bookings where id=$1',[id(1)])).rows[0],beforeWaive);
console.log('PASS actual waiver cannot confirm expired hold conflicting with new booking; original state unchanged');

await clear();
const deliveryQuote={delivery:{quote_required:true,amount:0,zone:'manual'}};
const setupLegacy=async(n,extra,amount=0,fulfillment='delivery')=>{
 await row(n,nextStart,nextEnd,'waiting_payment','2099-01-01T00:00:00Z');
 await db.query('update public.vacleaner_bookings set fulfillment=$1,extras=$2,delivery_amount=$3,total_amount=700+$3 where id=$4',[fulfillment,extra,amount,id(n)]);
};
await setupLegacy(1,deliveryQuote);
const beforeLegacy=await readReservation(1);
{
 const migration=fs.readdirSync('supabase/migrations').find(x=>x.endsWith('_vacleaner_waiver_delivery_quote_guard.sql'));
 assert(migration,'R13 migration required');
 await db.exec(fs.readFileSync('supabase/migrations/'+migration,'utf8'));
 const signature='public.vacleaner_confirm_without_prepayment_v1(uuid,jsonb,text,text)';
 assert.deepEqual((await db.query("select has_function_privilege('anon',$1,'execute') anon,has_function_privilege('authenticated',$1,'execute') authenticated,has_function_privilege('service_role',$1,'execute') service_role",[signature])).rows[0],{anon:false,authenticated:false,service_role:true});
 await assert.rejects(waive(1),/delivery_quote_required/);
 assert.deepEqual(await readReservation(1),beforeLegacy);
 await clear();
 await setupLegacy(1,{delivery:{quote_required:false,amount:250,zone:'manual'},chemistry:{price_per_packet:50}},250);
 const beforeAgreed=await readReservation(1);
 await assert.rejects(waive(1,{...waiverExtras,delivery:{quote_required:false,amount:125,zone:'manual'}}),/booking_edit_conflict/);
 assert.deepEqual(await readReservation(1),beforeAgreed);
 await waive(1,{...waiverExtras,delivery:beforeAgreed.booking.extras.delivery});await checkWaived(1);
 const agreed=(await readReservation(1)).booking;
 assert.equal(agreed.delivery_amount,250);assert.equal(agreed.total_amount,950);
 assert.deepEqual(agreed.extras.delivery,{quote_required:false,amount:250,zone:'manual'});
 assert.equal(agreed.extras.chemistry.price_per_packet,50);
 await clear();
 await setupLegacy(1,{delivery:{tariff_version:2,quote_required:true,amount:250}},250);
 await assert.rejects(waive(1),/delivery_quote_required/);
 await clear();
 await setupLegacy(1,{},0,'pickup');
 await waive(1);await checkWaived(1);
 console.log('PASS R13 quote guard: unresolved legacy/v2 denied, agreed delivery and pickup confirm unpaid, snapshot preserved');
}
} finally {await db.close()}
