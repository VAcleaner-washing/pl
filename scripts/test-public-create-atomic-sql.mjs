// Actual isolated PostgreSQL migration; no cloud credentials or real data.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
const {PGlite}=await import(process.env.VACLEANER_PGLITE_MODULE||'@electric-sql/pglite');
const db=new PGlite();
const mig=name=>fs.readFileSync('supabase/migrations/'+name,'utf8');
try{
await db.exec(`
create role anon; create role authenticated; create role service_role bypassrls;
create table public.vacleaner_bookings(
 id uuid primary key default gen_random_uuid(), booking_code text not null unique, product_code text not null, product_label text not null,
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
create table public.vacleaner_settings(key text primary key,value jsonb,updated_at timestamptz);

`);
await db.exec(mig('20260830122500_vacleaner_booking_create_idempotency_v4230.sql'));
await db.exec(mig('20260806155000_vacleaner_customer_documents_and_security_deposits.sql'));
await db.exec(mig('20260827170000_vacleaner_referral_program_v421.sql'));
await db.exec('alter table public.vacleaner_customers add column address_detail text');
await db.exec(mig('20260807132500_vacleaner_retention_campaigns.sql'));
await db.exec(mig('20261230150000_vacleaner_delivery_quote_write_guard.sql'));
await db.exec(mig('20261230235400_vacleaner_atomic_public_create.sql'));
await db.exec(`grant select,insert,update,delete on all tables in schema public to service_role;`);
const mk=(over={})=>({booking_code:'SYN-'+crypto.randomUUID(),product_code:'puzzi',product_label:'Puzzi',
 start_date:'2026-12-30',return_date:'2026-12-31',start_at:'2026-12-30T09:00:00Z',end_at:'2026-12-31T09:00:00Z',
 pickup_window:'morning',return_window:'morning',rental_days:1,fulfillment:'pickup',fulfillment_address:'Synthetic pickup',
 customer_name:'Synthetic',customer_phone:'+380500000001',preferred_contact:'phone',extras:{},base_amount:700,extras_amount:0,delivery_amount:0,total_amount:700,
 prepayment_amount:200,prepayment_paid:false,deposit_amount:1000,deposit_paid:false,deposit_returned:false,status:'pending',source:'vacleaner_website',
 client_request_id:crypto.randomUUID(),...over});
const resources=[{resource_code:'puzzi',quantity:1}];
const invoke=(booking,benefit=null,rs=resources)=>db.query('select public.vacleaner_public_create_atomic($1::jsonb,$2::jsonb,$3::jsonb) as result',[JSON.stringify(booking),JSON.stringify(rs),benefit===null?null:JSON.stringify(benefit)]).then(r=>r.rows[0].result);
const count=async(table,where='',params=[])=>Number((await db.query('select count(*) as n from public.'+table+(where?' where '+where:''),params)).rows[0].n);
const byKey=key=>count('vacleaner_bookings','client_request_id=$1',[key]);
let b=mk();
const result=await invoke(b);assert.equal(result.idempotent,false);assert.equal(result.booking.public_create_committed,true);
assert.equal(await byKey(b.client_request_id),1);assert.equal(await count('vacleaner_booking_resources','booking_id=$1',[result.booking.id]),1);
assert.equal(await count('vacleaner_customers','phone=$1',[b.customer_phone]),1);
assert.equal((await invoke({...b,booking_code:'other'})).idempotent,true);
await assert.rejects(invoke({...b,customer_phone:'+380500000002'}),/idempotency_conflict/);
console.log('PASS durable commit; one booking, resources, profile; retry returns same booking, different phone conflict');
// Real MVCC commits are serialized by request key. PGlite's single connection
// verifies repeat requests; true multi-session contention remains a hosted DB gate.
b=mk({customer_phone:'+380500000002'});
const pair=await Promise.all([invoke(b),invoke({...b,booking_code:'other-second'})]);
assert.equal(pair.filter(x=>x.idempotent).length,1);assert.equal(pair[0].booking.id,pair[1].booking.id);assert.equal(await byKey(b.client_request_id),1);
console.log('PASS two queued same-key transactions yield one committed result');
// Force a failure after booking INSERT on the actual resources table.
await db.exec(`create function public.qa_fail_resource() returns trigger language plpgsql as $$begin raise exception 'qa_resource_failure';end$$;
create trigger qa_fail_resource before insert on public.vacleaner_booking_resources for each row execute function public.qa_fail_resource();`);
b=mk({customer_phone:'+380500000003'});await assert.rejects(invoke(b),/qa_resource_failure/);assert.equal(await byKey(b.client_request_id),0);assert.equal(await count('vacleaner_customers','phone=$1',[b.customer_phone]),0);
await db.exec('drop trigger qa_fail_resource on public.vacleaner_booking_resources');
assert.equal((await invoke(b)).idempotent,false);console.log('PASS resource failure rolls back booking; same request retries successfully');
// Failure after both booking and resource inserts also rolls back everything.
await db.exec(`create function public.qa_fail_customer() returns trigger language plpgsql as $$begin raise exception 'qa_customer_failure';end$$;
create trigger qa_fail_customer before insert on public.vacleaner_customers for each row execute function public.qa_fail_customer();`);
b=mk({customer_phone:'+380500000004'});const beforeResources=await count('vacleaner_booking_resources');
await assert.rejects(invoke(b),/qa_customer_failure/);assert.equal(await byKey(b.client_request_id),0);assert.equal(await count('vacleaner_booking_resources'),beforeResources);
await db.exec('drop trigger qa_fail_customer on public.vacleaner_customers');
assert.equal((await invoke(b)).idempotent,false);console.log('PASS customer failure rolls back booking and all resources');
// Existing verified profile card is not cleared by pickup or omitted contact data.
await db.query("update public.vacleaner_customers set document_type='Паспорт',document_number='QA-ONLY',telegram='qa',address='Synthetic delivery',address_detail='QA' where phone=$1",[b.customer_phone]);
await invoke(mk({customer_phone:b.customer_phone}));
const profile=(await db.query('select document_number,telegram,address,address_detail from public.vacleaner_customers where phone=$1',[b.customer_phone])).rows[0];
assert.deepEqual(profile,{document_number:'QA-ONLY',telegram:'qa',address:'Synthetic delivery',address_detail:'QA'});
console.log('PASS existing document, messenger and address survive pickup');
// Existing legacy row lacking a commit receipt is not an automatic success.
await db.query('update public.vacleaner_bookings set public_create_committed=false where client_request_id=$1',[b.client_request_id]);
await assert.rejects(invoke(b),/booking_request_unverified/);
console.log('PASS legacy ambiguous receipt is fail-closed');
// Promo consumption uses exact existing RPC, and failed redemption rolls back every row.
const campaign=(await db.query("insert into public.vacleaner_campaigns(name,campaign_type,discount_type,discount_value) values('QA','personal','fixed',100) returning id")).rows[0].id;
const promo=(await db.query("insert into public.vacleaner_promo_codes(campaign_id,code) values($1,'QA') returning id",[campaign])).rows[0].id;
const benefit={kind:'promo',campaignId:campaign,promoCodeId:promo,discountAmount:100,baseBeforeDiscount:700};
b=mk({base_amount:600,total_amount:600,customer_phone:'+380500000005'});await invoke(b,benefit);
assert.equal(await count('vacleaner_promo_redemptions'),1);
const second=mk({base_amount:600,total_amount:600,customer_phone:'+380500000006'});const oldResources=await count('vacleaner_booking_resources');
await assert.rejects(invoke(second,benefit),/promo_unavailable/);assert.equal(await byKey(second.client_request_id),0);assert.equal(await count('vacleaner_booking_resources'),oldResources);assert.equal(await count('vacleaner_customers','phone=$1',[second.customer_phone]),0);
console.log('PASS promo consumption shares transaction, exhausted coupon rolls back');
// Friend referral use and referral reward must be one transaction with the booking.
await db.query('insert into public.vacleaner_referral_codes(owner_phone,code) values($1,$2)',['+380500000001','VA-ABCDEF1']);
const friend={kind:'friend',code:'VA-ABCDEF1',referrerPhone:'+380500000001'};
b=mk({customer_phone:'+380500000007',base_amount:600,total_amount:600});const referred=await invoke(b,friend);
assert.equal(await count('vacleaner_referral_uses','booking_id=$1',[referred.booking.id]),1);
const another=mk({customer_phone:b.customer_phone,base_amount:600,total_amount:600});await assert.rejects(invoke(another,friend),/referral_already_used/);assert.equal(await byKey(another.client_request_id),0);
const reward=(await db.query("insert into public.vacleaner_referral_rewards(referrer_phone,referred_phone,source_booking_id,expires_at) values($1,$2,$3,now()+interval '10 days') returning id",['+380500000001',b.customer_phone,referred.booking.id])).rows[0].id;
const earned={kind:'reward',rewardId:reward};b=mk({customer_phone:'+380500000001',base_amount:550,total_amount:550});const used=await invoke(b,earned);
assert.equal((await db.query('select used_booking_id from public.vacleaner_referral_rewards where id=$1',[reward])).rows[0].used_booking_id,used.booking.id);
const double=mk({customer_phone:b.customer_phone,base_amount:550,total_amount:550});await assert.rejects(invoke(double,earned),/referral_reward_unavailable/);assert.equal(await byKey(double.client_request_id),0);
console.log('PASS first-rental eligibility and single reward claim are atomic');
const policy={policyVersion:2,zones:[{id:'green',maxKm:4,amount:250}]};
await db.query("insert into public.vacleaner_settings values('delivery_fee',$1::jsonb,'2026-12-30T00:00:00Z')",[JSON.stringify({deliveryZonesV2:policy})]);
b=mk({fulfillment:'delivery',extras:{delivery:{tariff_version:2,quote_id:crypto.randomUUID(),tariff_revision:'2026-12-30T00:00:00Z',quote_policy:policy,quote_required:true}},customer_phone:'+380500000008'});
const pending=await invoke(b);assert.equal(pending.booking.extras.delivery.quote_policy,undefined);assert.equal(pending.booking.extras.delivery.quote_required,true);
const stale=mk({...b,booking_code:'STALE',client_request_id:crypto.randomUUID(),extras:{delivery:{...b.extras.delivery,tariff_revision:'2026-12-29T00:00:00Z'}}});
await assert.rejects(invoke(stale),/delivery_quote_changed/);assert.equal(await byKey(stale.client_request_id),0);
console.log('PASS delivery v2 guard remains in same create transaction');
const perms=(await db.query(`select has_function_privilege('anon','public.vacleaner_public_create_atomic(jsonb,jsonb,jsonb)','execute') anon,
has_function_privilege('authenticated','public.vacleaner_public_create_atomic(jsonb,jsonb,jsonb)','execute') authenticated,
has_function_privilege('service_role','public.vacleaner_public_create_atomic(jsonb,jsonb,jsonb)','execute') service_role`)).rows[0];
assert.deepEqual(perms,{anon:false,authenticated:false,service_role:true});
await db.exec('set role service_role');
b=mk({customer_phone:'+380500000009'});
assert.equal((await invoke(b)).booking.public_create_committed,true);
await db.exec('reset role;set role anon');
await assert.rejects(invoke(mk({customer_phone:'+380500000010'})),/permission denied/);
await db.exec('reset role');
console.log('PASS service_role allowed, anonymous invocation denied');
}finally{await db.close()}
