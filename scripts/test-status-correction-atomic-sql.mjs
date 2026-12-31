// Actual status-correction Edge against isolated PostgreSQL. The R6
// compatibility harness also runs the former separate RPC/PATCH sequence,
// so the same failure-injection assertion fails on that baseline.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {stripTypeScriptTypes} from 'node:module';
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

await db.exec(`
create table public.vacleaner_referral_uses(id uuid primary key,booking_id uuid not null unique references public.vacleaner_bookings(id),status text not null check(status in ('pending','completed','cancelled')),completed_at timestamptz,cancelled_at timestamptz);
create table public.vacleaner_referral_rewards(id uuid primary key,source_booking_id uuid not null unique references public.vacleaner_bookings(id),status text not null check(status in ('active','used','expired','cancelled')),used_booking_id uuid references public.vacleaner_bookings(id),used_at timestamptz,reminded_at timestamptz,updated_at timestamptz);
grant select,insert,update,delete on public.vacleaner_referral_uses,public.vacleaner_referral_rewards to service_role;
`);
const migration='supabase/migrations/20261231070600_vacleaner_atomic_status_correction.sql';
const isR7=read('supabase/functions/vacleaner-status-correction-v1/index.ts').includes('vacleaner_correct_status_atomic');
if(isR7)await db.exec(read(migration));


const id='00000000-0000-4000-8000-000000000001',actor='00000000-0000-4000-8000-000000000100',other='00000000-0000-4000-8000-000000000101';
const referralId='00000000-0000-4000-8000-000000000201',rewardId='00000000-0000-4000-8000-000000000202';
await db.query('insert into public.admin_users values($1)',[actor]);
if(isR7){
 const signature='public.vacleaner_correct_status_atomic(uuid,jsonb,text,text,uuid)';
 assert.deepEqual((await db.query(`select has_function_privilege('anon',$1,'execute') anon,has_function_privilege('authenticated',$1,'execute') authenticated,has_function_privilege('service_role',$1,'execute') service_role`,[signature])).rows[0],{anon:false,authenticated:false,service_role:true});
 console.log('PASS direct RPC denied to anon/authenticated; only service_role');
}
const originalExtras={base_before_discount:1400,rental_extensions:[{synthetic_event:1}],chemistry:{price_per_packet:50,used_packets:4,amount:200},settlement:{expenses_amount:1600,received_amount:1700,refund_amount:100,due_amount:0,refund_paid:true,due_paid:false,completed:true,completed_at:'2026-12-25T10:30Z'}};
async function reset(status='issued',{waived=false,unpaid=false,referral=false,used=false,extras=originalExtras}={}){
 await db.exec('reset role; delete from public.vacleaner_referral_rewards; delete from public.vacleaner_referral_uses; delete from public.vacleaner_booking_resources; delete from public.vacleaner_bookings;');
 const meta=structuredClone(extras);if(waived)meta.prepayment_waiver={active:true};
 const settled=status==='completed',depositPaid=['issued','completed'].includes(status);
 await db.query(`insert into public.vacleaner_bookings(id,booking_code,product_code,product_label,start_date,return_date,start_at,end_at,pickup_window,return_window,rental_days,fulfillment,customer_name,customer_phone,extras,base_amount,extras_amount,delivery_amount,total_amount,prepayment_amount,prepayment_paid,prepayment_paid_at,deposit_amount,deposit_paid,deposit_paid_at,status,source,issued_at,confirmed_at,completed_at,deposit_returned,deposit_returned_at,return_payment_amount,return_payment_paid)
 values($1,'FIX-CORR','puzzi','Puzzi','2026-12-21','2026-12-23','2026-12-21T08:00Z','2026-12-23T08:00Z','morning','morning',2,'pickup','Synthetic','0500000000',$2::jsonb,1400,200,0,1600,$3,$4,$5,1500,$6,$7,$8,'fixture',$9,'2026-12-20T08:00Z',$10,$11,$12,100,$11)`,
 [id,JSON.stringify(meta),waived||unpaid?0:200,!waived&&!unpaid,waived||unpaid?null:'2026-12-20T08:00Z',depositPaid,depositPaid?'2026-12-21T08:00Z':null,status,depositPaid?'2026-12-21T08:00Z':null,settled?'2026-12-25T10:30Z':null,settled,settled?'2026-12-25T10:30Z':null]);
 await db.query("insert into public.vacleaner_booking_resources values($1,'puzzi',1),($1,'jimmy',1)",[id]);
 if(referral){
   await db.query("insert into public.vacleaner_referral_uses values($1,$2,'completed','2026-12-25T10:30Z',null)",[referralId,id]);
   await db.query("insert into public.vacleaner_referral_rewards values($1,$2,$3,$4,case when $4::uuid is not null then now() else null end,now(),now())",[rewardId,id,used?'used':'active',used?id:null]);
 }
 await db.exec('set role service_role;');
}
const row=async()=>(await db.query('select to_jsonb(b) as row from public.vacleaner_bookings b where id=$1',[id])).rows[0].row;
const snapshot=async()=>({booking:await row(),
 resources:(await db.query('select resource_code,quantity from public.vacleaner_booking_resources where booking_id=$1 order by resource_code',[id])).rows,
 audit:(await db.query('select to_jsonb(a) as row from public.vacleaner_booking_audit a where booking_id=$1 order by a.id',[id])).rows,
 use:(await db.query('select to_jsonb(u) as row from public.vacleaner_referral_uses u')).rows,
 reward:(await db.query('select to_jsonb(r) as row from public.vacleaner_referral_rewards r')).rows});
const source=stripTypeScriptTypes(read('supabase/functions/vacleaner-status-correction-v1/index.ts'),{mode:'transform'}).replace(/^import[^\n]+\n/gm,'');
let serve,beforeRpc=null,rpcCalls=0;
const allowedTables=new Set(['admin_users','vacleaner_bookings','vacleaner_booking_audit','vacleaner_referral_uses','vacleaner_referral_rewards']);
const ident=x=>{assert.match(x,/^[a-z_]+$/);return x};
const mock={
 auth:{getUser:async token=>({data:{user:token==='fixture-token'?{id:actor}:token==='other-token'?{id:other}:null},error:null})},
 from(table){
   assert.ok(allowedTables.has(table),table);let filter=[],patch=null,one=false,executed=null;
   const execute=async()=>{
     try{
       const values=[],param=x=>{values.push(x);return '$'+values.length};
       const where=()=>filter.length?' where '+filter.map(([k,op,v])=>ident(k)+(op==='is'?' is null':op+param(v))).join(' and '):'';
       let sql;
       if(patch){const assignments=Object.entries(patch).map(([k,v])=>ident(k)+'='+param(typeof v==='object'&&v!==null?JSON.stringify(v):v));sql='update public.'+table+' set '+assignments.join(',')+where()+' returning to_jsonb('+table+') as row';}
       else sql='select to_jsonb(t) as row from public.'+table+' t'+where();
       const result=(await db.query(sql,values)).rows.map(x=>x.row);
       if(table==='vacleaner_bookings'&&!patch)for(const entry of result)entry.vacleaner_booking_resources=(await db.query('select resource_code,quantity from public.vacleaner_booking_resources where booking_id=$1',[entry.id])).rows;
       return {data:one?result[0]??null:result,error:null};
     }catch(error){return {data:null,error:{message:error.message,code:error.code}};}
   };
   const q={select(){return q},update(v){patch=v;return q},eq(k,v){filter.push([k,'=',v]);return q},neq(k,v){filter.push([k,'<>',v]);return q},
     is(k,v){assert.equal(v,null);filter.push([k,'is',v]);return q},gte(k,v){filter.push([k,'>=',v]);return q},
     single(){one=true;return q},maybeSingle(){one=true;return q},
     then(resolve,reject){if(!executed)executed=execute();return executed.then(resolve,reject)}};
   return q;
 },
 async rpc(name,p){
   rpcCalls++;if(beforeRpc){const callback=beforeRpc;beforeRpc=null;await callback();}
   try{
     let result;
     if(name==='vacleaner_correct_status_atomic'){
       result=await db.query('select to_jsonb(public.vacleaner_correct_status_atomic($1::uuid,$2::jsonb,$3,$4,$5::uuid)) as booking',
        [p.p_booking_id,JSON.stringify(p.p_expected_booking),p.p_target_status,p.p_reason,p.p_actor_id]);
     }else{
       assert.equal(name,'vacleaner_apply_reservation');
       result=await db.query('select to_jsonb(public.vacleaner_apply_reservation($1::uuid,$2::date,$3::date,$4,$5,$6::timestamptz,$7::timestamptz,$8::integer,$9::jsonb,$10,$11::timestamptz)) as booking',
        [p.p_booking_id,p.p_start_date,p.p_return_date,p.p_pickup_window,p.p_return_window,p.p_start_at,p.p_end_at,p.p_rental_days,JSON.stringify(p.p_resources),p.p_target_status,p.p_hold_expires_at]);
     }
     return {data:result.rows[0].booking,error:null};
   }catch(error){return {data:null,error:{message:error.message,code:error.code}};}
 }
};
vm.runInNewContext(source,{createClient:()=>mock,structuredClone,Request,Response,Date,console:{error(){}},Deno:{env:{get:()=>'fixture-only'},serve(fn){serve=fn}}});
const call=async(status='confirmed',over={},token='fixture-token')=>{
 const response=await serve(new Request('https://fixture.invalid/correct',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({bookingId:id,status,reason:'Fixture correction',...over})}));
 return {status:response.status,body:await response.json()};
};
const enableFailure=async(table,column,condition)=>{
 await db.exec(`reset role; create or replace function public.qa_fail_correction() returns trigger language plpgsql as $$begin if ${condition} then raise exception 'qa_injected_failure'; end if; return new; end$$;
 create trigger qa_fail_correction before update of ${column} on public.${table} for each row execute function public.qa_fail_correction(); set role service_role;`);
};
const disableFailure=async table=>await db.exec(`reset role; drop trigger qa_fail_correction on public.${table}; set role service_role;`);

// The old route committed status/availability in its first RPC, then returned
// HTTP 500 when its independent deposit PATCH failed. This exact assertion is
// the negative control (same test + old Edge must fail).
await reset();
let before=await snapshot();
await enableFailure('vacleaner_bookings','deposit_paid','old.deposit_paid and not new.deposit_paid');
let result=await call();
assert.equal(result.status,500,JSON.stringify(result.body));
assert.deepEqual(await snapshot(),before,'failure must roll back status, deposit, inventory, audit and all history');
await disableFailure('vacleaner_bookings');
result=await call();assert.equal(result.status,200,JSON.stringify(result.body));
let after=await snapshot();
assert.equal(after.booking.status,'confirmed');assert.equal(after.booking.deposit_paid,false);assert.equal(after.booking.deposit_paid_at,null);
assert.equal(after.booking.deposit_amount,1500);assert.equal(after.booking.total_amount,1600);assert.equal(after.booking.prepayment_paid,true);
assert.deepEqual(after.resources,before.resources);assert.deepEqual(after.booking.extras,before.booking.extras);
assert.ok(after.booking.admin_note.includes('Fixture correction'));assert.ok(after.audit.slice(before.audit.length).every(a=>a.row.actor_id===actor&&a.row.source==='edge:correct_status:issued_to_confirmed'));
console.log('PASS exact issued→confirmed injected deposit failure: all rollback, retry succeeds with correct money and audit');

// Atomic audit failure is also a write failure, not a reported success.
await reset();before=await snapshot();
await enableFailure('vacleaner_booking_audit','actor_id','new.actor_id is not null');
result=await call();assert.equal(result.status,500);assert.deepEqual(await snapshot(),before);
await disableFailure('vacleaner_booking_audit');assert.equal((await call()).status,200);
console.log('PASS injected audit attribution failure rolls back all related writes');

// Reopening completed rental: referral and the existing financial receipt
// remain one transaction, financial facts stay unchanged.
await reset('completed',{referral:true});before=await snapshot();
await enableFailure('vacleaner_referral_rewards','status',"new.status='cancelled'");
result=await call('issued');assert.equal(result.status,500);assert.deepEqual(await snapshot(),before);
await disableFailure('vacleaner_referral_rewards');
result=await call('issued');assert.equal(result.status,200,JSON.stringify(result.body));after=await snapshot();
assert.equal(after.booking.status,'issued');assert.equal(after.booking.deposit_paid,true);assert.equal(after.booking.deposit_returned,false);
assert.equal(after.booking.return_payment_paid,false);assert.equal(after.booking.return_payment_amount,100);assert.equal(after.booking.total_amount,1600);
assert.equal(after.booking.extras.settlement.completed,false);assert.equal(after.booking.extras.settlement.refund_amount,100);
assert.deepEqual(after.booking.extras.chemistry,before.booking.extras.chemistry);
assert.deepEqual(after.booking.extras.rental_extensions,before.booking.extras.rental_extensions);
assert.equal(after.use[0].row.status,'pending');assert.equal(after.reward[0].row.status,'cancelled');
console.log('PASS completed→issued rollback restores all state on referral fault; safe retry reopens receipt and referral atomically');

await reset('completed',{referral:true,used:true});before=await snapshot();
result=await call('issued');assert.equal(result.status,409);assert.equal(result.body.error,'referral_reward_already_used');assert.deepEqual(await snapshot(),before);
console.log('PASS already used referral reward is never revoked');

await reset('issued',{waived:true});before=await snapshot();result=await call();assert.equal(result.status,200,JSON.stringify(result.body));
after=await row();assert.equal(after.prepayment_paid,false);assert.equal(after.prepayment_amount,0);assert.equal(after.deposit_paid,false);assert.equal(after.extras.prepayment_waiver.active,true);
console.log('PASS waived prepayment remains genuinely unpaid in correction');

await reset();before=await snapshot();
result=await call('confirmed',{expectedStatus:'completed',expectedUpdatedAt:before.booking.updated_at});assert.equal(result.status,409);assert.equal(result.body.error,'booking_edit_conflict');
assert.deepEqual(await snapshot(),before);
let winner;
beforeRpc=async()=>{await db.query("update public.vacleaner_bookings set admin_note='Winner',updated_at=clock_timestamp() where id=$1",[id]);winner=await snapshot();};
result=await call();assert.equal(result.status,409);assert.equal(result.body.error,'booking_edit_conflict');assert.deepEqual(await snapshot(),winner);
const rpcBefore=rpcCalls;
result=await call('confirmed',{},'other-token');assert.equal(result.status,403);assert.equal(rpcCalls,rpcBefore);
console.log('PASS stale UI and competing DB snapshot fail closed; unauthorized caller never invokes RPC');


// Existing intentional correction transitions retain their payment/hold rules.
for(const [from,target] of [['waiting_payment','pending'],['confirmed','waiting_payment'],['cancelled','pending'],['cancelled','confirmed']]){
 const extras={...originalExtras,...(from==='cancelled'?{cancellation:{prepayment_retained:200}}:{})};
 await reset(from,{extras});const existing=await row();
 result=await call(target);assert.equal(result.status,200,JSON.stringify(result.body));
 after=await row();assert.equal(after.status,target);assert.equal(after.total_amount,existing.total_amount);
 assert.equal(after.deposit_amount,existing.deposit_amount);assert.equal(after.hold_expires_at===null,target!=='waiting_payment');
 if(from==='confirmed'){assert.equal(after.prepayment_paid,false);assert.equal(after.prepayment_amount,existing.prepayment_amount);}
 if(from==='cancelled')assert.equal(after.extras.cancellation,undefined);
}
await reset('confirmed');before=await snapshot();result=await call('issued');
assert.equal(result.status,409);assert.equal(result.body.error,'issue_payment_required');assert.deepEqual(await snapshot(),before);
await db.query("update public.vacleaner_bookings set deposit_paid=true,deposit_paid_at=now() where id=$1",[id]);
assert.equal((await call('issued')).status,200);
console.log('PASS existing waiting, confirmation, cancellation, issue prerequisites and status correction semantics');

await db.exec('reset role;');
await db.query("insert into public.vacleaner_settings values('delivery_fee',$1::jsonb,$2::timestamptz)",[JSON.stringify({deliveryZonesV2:{policyVersion:2}}),'2026-12-30T00:00Z']);
await reset('cancelled',{unpaid:true,extras:{...originalExtras,delivery:{tariff_version:2,quote_required:true,quote_id:'fixture-quote',tariff_revision:'2026-12-30T00:00Z',quote_policy:{policyVersion:2}}}});
before=await snapshot();result=await call();assert.equal(result.status,409);assert.equal(result.body.error,'delivery_quote_required');assert.deepEqual(await snapshot(),before);
await reset('issued');before=await snapshot();
await assert.rejects(db.query('select public.vacleaner_correct_status_atomic($1::uuid,$2::jsonb,$3,$4,$5::uuid)',[id,JSON.stringify(before.booking),'confirmed','unauthorized',other]),/forbidden/);
assert.deepEqual(await snapshot(),before);
console.log('PASS unresolved delivery quote and direct RPC unauthorized actor fail closed');
}finally{await db.close()}
