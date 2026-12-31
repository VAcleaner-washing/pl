import fs from 'node:fs';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {stripTypeScriptTypes} from 'node:module';

const html=fs.readFileSync('admin/bronuvannia/index.html','utf8');
const ui=fs.readFileSync('assets/admin-v4319-prepayment-waiver.js','utf8');
const edge=fs.readFileSync('supabase/functions/vacleaner-prepayment-waiver-v1/index.ts','utf8');
const migration=fs.readFileSync('supabase/migrations/20260909104500_vacleaner_prepayment_waiver.sql','utf8');
const settlement=fs.readFileSync('supabase/functions/vacleaner-admin-bookings-v4/settlement.mjs','utf8');

assert.match(html,/admin-v4319-prepayment-waiver\.js\?v=\d+/,'admin loads the v4.3.19 waiver layer with source or stamped release namespace');
assert.match(ui,/Без передоплати · день у день \/ за домовленістю/,'manager sees an explicit waiver choice');
assert.match(ui,/paid\.checked\|\|waiver\.checked/,'confirmation accepts either paid prepayment or an explicit waiver');
assert.match(ui,/if\(submitting\)\{e\.preventDefault\(\);return\}if\(!waiver\.checked\)return legacySubmit/,'normal paid confirmation keeps the existing workflow');
assert.match(ui,/paid\.checked=false/,'waiver never fakes the 200 UAH paid checkbox');
assert.match(ui,/confirm_without_prepayment/,'waiver uses the dedicated backend action');
assert.doesNotMatch(ui,/prepaymentPaid\s*:\s*true/,'waiver UI never submits a fake paid prepayment');

assert.match(edge,/auth\.getUser\(token\)/,'waiver endpoint authenticates the manager token');
assert.match(edge,/from\("admin_users"\)/,'waiver endpoint verifies admin allowlist');
assert.match(edge,/contact_required/,'waiver still requires client contact');
assert.match(edge,/confirmation_required/,'waiver still requires client terms confirmation');
assert.match(edge,/documentsRequired && !identityVerified/,'new-client document guard remains active');
assert.match(edge,/prepayment_waiver: waiver/,'waiver is explicitly stored in booking metadata');
assert.match(edge,/same_day_or_agreement/,'waiver reason is auditable');
assert.match(edge,/vacleaner_confirm_without_prepayment_v1/,'endpoint uses the atomic reservation RPC');

assert.match(migration,/vacleaner_apply_reservation\(/,'waiver path reuses canonical inventory authority');
assert.match(migration,/'waiting_payment'/,'inventory is checked without marking prepayment paid');
assert.match(migration,/status = 'confirmed'/,'waiver ends as a confirmed booking');
assert.match(migration,/prepayment_paid = false/,'confirmed waiver remains unpaid');
assert.match(migration,/prepayment_amount = 0/,'waived prepayment contributes zero to finance');
assert.match(migration,/prepayment_paid_at = null/,'waiver does not fabricate a payment timestamp');
assert.match(migration,/grant execute .* to service_role/i,'waiver RPC remains service-role only');

assert.match(settlement,/current\?\.prepayment_paid === true \? Math\.max\(0, Number\(current\?\.prepayment_amount \|\| 200\)\) : 0/,'settlement counts 0 when prepayment_paid is false');

console.log('v4.3.19 prepayment waiver regression guard passed');

const admin=fs.readFileSync('assets/admin-v250.js','utf8');
const source=['processMetaFromNote','bookingProcessingChecks'].map(name=>admin.match(new RegExp('^function '+name+'\\(.*$','m'))?.[0]).join('\n');
const checks=vm.runInNewContext("const PROCESS_MARKER_PREFIX='[[VAC_PROCESS:';"+source+"\nbookingProcessingChecks",{});
const actual=v=>JSON.parse(JSON.stringify(checks(v)));
assert.deepEqual(actual({status:'waiting_payment'}),{contacted:false,confirmation_sent:false},'waiting payment alone never fabricates earlier contact/terms');
assert.deepEqual(actual({extras:{processing:{contacted:true,confirmation_sent:true}}}),{contacted:true,confirmation_sent:true},'saved factual flags restore');
assert.deepEqual(actual({admin_note:'[[VAC_PROCESS:1|1|0|1|known]]'}),{contacted:true,confirmation_sent:true},'legacy marker restores');
assert.deepEqual(actual({extras:{processing:{contacted:false,confirmation_sent:true}},admin_note:'[[VAC_PROCESS:1|0|0|1|known]]'}),{contacted:false,confirmation_sent:true},'new saved booleans override stale legacy marker');
console.log('4/4 factual processing rehydration checks PASS');

assert.match(admin,/function upcomingRow\(e\).*?waiting_payment'\?'confirm':'issue'/s,'upcoming waiting-payment shares confirm action');
assert.match(admin,/function handleAction\(b,a\).*?a==='confirm'&&b.status==='waiting_payment'\)return openPaymentConfirmation\(b\)/s,'all common waiting-payment confirm actions use same modal');
assert.match(admin,/waiverBtn.onclick=\(\)=>\{if\(!busy&&!checking\)\{openProcessBooking\(b\);const processForm=\$\('#processForm'\);if\(processForm\)processForm.dataset.focusPrepaymentWaiver='1'\}\}/,'payment waiver action opens processing only and marks one-time focus target');
console.log('3/3 common entry-point route checks PASS');

// Execute the actual R13 Edge precheck with isolated booking/auth/RPC I/O.
const id='00000000-0000-4000-8000-000000004413';
let current, rpcCalls=0, customerWrites=0, raceError=null, actor='manager', handler;
const stubDb={
 auth:{getUser:async()=>({data:{user:{id:actor}}})},
 from(table){
  const q={select(){return q},eq(){return q},is(){return q},gte(){return q},
    async maybeSingle(){return {data:table==='admin_users'?(actor==='manager'?{user_id:actor}:null):structuredClone(current)}},
    async upsert(){assert.equal(table,'vacleaner_customers');customerWrites++;return {error:null}},
    update(){return q}};
  return q;
 },
 async rpc(name,payload){
  assert.equal(name,'vacleaner_confirm_without_prepayment_v1');
  assert.equal(payload.p_booking_id,id);
  rpcCalls++;
  if(raceError)return {error:{message:raceError}};
  assert.equal(payload.p_extras.prepayment_waiver.active,true);
  current={...current,status:'confirmed',prepayment_paid:false,prepayment_amount:0,extras:payload.p_extras};
  return {data:structuredClone(current),error:null};
 }
};
vm.runInNewContext(stripTypeScriptTypes(edge.replace(/^import[^\n]+\n/gm,''),{mode:'transform'}),{
 Deno:{env:{get:()=>'fixture'},serve:fn=>handler=fn},createClient:()=>stubDb,Request,Response,console
});
const run=async()=>handler(new Request('https://fixture.invalid',{method:'POST',headers:{Authorization:'Bearer fixture'},body:JSON.stringify({
 action:'confirm_without_prepayment',bookingId:id,contacted:true,confirmationSent:true,customerName:'Synthetic',customerPhone:'0500000000'
})}));
const setup=(fulfillment,amount,delivery,waived=false)=>{
 current={id,booking_code:'FIXTURE',status:waived?'confirmed':'pending',fulfillment,delivery_amount:amount,customer_name:'Synthetic',customer_phone:'0500000000',extras:{delivery,...(waived?{prepayment_waiver:{active:true}}:{})}};
 rpcCalls=0;customerWrites=0;raceError=null;
};
for(const [fulfillment,amount,delivery] of [['delivery',0,{quote_required:true}],['delivery',250,{tariff_version:2,quote_required:true}]]){
 setup(fulfillment,amount,delivery);
 const result=await run();assert.equal(result.status,409);assert.equal((await result.json()).error,'delivery_quote_required');
 assert.equal(rpcCalls,0);assert.equal(customerWrites,0);
}
for(const [fulfillment,amount,delivery] of [['delivery',250,{quote_required:false,amount:250}],['pickup',0,{quote_required:false}]]){
 setup(fulfillment,amount,delivery);
 const result=await run();assert.equal(result.status,200);assert.equal(rpcCalls,1);assert.equal(customerWrites,1);
 const saved=(await result.json()).booking;assert.equal(saved.prepayment_paid,false);assert.equal(saved.prepayment_amount,0);
}
setup('delivery',250,{quote_required:false});
raceError='booking_edit_conflict';
const conflict=await run();assert.equal(conflict.status,409);assert.equal((await conflict.json()).error,'booking_edit_conflict');
assert.equal(customerWrites,0);
setup('delivery',0,{quote_required:true},true);
const retry=await run();assert.equal(retry.status,200);assert.equal((await retry.json()).alreadyApplied,true);assert.equal(rpcCalls,0);
actor='outsider';assert.equal((await run()).status,403);assert.equal(rpcCalls,0);
console.log('PASS actual waiver Edge: pending legacy/v2 blocks, agreed/pickup allowed, stale quote conflict surfaced, idempotent historical confirmation, admin-only authorization');
