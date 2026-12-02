import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {stripTypeScriptTypes} from 'node:module';

// Execute the actual Edge handler with an isolated database boundary, never production.
const source=fs.readFileSync('supabase/functions/vacleaner-equipment-admin-v1/index.ts','utf8').replace(/^import .*;\n/gm,'');
let handler,actor,rpcCalls=[],adminAllowed=true,listFails=false,rpcError=null;
const db={auth:{async getUser(token){actor='11111111-1111-4111-8111-111111111111';return token==='valid'?{data:{user:{id:actor}},error:null}:{data:{user:null},error:{message:'invalid'}}}},
  from(table){const query={select(){return this},eq(){return this},order(){return this},limit(){return this},range(){return this},async maybeSingle(){return {data:adminAllowed?{user_id:actor}:null,error:null}},then(resolve){resolve({error:listFails?{code:'QA'}:null,data:table==='vacleaner_inventory'?[{resource_code:'jimmy',capacity:1}]:table==='vacleaner_equipment_units'?[{id:'unit',status:'repair'}]:table==='vacleaner_equipment_unit_events'?[{id:'event',action:'status_change',to_status:'repair'}]:[{vacleaner_booking_resources:[{resource_code:'jimmy',quantity:1}]}]})}};return query},
  async rpc(name,args){rpcCalls.push({name,args});return {data:{changed:true,capacity:1},error:rpcError}}};
vm.runInNewContext(stripTypeScriptTypes(source),{Deno:{env:{get:key=>key==='SUPABASE_URL'?'https://qa.invalid':'server-only-qa'},serve:fn=>handler=fn},createClient:()=>db,Request,Response,console:{error(){}}});
let passed=0;
async function call(body,{token='valid',method='POST'}={}){return handler(new Request('https://qa.invalid/functions/v1/fleet',{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),'Content-Type':'application/json'},...(method==='POST'?{body:JSON.stringify(body)}:{})}))}
async function check(name,fn){await fn();passed++;console.log('PASS',name)}
await check('preflight does not authenticate or mutate',async()=>assert.equal((await call(null,{method:'OPTIONS',token:''})).status,200));
await check('GET is rejected',async()=>assert.equal((await call(null,{method:'GET'})).status,405));
await check('missing and invalid tokens are rejected',async()=>{assert.equal((await call({action:'add_unit'},{token:''})).status,401);assert.equal((await call({action:'list'},{token:'invalid'})).status,401);assert.equal(rpcCalls.length,0)});
await check('authenticated non-admin cannot list or mutate',async()=>{adminAllowed=false;assert.equal((await call({action:'add_unit',resourceCode:'abir',requestId:'22222222-2222-4222-8222-222222222222'})).status,403);assert.equal(rpcCalls.length,0);adminAllowed=true});
await check('null and array bodies return explicit validation errors',async()=>{for(const body of [null,[],false])assert.equal((await call(body)).status,400)});
await check('list aggregates issued resources from the actual handler',async()=>{const r=await call({action:'list'});assert.equal(r.status,200);const data=await r.json();assert.equal(data.issued.jimmy,1);assert.equal(data.inventory[0].capacity,1)});
await check('list failure remains a visible service error',async()=>{listFails=true;assert.equal((await call({action:'list'})).status,503);listFails=false});
await check('malformed unit changes cannot reach privileged RPC',async()=>{const n=rpcCalls.length;for(const body of [{action:'set_status',unitId:'bad',status:'ready'},{action:'set_status',unitId:actor,status:'unknown'},{action:'add_unit',resourceCode:'unknown'}])assert.equal((await call(body)).status,400);assert.equal(rpcCalls.length,n)});
await check('status mutation derives the actor from verified Auth and trims notes',async()=>{const r=await call({action:'set_status',unitId:actor,status:'repair',note:'  broken  ',actorId:'attacker'});assert.equal(r.status,200);assert.deepEqual(JSON.parse(JSON.stringify(rpcCalls.at(-1))),{name:'vacleaner_admin_set_equipment_unit_status',args:{p_unit_id:actor,p_status:'repair',p_note:'broken',p_actor_id:actor}})});
await check('booking conflict is returned without false success',async()=>{rpcError={message:'equipment_reserved_overlap:jimmy:1'};const r=await call({action:'set_status',unitId:actor,status:'repair'});assert.equal(r.status,409);assert.equal((await r.json()).error,'equipment_reserved_overlap');rpcError=null});
await check('unknown database errors do not expose SQL details',async()=>{rpcError={message:'secret SQL detail',code:'QA'};const r=await call({action:'add_unit',resourceCode:'abir',requestId:'22222222-2222-4222-8222-222222222222'});assert.equal(r.status,500);assert.equal((await r.json()).error,'equipment_save_failed');rpcError=null});
await check('authorized add uses the distinct transaction RPC',async()=>{assert.equal((await call({action:'add_unit',resourceCode:'abir',requestId:'22222222-2222-4222-8222-222222222222'})).status,200);assert.equal(rpcCalls.at(-1).name,'vacleaner_admin_add_equipment_unit');assert.equal(rpcCalls.at(-1).args.p_actor_id,actor);assert.equal(rpcCalls.at(-1).args.p_request_id,'22222222-2222-4222-8222-222222222222')});
const batch={action:'record_acquisition_batch',unitIds:['22222222-2222-4222-8222-222222222222','33333333-3333-4333-8333-333333333333'],resourceCode:'jimmy',physicalModel:'BX 7 Pro',createUnit:true,purchaseCost:3750,purchasedOn:'2026-06-17',vendor:'  QA  ',note:'  batch  '};
await check('batch purchase validates all fields before calling RPC',async()=>{const n=rpcCalls.length;for(const patch of [{unitIds:[batch.unitIds[0],batch.unitIds[0]]},{unitIds:[]},{physicalModel:'ABIR WD8'},{createUnit:false},{purchaseCost:0},{purchasedOn:'2026-02-30'},{unitIds:['bad']}])assert.equal((await call({...batch,...patch})).status,400);assert.equal(rpcCalls.length,n)});
await check('batch calls single privileged atomic RPC with verified actor',async()=>{assert.equal((await call({...batch,actorId:'attacker'})).status,200);assert.deepEqual(JSON.parse(JSON.stringify(rpcCalls.at(-1))),{name:'vacleaner_admin_record_acquisition_batch',args:{p_unit_ids:batch.unitIds,p_resource_code:'jimmy',p_physical_model:'BX 7 Pro',p_create_unit:true,p_cost:3750,p_date:'2026-06-17',p_vendor:'QA',p_note:'batch',p_actor_id:actor}})});
await check('batch conflict remains explicit',async()=>{rpcError={message:'acquisition_conflict'};assert.equal((await call(batch)).status,409);rpcError=null});

await check('history only returns validated unit events',async()=>{
 const r=await call({action:'unit_history',unitId:actor,offset:0});assert.equal(r.status,200);
 const data=await r.json();assert.equal(data.events[0].action,'status_change');assert.equal(data.nextOffset,null);
 assert.equal((await call({action:'unit_history',unitId:'bad'})).status,400);
 assert.equal((await call({action:'unit_history',unitId:actor,offset:-1})).status,400);
});
await check('existing financial expense uses verified actor and one link RPC',async()=>{
 const body={action:'link_existing_purchase',unitId:batch.unitIds[0],expenseId:batch.unitIds[1],physicalModel:'BX 7 Pro',purchaseCost:3750,purchasedOn:'2026-06-17',actorId:'attacker'};
 assert.equal((await call(body)).status,200);
 assert.deepEqual(JSON.parse(JSON.stringify(rpcCalls.at(-1))),{name:'vacleaner_admin_link_equipment_purchase',args:{p_unit_id:body.unitId,p_expense_id:body.expenseId,p_model:body.physicalModel,p_cost:3750,p_date:body.purchasedOn,p_actor_id:actor}});
 const n=rpcCalls.length;assert.equal((await call({...body,purchasedOn:'2026-02-30'})).status,400);assert.equal(rpcCalls.length,n);
});
await check('repair uses one RPC and distinguishes actual expense from no expense',async()=>{
 const body={action:'start_repair',unitId:batch.unitIds[0],requestId:batch.unitIds[1],note:'  motor  ',cost:230,spentOn:'2026-06-17',vendor:' QA ',actorId:'attacker'};
 assert.equal((await call(body)).status,200);
 assert.deepEqual(JSON.parse(JSON.stringify(rpcCalls.at(-1))),{name:'vacleaner_admin_start_equipment_repair',args:{p_unit_id:body.unitId,p_request_id:body.requestId,p_note:'motor',p_cost:230,p_spent_on:'2026-06-17',p_vendor:'QA',p_actor_id:actor}});
 assert.equal((await call({...body,cost:null,spentOn:null})).status,200);assert.equal(rpcCalls.at(-1).args.p_cost,null);
 const n=rpcCalls.length;for(const patch of [{note:''},{cost:230,spentOn:null},{cost:null,spentOn:'2026-06-17'},{requestId:'bad'}])assert.equal((await call({...body,...patch})).status,400);assert.equal(rpcCalls.length,n);
 rpcError={message:'equipment_reserved_overlap:jimmy:2'};assert.equal((await call(body)).status,409);rpcError=null;
});
await check('unknown acquisition date is not guessed and existing expense conflicts are visible',async()=>{
 assert.equal((await call({...batch,purchasedOn:null})).status,400);
 rpcError={message:'existing_expense_requires_reconciliation'};const r=await call(batch);assert.equal(r.status,409);assert.equal((await r.json()).error,'existing_expense_requires_reconciliation');rpcError=null;
});
await check('note editing derives actor and never calls status RPC',async()=>{
 assert.equal((await call({action:'update_note',unitId:actor,note:' QA ',actorId:'attacker'})).status,200);
 assert.equal(rpcCalls.at(-1).name,'vacleaner_admin_update_equipment_note');assert.equal(rpcCalls.at(-1).args.p_actor_id,actor);
});
console.log(JSON.stringify({passed,failed:0,productionRequests:0}));

const metadata={action:'update_metadata',unitId:batch.unitIds[0],physicalModel:'Jimmy JV35',purchaseCost:2900,purchasedOn:null,note:' historical ',expectedUpdatedAt:'2026-06-17T10:00:00Z'};
await check('metadata validates nullable cost/date and optimistic revision',async()=>{
 const n=rpcCalls.length;
 for(const patch of [{purchaseCost:0},{purchasedOn:'2026-02-30'},{purchaseCost:null,purchasedOn:'2026-06-17'},{expectedUpdatedAt:'bad'},{physicalModel:'unknown'},{note:42}]){
  assert.equal((await call({...metadata,...patch})).status,400);
 }
 assert.equal(rpcCalls.length,n);
});
await check('metadata uses authenticated actor and no ledger action',async()=>{
 assert.equal((await call({...metadata,actorId:'attacker'})).status,200);
 assert.deepEqual(JSON.parse(JSON.stringify(rpcCalls.at(-1))),{name:'vacleaner_admin_update_equipment_metadata',args:{p_unit_id:metadata.unitId,p_model:'Jimmy JV35',p_cost:2900,p_date:null,p_note:'historical',p_expected_updated_at:metadata.expectedUpdatedAt,p_actor_id:actor}});
 for(const message of ['equipment_metadata_stale','equipment_linked_purchase_correction_required']){
  rpcError={message};const res=await call(metadata);assert.equal(res.status,409);assert.equal((await res.json()).error,message);
 }
 rpcError=null;
});

await check('linked metadata proposal is explicit and uses a separate non-ledger RPC',async()=>{
 const body={...metadata,action:'propose_metadata'};
 const n=rpcCalls.length;
 for(const patch of [{purchaseCost:null},{note:''}])assert.equal((await call({...body,...patch})).status,400);
 assert.equal(rpcCalls.length,n);
 assert.equal((await call(body)).status,200);assert.equal(rpcCalls.at(-1).name,'vacleaner_admin_propose_equipment_metadata');assert.equal(rpcCalls.at(-1).args.p_actor_id,actor);
});

await check('linked correction requires explicit confirmation, valid date and authenticated actor',async()=>{
 const body={...metadata,action:'confirm_metadata',purchasedOn:'2026-06-18',confirmed:true,note:' QA corrected receipt '};
 const n=rpcCalls.length;
 for(const patch of [{confirmed:false},{confirmed:undefined},{purchasedOn:null},{note:''},{purchaseCost:null},{expectedUpdatedAt:'bad'}])assert.equal((await call({...body,...patch})).status,400);
 assert.equal(rpcCalls.length,n);
 assert.equal((await call({...body,actorId:'attacker'})).status,200);
 assert.deepEqual(JSON.parse(JSON.stringify(rpcCalls.at(-1))),{name:'vacleaner_admin_confirm_equipment_correction',args:{p_unit_id:body.unitId,p_model:body.physicalModel,p_cost:2900,p_date:'2026-06-18',p_reason:'QA corrected receipt',p_expected_updated_at:body.expectedUpdatedAt,p_actor_id:actor}});
 rpcError={message:'equipment_metadata_stale'};const r=await call(body);assert.equal(r.status,409);rpcError=null;
});
