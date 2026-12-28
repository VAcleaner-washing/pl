// Synthetic PostgreSQL regression; no connected database.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {peakReservedExact,exactClock,exactSlotBounds} from '../config/exact-availability.mjs';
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
const waive=n=>db.query('select (public.vacleaner_confirm_without_prepayment_v1($1,$2::jsonb)).*',[id(n),JSON.stringify(waiverExtras)]);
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
} finally {await db.close()}
