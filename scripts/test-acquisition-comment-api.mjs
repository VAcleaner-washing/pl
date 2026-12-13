import assert from 'node:assert/strict';
import fs from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../supabase/functions/vacleaner-admin-data-v1/index.ts', import.meta.url), 'utf8');
const actor = '00000000-0000-4000-8000-000000004401';
const payload = {action:'save_acquisition_comment', expenseId:'00000000-0000-4000-8000-000000004402',
  unitId:'00000000-0000-4000-8000-000000004403', revision:0, requestId:'00000000-0000-4000-8000-000000004404', comment:'  QA  '};
const calls = [];
let handler, rpcError;
const db = {
  auth:{getUser:async token=>({data:{user:token==='invalid'?null:{id:token}}})},
  from(table){
    assert.equal(table,'admin_users');
    return {select:()=>({eq:(key,id)=>({maybeSingle:async()=>({data:key==='user_id'&&id===actor?{user_id:id}:null})})})};
  },
  async rpc(name,args){
    calls.push({name,args});
    return rpcError?{error:{message:rpcError}}:{data:{comment:args.p_comment,revision:1}};
  }
};
vm.runInNewContext(stripTypeScriptTypes(source,{mode:'transform'}).replace(/^import[^\n]+\n/gm,''), {
  createClient:()=>db,Deno:{env:{get:()=>'fixture'},serve:fn=>{handler=fn}},Request,Response,console
});
async function send(body,token=actor){
  const headers=token?{Authorization:'Bearer '+token}:{};
  return handler(new Request('https://fixture.invalid',{method:'POST',headers,body:JSON.stringify(body)}));
}
for(const [token,status] of [['',401],['invalid',401],['outsider',403]]){
  assert.equal((await send(payload,token)).status,status);
}
for(const extra of [{amount:9},{spentOn:'2026-01-10'},{note:'overwrite'},{unitId:''},{actorId:actor},
  {comment:null},{comment:'x'.repeat(501)},{revision:-1},{requestId:null},{expenseId:'invalid'}]){
  assert.equal((await send({...payload,...extra})).status,400);
}
assert.equal(calls.length,0);
const response=await send(payload);
assert.equal(response.status,200);
assert.deepEqual(await response.json(),{expenseId:payload.expenseId,comment:'QA',revision:1});
assert.equal(calls[0].name,'vacleaner_save_acquisition_comment');
assert.deepEqual({...calls[0].args},{p_expense_id:payload.expenseId,p_unit_id:payload.unitId,p_revision:0,
  p_request_id:payload.requestId,p_comment:'QA',p_actor_id:actor});
for(const [error,status] of [['stale_comment',409],['linked_purchase_unavailable',404],['forbidden',403]]){
  rpcError=error;
  const rejected=await send(payload);
  assert.equal(rejected.status,status);
  assert.deepEqual(await rejected.json(),{error});
}
console.log('PASS acquisition comment HTTP authorization, strict payload, verified actor, bounded input, receipt and conflict responses');
